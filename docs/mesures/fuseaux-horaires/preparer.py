"""Prépare uniquement la copie jetable de GitHub Actions."""

from pathlib import Path
import shutil

GUEST = Path("tools/build-reference-image/guest")


def remplacer(chemin, avant, apres):
    texte = chemin.read_text()
    if texte.count(avant) != 1:
        raise ValueError(f"{chemin} : point de greffe absent ou répété")
    chemin.write_text(texte.replace(avant, apres, 1))


shutil.copyfile(Path(__file__).with_name("observer.rb"), GUEST / "mesure-fuseaux.rb")
copie = "COPY tools/build-reference-image/guest/start-app.sh /opt/vault/start-app.sh"
remplacer(
    GUEST.with_suffix(".Dockerfile"), copie,
    copie + "\nCOPY tools/build-reference-image/guest/mesure-fuseaux.rb /opt/vault/mesure-fuseaux.rb",
)
exec_app = 'exec bundle exec puma config.ru -b "tcp://127.0.0.1:${PORT}"'
remplacer(GUEST / "start-app.sh", exec_app, """if grep -qw mesure_fuseaux_sans_cache=1 /proc/cmdline; then
  export DISABLE_BOOTSNAP=1
fi
export RUBYOPT="$RUBYOPT -r/opt/vault/mesure-fuseaux.rb"
""" + exec_app)
