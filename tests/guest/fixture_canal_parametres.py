"""Extrémité guest du banc local ; le dossier est temporaire et non chiffré."""
import importlib.util
import json
import os
from pathlib import Path
import sys
import pty
import select
import subprocess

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


def relayer_sur_terminal():
    """Joue le même canal sur un pseudo-terminal Linux sans ajouter de format au banc."""
    maitre, esclave = pty.openpty()
    subprocess.run(["stty", "raw", "-echo", "-echonl", "-iexten", "cs8", "-parenb"],
                   stdin=esclave, check=True)
    pid = os.fork()
    if pid == 0:
        os.close(maitre)
        os.dup2(esclave, 0)
        os.dup2(esclave, 1)
        os.close(esclave)
        return
    os.close(esclave)
    try:
        while True:
            lisibles, _, _ = select.select([0, maitre], [], [])
            for fd in lisibles:
                try:
                    octets = os.read(fd, 4096)
                except OSError:
                    octets = b""
                if not octets:
                    _, statut = os.waitpid(pid, 0)
                    sys.exit(os.waitstatus_to_exitcode(statut))
                cible = maitre if fd == 0 else 1
                restant = memoryview(octets)
                while restant:
                    restant = restant[os.write(cible, restant):]
    finally:
        os.close(maitre)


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
    verifier_terminal = lambda _: None
    if "--tty" in sys.argv[2:]:
        relayer_sur_terminal()
        verifier_terminal = canal.exiger_terminal_brut
    assert sys.stdin.buffer.readline() == b"@VLP2 INIT\n"
    try:
        resultat = canal.recevoir(volume, sys.stdin.buffer, sys.stdout.buffer, stockage,
                                 verifier_volume=lambda _: None, verifier_terminal=verifier_terminal)
    except (ValueError, TypeError, OSError):
        canal.emettre(sys.stdout.buffer, b"REFUS")
        sys.exit(1)
    canal.emettre(sys.stdout.buffer, b"OK")
    if "--upkeep" in sys.argv[2:]:
        verifier_environnement(volume, resultat)
