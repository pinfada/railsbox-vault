#!/usr/bin/env python3
"""TEMPORAIRE (#212, constat) : dit OÙ deux dossiers d'artefacts diffèrent. Retiré après le relevé."""

import collections
import hashlib
import os
import re
import subprocess
import sys
import tempfile

BLOC = 4096
ATTRIBUTS = ("inode", "mode", "uid", "gid", "liens", "taille", "mtime", "ctime", "atime", "crtime")


def lancer(*commande):
    return subprocess.run(commande, capture_output=True, text=True, errors="replace").stdout


def empreinte(chemin):
    somme = hashlib.sha256()
    with open(chemin, "rb") as flux:
        for morceau in iter(lambda: flux.read(1 << 20), b""):
            somme.update(morceau)
    return somme.hexdigest()


def inventaire(dossier, filtre):
    return {
        re.sub(r"-[0-9a-f]{8}\.", ".", nom): os.path.join(dossier, nom)
        for nom in sorted(os.listdir(dossier))
        if os.path.isfile(os.path.join(dossier, nom)) and nom.startswith(filtre)
    }


def blocs_differents(a, b):
    ecarts, octets, rang = [], 0, 0
    with open(a, "rb") as fa, open(b, "rb") as fb:
        while True:
            x, y = fa.read(BLOC), fb.read(BLOC)
            if not x and not y:
                return ecarts, octets
            if x != y:
                ecarts.append(rang)
                octets += sum(1 for i, j in zip(x, y) if i != j) + abs(len(x) - len(y))
            rang += 1


def zones(image):
    """Numéro de bloc -> nature, d'après la description complète du système de fichiers."""
    natures = {}

    def marquer(motif, nature, texte):
        for trouve in re.finditer(motif, texte):
            debut = int(trouve.group(1))
            fin = int(trouve.group(2) or debut)
            for bloc in range(debut, fin + 1):
                natures[bloc] = nature

    texte = lancer("dumpe2fs", image)
    marquer(r"superblock at (\d+)()", "superbloc", texte)
    marquer(r"Group descriptors at (\d+)(?:-(\d+))?", "descripteurs de groupe", texte)
    marquer(r"Reserved GDT blocks at (\d+)(?:-(\d+))?", "GDT réservés", texte)
    marquer(r"Block bitmap at (\d+)()", "bitmap de blocs", texte)
    marquer(r"Inode bitmap at (\d+)()", "bitmap d'inodes", texte)
    marquer(r"Inode table at (\d+)(?:-(\d+))?", "table d'inodes", texte)
    for bloc in re.findall(r"\d+", lancer("debugfs", "-R", "blocks <8>", image)):
        natures[int(bloc)] = "journal"
    natures[0] = "superbloc"
    return natures


def proprietaires(image, blocs):
    """Les chemins à qui appartiennent des blocs de données."""
    if not blocs:
        return []
    sortie = lancer("debugfs", "-R", "icheck " + " ".join(map(str, blocs)), image)
    inodes = sorted({m for m in re.findall(r"^\d+\s+(\d+)\s*$", sortie, re.M)}, key=int)
    if not inodes:
        return ["(blocs sans inode)"]
    noms = lancer("debugfs", "-R", "ncheck " + " ".join(inodes), image)
    return [ligne.split(None, 1)[1] for ligne in noms.splitlines()[1:] if "\t" in ligne]


def arbre(point):
    chemins = [point]
    for dossier, sous, fichiers in os.walk(point):
        chemins += [os.path.join(dossier, n) for n in sous + fichiers]
    naissances = {}
    for debut in range(0, len(chemins), 500):
        lot = chemins[debut : debut + 500]
        for chemin, ligne in zip(lot, lancer("stat", "-c", "%.9W", "--", *lot).splitlines()):
            naissances[chemin] = ligne
    resultat = {}
    for chemin in sorted(chemins):
        s = os.lstat(chemin)
        if os.path.islink(chemin):
            contenu = "->" + os.readlink(chemin)
        elif os.path.isfile(chemin):
            contenu = empreinte(chemin)
        elif os.path.isdir(chemin):
            contenu = ",".join(e.name for e in os.scandir(chemin))
        else:
            contenu = str(s.st_rdev)
        resultat[os.path.relpath(chemin, point)] = (
            (s.st_ino, oct(s.st_mode), s.st_uid, s.st_gid, s.st_nlink, s.st_size, s.st_mtime_ns,
             s.st_ctime_ns, s.st_atime_ns, naissances.get(chemin)),
            contenu,
        )
    return resultat


