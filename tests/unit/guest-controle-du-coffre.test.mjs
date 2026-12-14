import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { fileURLToPath } from "node:url";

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
    c.os.sync = lambda: None
    print(json.dumps(c.executer(b64({"op": "preparer-capture"}))[0]))
`);
    assert.equal(rendu, 500);
  },
);
