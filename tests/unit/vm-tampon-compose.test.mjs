import assert from "node:assert/strict";
import { test } from "node:test";
import { creerTamponCompose } from "../../src/vm/instantane/tampon-compose.mjs";
import { creerTamponRootfs } from "../../src/vm/instantane/tampon-rootfs.mjs";

const plan = { octets: 16384, paquet: { debut: 8192, octets: 7680 } };
const prefixe = () => new Uint8Array(8192).fill(7);
const paquet = { lire: async (_, n) => new Uint8Array(n).fill(9) };
const lire = (disque, debut, taille) => new Promise((suite) => disque.get(debut, taille, suite));

test("HDA composé lit préfixe, frontière, paquet et padding sans matérialiser le disque", async () => {
  const disque = creerTamponCompose(prefixe(), plan, paquet);
  assert.equal(disque.byteLength, plan.octets);
  assert.deepEqual(await lire(disque, 8190, 4), Uint8Array.of(7, 7, 9, 9));
  assert.deepEqual(await lire(disque, 15870, 4), Uint8Array.of(9, 9, 0, 0));
  assert.deepEqual(await lire(disque, 16380, 4), new Uint8Array(4));
  assert.throws(() => disque.get_buffer(() => {}), /matérialisation/);
});

test("les écritures invitées deviennent un delta COW ; la source reste immuable", async () => {
  const source = new Uint8Array(7680).fill(9);
  const disque = creerTamponCompose(prefixe(), plan, {
    lire: async (p, n) => source.slice(p, p + n),
  });
  await new Promise((suite) => disque.set(8191, Uint8Array.of(1, 2, 3), suite));
  assert.deepEqual(await lire(disque, 8190, 5), Uint8Array.of(7, 1, 2, 3, 9));
  assert.deepEqual(source, new Uint8Array(7680).fill(9));
  assert.equal(disque.deltaPaquetOctets(), 4096);
  assert.equal(disque.deltaOctets(), 8192);
});

test("le delta reste compatible avec le tampon RAM et préserve les octets voisins", async () => {
  const disque = creerTamponCompose(prefixe(), plan, paquet);
  disque.set(4095, Uint8Array.of(1, 2), () => {});
  const etat = disque.get_state();
  assert.equal(disque.deltaOctets(), 8192);
  const ancien = creerTamponRootfs(new Uint8Array(16384).fill(7));
  ancien.set_state(etat);
  assert.deepEqual(await lire(ancien, 4094, 4), Uint8Array.of(7, 1, 2, 7));
  const neuf = creerTamponCompose(prefixe(), plan, paquet);
  neuf.set_state(ancien.get_state());
  assert.deepEqual(await lire(neuf, 4094, 4), Uint8Array.of(7, 1, 2, 7));
  assert.throws(() => neuf.set_state(etat), /déjà/);
  assert.throws(() => disque.set_state([1, 4096, []]), /Delta/);
});

test("une capture attend la fin du callback IDE, et refuse un état encore occupé", async () => {
  let terminer;
  const disque = creerTamponCompose(prefixe(), plan, {
    lire: () =>
      new Promise((r) => {
        terminer = r;
      }),
  });
  let acquittee = false;
  disque.get(8192, 512, () => {
    acquittee = true;
  });
  assert.throws(() => disque.get_state(), /en cours/);
  let repos = false;
  const attente = disque.attendreLeRepos().then(() => {
    repos = true;
    assert.ok(acquittee);
  });
  await Promise.resolve();
  assert.equal(repos, false);
  terminer(new Uint8Array(512));
  await attente;
  assert.deepEqual(disque.get_state(), [16384, 4096, []]);
});

test("une erreur de lecture arrête la VM, ne rappelle jamais IDE et interdit la capture", async () => {
  const erreur = new Error("intégrité");
  let stop = 0;
  const disque = creerTamponCompose(
    prefixe(),
    plan,
    {
      lire: async () => {
        throw erreur;
      },
    },
    () => {
      stop += 1;
    },
  );
  disque.get(8192, 512, () => assert.fail("octets remis à IDE"));
  await assert.rejects(disque.attendreLeRepos(), /intégrité/);
  assert.equal(stop, 1);
  assert.throws(() => disque.get_state(), /intégrité/);
  assert.throws(() => disque.get(0, 512, () => assert.fail()), /intégrité/);
});

