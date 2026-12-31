import base64
import importlib.util
import io
import json
from pathlib import Path
import stat
import os
import pty
import re
import subprocess
import termios
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch

RACINE = Path(__file__).resolve().parents[2]


def module(nom, chemin):
    specification = importlib.util.spec_from_file_location(nom, RACINE / chemin)
    resultat = importlib.util.module_from_spec(specification)
    specification.loader.exec_module(resultat)
    return resultat


stockage = module("stockage_parametres", "tools/build-reference-image/guest/stockage-parametres.py")
canal = module("canal_parametres", "tools/build-reference-image/guest/canal-parametres.py")
DECLARATIONS = [
    {"nom": "CLE_LOCALE", "mode": "genere"},
    {"nom": "JETON", "mode": "fourni", "libelle": "Jeton du service"},
]


def document(valeur):
    encodage = base64.b64encode(json.dumps(valeur).encode("utf-8"))
    trames = []
    for debut in range(0, len(encodage), 1024):
        fin = debut + 1024
        marque = b"+" if fin < len(encodage) else b"="
        trames.append(b"@VLP2 " + marque + encodage[debut:fin] + b"\n")
    return b"".join(trames)


def entree(declarations, valeurs):
    ajoute = b"".join(document([nom, base64.b64encode(valeur.encode()).decode()])
                      for nom, valeur in valeurs.items())
    return io.BytesIO(document(declarations) + ajoute + b"@VLP2 FIN\n")


def recevoir(volume, declarations, valeurs, sortie, verifier_terminal=lambda _: None):
    return canal.recevoir(volume, entree(declarations, valeurs), sortie, stockage,
                          verifier_volume=lambda _: None, verifier_terminal=verifier_terminal)


