"""Greffe temporaire dans la copie de travail du job GitHub."""

from pathlib import Path
import shutil
import sys

SONDE = Path(__file__).resolve().parent
GUEST = Path("tools/build-reference-image/guest")


def remplacer(chemin, avant, apres):
    fichier = Path(chemin)
    texte = fichier.read_text()
    if texte.count(avant) != 1:
        raise ValueError(f"{chemin} : point de greffe introuvable ou répété")
    fichier.write_text(texte.replace(avant, apres, 1))


def preparer_image():
    shutil.copyfile(SONDE / "chargement.rb", GUEST / "mesure-chargement-rails.rb")
    copie = "COPY tools/build-reference-image/guest/start-app.sh /opt/vault/start-app.sh"
    remplacer(
        GUEST.with_suffix(".Dockerfile"), copie,
        copie + "\nCOPY tools/build-reference-image/guest/mesure-chargement-rails.rb "
        "/opt/vault/mesure-chargement-rails.rb",
    )
    lancement = '    echo "[init] lancement de l\'application"'
    remplacer(GUEST / "guest-init.sh", lancement, """    if grep -qw mesure_chargement_rails=1 /proc/cmdline; then
      export MESURE_CHARGEMENT_RAILS=1
      read -r instant reste < /proc/uptime
      printf 'lancement\\t%s\\n' "$instant" > /run/mesure-chargement-rails
    fi
""" + lancement)
    exec_app = 'exec bundle exec puma config.ru -b "tcp://127.0.0.1:${PORT}"'
    remplacer(GUEST / "start-app.sh", exec_app, """if [ "${MESURE_CHARGEMENT_RAILS:-0}" = 1 ]; then
  export RUBYOPT="-r/opt/vault/mesure-chargement-rails.rb $RUBYOPT"
fi
""" + exec_app)
    remplacer(GUEST / "serial-bridge.py", "import http.client", "import gzip\nimport http.client")
    remplacer(GUEST / "serial-bridge.py", "        response_body = response.read()",
              """        response_body = response.read()
        if MESURE and descriptor["path"] == "/vault/health":
            instant_sante = time.monotonic_ns() // 1000
        else:
            instant_sante = None""")
    retourner = "    emit_response(req_id, brut)"
    remplacer(GUEST / "serial-bridge.py", retourner, retourner + """
    if instant_sante is not None:
        emettre_mesure(instant_sante, response.status)


MESURE = os.environ.get("MESURE_CHARGEMENT_RAILS") == "1"
mesure_emise = threading.Event()


def emettre_mesure(instant, statut):
    if mesure_emise.is_set():
        return
    mesure_emise.set()
    with open("/run/mesure-chargement-rails", "rb") as fichier:
        releve = fichier.read()
    releve += ("sante\\t%d\\t%d\\n" % (instant, statut)).encode("ascii")
    code = base64.b64encode(gzip.compress(releve)).decode("ascii")
    for debut in range(0, len(code), 1000):
        emit("%s LOG [mesure-rails] %s" % (MAGIC, code[debut:debut + 1000]))
    emit("%s LOG [mesure-rails] fin" % MAGIC)
""")


def preparer_navigateur():
    ligne = "      if (guestLog.length < 200) guestLog.push(ligne);"
    remplacer("src/vm/boot-de-reference.mjs", ligne, ligne + """
      if (ligne.startsWith("[mesure-rails] ")) globalThis.console.info(ligne);
""")


if __name__ == "__main__":
    {"image": preparer_image, "navigateur": preparer_navigateur}[sys.argv[1]]()
