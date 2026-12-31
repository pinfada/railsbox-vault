# Pont serie du guest : seule voie entre l'hote et Rails, faute de reseau emule
# sous v86.
#
# PROVENANCE. Le principe de trame et le decoupage base64 acquitte sont repris
# de RailsBox Live (MIT), fichier tools/build-v86-image/base/rib/serial-bridge.py
# au commit a36baf0bcbdec65ca3749ba1fb6d7b94e4abd594. Ce fichier n'en est pas une
# copie : il en reimplemente un sous-ensemble strict, sans synchronisation
# d'horloge, sans injection d'environnement et sans redemarrage a chaud, aucun
# de ces trois besoins n'existant pour l'invariant de reference. Le prefixe de
# trame est donc VOLONTAIREMENT different (@VLT1 et non @RIB1) : les deux
# protocoles ne sont pas interchangeables et ne doivent pas etre confondus.
#
# PROTOCOLE (une trame par ligne, ASCII).
#
#   Hote -> guest
#     @VLT1 REQ <id> <base64 du descripteur JSON>
#         descripteur : {"method": str, "path": str,
#                        "headers": [[nom, valeur], ...], "bodyLength": int}
#     @VLT1 BOD <id> <base64 d'une tranche du corps>   -> acquittee par ACK
#     @VLT1 FIN <id>
#     @VLT1 CTL <id> <base64 du JSON {"op": str, ...}>   canal de CONTROLE (#349)
#
#   Guest -> hote
#     @VLT1 ACK <id>                  tranche recue et ecrite
#     @VLT1 RSB <id> <octets bruts>   debut de reponse, taille AVANT base64
#     @VLT1 DAT <id> <base64>         tranche de reponse, longueur multiple de 4
#     @VLT1 END <id>                  fin de reponse
#     @VLT1 ERR <id> <code> <libelle> echec, jamais un succes silencieux
#     @VLT1 LOG <texte>               journal du pont
#
# Toute ligne qui ne commence pas par @VLT1 est un journal applicatif relaye
# tel quel : l'hote l'affiche et ne tente pas de la decoder.
import base64
import http.client
import json
import os
import signal
import subprocess
import sys
import threading
import time

MAGIC = "@VLT1"
# Multiple de 4 : chaque tranche base64 est decodable isolement, donc l'hote
# peut ecrire au fur et a mesure sans reconstituer une chaine monolithique.
CHUNK = 8000
HTTP_HOST = "127.0.0.1"
HTTP_PORT = int(os.environ.get("PORT", "3000"))
HTTP_TIMEOUT = 120
LOG_FILES = ["/var/log/puma.log", "/var/log/bridge-err.log"]
LOG_POLL_SECONDS = 1.0

# Un seul ecrivain sur le port serie. Sans ce verrou, une ligne de journal
# s'intercale au milieu d'une trame DAT et corrompt la reponse.
write_lock = threading.Lock()
inflight = {}


def emit(line):
    with write_lock:
        sys.stdout.write(line + "\n")
        sys.stdout.flush()


def emit_error(req_id, code, libelle):
    emit("%s ERR %s %d %s" % (MAGIC, req_id, code, libelle))


def emit_response(req_id, raw_bytes):
    payload = base64.b64encode(raw_bytes).decode("ascii")
    emit("%s RSB %s %d" % (MAGIC, req_id, len(raw_bytes)))
    for start in range(0, len(payload), CHUNK):
        emit("%s DAT %s %s" % (MAGIC, req_id, payload[start:start + CHUNK]))
    emit("%s END %s" % (MAGIC, req_id))


