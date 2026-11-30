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
            self.assertTrue(recevoir(volume, DECLARATIONS, io.BytesIO(trame(valeurs)), sortie))
            lignes = sortie.getvalue().splitlines()
            self.assertEqual(json.loads(base64.b64decode(lignes[0][6:])), ["CLE_LOCALE", "JETON"])
            self.assertEqual(lignes[1], b"@VLP2 OK")
            self.assertNotIn(b"secret-externe", sortie.getvalue())
            self.assertEqual(stockage.charger(volume), valeurs)
            sortie = io.BytesIO()
            self.assertTrue(recevoir(volume, DECLARATIONS, io.BytesIO(trame({})), sortie))
            self.assertEqual(json.loads(base64.b64decode(sortie.getvalue().splitlines()[0][6:])), [])
            self.assertEqual(stockage.charger(volume), valeurs)

    def test_une_valeur_externe_peut_rester_absente(self):
        with tempfile.TemporaryDirectory() as volume:
            sortie = io.BytesIO()
            self.assertTrue(recevoir(volume, DECLARATIONS, io.BytesIO(trame({"CLE_LOCALE": "a" * 64})), sortie))
            self.assertEqual(stockage.charger(volume), {"CLE_LOCALE": "a" * 64})

    def test_trame_invalide_ou_nom_inconnu_refuse_sans_valeurs_dans_la_sortie(self):
        with tempfile.TemporaryDirectory() as volume:
            for valeurs in ({}, {"CLE_LOCALE": "court"}, {"CLE_LOCALE": "a" * 64, "AUTRE": "secret"}):
                sortie = io.BytesIO()
                self.assertFalse(recevoir(volume, DECLARATIONS, io.BytesIO(trame(valeurs)), sortie))
                self.assertTrue(sortie.getvalue().endswith(b"@VLP2 REFUS\n"))
                self.assertNotIn(b"secret", sortie.getvalue())
                self.assertEqual(stockage.charger(volume), {})

    def test_le_chemin_par_defaut_refuse_un_repertoire_non_monte_sans_annoncer_pret(self):
        with tempfile.TemporaryDirectory() as volume:
            sortie = io.BytesIO()
            self.assertFalse(canal.recevoir(volume, DECLARATIONS, io.BytesIO(trame({})), sortie, stockage))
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
