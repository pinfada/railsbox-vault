"""Lance une commande sans shell en chargeant les paramètres du disque de données."""
import json
import os
import runpy
import sys

try:
    fonctions = runpy.run_path("/opt/vault/parametres-applicatifs.py")
    with open("/app/db/.vault-variables.json", "r", encoding="utf-8") as fichier:
        noms = json.load(fichier)
    environnement = fonctions["environnement_application"]("/app/var", noms, os.environ)
    commande = sys.argv[1:]
    if not commande:
        raise ValueError("commande absente")
    os.execvpe(commande[0], commande, environnement)
except (OSError, ValueError, TypeError, KeyError):
    print("[vault] REFUS paramètres applicatifs invalides", file=sys.stderr, flush=True)
    sys.exit(3)
