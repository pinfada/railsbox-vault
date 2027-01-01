import assert from "node:assert/strict";
import { test } from "node:test";

import { createSerialHttpClient } from "../../src/vm/serial-http-client.mjs";
import { base64Depuis } from "../../src/vm/serial-protocol.mjs";

const encodeur = new TextEncoder();
const MAGIC = "@VLT1";

/** Construit les lignes de réponse du guest pour une réponse HTTP brute. */
function tramesReponse(id, brut) {
  const payload = base64Depuis(encodeur.encode(brut));
  return [
    `${MAGIC} RSB ${id} ${brut.length}`,
    `${MAGIC} DAT ${id} ${payload}`,
    `${MAGIC} END ${id}`,
  ];
}

const OK_JSON = 'HTTP/1.1 200 OK\r\nContent-Type: application/json\r\n\r\n{"ok":true}';

test("une requête GET émet l'ouverture puis la clôture et résout la réponse décodée", async () => {
  const envoyees = [];
  const client = createSerialHttpClient({ send: (ligne) => envoyees.push(ligne) });

  const promesse = client.request("GET", "/vault/health");
  // L'identifiant de la première requête est `r1` : le guest répond sur cet identifiant.
  for (const ligne of tramesReponse("r1", OK_JSON)) client.ingest(`${ligne}\n`);

  const reponse = await promesse;
  assert.equal(reponse.statut, 200);
  assert.equal(reponse.entetes["content-type"], "application/json");
  assert.equal(new TextDecoder().decode(reponse.corps), '{"ok":true}');

  // Un GET n'a pas de corps : ouverture (REQ) puis clôture (FIN), et rien entre les deux.
  assert.equal(envoyees.length, 2);
  assert.match(envoyees[0], /^@VLT1 REQ r1 /);
  assert.match(envoyees[1], /^@VLT1 FIN r1\n$/);
});

test("une requête avec corps attend l'ACK de chaque tranche avant la clôture", async () => {
  const envoyees = [];
  let ackDéclenché = false;
  const client = createSerialHttpClient({
    send: (ligne) => {
      envoyees.push(ligne);
      // Le guest acquitte la tranche de corps dès qu'il la reçoit.
      if (ligne.startsWith("@VLT1 BOD")) {
        ackDéclenché = true;
        queueMicrotask(() => client.ingest("@VLT1 ACK r1\n"));
      }
    },
  });

  const promesse = client.request("POST", "/x", { body: encodeur.encode("charge utile") });
  await new Promise((r) => setTimeout(r, 5));
  for (const ligne of tramesReponse("r1", OK_JSON)) client.ingest(`${ligne}\n`);
  await promesse;

  assert.ok(ackDéclenché, "une tranche de corps a bien été émise");
  const ordre = envoyees.map((l) => l.split(" ")[1]);
  assert.deepEqual(ordre, ["REQ", "BOD", "FIN"]);
});

test("une erreur du pont rejette la requête sans succès silencieux", async () => {
  const client = createSerialHttpClient({ send: () => {} });
  const promesse = client.request("GET", "/vault/health");
  client.ingest("@VLT1 ERR r1 7 application-injoignable\n");
  await assert.rejects(promesse, /application-injoignable.*code 7/);
});

test("l'absence de réponse déclenche le délai de garde", async () => {
  const client = createSerialHttpClient({ send: () => {} });
  await assert.rejects(client.request("GET", "/lent", { timeoutMs: 20 }), /aucune réponse/);
});

test("une ligne applicative est relayée à onLog, jamais interprétée comme réponse", async () => {
  const journaux = [];
  const client = createSerialHttpClient({ send: () => {}, onLog: (t) => journaux.push(t) });
  client.ingest("[init] montage du disque applicatif\n");
  assert.deepEqual(journaux, ["[init] montage du disque applicatif"]);
});

function compterLesAllocations(t, minimum) {
  const allocations = [];
  t.mock.method(
    globalThis,
    "Uint8Array",
    new Proxy(Uint8Array, {
      construct(Cible, args) {
        if (typeof args[0] === "number" && args[0] >= minimum) allocations.push(args[0]);
        return new Cible(...args);
      },
    }),
  );
  return allocations;
}

