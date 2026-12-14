import base64
import importlib.util
import io
import json
from pathlib import Path
import stat
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch

RACINE = Path(__file__).resolve().parents[2]


def module(nom, chemin):
    specification = importlib.util.spec_from_file_location(nom, RACINE / chemin)
    resultat = importlib.util.module_from_spec(specification)
    specification.loader.exec_module(resultat)
    return resultat


stockage = module("stockage_parametres", "tools/build-reference-image/guest/stockage-parametres.py")
canal = module("canal_parametres", "tools/build-reference-image/guest/canal-parametres.py")
DECLARATIONS = [
    {"nom": "CLE_LOCALE", "mode": "genere"},
    {"nom": "JETON", "mode": "fourni", "libelle": "Jeton du service"},
]


def trame(valeurs):
    return b"@VLP2 " + base64.b64encode(json.dumps(valeurs).encode("utf-8")) + b"\n"


def recevoir(volume, declarations, entree, sortie):
    # Le banc utilise un répertoire ordinaire ; il ne prouve pas le montage ni le chiffrement.
    return canal.recevoir(volume, declarations, entree, sortie, stockage, verifier_volume=lambda _: None)


class CanalParametres(unittest.TestCase):
    def test_debut_et_reouverture_ne_renvoient_aucune_valeur(self):
        with tempfile.TemporaryDirectory() as volume:
            sortie = io.BytesIO()
            valeurs = {"CLE_LOCALE": "a" * 64, "JETON": "secret-externe"}
            self.assertEqual(recevoir(volume, DECLARATIONS, io.BytesIO(trame(valeurs)), sortie), valeurs)
            lignes = sortie.getvalue().splitlines()
            self.assertEqual(json.loads(base64.b64decode(lignes[0][6:])), ["CLE_LOCALE", "JETON"])
            self.assertEqual(lignes[1], b"@VLP2 OK")
            self.assertNotIn(b"secret-externe", sortie.getvalue())
            self.assertEqual(stockage.charger(volume), valeurs)
            sortie = io.BytesIO()
            self.assertEqual(recevoir(volume, DECLARATIONS, io.BytesIO(trame({})), sortie), valeurs)
            self.assertEqual(json.loads(base64.b64decode(sortie.getvalue().splitlines()[0][6:])), [])
            self.assertEqual(stockage.charger(volume), valeurs)

    def test_une_valeur_externe_peut_rester_absente(self):
        with tempfile.TemporaryDirectory() as volume:
            sortie = io.BytesIO()
            self.assertTrue(recevoir(volume, DECLARATIONS, io.BytesIO(trame({"CLE_LOCALE": "a" * 64})), sortie))
            self.assertEqual(stockage.charger(volume), {"CLE_LOCALE": "a" * 64})

    def test_le_guest_peut_recevoir_une_declaration_sans_libelle(self):
        declarations = [{"nom": "JETON", "mode": "fourni"}]
        valeurs = {"JETON": "valeur"}
        with tempfile.TemporaryDirectory() as volume:
            self.assertEqual(recevoir(volume, declarations, io.BytesIO(trame(valeurs)), io.BytesIO()), valeurs)

    def test_acquittement_uniquement_apres_completer(self):
        valeurs = {"CLE_LOCALE": "a" * 64}
        completer = stockage.completer
        for echec in (False, True):
            with self.subTest(echec=echec), tempfile.TemporaryDirectory() as volume:
                sortie = io.BytesIO()

                def completer_observe(dossier, ajouts):
                    self.assertNotIn(b"@VLP2 OK\n", sortie.getvalue())
                    if echec:
                        raise OSError("écriture impossible")
                    resultat = completer(dossier, ajouts)
                    self.assertEqual(stockage.charger(dossier), valeurs)
                    self.assertNotIn(b"@VLP2 OK\n", sortie.getvalue())
                    return resultat

                with patch.object(stockage, "completer", side_effect=completer_observe) as appel:
                    resultat = recevoir(volume, DECLARATIONS, io.BytesIO(trame(valeurs)), sortie)
                appel.assert_called_once_with(volume, valeurs)
                self.assertEqual(resultat, None if echec else valeurs)
                annonce = b"@VLP2 " + base64.b64encode(b'["CLE_LOCALE","JETON"]') + b"\n"
                verdict = b"@VLP2 REFUS\n" if echec else b"@VLP2 OK\n"
                self.assertEqual(sortie.getvalue(), annonce + verdict)
                self.assertEqual(stockage.charger(volume), {} if echec else valeurs)

    def test_la_longueur_est_verifiee_a_16_kio_avant_le_decodage(self):
        limite = 16 * 1024
        # Le préfixe et LF ajoutent 7 octets à un bloc base64 multiple de 4.
        # Ces deux longueurs isolent donc la garde avant la validation du base64.
        ligne = b"@VLP2 " + b"A" * (limite - 7) + b"\n"
        trop = b"@VLP2 " + b"A" * (limite - 6) + b"\n"
        with patch.object(canal.base64, "b64decode", side_effect=ValueError("décodage atteint")) as decoder:
            with self.assertRaisesRegex(ValueError, "décodage atteint"):
                canal.lire_ajouts(io.BytesIO(ligne), [], stockage)
            decoder.reset_mock()
            entree = io.BytesIO(trop)
            with patch.object(entree, "readline", wraps=entree.readline) as lire:
                with self.assertRaisesRegex(ValueError, "trame invalide"):
                    canal.lire_ajouts(entree, [], stockage)
            decoder.assert_not_called()
            lire.assert_called_once_with(limite + 1)

    def test_la_plus_grande_trame_canonique_entierement_valide_passe(self):
        valeurs = {"CLE_A": "x" * 4096, "CLE_B": "x" * 4096, "CLE_C": ""}
        valeurs["CLE_C"] = "x" * (12282 - len(json.dumps(valeurs).encode("utf-8")))
        manquants = [{"nom": nom, "mode": "fourni"} for nom in valeurs]
        admissible = trame(valeurs)
        trop = trame({**valeurs, "CLE_C": valeurs["CLE_C"] + "x"})
        self.assertEqual(len(admissible), 16383)
        self.assertEqual(len(trop), 16387)
        self.assertEqual(canal.lire_ajouts(io.BytesIO(admissible), manquants, stockage), valeurs)
        with self.assertRaisesRegex(ValueError, "trame invalide"):
            canal.lire_ajouts(io.BytesIO(trop), manquants, stockage)

    def test_upkeep_herite_du_secret_conserve_et_seulement_des_variables_declarees(self):
        declarations = [{"nom": "UPKEEP_PASSWORD", "mode": "genere"}]
        valeurs = {"UPKEEP_PASSWORD": "e" * 64}
        with tempfile.TemporaryDirectory() as volume:
            stockage.enregistrer(volume, {"ANCIEN_SECRET": "ancien"})
            premier = recevoir(volume, declarations, io.BytesIO(trame(valeurs)), io.BytesIO())
            suivant = recevoir(volume, declarations, io.BytesIO(trame({})), io.BytesIO())
            self.assertEqual(premier, valeurs)
            self.assertEqual(suivant, valeurs)
            self.assertEqual(stockage.charger(volume), {"ANCIEN_SECRET": "ancien", **valeurs})

    def test_une_valeur_generee_conservee_invalide_est_refusee_avant_l_annonce(self):
        with tempfile.TemporaryDirectory() as volume:
            valeurs = {"CLE_LOCALE": "invalide"}
            stockage.enregistrer(volume, valeurs)
            sortie = io.BytesIO()
            self.assertIsNone(recevoir(volume, DECLARATIONS, io.BytesIO(trame({})), sortie))
            self.assertEqual(sortie.getvalue(), b"@VLP2 REFUS\n")
            self.assertEqual(stockage.charger(volume), valeurs)

    def test_trame_invalide_ou_nom_inconnu_refuse_sans_valeurs_dans_la_sortie(self):
        with tempfile.TemporaryDirectory() as volume:
            for valeurs in ({}, {"CLE_LOCALE": "court"}, {"CLE_LOCALE": "a" * 64, "AUTRE": "secret"}):
                sortie = io.BytesIO()
                self.assertIsNone(recevoir(volume, DECLARATIONS, io.BytesIO(trame(valeurs)), sortie))
                self.assertTrue(sortie.getvalue().endswith(b"@VLP2 REFUS\n"))
                self.assertNotIn(b"secret", sortie.getvalue())
                self.assertEqual(stockage.charger(volume), {})

    def test_le_chemin_par_defaut_refuse_un_repertoire_non_monte_sans_annoncer_pret(self):
        with tempfile.TemporaryDirectory() as volume:
            sortie = io.BytesIO()
            self.assertIsNone(canal.recevoir(volume, DECLARATIONS, io.BytesIO(trame({})), sortie, stockage))
            self.assertEqual(sortie.getvalue(), b"@VLP2 REFUS\n")
            self.assertEqual(list(Path(volume).iterdir()), [])

    def test_la_verification_exige_un_disque_bloc_identique_au_point_de_montage(self):
        bloc = SimpleNamespace(st_mode=stat.S_IFBLK, st_rdev=123)
        montage = SimpleNamespace(st_dev=123)
        with patch.object(canal.os.path, "realpath", return_value="/app/var"), \
             patch.object(canal.os.path, "ismount", return_value=True), \
             patch.object(canal.os, "stat", side_effect=[bloc, montage]):
            canal.exiger_volume_du_guest("/app/var")
        with patch.object(canal.os.path, "realpath", return_value="/app/var"), \
             patch.object(canal.os.path, "ismount", return_value=True), \
             patch.object(canal.os, "stat", side_effect=[bloc, SimpleNamespace(st_dev=124)]):
            with self.assertRaises(ValueError):
                canal.exiger_volume_du_guest("/app/var")


if __name__ == "__main__":
    unittest.main()
