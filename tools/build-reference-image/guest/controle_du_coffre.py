# Canal de CONTROLE du guest : les crochets d'un instantane distribue (#349, ADR 0058).
#
# Le pont serie (`serial-bridge.py`) route ici les trames `@VLT1 CTL <id> <base64 JSON>`.
# Elles n'arrivent que par ttyS0, que seul l'hote (le Worker de confiance) ecrit : ni
# Rails ni la page ne peuvent les emettre, puisque toute requete HTTP voyage encodee
# dans une trame REQ que l'hote construit.
#
# Un instantane distribue est le MEME pour tous les coffres. Apres sa restauration,
# tous partagent l'etat du generateur du noyau, celui d'OpenSSL et de Ruby dans Puma,
# l'horloge de la fabrication, et le `secret_key_base` tire a la fabrication. Les
# operations ci-dessous, jouees par l'hote AVANT de lever la barriere, rendent chaque
# coffre unique :
#
#   horloge   l'heure de l'hote (CLOCK_REALTIME) ;
#   entropie  512 bits de `crypto.getRandomValues` credites (RNDADDENTROPY), puis
#             RNDRESEEDCRNG : le CRNG du noyau repart d'un etat que l'hote seul connait ;
#   secret    un `secret_key_base` NEUF, tire DANS le guest par `secret-du-coffre.sh`
#             apres le reensemencement, puis le crochet Ruby de Puma (SIGWINCH) : Rails
#             reprend la cle, ses caches derives, Random et OpenSSL sont reensemences,
#             les connexions PostgreSQL sont rouvertes ;
#   liberer   la barriere tombe : les requetes atteignent Rails.
#
# Cote fabrication seulement : `preparer-capture` pose la barriere, efface le secret
# de fabrication du disque et synchronise. La barriere est donc DANS l'instantane : un
# guest restaure refuse toute requete tant que l'hote n'a pas joue les crochets.
#
# `sonde` releve l'alea et des condensats de cles, pour les epreuves d'unicite. Rien
# de secret ne sort : un condensat tronque, jamais une cle.
import base64
import gc
import hashlib
import json
import os
import signal
import struct
import subprocess
import threading
import time

RNDADDENTROPY = 0x40085203
RNDRESEEDCRNG = 0x5207
ENTROPIE_MIN_OCTETS = 32
ENTROPIE_MAX_OCTETS = 512
FICHIER_SECRET = "/app/var/.vault-secret-key-base"
SCRIPT_SECRET = "/opt/vault/secret-du-coffre.sh"
COMMANDE_RUBY = "/run/vault-ruby-commande"
REPONSE_RUBY = "/run/vault-ruby-reponse-"
DELAI_RUBY_S = 60

_verrou = threading.Lock()
_retenues = False
_reensemence = False
_parametres_commences = False
ATTENTE_PARAMETRES = "/run/vault-attend-parametres"
FICHIER_PARAMETRES = "/app/var/.vault-parametres.json"


def commencer_parametres():
    """Autorise le boot à froid prévu ou la reprise retenue et réensemencée."""
    global _parametres_commences
    with _verrou:
        if _parametres_commences or not (
            os.path.exists(ATTENTE_PARAMETRES) or (_retenues and _reensemence)
        ):
            raise ValueError("paramètres interdits")
        _parametres_commences = True


def requetes_retenues():
    with _verrou:
        return _retenues


def _poser_barriere(valeur):
    global _retenues
    with _verrou:
        _retenues = valeur


def condensat(valeur):
    return hashlib.sha256(valeur.encode("utf-8")).hexdigest()[:16]


def ctl_horloge(args):
    epoch_ms = args.get("epochMs")
    if not isinstance(epoch_ms, int) or epoch_ms <= 0:
        raise ValueError("epochMs entier positif exige")
    avant = time.time()
    time.clock_settime(time.CLOCK_REALTIME, epoch_ms / 1000.0)
    return {"guestAvant": avant, "guestApres": time.time()}


def ctl_entropie(args):
    octets = base64.b64decode(args.get("octets", ""), validate=True)
    if not ENTROPIE_MIN_OCTETS <= len(octets) <= ENTROPIE_MAX_OCTETS:
        raise ValueError("entropie : %d octets hors bornes" % len(octets))
    import fcntl  # Linux seulement : importé au geste, pour que le module se lise ailleurs.

    with open("/dev/random", "wb") as dev:
        tampon = struct.pack("ii", len(octets) * 8, len(octets)) + octets
        fcntl.ioctl(dev.fileno(), RNDADDENTROPY, tampon)
        fcntl.ioctl(dev.fileno(), RNDRESEEDCRNG)
    return {"credites": len(octets) * 8, "urandom": os.urandom(16).hex()}


def effacer_le_secret():
    """Ecrase puis retire le fichier du secret : aucun coffre ne doit le relire."""
    try:
        taille = os.path.getsize(FICHIER_SECRET)
    except OSError:
        return False
    with open(FICHIER_SECRET, "r+b") as f:
        f.write(b"\0" * taille)
        f.flush()
        os.fsync(f.fileno())
    os.unlink(FICHIER_SECRET)
    return True


