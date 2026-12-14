"""Extrémité guest du banc local ; le dossier est temporaire et non chiffré."""
import importlib.util
import json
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


def nom_admis(nom):
    try:
        canal.valider_declarations([{"nom": nom, "mode": "genere"}], stockage)
    except ValueError:
        return False
    return True


def verifier_environnement(volume, resultat):
    script = """
import json
import os
from pathlib import Path
import sys

valeurs = json.loads((Path(sys.argv[1]) / ".vault-parametres.json").read_text())
assert os.environ["UPKEEP_PASSWORD"] == valeurs["UPKEEP_PASSWORD"]
assert "SECRET_RETIRE" not in os.environ
"""
    environnement = {**os.environ, **resultat}
    os.execve(sys.executable, [sys.executable, "-B", "-c", script, volume], environnement)


if __name__ == "__main__":
    if sys.argv[1] == "--noms-admis":
        json.dump({
            "verdicts": [nom_admis(nom) for nom in json.load(sys.stdin)],
            "reserves": {
                "noms": sorted(stockage.INTERDITS),
                "prefixes": stockage.PREFIXES,
                "suffixes": stockage.SUFFIXES,
            },
        }, sys.stdout)
        sys.exit(0)
    volume = sys.argv[1]
    declarations = json.loads(sys.argv[2])
    resultat = canal.recevoir(volume, declarations, sys.stdin.buffer, sys.stdout.buffer, stockage,
                             verifier_volume=lambda _: None)
    if resultat is None:
        sys.exit(1)
    if "--upkeep" in sys.argv[3:]:
        verifier_environnement(volume, resultat)
