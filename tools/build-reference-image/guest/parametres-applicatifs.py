"""Prototype de paramètres applicatifs ; pas encore branché au guest ni au Worker."""

import base64
import binascii
import json
import os
import re
import secrets

NOM = re.compile(r"[A-Z][A-Z0-9_]{0,63}\Z")
INTERDITS = {
    "PATH", "HOME", "SHELL", "ENV", "BASH_ENV", "RUBYOPT", "RUBYLIB", "GEM_HOME",
    "GEM_PATH", "DATABASE_URL", "SECRET_KEY_BASE", "PORT", "PYTHONPATH", "PYTHONHOME",
}
PREFIXES_INTERDITS = ("VAULT_", "LD_", "DYLD_", "BUNDLE_", "PG", "RUBY_", "RAILS_", "GEM_", "PYTHON", "OPENSSL_")
MAX_MESSAGE = 16384


def nom_admis(nom):
    return (
        isinstance(nom, str)
        and NOM.fullmatch(nom) is not None
        and nom not in INTERDITS
        and not nom.startswith(PREFIXES_INTERDITS)
        and not nom.endswith("_DATABASE_URL")
    )


def sans_doublons(paires):
    resultat = {}
    for nom, valeur in paires:
        if nom in resultat:
            raise ValueError("clé répétée")
        resultat[nom] = valeur
    return resultat


def verifier(valeurs, autorises):
    if not isinstance(autorises, list) or len(autorises) > 32 or not all(nom_admis(nom) for nom in autorises) or len(set(autorises)) != len(autorises):
        raise ValueError("liste de paramètres invalide")
    if not isinstance(valeurs, dict) or set(valeurs) != set(autorises):
        raise ValueError("paramètres inattendus")
    try:
        if any(not isinstance(valeur, str) or "\x00" in valeur or len(valeur.encode("utf-8")) > 4096 for valeur in valeurs.values()):
            raise ValueError("valeur invalide")
    except UnicodeError as erreur:
        raise ValueError("valeur invalide") from erreur
    return valeurs


def decoder_trame(trame, autorises):
    """Décode une trame bornée ; aucune erreur ne contient une valeur reçue."""
    if not isinstance(trame, bytes) or len(trame) > MAX_MESSAGE or not trame.startswith(b"@VLC1 "):
        raise ValueError("trame invalide")
    try:
        brut = base64.b64decode(trame[6:].strip(), validate=True)
        valeurs = json.loads(brut.decode("utf-8"), object_pairs_hook=sans_doublons)
    except (binascii.Error, UnicodeError, json.JSONDecodeError, ValueError) as erreur:
        raise ValueError("trame invalide") from erreur
    return verifier(valeurs, autorises)


def charger(dossier, autorises):
    """Ne charge que les valeurs toujours déclarées par le paquet courant."""
    chemin = os.path.join(dossier, ".vault-parametres.json")
    with open(chemin, "rb") as fichier:
        brut = fichier.read(MAX_MESSAGE + 1)
    if len(brut) > MAX_MESSAGE:
        raise ValueError("paramètres trop volumineux")
    try:
        valeurs = json.loads(brut.decode("utf-8"), object_pairs_hook=sans_doublons)
    except (UnicodeError, json.JSONDecodeError, ValueError) as erreur:
        raise ValueError("paramètres invalides") from erreur
    return verifier(valeurs, autorises)


def enregistrer(dossier, valeurs):
    """Écrit atomiquement sur le disque de données déjà chiffré par le coffre."""
    cible = os.path.join(dossier, ".vault-parametres.json")
    provisoire = os.path.join(dossier, ".vault-parametres-" + secrets.token_hex(16))
    try:
        descripteur = os.open(provisoire, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        with os.fdopen(descripteur, "w", encoding="utf-8") as fichier:
            json.dump(valeurs, fichier, ensure_ascii=False, separators=(",", ":"))
            fichier.flush()
            os.fsync(fichier.fileno())
        os.replace(provisoire, cible)
        repertoire = os.open(dossier, os.O_RDONLY | getattr(os, "O_DIRECTORY", 0))
        try:
            os.fsync(repertoire)
        finally:
            os.close(repertoire)
    finally:
        if os.path.exists(provisoire):
            os.unlink(provisoire)


def recevoir(dossier, autorises, entree, sortie):
    """Reçoit une seule trame. L'appelant désactive l'écho et borne l'attente du port série."""
    try:
        chemin = os.path.join(dossier, ".vault-parametres.json")
        if os.path.exists(chemin):
            charger(dossier, autorises)
            sortie.write("@VLC1 EXISTANT\n")
            sortie.flush()
            return True
        # Refuse la déclaration avant d'annoncer une disponibilité au Worker.
        verifier({nom: "" for nom in autorises}, autorises)
        sortie.write("@VLC1 PRET\n")
        sortie.flush()
        trame = entree.readline(MAX_MESSAGE + 1)
        if not trame.endswith(b"\n"):
            raise ValueError("trame incomplète")
        valeurs = decoder_trame(trame, autorises)
        enregistrer(dossier, valeurs)
        sortie.write("@VLC1 OK\n")
        sortie.flush()
        return True
    except (OSError, TypeError, ValueError):
        sortie.write("@VLC1 REFUS\n")
        sortie.flush()
        return False


def environnement_application(dossier, autorises, environnement):
    """Compose l'environnement sans shell ; les variables réservées restent inchangées."""
    return {**environnement, **charger(dossier, autorises)}