def pid_de_puma():
    for nom in os.listdir("/proc"):
        if not nom.isdigit():
            continue
        try:
            with open("/proc/%s/cmdline" % nom, "rb") as f:
                ligne = f.read().replace(b"\0", b" ").decode("ascii", "replace")
        except OSError:
            continue
        if ligne.startswith("puma "):
            return int(nom)
    return None


def appeler_ruby(op, secret=""):
    """Ecrit la commande, reveille Puma par SIGWINCH, attend la reponse close par FIN."""
    pid = pid_de_puma()
    if pid is None:
        raise RuntimeError("puma-introuvable")
    nonce = os.urandom(8).hex()
    reponse = REPONSE_RUBY + nonce
    provisoire = COMMANDE_RUBY + ".tmp"
    fd = os.open(provisoire, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w") as f:
        f.write("\n".join([op, nonce, secret]) + "\n")
    os.rename(provisoire, COMMANDE_RUBY)
    debut = time.time()
    os.kill(pid, signal.SIGWINCH)
    while time.time() - debut < DELAI_RUBY_S:
        if os.path.exists(reponse):
            with open(reponse) as f:
                texte = f.read()
            if texte.endswith("FIN\n"):
                os.unlink(reponse)
                valeurs = dict(l.split("=", 1) for l in texte.splitlines() if "=" in l)
                if "erreur" in valeurs:
                    raise RuntimeError("ruby : " + valeurs["erreur"])
                return valeurs
        time.sleep(0.02)
    raise RuntimeError("ruby-muet")


def ctl_secret(_args):
    global _reensemence
    effacer_le_secret()
    nouveau = subprocess.run(["sh", SCRIPT_SECRET, "/app/var"], capture_output=True,
                             text=True, check=True).stdout.strip()
    if len(nouveau) != 128:
        raise RuntimeError("secret mal forme")
    ruby = appeler_ruby("recle", nouveau)
    if ruby.get("skb") != condensat(nouveau):
        raise RuntimeError("rails n'a pas repris le secret")
    with _verrou:
        _reensemence = True
    return {"secret": condensat(nouveau), "ruby": ruby}


def ctl_sonde(_args):
    return {"urandom": os.urandom(16).hex(), "guestEpoch": time.time(),
            "ruby": appeler_ruby("sonde")}


def _purger_memoire_pour_capture():
    """Libère le cache puis remplace les anciennes pages libres par des zéros."""
    try:
        with open("/proc/sys/vm/drop_caches", "w") as fichier:
            fichier.write("3\n")
    except OSError:
        pass

    avail_kib = 0
    try:
        with open("/proc/meminfo") as fichier:
            for ligne in fichier:
                if ligne.startswith("MemAvailable:"):
                    avail_kib = int(ligne.split()[1])
                    break
    except OSError:
        pass
    # Réserve de 48 Mio pour le noyau, Puma et le pont pendant la capture.
    a_purger_mio = max(0, (avail_kib - 48 * 1024) // 1024)
    blocs = []
    bloc = None
    mib = 0
    try:
        for _ in range(a_purger_mio):
            bloc = bytearray(1024 * 1024)
            blocs.append(bloc)
            for off in range(0, len(bloc), 4096):
                bloc[off] = 0
            mib += 1
    except MemoryError:
        pass
    finally:
        bloc = None
        blocs.clear()
        gc.collect()
    return mib


def ctl_preparer_capture(_args):
    global _retenues, _reensemence
    with _verrou:
        if (_parametres_commences or os.path.lexists(FICHIER_PARAMETRES)
                or os.path.exists(ATTENTE_PARAMETRES)):
            raise ValueError("capture publique interdite")
        _retenues = True
        _reensemence = False
    efface = effacer_le_secret()
    os.sync()
    mib = _purger_memoire_pour_capture()
    return {"retenues": True, "secretEfface": efface, "memoirePurgeeMio": mib}


def ctl_liberer(_args):
    _poser_barriere(False)
    return {"retenues": False}


OPERATIONS = {
    "horloge": ctl_horloge,
    "entropie": ctl_entropie,
    "secret": ctl_secret,
    "sonde": ctl_sonde,
    "preparer-capture": ctl_preparer_capture,
    "liberer": ctl_liberer,
}


def executer(encode, operations=None):
    """Rend (statut, corps JSON). Jamais d'exception : un refus est une reponse 500."""
    table = OPERATIONS if operations is None else operations
    try:
        args = json.loads(base64.b64decode(encode, validate=True))
        if not isinstance(args, dict) or args.get("op") not in table:
            raise ValueError("operation inconnue")
        return 200, json.dumps(table[args["op"]](args)).encode("utf-8")
    except Exception as erreur:  # noqa: BLE001 - le motif part sur le fil
        motif = {"erreur": type(erreur).__name__, "message": str(erreur)[:200]}
        return 500, json.dumps(motif).encode("utf-8")
