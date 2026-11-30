import base64
import importlib.util
import io
import json
from pathlib import Path
import tempfile
import unittest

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


class CanalParametres(unittest.TestCase):
    def test_debut_et_reouverture_ne_renvoient_aucune_valeur(self):
        with tempfile.TemporaryDirectory() as volume:
            sortie = io.BytesIO()
            valeurs = {"CLE_LOCALE": "a" * 64, "JETON": "secret-externe"}
            self.assertTrue(canal.recevoir(volume, DECLARATIONS, io.BytesIO(trame(valeurs)), sortie, stockage))
            lignes = sortie.getvalue().splitlines()
            self.assertEqual(json.loads(base64.b64decode(lignes[0][6:])), ["CLE_LOCALE", "JETON"])
            self.assertEqual(lignes[1], b"@VLP2 OK")
            self.assertNotIn(b"secret-externe", sortie.getvalue())
            self.assertEqual(stockage.charger(volume), valeurs)
            sortie = io.BytesIO()
            self.assertTrue(canal.recevoir(volume, DECLARATIONS, io.BytesIO(trame({})), sortie, stockage))
            self.assertEqual(json.loads(base64.b64decode(sortie.getvalue().splitlines()[0][6:])), [])
            self.assertEqual(stockage.charger(volume), valeurs)

    def test_une_valeur_externe_peut_rester_absente(self):
        with tempfile.TemporaryDirectory() as volume:
            sortie = io.BytesIO()
            self.assertTrue(canal.recevoir(volume, DECLARATIONS, io.BytesIO(trame({"CLE_LOCALE": "a" * 64})), sortie, stockage))
            self.assertEqual(stockage.charger(volume), {"CLE_LOCALE": "a" * 64})

    def test_trame_invalide_ou_nom_inconnu_refuse_sans_valeurs_dans_la_sortie(self):
        with tempfile.TemporaryDirectory() as volume:
            for valeurs in ({}, {"CLE_LOCALE": "court"}, {"CLE_LOCALE": "a" * 64, "AUTRE": "secret"}):
                sortie = io.BytesIO()
                self.assertFalse(canal.recevoir(volume, DECLARATIONS, io.BytesIO(trame(valeurs)), sortie, stockage))
                self.assertTrue(sortie.getvalue().endswith(b"@VLP2 REFUS\n"))
                self.assertNotIn(b"secret", sortie.getvalue())
                self.assertEqual(stockage.charger(volume), {})


if __name__ == "__main__":
    unittest.main()
