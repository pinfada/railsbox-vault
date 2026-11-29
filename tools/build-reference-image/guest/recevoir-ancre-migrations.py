"""Réception expérimentale sur ttyS0 ; non appelée par le démarrage courant."""
import runpy
import signal
import sys


def interrompre(_signal, _cadre):
    raise TimeoutError("délai dépassé")


try:
    fonctions = runpy.run_path("/opt/vault/ancre-migrations.py")
    signal.signal(signal.SIGALRM, interrompre)
    signal.alarm(180)
    with open("/dev/ttyS0", "rb", buffering=0) as entree:
        accepte = fonctions["recevoir"](entree, sys.stdout, "/run")
    signal.alarm(0)
    if not accepte:
        sys.exit(3)
except (OSError, ValueError, TypeError, TimeoutError):
    print("@VLA1 REFUS", flush=True)
    sys.exit(3)
