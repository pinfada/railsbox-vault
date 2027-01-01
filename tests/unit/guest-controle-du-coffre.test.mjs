import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { creerAssembleurReponses, decouperReponseHttp } from "../../src/vm/serial-protocol.mjs";

// LE CANAL DE CONTRÔLE du guest et la BARRIÈRE du pont (#349, ADR 0058), joués par le VRAI Python
// de l'hôte sur les VRAIS fichiers du guest. Les gestes noyau (ioctl, horloge) ne se jouent pas
// ici — ils exigent un guest —, mais la conduite qui les entoure oui : le refus d'une opération
// inconnue, le refus sans exception, et la barrière qui refuse une requête sans laisser l'hôte
// attendre un acquittement.

const GUEST = fileURLToPath(new URL("../../tools/build-reference-image/guest/", import.meta.url));

function python() {
  for (const candidat of ["python3", "python"]) {
    const essai = spawnSync(candidat, ["-c", "import sys; print(sys.version_info[0])"], {
      encoding: "utf8",
    });
    if (essai.status === 0 && essai.stdout.trim() === "3") return candidat;
  }
  return null;
}

const PYTHON = python();

function jouer(script) {
  const sortie = spawnSync(PYTHON, ["-I", "-B", "-c", script, GUEST], { encoding: "utf8" });
  assert.equal(sortie.status, 0, sortie.stderr);
  return JSON.parse(sortie.stdout.trim().split("\n").pop());
}

const PREAMBULE = String.raw`
import base64, io, json, sys
sys.path.insert(0, sys.argv[1])
import controle_du_coffre as c
def b64(o): return base64.b64encode(json.dumps(o).encode()).decode()
`;

test(
  "une opération inconnue, une charge illisible ou un échec rendent 500, jamais une exception",
  { skip: PYTHON === null },
  () => {
    const rendu = jouer(`${PREAMBULE}
def casse(_): raise RuntimeError("non")
r = [c.executer(b64({"op": "inconnue"}))[0],
     c.executer("pas du base64 !")[0],
     c.executer(b64({"op": "casse"}), {"casse": casse}),
     c.executer(b64(["op"]))[0]]
print(json.dumps([r[0], r[1], r[2][0], json.loads(r[2][1])["message"], r[3]]))
`);
    assert.deepEqual(rendu, [500, 500, 500, "non", 500]);
  },
);

test(
  "l'entropie hors bornes et une horloge mal formée sont refusées avant tout ioctl",
  { skip: PYTHON === null },
  () => {
    const rendu = jouer(`${PREAMBULE}
court = base64.b64encode(b"x" * 8).decode()
print(json.dumps([c.executer(b64({"op": "entropie", "octets": court}))[0],
                  c.executer(b64({"op": "horloge", "epochMs": "demain"}))[0],
                  c.executer(b64({"op": "horloge", "epochMs": -1}))[0]]))
`);
    assert.deepEqual(rendu, [500, 500, 500]);
  },
);

test(
  "la barrière se pose à la capture et ne tombe que par « liberer »",
  { skip: PYTHON === null },
  () => {
    const rendu = jouer(`${PREAMBULE}
c.effacer_le_secret = lambda: False
c._purger_memoire_pour_capture = lambda: 0
import os
os.sync = lambda: None
etats = [c.requetes_retenues()]
c.executer(b64({"op": "preparer-capture"}))
etats.append(c.requetes_retenues())
c.executer(b64({"op": "liberer"}))
etats.append(c.requetes_retenues())
print(json.dumps(etats))
`);
    assert.deepEqual(rendu, [false, true, false]);
  },
);

