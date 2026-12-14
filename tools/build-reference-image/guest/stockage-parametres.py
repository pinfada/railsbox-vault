"""Stockage des paramètres dans le système de fichiers de données déjà chiffré.

Ce module ne chiffre rien lui-même : seul l'appelant peut garantir que `dossier` est monté
sur le volume du coffre. Les valeurs ne doivent jamais être passées sur une ligne de commande.
"""

import json
import os
from pathlib import Path
import re
import secrets
import stat

MAX_OCTETS = 262144
NOM = re.compile(r"[A-Z][A-Z0-9_]{0,63}\Z")


def _charger_noms_reserves():
    dossier = Path(__file__).resolve().parent
    fichier = "noms-reserves-parametres.json"
    try:
        # L'assemblage du guest devra copier le JSON à côté de ce module.
        brut = (dossier / fichier).read_text(encoding="utf-8")
    except FileNotFoundError:
        brut = (dossier / "../../../src/vm" / fichier).read_text(encoding="utf-8")
    return json.loads(brut)


_RESERVES = _charger_noms_reserves()
INTERDITS = frozenset(_RESERVES["noms"])
PREFIXES = tuple(_RESERVES["prefixes"])
SUFFIXES = tuple(_RESERVES["suffixes"])


def verifier(valeurs):
    """Valide tout le contenu sans inclure de valeur dans les erreurs."""
    if not isinstance(valeurs, dict) or len(valeurs) > 128:
        raise ValueError("stockage invalide")
    for nom, valeur in valeurs.items():
        if (
            not isinstance(nom, str)
            or not NOM.fullmatch(nom)
            or nom in INTERDITS
            or nom.startswith(PREFIXES)
            or nom.endswith(SUFFIXES)
        ):
            raise ValueError("stockage invalide")
        try:
            if not isinstance(valeur, str) or not valeur or "\x00" in valeur or len(valeur.encode("utf-8")) > 4096:
                raise ValueError("stockage invalide")
        except UnicodeError as erreur:
            raise ValueError("stockage invalide") from erreur
    return valeurs


def sans_doublons(paires):
    objet = {}
    for nom, valeur in paires:
        if nom in objet:
            raise ValueError("stockage invalide")
        objet[nom] = valeur
    return objet


def charger(dossier):
    """Une absence initiale est distincte d'un fichier illisible ou corrompu."""
    chemin = os.path.join(dossier, ".vault-parametres.json")
    try:
        descripteur = os.open(chemin, os.O_RDONLY | os.O_NONBLOCK | os.O_NOFOLLOW)
    except FileNotFoundError:
        return {}
    try:
        if not stat.S_ISREG(os.fstat(descripteur).st_mode):
            raise ValueError("stockage invalide")
        with os.fdopen(descripteur, "rb") as fichier:
            descripteur = None
            brut = fichier.read(MAX_OCTETS + 1)
    finally:
        if descripteur is not None:
            os.close(descripteur)
    if len(brut) > MAX_OCTETS:
        raise ValueError("stockage invalide")
    try:
        return verifier(json.loads(brut.decode("utf-8"), object_pairs_hook=sans_doublons))
    except (ValueError, UnicodeError, RecursionError) as erreur:
        raise ValueError("stockage invalide") from erreur


def enregistrer(dossier, valeurs):
    """Remplace atomiquement le fichier puis synchronise fichier et répertoire."""
    verifier(valeurs)
    brut = json.dumps(valeurs, ensure_ascii=True, separators=(",", ":")).encode("ascii")
    if len(brut) > MAX_OCTETS:
        raise ValueError("stockage invalide")
    cible = os.path.join(dossier, ".vault-parametres.json")
    temporaire = os.path.join(dossier, ".vault-parametres-" + secrets.token_hex(16))
    descripteur = None
    try:
        descripteur = os.open(temporaire, os.O_WRONLY | os.O_CREAT | os.O_EXCL | getattr(os, "O_NOFOLLOW", 0), 0o600)
        with os.fdopen(descripteur, "wb") as fichier:
            descripteur = None
            fichier.write(brut)
            fichier.flush()
            os.fsync(fichier.fileno())
        os.replace(temporaire, cible)
        repertoire = os.open(dossier, os.O_RDONLY | getattr(os, "O_DIRECTORY", 0))
        try:
            os.fsync(repertoire)
        finally:
            os.close(repertoire)
    finally:
        if descripteur is not None:
            os.close(descripteur)
        try:
            os.unlink(temporaire)
        except FileNotFoundError:
            pass


def completer(dossier, ajouts):
    """Ajoute seulement des valeurs absentes, sous verrou ; ne régénère jamais un secret connu."""
    import fcntl  # Le guest est Linux ; aucune substitution de verrou sous un autre système.

    verifier(ajouts)
    chemin = os.path.join(dossier, ".vault-parametres.lock")
    verrou = os.open(chemin, os.O_RDWR | os.O_CREAT | getattr(os, "O_NOFOLLOW", 0), 0o600)
    try:
        if not stat.S_ISREG(os.fstat(verrou).st_mode):
            raise ValueError("stockage invalide")
        fcntl.flock(verrou, fcntl.LOCK_EX)
        existants = charger(dossier)
        if any(nom in existants for nom in ajouts):
            raise ValueError("paramètre déjà présent")
        valeurs = {**existants, **ajouts}
        if ajouts:
            enregistrer(dossier, valeurs)
        return valeurs
    finally:
        os.close(verrou)
