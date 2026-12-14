import assert from "node:assert/strict";
import test from "node:test";
import { creerCanalParametres } from "../../src/vm/canal-parametres.mjs";

const declarations = [
  { nom: "CLE_LOCALE", mode: "genere" },
  { nom: "JETON", mode: "fourni", libelle: "Jeton du service" },
];
const annonce = (noms) => `@VLP2 NOMS ${btoa(JSON.stringify(noms))}\n`;
const tour = () => new Promise((resolve) => setImmediate(resolve));

function ouvrir(options = {}) {
  const envois = [];
  const canal = creerCanalParametres({
    declarations,
    envoyer: (trame) => envois.push(trame),
    obtenirValeurs: () => assert.fail("dialogue inattendu"),
    tirer: () => "a".repeat(64),
    ...options,
  });
  canal.demarrer();
  canal.filtrer("@VLP2 PRET\n");
  assert.equal(envois.shift(), "@VLP2 INIT\n");
  assert.deepEqual(
    JSON.parse(atob(envois.shift().slice(7, -1))),
    declarations.map(({ nom, mode }) => ({ nom, mode })),
  );
  return { canal, envois };
}

test("les valeurs manquantes transitent sur le canal privé et chaque trame est acquittée", async () => {
  const questions = [];
  const { canal, envois } = ouvrir({
    obtenirValeurs(champs) {
      questions.push(champs);
      return { JETON: "secret-externe" };
    },
  });
  let visible = "";
  for (const caractere of `boot\n${annonce(["CLE_LOCALE", "JETON"])}`)
    visible += canal.filtrer(caractere);
  await tour();
  assert.equal(visible, "");
  assert.deepEqual(questions, [[declarations[1]]]);
  assert.deepEqual(JSON.parse(atob(envois[0].slice(7, -1))), ["CLE_LOCALE", btoa("a".repeat(64))]);
  canal.filtrer("@VLP2 ACK\n");
  assert.deepEqual(JSON.parse(atob(envois[1].slice(7, -1))), ["JETON", btoa("secret-externe")]);
  canal.filtrer("@VLP2 ACK\n");
  assert.equal(envois[2], "@VLP2 FIN\n");
  assert.equal(canal.filtrer("@VLP2 OK\npont prêt\n"), "pont prêt\n");
  await canal.resultat;
});

test("une liste inconnue ou répétée refuse le canal avant toute saisie", async () => {
  for (const noms of [["AUTRE"], ["JETON", "JETON"]]) {
    const { canal, envois } = ouvrir();
    assert.equal(canal.filtrer(annonce(noms)), "");
    await assert.rejects(canal.resultat, /refusé/);
    assert.deepEqual(envois, []);
  }
});

for (const abandon of [true, false]) {
  test(`une saisie tardive ne part pas après ${abandon ? "l’abandon" : "le délai"}`, async () => {
    let rendre;
    const { canal, envois } = ouvrir({
      delaiMs: abandon ? 1000 : 20,
      obtenirValeurs: () =>
        new Promise((resolve) => {
          rendre = resolve;
        }),
    });
    canal.filtrer(annonce(["JETON"]));
    if (abandon) canal.annuler();
    await assert.rejects(canal.resultat, /refusé/);
    rendre({ JETON: "tardif" });
    await tour();
    assert.deepEqual(envois, []);
  });
}

test("aucun dialogue pour un secret généré, et une saisie vide reste facultative", async () => {
  for (const noms of [["CLE_LOCALE"], ["JETON"]]) {
    const fourni = noms.includes("JETON");
    const { canal, envois } = ouvrir(fourni ? { obtenirValeurs: () => ({}) } : {});
    canal.filtrer(annonce(noms));
    await tour();
    if (!fourni) canal.filtrer("@VLP2 ACK\n");
    assert.equal(envois.at(-1), "@VLP2 FIN\n");
    canal.filtrer("@VLP2 OK\n");
    await canal.resultat;
  }
});

test("un refus avant ou pendant l'échange termine le canal", async () => {
  const { canal, envois } = ouvrir();
  assert.equal(canal.filtrer("@VLP2 REFUS\n"), "");
  await assert.rejects(canal.resultat, /refusé/);
  assert.deepEqual(envois, []);
});

test("un acquittement final prématuré n'est jamais un succès", async () => {
  const { canal } = ouvrir();
  canal.filtrer(annonce(["CLE_LOCALE"]));
  canal.filtrer("@VLP2 OK\n");
  await assert.rejects(canal.resultat, /refusé/);
});

test("le repli ne devient possible qu'après réception complète des ajouts", async () => {
  const avant = ouvrir();
  assert.equal(avant.canal.filtrer("@VLP2 REPLI\n"), "");
  await assert.rejects(avant.canal.resultat, { parametresRefuses: true });
  const { canal, envois } = ouvrir();
  canal.filtrer(annonce(["CLE_LOCALE"]));
  canal.filtrer("@VLP2 ACK\n");
  assert.equal(envois.at(-1), "@VLP2 FIN\n");
  assert.equal(canal.filtrer("@VLP2 REPLI\n"), "");
  await assert.rejects(canal.resultat, { parametresRefuses: false });
});
