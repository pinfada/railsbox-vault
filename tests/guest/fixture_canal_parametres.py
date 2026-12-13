"""Extrémité guest du banc local ; le dossier est temporaire et non chiffré."""
import importlib.util
import os
from pathlib import Path
import sys

racine = Path(__file__).resolve().parents[2]


def charger(nom, chemin):
    specification = importlib.util.spec_from_file_location(nom, racine / chemin)
    module = importlib.util.module_from_spec(specification)
    specification.loader.exec_module(module)
    return module


stockage = charger("stockage", "tools/build-reference-image/guest/stockage-parametres.py")
canal = charger("canal", "tools/build-reference-image/guest/canal-parametres.py")
declarations = [
    {"nom": "CLE_LOCALE", "mode": "genere"},
    {"nom": "JETON", "mode": "fourni", "libelle": "Jeton du service"},
]
volume = sys.argv[1]
upkeep = "--upkeep" in sys.argv[2:]
if upkeep:
    declarations = [{"nom": "UPKEEP_PASSWORD", "mode": "genere"}]
resultat = canal.recevoir(volume, declarations, sys.stdin.buffer, sys.stdout.buffer, stockage,
                         verifier_volume=lambda _: None)
if resultat is None:
    sys.exit(1)
if upkeep:
    verifier_environnement = """
import json
import os
from pathlib import Path
import sys

valeurs = json.loads((Path(sys.argv[1]) / ".vault-parametres.json").read_text())
assert os.environ["UPKEEP_PASSWORD"] == valeurs["UPKEEP_PASSWORD"]
assert "SECRET_RETIRE" not in os.environ
"""
    environnement = {**os.environ, **resultat}
    os.execve(sys.executable, [sys.executable, "-B", "-c", verifier_environnement, volume], environnement)