def handle_request(req_id, descriptor, body):
    try:
        headers = {nom: valeur for nom, valeur in descriptor.get("headers", [])}
        conn = http.client.HTTPConnection(HTTP_HOST, HTTP_PORT, timeout=HTTP_TIMEOUT)
        # body=None pour un corps vide : evite un Content-Length: 0 parasite sur
        # les GET, que certains middlewares Rack traitent differemment.
        conn.request(descriptor["method"], descriptor["path"],
                     body=body if body else None, headers=headers)
        response = conn.getresponse()
        response_body = response.read()
        conn.close()
    except ConnectionRefusedError:
        emit_error(req_id, 7, "application-injoignable")
        return
    except TimeoutError:
        emit_error(req_id, 28, "delai-depasse")
        return
    except Exception as erreur:  # noqa: BLE001 - le libelle part sur le fil
        emit_error(req_id, 56, "echec-" + type(erreur).__name__)
        return

    entete = ["HTTP/1.1 %d %s" % (response.status, response.reason or "")]
    for nom, valeur in response.getheaders():
        if nom.lower() in ("transfer-encoding", "connection"):
            continue
        entete.append(nom + ": " + valeur)
    brut = ("\r\n".join(entete) + "\r\n\r\n").encode("utf-8", "replace") + response_body
    emit_response(req_id, brut)


def start_request(line):
    try:
        _, _, req_id, encode = line.split(" ", 3)
        descriptor = json.loads(base64.b64decode(encode))
    except Exception as erreur:  # noqa: BLE001
        emit("%s LOG descripteur illisible: %s" % (MAGIC, type(erreur).__name__))
        return
    # BARRIERE (#349, ADR 0058) : tant que le guest restaure d'un instantane
    # distribue n'a pas ete reensemence, aucune requete n'atteint Rails. La
    # requete est enregistree pour que ses tranches soient acquittees, puis
    # refusee a sa cloture : l'hote n'attend jamais un ACK qui ne vient pas.
    inflight[req_id] = {"descriptor": descriptor, "body": bytearray(), "broken": False,
                        "retenue": controle.requetes_retenues()}


def append_body(line):
    try:
        _, _, req_id, encode = line.split(" ", 3)
    except ValueError:
        return
    entree = inflight.get(req_id)
    if entree is None:
        return
    try:
        entree["body"].extend(base64.b64decode(encode))
    except Exception:  # noqa: BLE001
        entree["broken"] = True
    # Acquittement APRES ecriture : l'hote n'envoie la tranche suivante qu'ici,
    # ce qui borne les octets en vol a une seule tranche et evite le debordement
    # du tampon d'entree du tty.
    emit("%s ACK %s" % (MAGIC, req_id))


def finish_request(line):
    try:
        req_id = line.split(" ", 2)[2].strip()
    except IndexError:
        return
    entree = inflight.pop(req_id, None)
    if entree is None:
        return
    if entree.get("retenue"):
        emit_error(req_id, 75, "requete-avant-reensemencement")
        return
    attendu = entree["descriptor"].get("bodyLength", 0)
    if entree["broken"] or len(entree["body"]) != attendu:
        emit_error(req_id, 56, "corps-incomplet-%d-sur-%d" % (len(entree["body"]), attendu))
        return
    threading.Thread(target=handle_request,
                     args=(req_id, entree["descriptor"], bytes(entree["body"])),
                     daemon=True).start()


def follow_logs():
    positions = {}
    while True:
        for chemin in LOG_FILES:
            try:
                with open(chemin, "r", errors="replace") as fichier:
                    depart = positions.get(chemin, 0)
                    if os.path.getsize(chemin) < depart:
                        depart = 0  # journal tronque : on repart du debut
                    fichier.seek(depart)
                    for ligne in fichier:
                        ligne = ligne.rstrip("\n").replace("\x00", "").strip()
                        if ligne and not ligne.startswith("@VLP2 "):
                            emit(ligne)
                    positions[chemin] = fichier.tell()
            except OSError:
                pass
        time.sleep(LOG_POLL_SECONDS)


def arreter_puma_public():
    if os.path.exists(controle.ATTENTE_PARAMETRES):
        return
    with open("/run/vault-puma.pid") as fichier:
        pid = int(fichier.read())
    if pid <= 1:
        raise ValueError("pid invalide")
    # L'arrêt attendu du Puma public n'est pas un échec du nouveau démarrage.
    with open("/run/vault-redemarre-puma", "x"):
        pass
    os.kill(pid, signal.SIGTERM)
    echeance = time.monotonic() + 10
    while os.path.exists("/proc/%d" % pid):
        if time.monotonic() >= echeance:
            raise TimeoutError("Puma encore actif")
        time.sleep(0.02)