test(
  "le pont refuse une requête retenue à sa clôture, après avoir acquitté ses tranches",
  { skip: PYTHON === null },
  () => {
    const rendu = jouer(`${PREAMBULE}
import runpy
pont = runpy.run_path(sys.argv[1] + "/serial-bridge.py", run_name="pont")
emises = []
pont["emit"].__globals__["emit"] = emises.append
pont["emit"].__globals__["controle"] = c
c._poser_barriere(True)
desc = b64({"method": "POST", "path": "/", "headers": [], "bodyLength": 2})
pont["start_request"]("@VLT1 REQ r1 " + desc)
pont["append_body"]("@VLT1 BOD r1 " + base64.b64encode(b"ok").decode())
pont["finish_request"]("@VLT1 FIN r1")
print(json.dumps(emises))
`);
    assert.equal(rendu.length, 2);
    assert.match(rendu[0], /^@VLT1 ACK r1$/);
    assert.match(rendu[1], /^@VLT1 ERR r1 75 requete-avant-reensemencement$/);
  },
);

test(
  "la reprise refuse les paramètres avant le réensemencement et après la levée de la barrière",
  {
    skip: PYTHON === null,
  },
  () => {
    const rendu = jouer(`${PREAMBULE}
from types import SimpleNamespace
def commencer():
    try:
        c.commencer_parametres()
        return True
    except ValueError:
        return False

avant = commencer()
c._poser_barriere(True)
pendant = commencer()
c.effacer_le_secret = lambda: True
c.subprocess.run = lambda *a, **kw: SimpleNamespace(stdout="a" * 128)
c.appeler_ruby = lambda op, secret: {"skb": c.condensat(secret)}
c.ctl_secret({})
c.ctl_liberer({})
apres = commencer()
c._poser_barriere(True)
sous_barriere = commencer()
double = commencer()
print(json.dumps([avant, pendant, apres, sous_barriere, double]))
`);
    assert.deepEqual(rendu, [false, false, false, true, false]);
  },
);

test(
  "la capture publique refuse un registre même sans échange en mémoire",
  {
    skip: PYTHON === null,
  },
  () => {
    const rendu = jouer(`${PREAMBULE}
import tempfile
from pathlib import Path
with tempfile.TemporaryDirectory() as dossier:
    c.FICHIER_PARAMETRES = str(Path(dossier) / ".vault-parametres.json")
    Path(c.FICHIER_PARAMETRES).write_text("{}")
    c.effacer_le_secret = lambda: True
    c._purger_memoire_pour_capture = lambda: 0
    c.os.sync = lambda: None
    print(json.dumps(c.executer(b64({"op": "preparer-capture"}))[0]))
`);
    assert.equal(rendu, 500);
  },
);

test(
  "la purge garde 48 Mio, touche chaque page et libère tous ses blocs",
  { skip: PYTHON === null },
  () => {
    const rendu = jouer(String.raw`${PREAMBULE}
import weakref
from unittest.mock import patch
resultats = []
for disponible in [0, 47 * 1024, 48 * 1024, 49 * 1024 - 1, 50 * 1024 + 1023, 512 * 1024]:
    evenements, refs, touches = [], [], []
    class Bloc:
        def __init__(self, taille):
            assert taille == 1024 * 1024
            refs.append(weakref.ref(self))
        def __len__(self): return 1024 * 1024
        def __setitem__(self, off, valeur): touches.append([off, valeur])
    class Cache(io.StringIO):
        def close(self):
            evenements.append(self.getvalue())
            super().close()
    def ouvrir(chemin, mode="r"):
        if chemin == "/proc/sys/vm/drop_caches":
            assert mode == "w"
            return Cache()
        assert chemin == "/proc/meminfo"
        assert evenements == ["3\n"]
        return io.StringIO("MemTotal: 524288 kB\nMemAvailable: %d kB\n" % disponible)
    def collecter():
        assert all(ref() is None for ref in refs)
        evenements.append("collecte")
    with patch.object(c, "open", ouvrir, create=True), patch.object(c, "bytearray", Bloc, create=True), patch.object(c.gc, "collect", collecter):
        mib = c._purger_memoire_pour_capture()
    assert touches == [[off, 0] for _ in range(mib) for off in range(0, 1024 * 1024, 4096)]
    assert evenements == ["3\n", "collecte"]
    resultats.append([mib, len(refs)])
print(json.dumps(resultats))
`);
    assert.deepEqual(rendu, [
      [0, 0],
      [0, 0],
      [0, 0],
      [0, 0],
      [2, 2],
      [464, 464],
    ]);
  },
);

