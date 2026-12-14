import importlib.util
from concurrent.futures import ThreadPoolExecutor
import json
import os
from pathlib import Path
import shutil
import stat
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
            avant = stockage.charger(volume)
            stockage.enregistrer(volume, {**avant, "NOUVELLE_CLE": "nouvelle"})
            self.assertEqual(stockage.charger(volume)["CLE_LOCALE"], "secret-local")
            copie = Path(temporaire) / "restaure"
            shutil.copytree(volume, copie)
            self.assertEqual(stockage.charger(copie), stockage.charger(volume))

    def test_creation_et_remplacement_en_0600_sous_umask_022(self):
        with tempfile.TemporaryDirectory() as temporaire:
            fichier = Path(temporaire) / ".vault-parametres.json"
            ancien_umask = os.umask(0o022)
            try:
                stockage.enregistrer(temporaire, {"CLE": "avant"})
                self.assertEqual(stat.S_IMODE(fichier.stat().st_mode), 0o600)
                fichier.chmod(0o644)
                stockage.enregistrer(temporaire, {"CLE": "apres"})
                self.assertEqual(stat.S_IMODE(fichier.stat().st_mode), 0o600)
                self.assertEqual(stockage.charger(temporaire), {"CLE": "apres"})
            finally:
                os.umask(ancien_umask)

    def test_fsync_du_temporaire_puis_du_repertoire_apres_remplacement(self):
        fsync, replace = os.fsync, os.replace
        valeurs = {"CLE": "valeur"}
        taille_attendue = len(serialiser(valeurs))
        evenements = []

        def noter_fsync(fd):
            etat = os.fstat(fd)
            if stat.S_ISREG(etat.st_mode):
                self.assertGreater(etat.st_size, 0)
                self.assertEqual(etat.st_size, taille_attendue)
            evenements.append(("fsync", stat.S_IFMT(etat.st_mode), etat.st_dev, etat.st_ino))
            fsync(fd)

        def noter_remplacement(source, cible):
            etat = os.stat(source)
            evenements.append(("replace", etat.st_dev, etat.st_ino))
            replace(source, cible)

        with tempfile.TemporaryDirectory() as volume:
            with patch.object(stockage.os, "fsync", side_effect=noter_fsync), \
                 patch.object(stockage.os, "replace", side_effect=noter_remplacement):
                stockage.enregistrer(volume, valeurs)
            fichier = (Path(volume) / ".vault-parametres.json").stat()
            parent = Path(volume).stat()
            self.assertEqual(evenements, [
                ("fsync", stat.S_IFREG, fichier.st_dev, fichier.st_ino),
                ("replace", fichier.st_dev, fichier.st_ino),
                ("fsync", stat.S_IFDIR, parent.st_dev, parent.st_ino),
            ])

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

    def test_le_stockage_refuse_les_noms_reserves(self):
        reserves = (
            "PATH", "SECRET_KEY_BASE", "LD_PRELOAD", "LD_LIBRARY_PATH", "DATABASE_URL",
            "APP_DATABASE_URL", "RACK_ENV", "LOG_LEVEL", "TZ", "WEB_CONCURRENCY", "LANG",
        )
        for nom in reserves:
            with self.subTest(nom=nom), self.assertRaises(ValueError):
                stockage.verifier({nom: "valeur"})

    def test_le_stockage_refuse_les_valeurs_vides_ou_contenant_nul(self):
        with tempfile.TemporaryDirectory() as temporaire:
            for valeurs in ({"CLE": ""}, {"CLE": "nul\x00"}):
                with self.assertRaises(ValueError):
                    stockage.enregistrer(temporaire, valeurs)
            self.assertEqual(list(Path(temporaire).iterdir()), [])

    def test_valeur_bornee_a_4096_octets_utf8(self):
        valeur = "é" * 2048
        self.assertEqual(stockage.verifier({"CLE": valeur}), {"CLE": valeur})
        with self.assertRaises(ValueError):
            stockage.verifier({"CLE": valeur + "x"})

    def test_registre_borne_a_128_entrees(self):
        valeurs = {f"CLE_{i}": "x" for i in range(128)}
        self.assertEqual(stockage.verifier(valeurs), valeurs)
        with self.assertRaises(ValueError):
            stockage.verifier({**valeurs, "AUTRE": "x"})

    def test_registre_borne_a_256_kio_en_lecture_et_ecriture(self):
        limite = 256 * 1024
        valeurs = {f"CLE_{i:02}": "x" * 4096 for i in range(63)}
        valeurs["DERNIERE_CLE"] = ""
        valeurs["DERNIERE_CLE"] = "x" * (limite - len(serialiser(valeurs)))
        trop = {**valeurs, "DERNIERE_CLE": valeurs["DERNIERE_CLE"] + "x"}
        self.assertEqual(len(serialiser(valeurs)), limite)
        self.assertEqual(len(serialiser(trop)), limite + 1)
        with tempfile.TemporaryDirectory() as volume:
            fichier = Path(volume) / ".vault-parametres.json"
            stockage.enregistrer(volume, valeurs)
            self.assertEqual(fichier.stat().st_size, limite)
            self.assertEqual(stockage.charger(volume), valeurs)
            with self.assertRaises(ValueError):
                stockage.enregistrer(volume, trop)
            self.assertEqual(fichier.read_bytes(), serialiser(valeurs))
            fichier.write_bytes(serialiser(trop))
            with self.assertRaises(ValueError):
                stockage.charger(volume)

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


def serialiser(valeurs):
    return json.dumps(valeurs, separators=(",", ":")).encode("ascii")


if __name__ == "__main__":
    unittest.main()