def delai_parametres(_signum, _frame):
    raise TimeoutError("canal expiré")


def echanger_parametres(entree):
    # La lecture et les écritures privées gardent le terminal à eux seuls. Le fil de
    # journaux ne peut intercaler aucun octet. Les requêtes restent retenues en reprise.
    with write_lock:
        sortie = sys.stdout.buffer
        try:
            controle.commencer_parametres()
            subprocess.run(
                ["stty", "-F", "/dev/ttyS0", "raw", "-echo", "-echonl", "-iexten", "cs8", "-parenb"],
                check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
            )
            signal.signal(signal.SIGALRM, delai_parametres)
            signal.setitimer(signal.ITIMER_REAL, 150)
            valeurs = parametres.recevoir("/app/var", entree, sortie, stockage)
            try:
                arreter_puma_public()
            except (OSError, ValueError):
                # Les valeurs sont déjà durables. Un boot à froid pourra les relire.
                parametres.emettre(sortie, b"REPLI")
                return
            env = {**os.environ, **valeurs, "VAULT_PARAMETRES_PRIVES": "1"}
            # En reprise le pont hérite de la clé publique de fabrication. Le crochet
            # précédent a déjà synchronisé la clé privée sur le volume de ce coffre.
            with open(controle.FICHIER_SECRET) as fichier:
                env["SECRET_KEY_BASE"] = fichier.read().strip()
            with open("/var/log/puma.log", "ab") as journal:
                subprocess.Popen(["sh", "/opt/vault/lancer-application.sh"],
                                 env=env, stdout=journal, stderr=subprocess.DEVNULL)
            parametres.emettre(sortie, b"OK")
        except Exception:  # Les erreurs de lecture et de processus peuvent contenir des valeurs.
            parametres.emettre(sortie, b"REFUS")
        finally:
            signal.setitimer(signal.ITIMER_REAL, 0)


def main():
    threading.Thread(target=follow_logs, daemon=True).start()
    emit("%s LOG pont serie pret" % MAGIC)
    entree = sys.stdin.buffer
    if os.environ.get("VAULT_RELEVE_FUSEAUX") == "1":
        instant = time.monotonic_ns() // 1000
        try:
            with open("/run/vault-releve-pont", "w") as fichier:
                fichier.write("%d %d\n" % (instant, os.getpid()))
        except OSError:
            pass
    for brut in entree:
        if brut == b"@VLP2 INIT\n":
            echanger_parametres(entree)
            continue
        line = brut.decode("utf-8", "replace").strip()
        if line.startswith(MAGIC + " REQ "):
            start_request(line)
        elif line.startswith(MAGIC + " BOD "):
            append_body(line)
        elif line.startswith(MAGIC + " FIN "):
            finish_request(line)
        elif line.startswith(MAGIC + " CTL "):
            # Un fil par commande : le crochet Ruby peut prendre une seconde, et le
            # pont doit continuer de lire la ligne pendant ce temps.
            threading.Thread(target=traiter_controle, args=(line,), daemon=True).start()


def traiter_controle(line):
    try:
        _, _, req_id, encode = line.split(" ", 3)
    except ValueError:
        emit("%s LOG controle illisible" % MAGIC)
        return
    statut, corps = controle.executer(encode)
    raison = "OK" if statut == 200 else "Refus"
    entete = "HTTP/1.1 %d %s\r\nContent-Type: application/json\r\n\r\n" % (statut, raison)
    emit_response(req_id, entete.encode("ascii") + corps)


if __name__ == "__main__":
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    import controle_du_coffre as controle  # noqa: E402
    import canal_parametres as parametres  # noqa: E402
    import stockage_parametres as stockage  # noqa: E402

    main()
