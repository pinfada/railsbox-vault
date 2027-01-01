import assert from "node:assert/strict";
import test from "node:test";

import { BlockJournal } from "../../src/vm/block-journal.mjs";
import { createFaultPlan } from "../../src/vm/fault-plan.mjs";
import { openMemoryVolume, SECTOR_SIZE } from "../../src/vm/memory-block-backend.mjs";
import { createSerialHttpClient } from "../../src/vm/serial-http-client.mjs";
import { base64Depuis } from "../../src/vm/serial-protocol.mjs";
import { createV86BufferAdapter } from "../../src/vm/v86-buffer-adapter.mjs";
import { jouerLesCrochets } from "../../src/vm/instantane-distribue/crochets.mjs";
import { MARQUE_DISTRIBUEE } from "../../src/vm/instantane-distribue/liaison.mjs";

// LA BARRIÈRE des requêtes et les CROCHETS après restauration (#349, ADR 0058, décision 3 ;
// constat d du banc C-K P3) : aucune requête n'atteint Rails avant que le coffre restauré ne soit
// devenu unique — horloge, entropie, secret neuf. Et la restauration d'une mémoire distribuée
// n'est admise par l'adaptateur que si le delta du disque a été appliqué À CE volume.

const encode = (texte) => base64Depuis(new TextEncoder().encode(texte));

/** Un client dont le guest répond aux trames CTL par la table donnée. */
function clientAvecGuest(reponses) {
  const emises = [];
  let client;
  client = createSerialHttpClient({
    send: (ligne) => {
      emises.push(ligne);
      const [, type, id, charge] = ligne.trim().split(" ");
      if (type !== "CTL") return;
      const { op } = JSON.parse(Buffer.from(charge, "base64").toString("utf8"));
      const [statut, corps] = reponses[op] ?? [500, { erreur: "op" }];
      const brut = `HTTP/1.1 ${statut} X\r\nContent-Type: application/json\r\n\r\n${JSON.stringify(corps)}`;
      queueMicrotask(() =>
        client.ingest(
          `@VLT1 RSB ${id} ${Buffer.byteLength(brut)}\n@VLT1 DAT ${id} ${encode(brut)}\n@VLT1 END ${id}\n`,
        ),
      );
    },
  });
  return { client, emises };
}

const BONNES = {
  horloge: [200, { guestAvant: 1, guestApres: 2 }],
  entropie: [200, { credites: 512, urandom: "ab".repeat(16) }],
  secret: [
    200,
    { secret: "0123456789abcdef", ruby: { skb: "0123456789abcdef", openssl: "cd".repeat(16) } },
  ],
  liberer: [200, { retenues: false }],
};

test("une requête présentée pendant la barrière est refusée SANS rien émettre", async () => {
  const { client, emises } = clientAvecGuest(BONNES);
  client.retenir();
  await assert.rejects(client.request("GET", "/", { timeoutMs: 40 }), (erreur) => {
    assert.equal(erreur.code, "VAULT_REQUETE_AVANT_REENSEMENCEMENT");
    return true;
  });
  assert.equal(emises.length, 0, "aucune trame REQ ne doit partir");
});

test("une trame de contrôle traverse la barrière, et rend le JSON du guest", async () => {
  const { client } = clientAvecGuest(BONNES);
  client.retenir();
  assert.deepEqual(await client.controle("liberer"), { retenues: false });
});

test("un contrôle refusé par le guest est une erreur, jamais un succès", async () => {
  const { client } = clientAvecGuest({ horloge: [500, { erreur: "PermissionError" }] });
  await assert.rejects(client.controle("horloge", { epochMs: 1 }), {
    code: "VAULT_SERIE_CONTROLE_REFUSE",
    message: "Le pont a refusé le contrôle.",
  });
});

function sessionDouble(reponses) {
  const { client, emises } = clientAvecGuest(reponses);
  client.retenir();
  return {
    emises,
    client,
    controle: (op, args) => client.controle(op, args),
    libererLesRequetes: () => client.liberer(),
  };
}

