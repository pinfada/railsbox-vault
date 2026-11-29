"""Décode une ancre publique transmise par le Worker de confiance."""
import base64
import binascii
import json
import os
import re
import sys

MAX_TRAME = 16384
NOM = re.compile(r"[a-z][a-z0-9_]{0,39}\Z")
VERSION = re.compile(r"(?:0|[1-9][0-9]{0,13})\Z")
EMPREINTE = re.compile(r"[a-f0-9]{64}\Z")


def sans_doublons(paires):
    resultat = {}
    for cle, valeur in paires:
        if cle in resultat:
            raise ValueError("clé répétée")
        resultat[cle] = valeur
    return resultat


def schemas_valides(schemas):
    return (
        isinstance(schemas, dict)
        and 1 <= len(schemas) <= 64
        and "primary" in schemas
        and all(isinstance(n, str) and NOM.fullmatch(n) and isinstance(v, str) and VERSION.fullmatch(v) for n, v in schemas.items())
    )


def decoder(trame):
    if not isinstance(trame, bytes) or len(trame) > MAX_TRAME or not trame.startswith(b"@VLA1 "):
        raise ValueError("trame invalide")
    try:
        brut = base64.b64decode(trame[6:].strip(), validate=True)
        ancre = json.loads(brut.decode("utf-8"), object_pairs_hook=sans_doublons)
    except (binascii.Error, UnicodeError, json.JSONDecodeError, ValueError) as erreur:
        raise ValueError("trame invalide") from erreur
    if not isinstance(ancre, dict) or set(ancre) - {"schemas", "intention", "empreinteInventaire", "empreinteCible"}:
        raise ValueError("ancre invalide")
    schemas = ancre.get("schemas")
    intention = ancre.get("intention")
    ancien = ancre.get("empreinteInventaire")
    cible = ancre.get("empreinteCible")
    if not schemas_valides(schemas) or not isinstance(ancien, str) or not EMPREINTE.fullmatch(ancien) or not isinstance(cible, str) or not EMPREINTE.fullmatch(cible):
        raise ValueError("ancre invalide")
    if "intention" in ancre:
        if not schemas_valides(intention) or any(n not in intention or int(intention[n]) < int(v) for n, v in schemas.items()):
            raise ValueError("intention invalide")
    elif ancien != cible:
        raise ValueError("intention absente")
    return ancre


def recevoir(entree, sortie, dossier):
    """Écrit l'ancre validée dans un fichier neuf du répertoire temporaire du guest."""
    chemin = os.path.join(dossier, "vault-ancre-migrations.json")
    cree = False
    try:
        sortie.write("@VLA1 PRET\n")
        sortie.flush()
        ancre = decoder(entree.readline(MAX_TRAME + 1))
        fd = os.open(chemin, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        cree = True
        with os.fdopen(fd, "w", encoding="utf-8") as fichier:
            json.dump(ancre, fichier, separators=(",", ":"))
            fichier.flush()
            os.fsync(fichier.fileno())
        sortie.write("@VLA1 OK\n")
        sortie.flush()
        return True
    except (OSError, ValueError, TypeError, TimeoutError):
        if cree:
            try:
                os.unlink(chemin)
            except OSError:
                pass
        sortie.write("@VLA1 REFUS\n")
        sortie.flush()
        return False


if __name__ == "__main__":
    try:
        print(json.dumps(decoder(sys.stdin.buffer.readline(MAX_TRAME + 1)), separators=(",", ":")))
    except (ValueError, TypeError):
        print("[migration] REFUS ancre invalide", file=sys.stderr, flush=True)
        sys.exit(3)
