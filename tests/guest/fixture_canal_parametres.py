"""Extrémité guest du banc local ; le dossier est temporaire et non chiffré."""
import importlib.util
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
resultat = canal.recevoir(sys.argv[1], declarations, sys.stdin.buffer, sys.stdout.buffer, stockage,
                         verifier_volume=lambda _: None)
sys.exit(0 if resultat else 1)
