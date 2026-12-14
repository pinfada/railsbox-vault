import base64
import importlib.util
import io
import json
from pathlib import Path
import stat
import os
import pty
import subprocess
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


def document(valeur):
    encodage = base64.b64encode(json.dumps(valeur).encode("utf-8"))
    trames = []
    for debut in range(0, len(encodage), 1024):
        fin = debut + 1024
        marque = b"+" if fin < len(encodage) else b"="
        trames.append(b"@VLP2 " + marque + encodage[debut:fin] + b"\n")
    return b"".join(trames)


def entree(declarations, valeurs):
    ajoute = b"".join(document([nom, base64.b64encode(valeur.encode()).decode()])
                      for nom, valeur in valeurs.items())
    return io.BytesIO(document(declarations) + ajoute + b"@VLP2 FIN\n")


def recevoir(volume, declarations, valeurs, sortie, verifier_terminal=lambda _: None):
    return canal.recevoir(volume, entree(declarations, valeurs), sortie, stockage,
                          verifier_volume=lambda _: None, verifier_terminal=verifier_terminal)


class CanalParametres(unittest.TestCase):
    def test_debut_et_reouverture_ne_renvoient_aucune_valeur(self):
        with tempfile.TemporaryDirectory() as volume:
            valeurs = {"CLE_LOCALE": "a" * 64, "JETON": "secret-externe"}
            for ajouts, attendus in [(valeurs, list(valeurs)), ({}, [])]:
                sortie = io.BytesIO()
                self.assertEqual(recevoir(volume, DECLARATIONS, ajouts, sortie), valeurs)
                lignes = sortie.getvalue().splitlines()
                self.assertEqual(lignes[0], b"@VLP2 PRET")
                self.assertEqual(json.loads(base64.b64decode(lignes[1][11:])), attendus)
                self.assertNotIn(b"secret-externe", sortie.getvalue())
            self.assertEqual(stockage.charger(volume), valeurs)

    def test_une_valeur_externe_peut_rester_absente(self):
        with tempfile.TemporaryDirectory() as volume:
            valeurs = {"CLE_LOCALE": "a" * 64}
            self.assertEqual(recevoir(volume, DECLARATIONS, valeurs, io.BytesIO()), valeurs)

    def test_aucune_ecriture_en_cas_de_trame_finale_invalide(self):
        with tempfile.TemporaryDirectory() as volume:
            for valeurs in ({}, {"CLE_LOCALE": "court"}, {"CLE_LOCALE": "a" * 64, "AUTRE": "secret"}):
                sortie = io.BytesIO()
                with self.assertRaises(ValueError):
                    recevoir(volume, DECLARATIONS, valeurs, sortie)
                self.assertNotIn(b"secret", sortie.getvalue())
                self.assertEqual(stockage.charger(volume), {})

    def test_la_borne_logique_de_16_kio_est_verifiee_avant_decodage(self):
        tranche = b"@VLP2 +" + b"A" * 1024 + b"\n"
        entree_brute = io.BytesIO(tranche * 16 + b"@VLP2 =AAAA\n")
        with patch.object(canal, "decoder_base64") as decoder:
            with self.assertRaisesRegex(ValueError, "trame invalide"):
                canal.lire_document(entree_brute, io.BytesIO(), stockage)
            decoder.assert_not_called()

    def test_transition_fourni_genere_conserve_l_identite_ou_refuse_avant_annonce(self):
        fourni = [{"nom": "UPKEEP_PASSWORD", "mode": "fourni"}]
        genere = [{"nom": "UPKEEP_PASSWORD", "mode": "genere"}]
        for valeur in ("ancienne valeur", "e" * 64):
            with self.subTest(valeur=valeur), tempfile.TemporaryDirectory() as volume:
                valeurs = {"UPKEEP_PASSWORD": valeur}
                recevoir(volume, fourni, valeurs, io.BytesIO())
                sortie = io.BytesIO()
                if len(valeur) == 64:
                    self.assertEqual(recevoir(volume, genere, {}, sortie), valeurs)
                else:
                    with self.assertRaises(ValueError):
                        recevoir(volume, genere, {}, sortie)
                    self.assertEqual(sortie.getvalue(), b"@VLP2 PRET\n")
                self.assertEqual(stockage.charger(volume), valeurs)

    def test_verification_du_terminal_avant_pret_et_noms(self):
        maitre, esclave = pty.openpty()
        try:
            sortie = io.BytesIO()
            with tempfile.TemporaryDirectory() as volume:
                terminal = lambda _: canal.exiger_terminal_brut(SimpleNamespace(fileno=lambda: esclave))
                with self.assertRaises(ValueError):
                    recevoir(volume, DECLARATIONS, {}, sortie, terminal)
                self.assertEqual(sortie.getvalue(), b"")
                subprocess.run(["stty", "raw", "-echo", "-echonl", "-iexten", "cs8", "-parenb"],
                               stdin=esclave, check=True)
                valeurs = {"CLE_LOCALE": "b" * 64}
                self.assertEqual(recevoir(volume, DECLARATIONS, valeurs, sortie, terminal), valeurs)
                subprocess.run(["stty", "echo"], stdin=esclave, check=True)
                with self.assertRaises(ValueError):
                    terminal(None)
        finally:
            os.close(maitre)
            os.close(esclave)

    def test_le_pont_regle_le_terminal_avant_de_lire_et_acquitte_apres_fusion(self):
        pont = module("pont", "tools/build-reference-image/guest/serial-bridge.py")
        for echec in (False, True):
            with self.subTest(echec=echec), tempfile.TemporaryDirectory() as volume:
                sortie = io.BytesIO()
                maitre, esclave = pty.openpty()
                try:
                    controle = SimpleNamespace(commencer_parametres=lambda: None, FICHIER_SECRET="cle")
                    vrai_run = subprocess.run
                    vrai_popen = subprocess.Popen
                    fils = []
                    ajouts = {"CLE_LOCALE": "b" * 64}
                    fusionner = stockage.completer

                    def fusion_observee(dossier, valeurs):
                        self.assertNotIn(b"@VLP2 OK", sortie.getvalue())
                        if echec:
                            raise ValueError("écriture refusée")
                        return fusionner(dossier, valeurs)

                    def stty(args, **options):
                        self.assertEqual(args[:3], ["stty", "-F", "/dev/ttyS0"])
                        vrai_run(["stty", *args[3:]], stdin=esclave, **options)

                    def lancer(args, **options):
                        if args[0] == "stty":
                            return vrai_popen(args, **options)
                        fils.append(options)

                    def recevoir_sur_pty(_dossier, _entree, terminal_sortie, module_stockage):
                        return canal.recevoir(
                            volume, entree(DECLARATIONS, ajouts), terminal_sortie, module_stockage,
                            verifier_volume=lambda _: None,
                            verifier_terminal=lambda _: canal.exiger_terminal_brut(
                                SimpleNamespace(fileno=lambda: esclave)),
                        )

                    parametres = SimpleNamespace(recevoir=recevoir_sur_pty, emettre=canal.emettre)
                    with patch.multiple(pont, create=True, controle=controle, stockage=stockage,
                                        parametres=parametres, open=lambda *args: io.StringIO("f" * 128)), \
                         patch.object(pont.sys, "stdout", SimpleNamespace(buffer=sortie)), \
                         patch.object(pont.subprocess, "run", side_effect=stty), \
                         patch.object(pont.subprocess, "Popen", side_effect=lancer), \
                         patch.object(pont, "arreter_puma_public"), \
                         patch.object(stockage, "completer", side_effect=fusion_observee):
                        pont.echanger_parametres(None)
                    self.assertEqual(stockage.charger(volume), {} if echec else ajouts)
                    self.assertTrue(sortie.getvalue().endswith(b"@VLP2 REFUS\n" if echec else b"@VLP2 OK\n"))
                    self.assertEqual([f["env"]["CLE_LOCALE"] for f in fils], [] if echec else list(ajouts.values()))
                finally:
                    os.close(maitre)
                    os.close(esclave)

    def test_le_chemin_par_defaut_refuse_un_repertoire_non_monte(self):
        with tempfile.TemporaryDirectory() as volume:
            sortie = io.BytesIO()
            with self.assertRaises(ValueError):
                canal.recevoir(volume, entree(DECLARATIONS, {}), sortie, stockage,
                              verifier_terminal=lambda _: None)
            self.assertEqual(sortie.getvalue(), b"")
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
