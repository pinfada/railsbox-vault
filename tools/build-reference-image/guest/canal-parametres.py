"""Prototype de canal de paramètres ; l'appelant doit désactiver l'écho du terminal.

Le dossier doit être le point de montage des données chiffrées du coffre. L'appelant doit aussi
lier `declarations` à celles du descripteur vérifié. Cette fonction ne prouve aucune de ces deux
préconditions et n'est pas encore appelée par le guest de production.
"""

import base64
import binascii
import json
import os
import re
import stat

PREFIXE = b"@VLP2 "
MAX_LIGNE = 16384


def exiger_volume_du_guest(dossier):
    """Exige le point /app/var monté sur le disque invité /dev/sdb, sans prouver le backend hôte."""
    if os.path.realpath(dossier) != "/app/var" or not os.path.ismount(dossier):
        raise ValueError("volume indisponible")
    peripherique = os.stat("/dev/sdb")
    if not stat.S_ISBLK(peripherique.st_mode) or os.stat(dossier).st_dev != peripherique.st_rdev:
        raise ValueError("volume indisponible")


def valider_declarations(declarations, stockage):
    if not isinstance(declarations, list) or not 1 <= len(declarations) <= 32:
        raise ValueError("déclaration invalide")
    noms = set()
    for entree in declarations:
        if not isinstance(entree, dict):
            raise ValueError("déclaration invalide")
        nom = entree.get("nom")
        mode = entree.get("mode")
        # La validation du stockage applique les mêmes réserves que la porte de l'hôte.
        stockage.verifier({nom: "x"})
        if nom in noms or mode not in ("genere", "fourni"):
            raise ValueError("déclaration invalide")
        noms.add(nom)
        if mode == "genere" and set(entree) != {"nom", "mode"}:
            raise ValueError("déclaration invalide")
        if mode == "fourni":
            libelle = entree.get("libelle")
            if set(entree) != {"nom", "mode", "libelle"} or not isinstance(libelle, str) or len(libelle.strip()) < 3 or len(libelle) > 120 or libelle == nom or any(ord(c) < 32 or ord(c) == 127 for c in libelle):
                raise ValueError("déclaration invalide")
    return declarations


def secret_genere_valide(valeur):
    return re.fullmatch(r"[0-9a-f]{64}", valeur) is not None


def lire_ajouts(entree, manquants, stockage):
    ligne = entree.readline(MAX_LIGNE + 1)
    if len(ligne) > MAX_LIGNE or not ligne.startswith(PREFIXE) or not ligne.endswith(b"\n"):
        raise ValueError("trame invalide")
    encodage = ligne[len(PREFIXE):-1]
    brut = base64.b64decode(encodage, validate=True)
    if base64.b64encode(brut) != encodage:
        raise ValueError("trame invalide")
    valeurs = json.loads(brut.decode("utf-8"), object_pairs_hook=stockage.sans_doublons)
    stockage.verifier(valeurs)
    noms = {declaration["nom"] for declaration in manquants}
    generes = {declaration["nom"] for declaration in manquants if declaration["mode"] == "genere"}
    if not set(valeurs).issubset(noms) or not generes.issubset(valeurs):
        raise ValueError("trame invalide")
    if any(not secret_genere_valide(valeurs[nom]) for nom in generes):
        raise ValueError("trame invalide")
    return valeurs


def valeurs_actives(declarations, valeurs):
    """Sélectionne les seules variables déclarées pour le processus applicatif."""
    actives = {}
    for declaration in declarations:
        nom = declaration["nom"]
        if nom in valeurs:
            valeur = valeurs[nom]
            if declaration["mode"] == "genere" and not secret_genere_valide(valeur):
                raise ValueError("stockage invalide")
            actives[nom] = valeur
    return actives


def recevoir(dossier, declarations, entree, sortie, stockage, verifier_volume=exiger_volume_du_guest):
    """Rend les variables à injecter, ou None en cas de refus. Le terminal ne reçoit aucun secret."""
    try:
        verifier_volume(dossier)
        valider_declarations(declarations, stockage)
        existants = valeurs_actives(declarations, stockage.charger(dossier))
        manquants = [declaration for declaration in declarations if declaration["nom"] not in existants]
        noms = [declaration["nom"] for declaration in manquants]
        sortie.write(PREFIXE + base64.b64encode(json.dumps(noms, separators=(",", ":")).encode("utf-8")) + b"\n")
        sortie.flush()
        ajouts = lire_ajouts(entree, manquants, stockage)
        valeurs = valeurs_actives(declarations, stockage.completer(dossier, ajouts))
        sortie.write(b"@VLP2 OK\n")
        sortie.flush()
        return valeurs
    except (OSError, ValueError, TypeError, KeyError, UnicodeError, binascii.Error, RecursionError):
        sortie.write(b"@VLP2 REFUS\n")
        sortie.flush()
        return None