def comparer_les_arbres(a, b):
    with tempfile.TemporaryDirectory() as base:
        points = []
        for rang, image in enumerate((a, b)):
            point = os.path.join(base, str(rang))
            os.mkdir(point)
            subprocess.run(["mount", "-o", "loop,ro,noload", image, point], check=True)
            points.append(point)
        try:
            x, y = arbre(points[0]), arbre(points[1])
        finally:
            for point in points:
                subprocess.run(["umount", point], check=True)
    print(f"    entrées : {len(x)} / {len(y)}, propres à l'une : {sorted(set(x) ^ set(y))[:10]}")
    ecarts = collections.defaultdict(list)
    for chemin in sorted(set(x) & set(y)):
        for nom, i, j in zip(ATTRIBUTS, x[chemin][0], y[chemin][0]):
            if i != j:
                ecarts[nom].append(chemin)
        if x[chemin][1] != y[chemin][1]:
            ecarts["contenu ou ordre des entrées"].append(chemin)
    for nom, chemins in ecarts.items():
        detail = chemins if len(chemins) <= 40 else chemins[:25] + ["…"]
        print(f"    {nom} : {len(chemins)} entrées diffèrent : {detail}")
    if not ecarts:
        print("    arbres identiques (contenus, inodes, droits et dates)")


def detailler_ext4(a, b):
    x, y = lancer("dumpe2fs", "-h", a).splitlines(), lancer("dumpe2fs", "-h", b).splitlines()
    for gauche, droite in zip(x, y):
        if gauche != droite:
            print(f"    superbloc : {gauche.strip()}  |  {droite.split(':', 1)[1].strip()}")
    ecarts, octets = blocs_differents(a, b)
    natures = zones(a)
    par_nature = collections.Counter(natures.get(bloc, "données ou répertoires") for bloc in ecarts)
    print(f"    {octets} octets différents dans {len(ecarts)} blocs : {dict(par_nature)}")
    donnees = [bloc for bloc in ecarts if bloc not in natures]
    if donnees:
        print(f"    fichiers touchés (300 premiers blocs) : {proprietaires(a, donnees[:300])[:60]}")
    comparer_les_arbres(a, b)


def principal():
    a, b = sys.argv[1], sys.argv[2]
    filtre = sys.argv[3] if len(sys.argv) > 3 else ""
    x, y = inventaire(a, filtre), inventaire(b, filtre)
    differents = 0
    for nom in sorted(set(x) | set(y)):
        if nom not in x or nom not in y:
            print(f"PRÉSENT D'UN SEUL CÔTÉ {nom}")
            differents += 1
            continue
        i, j = empreinte(x[nom]), empreinte(y[nom])
        if i == j:
            print(f"identique {nom} {i[:8]}")
            continue
        differents += 1
        print(f"DIFFÈRE   {nom} {i[:8]} / {j[:8]} ({os.path.getsize(x[nom])} / {os.path.getsize(y[nom])} o)")
        if nom.endswith(".ext4"):
            detailler_ext4(x[nom], y[nom])
        elif nom.endswith(".json"):
            with open(x[nom]) as fa, open(y[nom]) as fb:
                for gauche, droite in zip(fa, fb):
                    if gauche != droite:
                        print(f"    {gauche.strip()}  |  {droite.strip()}")
        sys.stdout.flush()
    print(f"==> {differents} artefacts différents")
    return 1 if differents else 0


if __name__ == "__main__":
    sys.exit(principal())