test("un RSB orphelin, en double ou au-dessus du maximum est refusé avant allocation", async (t) => {
  const client = createSerialHttpClient({ send() {} });
  const allocations = compterLesAllocations(t, 2048);
  client.ingest("@VLT1 RSB r99 2048\n");
  const doublon = client.request("GET", "/", { timeoutMs: 40 }).catch((erreur) => erreur);
  client.ingest("@VLT1 RSB r1 2048\n@VLT1 RSB r1 2048\n");
  const trop = client
    .request("GET", "/", { timeoutMs: 40, maxResponseBytes: 2048 })
    .catch((erreur) => erreur);
  client.ingest("@VLT1 RSB r2 2049\n");
  assert.deepEqual(allocations, [2048]);
  assert.equal(client.pendingCount(), 0);
  assert.equal((await doublon).code, "VAULT_SERIE_TRAME_INVALIDE");
  assert.equal((await trop).code, "VAULT_COQUILLE_REPONSE_HTTP_TROP_GRANDE");
});

test("plusieurs échéances libèrent le cumul des tampons et ignorent les trames tardives", async () => {
  const client = createSerialHttpClient({ send() {} });
  const references = [];
  // On observe directement le nombre et la taille des tampons encore détenus par le client.
  for (let rang = 1; rang <= 5; rang += 1) {
    const reponse = client.request("GET", "/", { timeoutMs: 5 });
    const id = `r${rang}`;
    client.ingest(`@VLT1 RSB ${id} 4096\n`);
    references.push(client.bufferedResponseBytes?.());
    await assert.rejects(reponse, /aucune réponse/);
    client.ingest(`@VLT1 RSB ${id} 4096\n@VLT1 DAT ${id} YQ==\n`);
    references.push(client.bufferedResponseBytes?.());
    client.ingest(`@VLT1 END ${id}\n`);
  }
  assert.deepEqual(references, [4096, 0, 4096, 0, 4096, 0, 4096, 0, 4096, 0]);
  assert.equal(client.pendingCount(), 0);
});

const TEMOIN = "texte-prive-du-guest-586";
const TEMOIN_BASE64 = btoa(TEMOIN);

for (const [nom, code, controle, fabriquer] of [
  [
    "contrôle refusé",
    "VAULT_SERIE_CONTROLE_REFUSE",
    true,
    (id) => tramesReponse(id, `HTTP/1.1 403 Refus\r\n\r\n"${TEMOIN} ${TEMOIN_BASE64}"`),
  ],
  [
    "JSON illisible",
    "VAULT_SERIE_JSON_INVALIDE",
    true,
    (id) => tramesReponse(id, `HTTP/1.1 200 OK\r\n\r\n${TEMOIN} ${TEMOIN_BASE64}`),
  ],
  [
    "ERR",
    "VAULT_SERIE_PONT_REFUS",
    false,
    (id) => [`@VLT1 ERR ${id} 7 ${TEMOIN} ${TEMOIN_BASE64}`],
  ],
  [
    "statut illisible",
    "VAULT_SERIE_HTTP_INVALIDE",
    false,
    (id) => tramesReponse(id, `${TEMOIN} ${TEMOIN_BASE64}\r\n\r\n`),
  ],
  [
    "DAT de longueur valide refusé par le décodeur",
    "VAULT_SERIE_TRAME_INVALIDE",
    false,
    (id) => [`@VLT1 RSB ${id} 100`, `@VLT1 DAT ${id} ${TEMOIN_BASE64}$$$$`],
  ],
]) {
  test(`${nom} règle immédiatement sa demande et garde son texte hors de l'erreur`, async () => {
    const client = createSerialHttpClient({ send() {} });
    const reglages = { timeoutMs: 80 };
    const reponse = controle
      ? client.controle("test", {}, reglages)
      : client.request("GET", "/", reglages);
    const resultat = reponse.catch((erreur) => erreur);
    const id = controle ? "c1" : "r1";
    assert.doesNotThrow(() => client.ingest(fabriquer(id).join("\n") + "\n"));
    const erreur = await Promise.race([resultat, new Promise((resolve) => setImmediate(resolve))]);
    assert.ok(erreur instanceof Error, "La demande doit être rejetée avant le prochain tour.");
    for (let cause = erreur; cause !== undefined; cause = cause.cause) {
      assert.ok(!String(cause).includes(TEMOIN));
      assert.ok(!String(cause).includes(TEMOIN_BASE64));
    }
    assert.equal(erreur.code, code);
    assert.equal(erreur.cause, undefined);
  });
}

