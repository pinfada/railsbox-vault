// Le chargement d'un Worker de banc est CONSTATÉ, et un chargement manqué est rejoué sans silence
// (#243). Le Worker est ici un faux, piloté par l'épreuve : aucun navigateur.

import assert from "node:assert/strict";
import test from "node:test";

import {
  SONDE_DE_CHARGEMENT,
  TENTATIVES_DE_CHARGEMENT,
  chargerLeWorker,
} from "../../public/vm/chargement-du-worker.mjs";

/** Un faux Worker : `comportement(worker, message)` décide de ce qu'il répond à chaque message. */
function fauxWorker(comportement) {
  const worker = new EventTarget();
  worker.termine = false;
  worker.recus = [];
  worker.terminate = () => {
    worker.termine = true;
  };
  worker.postMessage = (message) => {
    worker.recus.push(message);
    queueMicrotask(() => comportement(worker, message));
  };
  return worker;
}

function repondre(worker, message) {
  const evenement = new Event("message");
  evenement.data = { id: message.id, ok: true, report: {} };
  worker.dispatchEvent(evenement);
}

function echouerSansMessage(worker) {
  worker.dispatchEvent(new Event("error"));
}

/** Une fabrique qui rend, à chaque appel, le Worker suivant de la liste. */
function fabrique(comportements) {
  const crees = [];
  const creer = () => {
    const worker = fauxWorker(comportements[crees.length]);
    crees.push(worker);
    return worker;
  };
  return { creer, crees };
}

test("un Worker qui répond à la sonde est rendu à la première tentative", async () => {
  const { creer, crees } = fabrique([repondre]);
  const charge = await chargerLeWorker({ creer, nom: "runtime" });

  assert.equal(charge.worker, crees[0]);
  assert.equal(charge.tentatives, 1);
  assert.deepEqual(charge.echecs, []);
  assert.deepEqual(crees[0].recus, [{ id: SONDE_DE_CHARGEMENT, type: "controler" }]);
  assert.equal(crees[0].termine, false);
});

test("un chargement manqué SANS message est rejoué, et le rejeu est consigné", async () => {
  const { creer, crees } = fabrique([echouerSansMessage, repondre]);
  const charge = await chargerLeWorker({ creer, nom: "runtime" });

  assert.equal(charge.worker, crees[1]);
  assert.equal(charge.tentatives, 2);
  assert.equal(charge.echecs.length, 1);
  assert.match(charge.echecs[0], /Worker runtime : erreur du Worker sans message/);
  assert.equal(crees[0].termine, true, "le Worker manqué est arrêté avant le suivant");
  assert.equal(crees[1].termine, false);
});

test("après le nombre borné de tentatives, l'échec nomme le chargement et son dernier motif", async () => {
  const { creer, crees } = fabrique(
    Array.from({ length: TENTATIVES_DE_CHARGEMENT + 1 }, () => echouerSansMessage),
  );
  await assert.rejects(
    chargerLeWorker({ creer, nom: "runtime" }),
    /Chargement du Worker runtime manqué 3 fois de suite .*Dernier motif : .*sans message/,
  );
  assert.equal(crees.length, TENTATIVES_DE_CHARGEMENT, "pas une tentative de plus");
  assert.ok(crees.every((worker) => worker.termine));
});

test("une erreur qui porte un message n'est PAS rejouée : elle est déterministe", async () => {
  const exception = (worker) => {
    const evenement = new Event("error");
    evenement.message = "Uncaught SyntaxError: Unexpected token";
    evenement.filename = "http://127.0.0.1:4176/vm/runtime-worker.mjs";
    evenement.lineno = 12;
    worker.dispatchEvent(evenement);
  };
  const { creer, crees } = fabrique([exception, repondre]);
  await assert.rejects(
    chargerLeWorker({ creer, nom: "runtime" }),
    /Erreur du Worker runtime : Uncaught SyntaxError: Unexpected token \(.*runtime-worker\.mjs:12\)/,
  );
  assert.equal(crees.length, 1);
  assert.equal(crees[0].termine, true);
});

test("un message étranger à la sonde ne vaut pas preuve de chargement", async () => {
  const bavardPuisPret = (worker, message) => {
    const etranger = new Event("message");
    etranger.data = { id: 7, ok: true };
    worker.dispatchEvent(etranger);
    repondre(worker, message);
  };
  const { creer } = fabrique([bavardPuisPret]);
  const charge = await chargerLeWorker({ creer, nom: "runtime" });
  assert.equal(charge.tentatives, 1);
});

test("après le chargement, le module n'écoute plus le Worker", async () => {
  const { creer, crees } = fabrique([repondre]);
  await chargerLeWorker({ creer, nom: "runtime" });
  // Un `error` ultérieur appartient au banc : il ne doit ni lever ni relancer un chargement.
  crees[0].dispatchEvent(new Event("error"));
  assert.equal(crees.length, 1);
});
