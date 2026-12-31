#!/usr/bin/env python3
"""TEMPORAIRE (#212) : disques fabriqués AVANT et APRÈS le correctif, mêmes couches. Retiré ensuite.

Échoue si autre chose que les dates visées change : droits, propriétaires, liens, tailles, attributs
étendus, contenu, `mtime`, numéros d'inodes ou réglages du système de fichiers.
"""

import hashlib
import os
import re
import subprocess
import sys
import tempfile

FIGEE = 1767225600
AJOUTS = {".dockerenv", "dev", "etc", "etc/hostname", "etc/hosts", "etc/mtab", "etc/resolv.conf"}
VARIABLES = ("UUID", "Directory Hash Seed", "Filesystem created", "Last write time", "Last checked", "Checksum:")


def empreinte(chemin):
    somme = hashlib.sha256()
    with open(chemin, "rb") as flux:
        for morceau in iter(lambda: flux.read(1 << 20), b""):
            somme.update(morceau)
    return somme.hexdigest()


def images(dossier):
    return {
        re.sub(r"-[0-9a-f]{8}\.", ".", nom): os.path.join(dossier, nom)
        for nom in sorted(os.listdir(dossier))
        if nom.endswith(".ext4") and not nom.startswith("rails-new")
    }


def reglages(image):
    sortie = subprocess.run(["dumpe2fs", "-h", image], capture_output=True, text=True, check=True).stdout
    return sortie.splitlines()


def arbre(image):
    with tempfile.TemporaryDirectory() as point:
        subprocess.run(["mount", "-o", "loop,ro,noload", image, point], check=True)
        try:
            chemins = [point]
            for dossier, sous, fichiers in os.walk(point):
                chemins += [os.path.join(dossier, nom) for nom in sous + fichiers]
            resultat = {}
            for chemin in chemins:
                s = os.lstat(chemin)
                if os.path.islink(chemin):
                    contenu = "->" + os.readlink(chemin)
                elif os.path.isfile(chemin):
                    contenu = empreinte(chemin)
                elif os.path.isdir(chemin):
                    contenu = sorted(os.listdir(chemin))
                else:
                    contenu = s.st_rdev
                attributs = sorted((n, os.getxattr(chemin, n, follow_symlinks=False))
                                   for n in os.listxattr(chemin, follow_symlinks=False))
                naissance = subprocess.run(["stat", "-c", "%W", "--", chemin],
                                           capture_output=True, text=True, check=True).stdout
                resultat[os.path.relpath(chemin, point)] = {
                    "stable": {"inode": s.st_ino, "droits": oct(s.st_mode), "uid": s.st_uid,
                               "gid": s.st_gid, "liens": s.st_nlink, "taille": s.st_size,
                               "attributs": attributs, "contenu": contenu},
                    "mtime": int(s.st_mtime),
                    "dates": (int(s.st_atime), int(s.st_ctime), int(naissance)),
                }
            return resultat
        finally:
            subprocess.run(["umount", point], check=True)


def principal():
    avant, apres = images(sys.argv[1]), images(sys.argv[2])
    if set(avant) != set(apres) or len(avant) < 5:
        print(f"::error::images inattendues : {sorted(avant)} / {sorted(apres)}")
        return 1
    echecs = 0
    for nom in sorted(avant):
        graine = "-graine." in nom
        x, y = arbre(avant[nom]), arbre(apres[nom])
        inattendus = [f"entrée propre à un côté : {c}" for c in sorted(set(x) ^ set(y))]
        dates_de_modification = []
        for chemin in sorted(set(x) & set(y)):
            for champ, valeur in x[chemin]["stable"].items():
                if valeur != y[chemin]["stable"][champ]:
                    inattendus.append(f"{champ} : {chemin}")
            if x[chemin]["mtime"] != y[chemin]["mtime"]:
                dates_de_modification.append(chemin)
        permis = {".", "lost+found"} | (AJOUTS if nom == "reference-rootfs.ext4" else set())
        inattendus += [f"mtime : {c}" for c in dates_de_modification if c not in permis]
        figes = sum(1 for e in y.values() if e["dates"] == (FIGEE,) * 3)
        if figes != (0 if graine else len(y)):
            inattendus.append(f"{figes} entrées sur {len(y)} portent la date figée")
        g, d = reglages(avant[nom]), reglages(apres[nom])
        inattendus += [f"réglage : {i.strip()} / {j.strip()}" for i, j in zip(g, d)
                       if i != j and not i.startswith(VARIABLES)]
        if len(g) != len(d):
            inattendus.append("nombre de réglages différent")
        if fichiers_ordinaires(x) == 0:
            inattendus.append("aucun fichier ordinaire comparé")
        print(f"{nom} : {len(y)} entrées, {fichiers_ordinaires(y)} fichiers ; "
              f"mtime changés : {dates_de_modification} ; dates figées : {figes}")
        for ligne in d:
            if ligne.startswith(("Filesystem UUID", "Directory Hash Seed", "Filesystem created")):
                print(f"    après : {ligne}")
        if graine:
            if any(l.startswith("Filesystem created") and "Jan  1 00:00:00 2026" in l for l in d):
                inattendus.append("la graine porte la date figée au superbloc")
        for ligne in inattendus[:20]:
            print(f"    ::error::{ligne}")
        echecs += len(inattendus)
    print(f"==> {echecs} écart inattendu")
    return 1 if echecs else 0


def fichiers_ordinaires(entrees):
    """Nombre de fichiers ordinaires comparés par leur contenu."""
    return sum(1 for e in entrees.values() if e["stable"]["droits"].startswith("0o100"))


if __name__ == "__main__":
    sys.exit(principal())