test("un refus série pendant l'attente de l'ACK clôt aussi l'envoi du corps", async () => {
  const envoyees = [];
  const client = createSerialHttpClient({ send: (ligne) => envoyees.push(ligne) });
  const reponse = client.request("POST", "/", { timeoutMs: 100, body: encodeur.encode("charge") });
  const resultat = reponse.catch((erreur) => erreur);
  client.ingest("@VLT1 ERR r1 7 application-injoignable\n");
  const erreur = await Promise.race([resultat, new Promise((resolve) => setImmediate(resolve))]);
  assert.equal(erreur?.code, "VAULT_SERIE_PONT_REFUS");
  client.ingest("@VLT1 ACK r1\n");
  assert.equal(envoyees.length, 2, "Un ACK tardif ne peut plus provoquer de FIN.");
});

for (const [motif, trames] of [
  ["longueur de réponse mêlée à du texte", "@VLT1 RSB r1 20abc\n"],
  ["ligne DAT trop longue", "@VLT1 RSB r1 7000\n@VLT1 DAT r1 " + "A".repeat(9000) + "\n"],
  ["charge DAT trop longue", "@VLT1 RSB r1 7000\n@VLT1 DAT r1 " + "A".repeat(8004) + "\n"],
  ["charge DAT vide", "@VLT1 RSB r1 20\n@VLT1 DAT r1 \n"],
  ["charge DAT avec espaces", "@VLT1 RSB r1 20\n@VLT1 DAT r1 YQ==    \n"],
  ["charge DAT sans remplissage", "@VLT1 RSB r1 20\n@VLT1 DAT r1 YQ\n"],
  ["clôture avec texte", "@VLT1 RSB r1 0\n@VLT1 END r1 texte\n"],
  ["acquittement avec texte", "@VLT1 ACK r1 texte\n"],
]) {
  test(`une trame mal formée est refusée immédiatement (${motif})`, async () => {
    const client = createSerialHttpClient({ send() {} });
    const rejet = assert.rejects(client.request("GET", "/", { timeoutMs: 40 }), {
      code: "VAULT_SERIE_TRAME_INVALIDE",
    });
    client.ingest(trames);
    assert.equal(client.pendingCount(), 0);
    assert.equal(client.bufferedResponseBytes(), 0);
    await rejet;
  });
}

test("un plafond invalide est refusé et un plafond demandé supérieur reste borné", async () => {
  const client = createSerialHttpClient({ send() {} });
  await assert.rejects(
    client.request("GET", "/", { maxResponseBytes: NaN, timeoutMs: 40 }),
    /plafond/i,
  );
  const rejet = assert.rejects(client.request("GET", "/", { maxResponseBytes: 32 * 1024 * 1024 }), {
    code: "VAULT_COQUILLE_REPONSE_HTTP_TROP_GRANDE",
  });
  client.ingest("@VLT1 RSB r2 33554432\n");
  client.ingest("@VLT1 END r2\n");
  await rejet;
});

test("une écriture série refusée règle la demande et libère son tampon", async () => {
  const client = createSerialHttpClient({
    send(ligne) {
      if (ligne.startsWith("@VLT1 FIN")) {
        client.ingest("@VLT1 RSB r1 4096\n");
        throw new Error(TEMOIN);
      }
    },
  });
  await assert.rejects(client.request("GET", "/", { timeoutMs: 40 }), {
    code: "VAULT_SERIE_ENVOI_ROMPU",
  });
  assert.equal(client.pendingCount(), 0);
  assert.equal(client.bufferedResponseBytes(), 0);
});

test("un délai pendant l'attente de l'ACK abandonne le reste du corps", async () => {
  const envoyees = [];
  const client = createSerialHttpClient({ send: (ligne) => envoyees.push(ligne) });
  const resultat = client
    .request("POST", "/", { timeoutMs: 5, body: new Uint8Array(8_001) })
    .catch((erreur) => erreur);
  const erreur = await Promise.race([resultat, new Promise((resolve) => setTimeout(resolve, 50))]);
  assert.match(erreur?.message ?? "", /aucune réponse/);
  assert.deepEqual(
    envoyees.map((ligne) => ligne.split(" ")[1]),
    ["REQ", "BOD"],
  );
  assert.equal(client.pendingCount(), 0);
});
