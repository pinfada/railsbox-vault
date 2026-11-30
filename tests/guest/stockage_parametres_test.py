import importlib.util
from concurrent.futures import ThreadPoolExecutor
import os
from pathlib import Path
import shutil
import tempfile
import unittest
from unittest.mock import patch

RACINE = Path(__file__).resolve().parents[2]
specification = importlib.util.spec_from_file_location(
    "stockage_parametres", RACINE / "tools/build-reference-image/guest/stockage-parametres.py"
)
stockage = importlib.util.module_from_spec(specification)
specification.loader.exec_module(stockage)


class StockageParametres(unittest.TestCase):
    def test_persistance_mise_a_jour_et_restauration(self):
        with tempfile.TemporaryDirectory() as temporaire:
            volume = Path(temporaire) / "volume"
            volume.mkdir()
            self.assertEqual(stockage.charger(volume), {})
            stockage.enregistrer(volume, {"CLE_LOCALE": "secret-local", "JETON": "jeton"})
            fichier = volume / ".vault-parametres.json"
            self.assertEqual(fichier.stat().st_mode & 0o777, 0o600)
            avant = stockage.charger(volume)
            stockage.enregistrer(volume, {**avant, "NOUVELLE_CLE": "nouvelle"})
            self.assertEqual(stockage.charger(volume)["CLE_LOCALE"], "secret-local")
            copie = Path(temporaire) / "restaure"
            shutil.copytree(volume, copie)
            self.assertEqual(stockage.charger(copie), stockage.charger(volume))

    def test_corruption_et_lien_ne_sont_pas_des_absences(self):
        with tempfile.TemporaryDirectory() as temporaire:
            volume = Path(temporaire)
            fichier = volume / ".vault-parametres.json"
            fichier.write_text('{"CLE":"premier","CLE":"second"}', encoding="utf-8")
            with self.assertRaises(ValueError) as contexte:
                stockage.charger(volume)
            self.assertNotIn("premier", str(contexte.exception))
            fichier.unlink()
            cible = volume / "cible"
            cible.write_text('{}', encoding="utf-8")
            fichier.symlink_to(cible)
            with self.assertRaises(OSError):
                stockage.charger(volume)

    def test_le_stockage_refuse_les_noms_reserves_et_les_valeurs_vides(self):
        with tempfile.TemporaryDirectory() as temporaire:
            for valeurs in ({"LD_PRELOAD": "attaque"}, {"CLE": ""}, {"CLE": "nul\x00"}):
                with self.assertRaises(ValueError):
                    stockage.enregistrer(temporaire, valeurs)
            self.assertEqual(list(Path(temporaire).iterdir()), [])

    def test_echec_avant_remplacement_conserve_ancien_fichier_sans_temporaire(self):
        with tempfile.TemporaryDirectory() as temporaire:
            stockage.enregistrer(temporaire, {"CLE": "avant"})
            with patch.object(stockage.os, "replace", side_effect=OSError("disque indisponible")):
                with self.assertRaises(OSError):
                    stockage.enregistrer(temporaire, {"CLE": "apres"})
            self.assertEqual(stockage.charger(temporaire), {"CLE": "avant"})
            self.assertEqual([p.name for p in Path(temporaire).iterdir()], [".vault-parametres.json"])

    def test_completer_ajoute_sans_remplacer_une_valeur_ni_reparer_une_corruption(self):
        with tempfile.TemporaryDirectory() as temporaire:
            stockage.completer(temporaire, {"CLE": "original"})
            stockage.completer(temporaire, {"JETON": "valeur"})
            with self.assertRaises(ValueError):
                stockage.completer(temporaire, {"CLE": "autre"})
            self.assertEqual(stockage.charger(temporaire), {"CLE": "original", "JETON": "valeur"})
            fichier = Path(temporaire) / ".vault-parametres.json"
            fichier.write_text("invalide", encoding="utf-8")
            with self.assertRaises(ValueError):
                stockage.completer(temporaire, {"NOUVEAU": "secret"})
            self.assertEqual(fichier.read_text(encoding="utf-8"), "invalide")

    def test_deux_ajouts_concurrents_ne_perdent_aucune_valeur(self):
        with tempfile.TemporaryDirectory() as temporaire:
            with ThreadPoolExecutor(max_workers=2) as executants:
                resultats = [executants.submit(stockage.completer, temporaire, {nom: valeur})
                             for nom, valeur in (("CLE", "locale"), ("JETON", "externe"))]
                for resultat in resultats:
                    resultat.result()
            self.assertEqual(stockage.charger(temporaire), {"CLE": "locale", "JETON": "externe"})


if __name__ == "__main__":
    unittest.main()