test("les crochets se jouent dans l'ordre, puis la barrière tombe", async () => {
  const session = sessionDouble(BONNES);
  const rendu = await jouerLesCrochets(session, {
    aleatoire: (n) => new Uint8Array(n).fill(7),
    maintenant: () => 1_800_000_000_000,
  });
  const ops = session.emises.map((ligne) =>
    JSON.parse(Buffer.from(ligne.trim().split(" ")[3], "base64").toString("utf8")),
  );
  assert.deepEqual(
    ops.map(({ op }) => op),
    ["horloge", "entropie", "secret", "liberer"],
  );
  assert.equal(ops[0].epochMs, 1_800_000_000_000);
  assert.equal(Buffer.from(ops[1].octets, "base64").length, 64);
  assert.equal(rendu.secret, "0123456789abcdef");
  assert.equal(session.client.estRetenu(), false);
});

test("les paramètres suivent le réensemencement sous les deux barrières", async () => {
  const session = sessionDouble(BONNES);
  const etapes = [];
  const controle = session.controle;
  session.controle = async (op, args) => {
    const resultat = await controle(op, args);
    etapes.push(op);
    return resultat;
  };
  const refus = new Error("paramètres refusés");
  await assert.rejects(
    jouerLesCrochets(session, {
      apresReensemencement: async () => {
        assert.equal(session.client.estRetenu(), true);
        etapes.push("parametres");
        throw refus;
      },
    }),
    refus,
  );
  assert.deepEqual(etapes, ["horloge", "entropie", "secret", "parametres"]);
  assert.equal(session.client.estRetenu(), true);
});

for (const [op, reponse] of [
  ["horloge", [500, { erreur: "x" }]],
  ["entropie", [200, { credites: 8 }]],
  ["secret", [200, { secret: "pas-un-condensat", ruby: {} }]],
  ["liberer", [200, { retenues: true }]],
]) {
  test(`un crochet « ${op} » en échec garde la barrière et demande le boot à froid`, async () => {
    const session = sessionDouble({ ...BONNES, [op]: reponse });
    await assert.rejects(
      jouerLesCrochets(session, { aleatoire: (n) => new Uint8Array(n), maintenant: () => 1 }),
      (erreur) => {
        assert.equal(erreur.repliAFroid, true);
        return true;
      },
    );
    assert.equal(session.client.estRetenu(), true, "la barrière ne tombe jamais sur un échec");
  });
}

function adaptateur() {
  const backend = openMemoryVolume({
    name: `distribue-${Math.random()}`,
    size: 8 * SECTOR_SIZE,
    journal: new BlockJournal(),
    faults: createFaultPlan(),
    flushDelay: 0,
  });
  return createV86BufferAdapter({
    backend,
    onFatal: () => {},
    liaisonDeVolume: () => ({ volume: "v", sequence: 1, generation: 1 }),
  });
}

test("l'adaptateur refuse une mémoire distribuée tant que le delta n'est pas appliqué", () => {
  const adapte = adaptateur();
  assert.throws(() => adapte.set_state([MARQUE_DISTRIBUEE, 8 * SECTOR_SIZE, 4096]), /delta/);
  adapte.armerLaRepriseDistribuee();
  adapte.set_state([MARQUE_DISTRIBUEE, 8 * SECTOR_SIZE, 4096]);
});

test("l'adaptateur armé refuse une mémoire distribuée d'un autre disque", () => {
  const adapte = adaptateur();
  adapte.armerLaRepriseDistribuee();
  assert.throws(() => adapte.set_state([MARQUE_DISTRIBUEE, 16 * SECTOR_SIZE, 4096]), /disque/);
});

test("l'adaptateur armé garde la liaison classique pour un instantané de volume", () => {
  const adapte = adaptateur();
  adapte.armerLaRepriseDistribuee();
  adapte.set_state(["v", 1, 1]);
  assert.throws(() => adapte.set_state(["autre", 1, 1]), /Restauration refusée/);
});