test("la purge tolère les accès à /proc refusés ou absents", { skip: PYTHON === null }, () => {
  const rendu = jouer(String.raw`${PREAMBULE}
from unittest.mock import patch
resultats = []
for meminfo in [None, "MemTotal: 524288 kB\n", "MemAvailable: 50176 kB\n"]:
    def ouvrir(chemin, mode="r"):
        if chemin == "/proc/sys/vm/drop_caches" or meminfo is None:
            raise OSError("indisponible")
        return io.StringIO(meminfo)
    with patch.object(c, "open", ouvrir, create=True), patch.object(c.gc, "collect") as collecte:
        resultats.append(c._purger_memoire_pour_capture())
        collecte.assert_called_once_with()
print(json.dumps(resultats))
`);
  assert.deepEqual(rendu, [0, 0, 1]);
});

test(
  "une MemoryError libère les blocs et rend seulement les Mio purgés",
  { skip: PYTHON === null },
  () => {
    const rendu = jouer(String.raw`${PREAMBULE}
import weakref
from unittest.mock import patch
resultats = []
for limite in [0, 2]:
    refs = []
    def allouer(taille):
        if len(refs) == limite: raise MemoryError()
        class Bloc(bytearray): pass
        bloc = Bloc(taille)
        refs.append(weakref.ref(bloc))
        return bloc
    def collecter(): assert all(ref() is None for ref in refs)
    with patch.object(c, "open", lambda *a: io.StringIO("MemAvailable: 65536 kB\n"), create=True), patch.object(c, "bytearray", allouer, create=True), patch.object(c.gc, "collect", collecter):
        resultats.append(c._purger_memoire_pour_capture())
print(json.dumps(resultats))
`);
    assert.deepEqual(rendu, [0, 2]);
  },
);

test(
  "la capture purge après effacement et sync, en conservant son contrat",
  { skip: PYTHON === null },
  () => {
    const rendu = jouer(String.raw`${PREAMBULE}
from unittest.mock import patch
resultats = []
for efface in [False, True]:
    evenements = []
    def effacer():
        assert c.requetes_retenues()
        evenements.append("secret")
        return efface
    def purger():
        evenements.append("purge")
        return 17
    with patch.object(c.os.path, "exists", return_value=False), patch.object(c.os.path, "lexists", return_value=False), patch.object(c, "effacer_le_secret", effacer), patch.object(c.os, "sync", lambda: evenements.append("sync")), patch.object(c, "_purger_memoire_pour_capture", purger):
        statut, corps = c.executer(b64({"op": "preparer-capture"}))
    assert statut == 200
    assert evenements == ["secret", "sync", "purge"]
    resultats.append(json.loads(corps))
print(json.dumps(resultats))
`);
    assert.deepEqual(
      rendu,
      [false, true].map((efface) => ({
        retenues: true,
        secretEfface: efface,
        memoirePurgeeMio: 17,
      })),
    );
  },
);