class CanalParametres(unittest.TestCase):
    def test_debut_et_reouverture_ne_renvoient_aucune_valeur(self):
        with tempfile.TemporaryDirectory() as volume:
            valeurs = {"CLE_LOCALE": "a" * 64, "JETON": "secret-externe"}
            for ajouts, attendus in [(valeurs, list(valeurs)), ({}, [])]:
                sortie = io.BytesIO()
                self.assertEqual(recevoir(volume, DECLARATIONS, ajouts, sortie), valeurs)
                lignes = sortie.getvalue().splitlines()
                self.assertEqual(lignes[0], b"@VLP2 PRET")
                self.assertEqual(json.loads(base64.b64decode(lignes[1][11:])), attendus)
                self.assertNotIn(b"secret-externe", sortie.getvalue())
            self.assertEqual(stockage.charger(volume), valeurs)

    def test_une_valeur_externe_peut_rester_absente(self):
        with tempfile.TemporaryDirectory() as volume:
            valeurs = {"CLE_LOCALE": "a" * 64}
            self.assertEqual(recevoir(volume, DECLARATIONS, valeurs, io.BytesIO()), valeurs)

    def test_aucune_ecriture_en_cas_de_trame_finale_invalide(self):
        with tempfile.TemporaryDirectory() as volume:
            for valeurs in ({}, {"CLE_LOCALE": "court"}, {"CLE_LOCALE": "a" * 64, "AUTRE": "secret"}):
                sortie = io.BytesIO()
                with self.assertRaises(ValueError):
                    recevoir(volume, DECLARATIONS, valeurs, sortie)
                self.assertNotIn(b"secret", sortie.getvalue())
                self.assertEqual(stockage.charger(volume), {})

    def test_la_borne_logique_de_16_kio_est_verifiee_avant_decodage(self):
        tranche = b"@VLP2 +" + b"A" * 1024 + b"\n"
        entree_brute = io.BytesIO(tranche * 16 + b"@VLP2 =AAAA\n")
        with patch.object(canal, "decoder_base64") as decoder:
            with self.assertRaisesRegex(ValueError, "trame invalide"):
                canal.lire_document(entree_brute, io.BytesIO(), stockage)
            decoder.assert_not_called()

    def test_transition_fourni_genere_conserve_l_identite_ou_refuse_avant_annonce(self):
        fourni = [{"nom": "UPKEEP_PASSWORD", "mode": "fourni"}]
        genere = [{"nom": "UPKEEP_PASSWORD", "mode": "genere"}]
        for valeur in ("ancienne valeur", "e" * 64):
            with self.subTest(valeur=valeur), tempfile.TemporaryDirectory() as volume:
                valeurs = {"UPKEEP_PASSWORD": valeur}
                recevoir(volume, fourni, valeurs, io.BytesIO())
                sortie = io.BytesIO()
                if len(valeur) == 64:
                    self.assertEqual(recevoir(volume, genere, {}, sortie), valeurs)
                else:
                    with self.assertRaises(ValueError):
                        recevoir(volume, genere, {}, sortie)
                    self.assertEqual(sortie.getvalue(), b"@VLP2 PRET\n")
                self.assertEqual(stockage.charger(volume), valeurs)

    def test_verification_du_terminal_avant_pret_et_noms(self):
        maitre, esclave = pty.openpty()
        try:
            sortie = io.BytesIO()
            with tempfile.TemporaryDirectory() as volume:
                terminal = lambda _: canal.exiger_terminal_brut(SimpleNamespace(fileno=lambda: esclave))
                with self.assertRaises(ValueError):
                    recevoir(volume, DECLARATIONS, {}, sortie, terminal)
                self.assertEqual(sortie.getvalue(), b"")
                subprocess.run(["stty", "raw", "-echo", "-echonl", "-iexten", "cs8", "-parenb"],
                               stdin=esclave, check=True)
                valeurs = {"CLE_LOCALE": "b" * 64}
                self.assertEqual(recevoir(volume, DECLARATIONS, valeurs, sortie, terminal), valeurs)
                for reglages in (["echo"], ["icanon", "-echo"], ["min", "2"], ["time", "1"]):
                    with self.subTest(reglages=reglages):
                        subprocess.run(["stty", "raw", "-echo", "-echonl", "-iexten", "cs8",
                                        "-parenb", *reglages], stdin=esclave, check=True)
                        with self.assertRaises(ValueError):
                            terminal(None)
                # En mode canonique tcgetattr change aussi le type des caractères de
                # contrôle. On isole ICANON pour éprouver sa garde indépendamment de VMIN.
                subprocess.run(["stty", "raw", "-echo", "-echonl", "-iexten", "cs8", "-parenb"],
                               stdin=esclave, check=True)
                attributs = termios.tcgetattr(esclave)
                attributs[3] |= termios.ICANON
                with patch.object(canal.termios, "tcgetattr", return_value=attributs):
                    with self.assertRaises(ValueError):
                        terminal(None)
        finally:
            os.close(maitre)
            os.close(esclave)

    def test_le_pont_regle_le_terminal_avant_de_lire_et_acquitte_apres_fusion(self):
        pont = module("pont", "tools/build-reference-image/guest/serial-bridge.py")
        for echec in ("fusion", "arret", None):
            with self.subTest(echec=echec), tempfile.TemporaryDirectory() as volume:
                sortie = io.BytesIO()
                maitre, esclave = pty.openpty()
                try:
                    cle_publique, cle_du_coffre = "a" * 128, "f" * 128
                    fichier_cle = Path(volume, ".vault-secret-key-base")
                    fichier_cle.write_text(cle_du_coffre)
                    controle = SimpleNamespace(commencer_parametres=lambda: None, FICHIER_SECRET=fichier_cle)
                    vrai_run = subprocess.run
                    vrai_popen = subprocess.Popen
                    fils = []
                    ajouts = {"CLE_LOCALE": "b" * 64}
                    fusionner = stockage.completer

                    def fusion_observee(dossier, valeurs):
                        self.assertNotIn(b"@VLP2 OK", sortie.getvalue())
                        if echec == "fusion":
                            raise ValueError("écriture refusée")
                        return fusionner(dossier, valeurs)

                    def stty(args, **options):
                        self.assertEqual(args[:3], ["stty", "-F", "/dev/ttyS0"])
                        vrai_run(["stty", *args[3:]], stdin=esclave, **options)

                    def lancer(args, **options):
                        if args[0] == "stty":
                            return vrai_popen(args, **options)
                        fils.append(options)

                    def recevoir_sur_pty(_dossier, _entree, terminal_sortie, module_stockage):
                        return canal.recevoir(
                            volume, entree(DECLARATIONS, ajouts), terminal_sortie, module_stockage,
                            verifier_volume=lambda _: None,
                            verifier_terminal=lambda _: canal.exiger_terminal_brut(
                                SimpleNamespace(fileno=lambda: esclave)),
                        )

                    def arreter():
                        self.assertEqual(stockage.charger(volume), ajouts)
                        if echec == "arret":
                            raise TimeoutError(ajouts["CLE_LOCALE"])

                    def ouvrir(chemin, mode="r"):
                        if chemin == "/var/log/puma.log" and mode == "ab":
                            return io.BytesIO()
                        self.assertEqual(chemin, fichier_cle)
                        return fichier_cle.open(mode)

                    parametres = SimpleNamespace(recevoir=recevoir_sur_pty, emettre=canal.emettre)
                    with patch.multiple(pont, create=True, controle=controle, stockage=stockage,
                                        parametres=parametres, open=ouvrir), \
                         patch.dict(os.environ, {"SECRET_KEY_BASE": cle_publique,
                                                 "VAULT_PARAMETRES_PRIVES": "0"}), \
                         patch.object(pont.sys, "stdout", SimpleNamespace(buffer=sortie)), \
                         patch.object(pont.subprocess, "run", side_effect=stty), \
                         patch.object(pont.subprocess, "Popen", side_effect=lancer), \
                         patch.object(pont, "arreter_puma_public", side_effect=arreter), \
                         patch.object(stockage, "completer", side_effect=fusion_observee):
                        pont.echanger_parametres(None)
                    self.assertEqual(stockage.charger(volume), {} if echec == "fusion" else ajouts)
                    attendu = {"fusion": b"REFUS", "arret": b"REPLI", None: b"OK"}
                    self.assertTrue(sortie.getvalue().endswith(b"@VLP2 " + attendu[echec] + b"\n"))
                    self.assertEqual([f["env"]["CLE_LOCALE"] for f in fils], [] if echec else list(ajouts.values()))
                    self.assertNotIn(ajouts["CLE_LOCALE"].encode(), sortie.getvalue())
                    for fils_lance in fils:
                        cle_puma = fils_lance["env"]["SECRET_KEY_BASE"]
                        self.assertEqual(cle_puma, cle_du_coffre)
                        self.assertNotEqual(cle_puma, cle_publique)
                        self.assertEqual(fils_lance["env"]["VAULT_PARAMETRES_PRIVES"], "1")
                        self.assertEqual(fils_lance["stderr"], subprocess.DEVNULL)
                finally:
                    os.close(maitre)
                    os.close(esclave)

    def test_capture_interdite_des_que_l_echange_commence(self):
        controle = module("controle", "tools/build-reference-image/guest/controle_du_coffre.py")
        with tempfile.TemporaryDirectory() as volume:
            base = Path(volume)
            controle.FICHIER_PARAMETRES = base / ".vault-parametres.json"
            controle.ATTENTE_PARAMETRES = base / "attente-parametres"
            with patch.object(controle, "effacer_le_secret", return_value=True), \
                 patch.object(controle, "_purger_memoire_pour_capture", return_value=0), \
                 patch.object(controle.os, "sync"):
                controle.ctl_preparer_capture({})
                controle._reensemence = True
                controle.commencer_parametres()
                self.assertFalse(controle.FICHIER_PARAMETRES.exists())
                with self.assertRaisesRegex(ValueError, "capture publique interdite"):
                    controle.ctl_preparer_capture({})
                controle.ctl_liberer({})
                with self.assertRaisesRegex(ValueError, "capture publique interdite"):
                    controle.ctl_preparer_capture({})

    def test_le_journal_du_pont_ne_relaie_aucune_trame_de_parametres(self):
        pont = module("pont", "tools/build-reference-image/guest/serial-bridge.py")
        with tempfile.TemporaryDirectory() as volume:
            journal = Path(volume, "puma.log")
            journal.write_bytes(b"\x00 @VLP2 =VEVNT0lO\n[schema] migration aucune schema=1\n")
            with patch.object(pont, "LOG_FILES", [journal]), \
                 patch.object(pont, "emit") as emettre, \
                 patch.object(pont.time, "sleep", side_effect=StopIteration):
                with self.assertRaises(StopIteration):
                    pont.follow_logs()
            emettre.assert_called_once_with("[schema] migration aucune schema=1")

    def test_rails_et_la_migration_ne_journalisent_pas_les_sorties_privees(self):
        dossiers = "tools/build-reference-image/guest"
        valeur = "TEMOIN_PRIVE"
        impression = 'printf "%s\\n" "$CERTIFICAT_TRANSPORT"\nprintf "%s\\n" "$CERTIFICAT_TRANSPORT" >&2\n'
        with tempfile.TemporaryDirectory() as volume:
            base = Path(volume)
            for nom in ("app/db", "app/var", "bin", "journaux", "run"):
                (base / nom).mkdir(parents=True)
            cmdline = base / "cmdline"
            cmdline.write_text("vault.schema=1 vault.migrer=1")
            (base / "app/db/.vault-schema").write_text("2\n")
            (base / "app/var/.vault-schema").write_text("1\n")
            (base / "start-app.sh").write_text(impression)
            bundle = base / "bin/bundle"
            bundle.write_text("#!/bin/sh\n" + impression)
            bundle.chmod(0o700)
            sync = base / "bin/sync"
            sync.write_text("#!/bin/sh\nexit 0\n")
            sync.chmod(0o700)

            for nom in ("lancer-application.sh", "schema-du-volume.sh"):
                texte = (RACINE / dossiers / nom).read_text()
                chemins = {
                    "/opt/vault/": base,
                    "/app": base / "app",
                    "/run/": base / "run",
                    "/var/log/": base / "journaux",
                }
                # Utilise les vrais scripts avec des chemins isolés du système hôte.
                motif = "|".join(map(re.escape, chemins))
                texte = re.sub(motif, lambda m: str(chemins[m[0]]) + ("/" if m[0].endswith("/") else ""), texte)
                (base / nom).write_text(texte)

            env = {**os.environ, "PATH": f"{base / 'bin'}:{os.environ['PATH']}",
                   "VAULT_CMDLINE": str(cmdline), "VAULT_PARAMETRES_PRIVES": "1",
                   "CERTIFICAT_TRANSPORT": valeur}
            processus = subprocess.run(["sh", base / "lancer-application.sh"], env=env,
                                       capture_output=True, text=True, check=True)
            self.assertIn("[schema] migration jouee", processus.stdout)
            self.assertNotIn(valeur, processus.stdout + processus.stderr)
            self.assertEqual(list((base / "journaux").iterdir()), [])

    def test_le_chemin_par_defaut_refuse_un_repertoire_non_monte(self):
        with tempfile.TemporaryDirectory() as volume:
            sortie = io.BytesIO()
            with self.assertRaises(ValueError):
                canal.recevoir(volume, entree(DECLARATIONS, {}), sortie, stockage,
                              verifier_terminal=lambda _: None)
            self.assertEqual(sortie.getvalue(), b"")
            self.assertEqual(list(Path(volume).iterdir()), [])

    def test_la_verification_exige_un_disque_bloc_identique_au_point_de_montage(self):
        bloc = SimpleNamespace(st_mode=stat.S_IFBLK, st_rdev=123)
        montage = SimpleNamespace(st_dev=123)
        with tempfile.TemporaryDirectory() as dossier:
            designe = Path(dossier) / "peripherique"
            designe.write_text("/dev/sdb\n", encoding="ascii")
            with patch.object(canal, "PERIPHERIQUE_DE_DONNEES", str(designe)), \
                 patch.object(canal.os.path, "realpath", return_value="/app/var"), \
                 patch.object(canal.os.path, "ismount", return_value=True):
                with patch.object(canal.os, "stat", side_effect=[bloc, montage]):
                    canal.exiger_volume_du_guest("/app/var")
                with patch.object(canal.os, "stat",
                                  side_effect=[bloc, SimpleNamespace(st_dev=124)]):
                    with self.assertRaises(ValueError):
                        canal.exiger_volume_du_guest("/app/var")

    def test_la_verification_suit_le_disque_designe_par_l_init_et_non_un_nom_fige(self):
        """#165 : le noyau peut nommer le disque de données `sda` ; l'init le désigne par son rôle."""
        bloc = SimpleNamespace(st_mode=stat.S_IFBLK, st_rdev=123)
        montage = SimpleNamespace(st_dev=123)
        with tempfile.TemporaryDirectory() as dossier:
            designe = Path(dossier) / "peripherique"
            designe.write_text("/dev/sda\n", encoding="ascii")
            with patch.object(canal, "PERIPHERIQUE_DE_DONNEES", str(designe)), \
                 patch.object(canal.os.path, "realpath", return_value="/app/var"), \
                 patch.object(canal.os.path, "ismount", return_value=True), \
                 patch.object(canal.os, "stat", side_effect=[bloc, montage]) as releve:
                canal.exiger_volume_du_guest("/app/var")
            self.assertEqual(releve.call_args_list[0].args, ("/dev/sda",))

    def test_la_verification_refuse_une_designation_absente_ou_malformee(self):
        with tempfile.TemporaryDirectory() as dossier:
            for contenu in (None, "", "/dev/sda1\n", "/tmp/disque\n", "/dev/sdb\n/dev/sda\n"):
                designe = Path(dossier) / "peripherique"
                if contenu is None:
                    designe.unlink(missing_ok=True)
                else:
                    designe.write_text(contenu, encoding="ascii")
                with patch.object(canal, "PERIPHERIQUE_DE_DONNEES", str(designe)), \
                     patch.object(canal.os.path, "realpath", return_value="/app/var"), \
                     patch.object(canal.os.path, "ismount", return_value=True), \
                     patch.object(canal.os, "stat") as releve:
                    with self.assertRaises(ValueError):
                        canal.exiger_volume_du_guest("/app/var")
                    releve.assert_not_called()


if __name__ == "__main__":
    unittest.main()
