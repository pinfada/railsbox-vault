import assert from "node:assert/strict";
import test from "node:test";
import { creerCanalParametres } from "../../src/vm/canal-parametres.mjs";

const declarations = [
  { nom: "CLE_LOCALE", mode: "genere" },
  { nom: "JETON", mode: "fourni", libelle: "Jeton du service" },
];
const annonce = (noms) => `@VLP2 ${btoa(JSON.stringify(noms))}\n`;
const tour = () => new Promise((resolve) => setImmediate(resolve));

test("les seules valeurs absentes sont demandées et la trame privée n'est pas relayée", async () => {
  const envois = [];
  const questions = [];
  const canal = creerCanalParametres({
    declarations,
    envoyer: (trame) => envois.push(trame),
    obtenirValeurs: (champs) => {
      questions.push(champs);
      return { JETON: "secret-externe" };
    },
    tirer: () => "a".repeat(64),
  });
  let visible = "";
  for (const caractere of `boot\n${annonce(["CLE_LOCALE", "JETON"])}`)
    visible += canal.filtrer(caractere);
  await tour();
  assert.equal(visible, "boot\n");
  assert.deepEqual(questions, [[declarations[1]]]);
  const contenu = JSON.parse(atob(envois[0].slice(6).trim()));
  assert.deepEqual(contenu, { CLE_LOCALE: "a".repeat(64), JETON: "secret-externe" });
  visible += canal.filtrer(`${envois[0]}@VLP2 OK\n`);
  await canal.resultat;
  assert.equal(visible, "boot\n");
  assert.equal(canal.filtrer("pont prêt\n"), "pont prêt\n");
});

test("une liste inconnue ou répétée refuse le canal sans demander ni envoyer", async () => {
  for (const noms of [["AUTRE"], ["JETON", "JETON"]]) {
    let appelle = false;
    const canal = creerCanalParametres({
      declarations,
      envoyer: () => {
        appelle = true;
      },
      obtenirValeurs: () => {
        appelle = true;
      },
    });
    assert.equal(canal.filtrer(annonce(noms)), "");
    await assert.rejects(canal.resultat, /refusé/);
    assert.equal(appelle, false);
  }
});

test("une saisie vide est facultative et une annulation interdit tout envoi tardif", async () => {
  const envois = [];
  let rendre;
  const canal = creerCanalParametres({
    declarations,
    envoyer: (trame) => envois.push(trame),
    obtenirValeurs: () =>
      new Promise((resolve) => {
        rendre = resolve;
      }),
  });
  canal.filtrer(annonce(["JETON"]));
  await tour();
  canal.annuler();
  rendre({});
  await assert.rejects(canal.resultat, /refusé/);
  await tour();
  assert.deepEqual(envois, []);
});

test("un secret généré seul ne provoque aucun dialogue", async () => {
  const envois = [];
  const canal = creerCanalParametres({
    declarations,
    envoyer: (trame) => envois.push(trame),
    obtenirValeurs: () => {
      throw new Error("dialogue inattendu");
    },
    tirer: () => "b".repeat(64),
  });
  canal.filtrer(annonce(["CLE_LOCALE"]));
  await tour();
  assert.deepEqual(JSON.parse(atob(envois[0].slice(6).trim())), { CLE_LOCALE: "b".repeat(64) });
  canal.filtrer("@VLP2 OK\n");
  await canal.resultat;
});

test("un refus du guest interrompt immédiatement le canal sans exposer sa trame", async () => {
  const envois = [];
  const canal = creerCanalParametres({
    declarations,
    envoyer: (trame) => envois.push(trame),
    obtenirValeurs: () => ({}),
    tirer: () => "b".repeat(64),
  });
  canal.filtrer(annonce(["CLE_LOCALE"]));
  await tour();
  assert.equal(canal.filtrer(`${envois[0]}@VLP2 REFUS\n`), "");
  await assert.rejects(canal.resultat, /refusé/);
});