test("le repli RAM conserve le même COW et n'écrit pas sa source", async () => {
  const image = new Uint8Array(16384).fill(4);
  const disque = creerTamponCompose(image, plan, null);
  await new Promise((suite) => disque.set(8192, Uint8Array.of(8), suite));
  assert.equal(image[8192], 4);
  assert.equal((await lire(disque, 8192, 2))[0], 8);
});

test("plafond COW : refus avant toute mutation, aucune éviction des écritures invitées", async () => {
  const disque = creerTamponCompose(prefixe(), plan, paquet, () => {}, { budgetDeltaPaquet: 4096 });
  await new Promise((suite) => disque.set(8192, Uint8Array.of(8), suite));
  disque.set(12288, Uint8Array.of(2), () => assert.fail("écriture hors budget acquittée"));
  await assert.rejects(disque.attendreLeRepos(), /budget/);
  assert.equal(disque.deltaPaquetOctets(), 4096);
});

test("delta restauré : taille, index, pages tronquées, doublons et dépassement du budget refusés", () => {
  for (const blocs of [
    [[2, new Uint8Array(2)]],
    [[-1, new Uint8Array(4096)]],
    [
      [2, new Uint8Array(4096)],
      [2, new Uint8Array(4096)],
    ],
    [
      [2, new Uint8Array(4096)],
      [3, new Uint8Array(4096)],
    ],
  ]) {
    const disque = creerTamponCompose(prefixe(), plan, paquet, () => {}, {
      budgetDeltaPaquet: 4096,
    });
    assert.throws(() => disque.set_state([16384, 4096, blocs]), /Delta|budget/);
    assert.equal(disque.deltaOctets(), 0);
  }
});

test("pages COW complètes, écritures successives et E/S en file préservent les voisins", async () => {
  const disque = creerTamponCompose(prefixe(), plan, paquet);
  disque.set(8192, new Uint8Array(4096).fill(3), () => {});
  disque.set(8193, Uint8Array.of(4), () => {});
  disque.set(0, Uint8Array.of(5), () => {});
  assert.deepEqual(await lire(disque, 8192, 3), Uint8Array.of(3, 4, 3));
  assert.equal((await lire(disque, 0, 1))[0], 5);
  await disque.attendreLeRepos();
  const copie = creerTamponCompose(prefixe(), plan, paquet);
  copie.set_state(disque.get_state());
  assert.deepEqual(await lire(copie, 8192, 3), Uint8Array.of(3, 4, 3));
  await copie.attendreLeRepos();
  assert.equal(copie.deltaPaquetOctets(), 4096);
  assert.throws(() => copie.set_state(disque.get_state()), /déjà/);
});

test("échec d'hydratation partielle : aucun delta ni préfixe n'est modifié ou acquitté", async () => {
  const image = prefixe();
  const disque = creerTamponCompose(image, plan, {
    lire: async () => {
      throw new Error("intégrité");
    },
  });
  disque.set(8191, Uint8Array.of(1, 2), () => assert.fail());
  await assert.rejects(disque.attendreLeRepos(), /intégrité/);
  assert.equal(image[8191], 7);
  assert.equal(disque.deltaOctets(), 0);
});

test("restaurer pendant une E/S est refusé ; les bornes du disque le sont avant allocation", async () => {
  const disque = creerTamponCompose(prefixe(), plan, paquet);
  for (const [debut, longueur] of [
    [-1, 1],
    [1.5, 1],
    [0, -1],
    [0, NaN],
    [plan.octets, 1],
  ]) {
    assert.throws(() => disque.get(debut, longueur, () => assert.fail()), /plage/);
  }
  disque.get(8192, 1, () => {});
  assert.throws(() => disque.set_state([plan.octets, 4096, []]), /en cours/);
  await disque.attendreLeRepos();
});