test(
  "le contrôle lit un identifiant stable, sans divulguer le contenu ni suivre les liens",
  { skip: PYTHON === null },
  () => {
    const rendu = jouer(`${PREAMBULE}
import tempfile, pathlib, os
with tempfile.TemporaryDirectory() as dossier:
    racine = pathlib.Path(dossier)
    boite = racine / "boite"
    boite.mkdir()
    c.DOSSIER_COURRIELS = str(boite)
    def appel(op, **args):
        statut, corps = c.executer(b64(dict(op="courriels-" + op, **args)))
        return [statut, json.loads(corps)]
    def identifiant(n): return f"{n:020d}-" + ("a" * 32)
    ancien, nouveau, lien = (identifiant(n) for n in (1, 2, 3))
    (boite / (ancien + ".json")).write_text('{"texte":"témoin privé"}')
    liste = appel("lister")
    (boite / (nouveau + ".json")).write_text('{"texte":"autre dépôt"}')
    (racine / "cible").write_text('{"texte":"secret hors boîte"}')
    (boite / (lien + ".json")).symlink_to(racine / "cible")
    dur = identifiant(4)
    (racine / "autre-cible").write_text('{"texte":"autre secret hors boîte"}')
    os.link(racine / "autre-cible", boite / (dur + ".json"))
    lecture = appel("lire", id=ancien)
    refus = [appel("lire", id=x) for x in ("../cible", "/etc/passwd", lien, dur)]
    (boite / (ancien + ".json")).unlink()
    disparu = appel("lire", id=ancien)
    (boite / ".depot").write_text("provisoire")
    (boite / "obstacle").mkdir()
    bloque = appel("vider")
    (boite / "obstacle").rmdir()
    vide = appel("vider")
    print(json.dumps([liste, lecture, refus, disparu, bloque, vide,
                      list(boite.iterdir()) == [], (racine / "cible").is_file()]))
`);
    assert.deepEqual(rendu, [
      [200, { ids: ["00000000000000000001-" + "a".repeat(32)] }],
      [200, { message: { texte: "témoin privé" } }],
      [
        [400, { erreur: "identifiant-invalide" }],
        [400, { erreur: "identifiant-invalide" }],
        [200, { message: null }],
        [200, { message: null }],
      ],
      [200, { message: null }],
      [409, { erreur: "boite-indisponible" }],
      [200, { vide: true }],
      true,
      true,
    ]);
  },
);

test(
  "une réponse CTL transporte exactement les 64 Kio du message",
  { skip: PYTHON === null },
  () => {
    const resultat = jouer(`${PREAMBULE}
import pathlib, runpy, tempfile
pont = runpy.run_path(sys.argv[1] + "/serial-bridge.py", run_name="pont")
lignes = []
pont["traiter_controle"].__globals__.update(emit=lignes.append, controle=c)
with tempfile.TemporaryDirectory() as dossier:
    c.DOSSIER_COURRIELS = dossier
    id = "0"*20 + "-" + "a"*32
    fichier = pathlib.Path(dossier) / (id + ".json")
    message = b'{"texte":"' + b'x'*(65536-12) + b'"}'
    def lire(contenu):
        fichier.write_bytes(contenu)
        lignes.clear()
        pont["traiter_controle"]("@VLT1 CTL essai " + b64({"op":"courriels-lire", "id":id}))
        return list(lignes)
    print(json.dumps([lire(message), lire(message+b' ')]))
`);
    const message = '{"texte":"' + "x".repeat(65536 - 12) + '"}';
    for (const [lignes, statut, corps] of [
      [resultat[0], 200, '{"message":' + message + "}"],
      [resultat[1], 422, '{"erreur": "message-hors-bornes"}'],
    ]) {
      const reponses = creerAssembleurReponses();
      const evenements = lignes.map((ligne) => reponses.traiterLigne(ligne)).filter(Boolean);
      assert.equal(evenements.length, 1);
      const reponse = decouperReponseHttp(evenements[0].octets);
      assert.equal(reponse.statut, statut);
      assert.equal(new TextDecoder().decode(reponse.corps), corps);
    }
  },
);

test(
  "le contrôle refuse une racine symbolique et tait le contenu mal formé",
  { skip: PYTHON === null },
  () => {
    const rendu = jouer(`${PREAMBULE}
import pathlib, tempfile
with tempfile.TemporaryDirectory() as dossier:
    racine = pathlib.Path(dossier)
    boite = racine / "boite"
    boite.mkdir()
    faux = racine / "lien"
    faux.symlink_to(boite, target_is_directory=True)
    id = "0"*20 + "-" + "b"*32
    fichier = boite / (id + ".json")
    fichier.write_text('{"texte":"extrait confidentiel"')
    c.DOSSIER_COURRIELS = str(faux)
    bloque = c.executer(b64({"op":"courriels-vider"}))
    c.DOSSIER_COURRIELS = str(boite)
    illisible = c.executer(b64({"op":"courriels-lire", "id":id}))
    print(json.dumps([bloque[0], illisible[0], json.loads(illisible[1]), fichier.is_file()]))
`);
    assert.deepEqual(rendu, [409, 422, { erreur: "message-illisible" }, true]);
  },
);
