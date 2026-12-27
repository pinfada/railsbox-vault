"""Canal privé de paramètres sur le terminal série du guest."""

import base64
import binascii
import json
import os
import re
import stat
import termios

PREFIXE = b"@VLP2 "
PERIPHERIQUE_DE_DONNEES = "/run/vault-peripherique-de-donnees"
MAX_LIGNE = 16384
TAILLE_TRANCHE = 1024


def exiger_volume_du_guest(dossier):
    """Exige le point /app/var monté sur le disque de DONNÉES de l'invité, sans prouver le backend hôte.

    Le disque de données est celui que `guest-init.sh` a désigné par son rôle (#165) : le noyau peut
    le nommer `sda` ou `sdb` selon l'ordre de détection, et un nom figé le confondrait avec le
    disque système.
    """
    if os.path.realpath(dossier) != "/app/var" or not os.path.ismount(dossier):
        raise ValueError("volume indisponible")
    try:
        with open(PERIPHERIQUE_DE_DONNEES, encoding="ascii") as fichier:
            chemin = fichier.read().strip()
    except (OSError, UnicodeError) as erreur:
        raise ValueError("volume indisponible") from erreur
    if re.fullmatch(r"/dev/sd[a-z]", chemin) is None:
        raise ValueError("volume indisponible")
    peripherique = os.stat(chemin)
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
        champs = set(entree)
        if mode == "fourni":
            # Le libellé est destiné au dialogue hôte.
            champs.discard("libelle")
        if champs != {"nom", "mode"}:
            raise ValueError("déclaration invalide")
    return declarations


def secret_genere_valide(valeur):
    return re.fullmatch(r"[0-9a-f]{64}", valeur) is not None


def exiger_terminal_brut(entree):
    entree_flags, sortie_flags, controle, local, _, _, controles = termios.tcgetattr(entree.fileno())
    transforme = (termios.BRKINT | termios.PARMRK | termios.ISTRIP | termios.INLCR
                  | termios.IGNCR | termios.ICRNL | termios.IXON | termios.IXOFF)
    if (entree_flags & transforme or sortie_flags & termios.OPOST
            or controle & termios.CSIZE != termios.CS8 or controle & termios.PARENB
            or local & (termios.ECHO | termios.ECHONL | termios.ICANON | termios.ISIG | termios.IEXTEN)
            or controles[termios.VMIN] != 1 or controles[termios.VTIME] != 0):
        raise ValueError("terminal non brut")


def emettre(sortie, corps):
    sortie.write(PREFIXE + corps + b"\n")
    sortie.flush()


def decoder_base64(encodage):
    brut = base64.b64decode(encodage, validate=True)
    if base64.b64encode(brut) != encodage:
        raise ValueError("trame invalide")
    return brut


def lire_document(entree, sortie, stockage):
    encodage = bytearray()
    while True:
        ligne = entree.readline(len(PREFIXE) + 1 + TAILLE_TRANCHE + 2)
        if ligne == PREFIXE + b"FIN\n" and not encodage:
            return None
        if not ligne.startswith(PREFIXE) or not ligne.endswith(b"\n"):
            raise ValueError("trame invalide")
        commande, tranche = ligne[len(PREFIXE):len(PREFIXE) + 1], ligne[len(PREFIXE) + 1:-1]
        if not 0 < len(tranche) <= TAILLE_TRANCHE:
            raise ValueError("trame invalide")
        encodage.extend(tranche)
        if len(encodage) > MAX_LIGNE:
            raise ValueError("trame invalide")
        if commande == b"=":
            doc = json.loads(decoder_base64(encodage), object_pairs_hook=stockage.sans_doublons)
            if doc is None:
                raise ValueError("trame invalide")
            return doc
        if commande != b"+" or len(tranche) != TAILLE_TRANCHE:
            raise ValueError("trame invalide")
        emettre(sortie, b"ACK")


def lire_ajouts(entree, sortie, manquants, stockage):
    par_nom = {declaration["nom"]: declaration["mode"] for declaration in manquants}
    valeurs = {}
    while True:
        document = lire_document(entree, sortie, stockage)
        if document is None:
            break
        if not isinstance(document, list) or len(document) != 2:
            raise ValueError("trame invalide")
        nom, valeur = document
        if nom not in par_nom or nom in valeurs:
            raise ValueError("trame invalide")
        valeur = decoder_base64(valeur.encode("ascii")).decode("utf-8")
        stockage.verifier({nom: valeur})
        if par_nom[nom] == "genere" and not secret_genere_valide(valeur):
            raise ValueError("trame invalide")
        valeurs[nom] = valeur
        emettre(sortie, b"ACK")
    if any(mode == "genere" and nom not in valeurs for nom, mode in par_nom.items()):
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


def recevoir(dossier, entree, sortie, stockage, verifier_volume=exiger_volume_du_guest,
             verifier_terminal=exiger_terminal_brut):
    """Rend les variables applicatives après fusion durable. Le pont acquitte après lancement."""
    verifier_terminal(entree)
    verifier_volume(dossier)
    emettre(sortie, b"PRET")
    declarations = valider_declarations(lire_document(entree, sortie, stockage), stockage)
    existants = valeurs_actives(declarations, stockage.charger(dossier))
    manquants = [declaration for declaration in declarations if declaration["nom"] not in existants]
    noms = [declaration["nom"] for declaration in manquants]
    emettre(sortie, b"NOMS " + base64.b64encode(json.dumps(noms, separators=(",", ":")).encode("ascii")))
    ajouts = lire_ajouts(entree, sortie, manquants, stockage)
    return valeurs_actives(declarations, stockage.completer(dossier, ajouts))
