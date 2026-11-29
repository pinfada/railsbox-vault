"""Réception expérimentale sur le port série avant le lancement de Rails."""
import json
import os
import runpy
import signal
import sys


def interrompre(_signal, _cadre):
    raise TimeoutError("délai dépassé")


try:
    fonctions = runpy.run_path("/opt/vault/parametres-applicatifs.py")
    with open("/app/db/.vault-variables.json", "r", encoding="utf-8") as fichier:
        noms = json.load(fichier)
    signal.signal(signal.SIGALRM, interrompre)
    signal.alarm(180)
    with open("/dev/ttyS0", "rb", buffering=0) as entree:
        accepte = fonctions["recevoir"]("/app/var", noms, entree, sys.stdout)
    signal.alarm(0)
    if not accepte:
        sys.exit(3)
except (OSError, ValueError, TypeError, KeyError):
    print("@VLC1 REFUS", flush=True)
    sys.exit(3)
