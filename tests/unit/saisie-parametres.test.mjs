import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";

const crochet = registerHooks({
  resolve(specifier, contexte, suivant) {
    const url = specifier.startsWith("/src/")
      ? new URL(`../..${specifier}`, import.meta.url).href
      : specifier;
    return suivant(url, contexte);
  },
});
const { creerSaisieParametres } = await import("../../public/coquille/saisie-parametres.mjs");
crochet.deregister();

function fauxDocument() {
  class Element {
    constructor(type) {
      this.typeElement = type;
      this.enfants = [];
      this.handlers = {};
      this.value = "";
    }
    append(...elements) {
      this.enfants.push(...elements);
    }
    setAttribute(nom, valeur) {
      this[nom] = valeur;
    }
    addEventListener(nom, fonction) {
      this.handlers[nom] = fonction;
    }
    showModal() {
      this.ouvert = true;
    }
    close() {
      this.ouvert = false;
    }
    remove() {
      this.retire = true;
    }
    focus() {}
  }
  return { body: new Element("body"), createElement: (nom) => new Element(nom) };
}

test("le formulaire présente un libellé et accepte de ne rien fournir", () => {
  const document = fauxDocument();
  const envois = [];
  const saisie = creerSaisieParametres({ document, envoyer: (valeur) => envois.push(valeur) });
  assert.equal(
    saisie.demander({
      id: "1",
      declarations: [{ nom: "JETON_API", mode: "fourni", libelle: "Jeton du service" }],
    }),
    true,
  );
  const dialogue = document.body.enfants[0];
  const formulaire = dialogue.enfants[0];
  const etiquette = formulaire.enfants.find((element) => element.typeElement === "label");
  const champ = formulaire.enfants.find((element) => element.typeElement === "textarea");
  assert.equal(etiquette.textContent, "Jeton du service");
  assert.notEqual(etiquette.textContent, "JETON_API");
  assert.notEqual(champ.required, true);
  formulaire.handlers.submit({ preventDefault() {} });
  assert.deepEqual(envois, [{ id: "1", valeurs: {} }]);
  assert.equal(champ.value, "");
});

test("seule une valeur externe fournie est transmise, puis le champ est effacé", () => {
  const document = fauxDocument();
  const envois = [];
  const saisie = creerSaisieParametres({ document, envoyer: (valeur) => envois.push(valeur) });
  saisie.demander({
    id: "2",
    declarations: [{ nom: "JETON_API", mode: "fourni", libelle: "Jeton du service" }],
  });
  const formulaire = document.body.enfants[0].enfants[0];
  const champ = formulaire.enfants.find((element) => element.typeElement === "textarea");
  assert.equal(champ.maxLength, 4096);
  champ.value = "é".repeat(2049);
  formulaire.handlers.submit({ preventDefault() {} });
  assert.deepEqual(envois, []);
  const pem = "-----BEGIN CERTIFICATE-----\ncontenu\n-----END CERTIFICATE-----\n";
  champ.value = pem;
  formulaire.handlers.submit({ preventDefault() {} });
  assert.deepEqual(envois, [{ id: "2", valeurs: { JETON_API: pem } }]);
  assert.equal(champ.value, "");
});

test("le dialogue refuse une demande de génération et les libellés techniques", () => {
  const document = fauxDocument();
  const saisie = creerSaisieParametres({ document, envoyer() {} });
  assert.equal(saisie.demander({ id: "1", declarations: [{ nom: "CLE", mode: "genere" }] }), false);
  assert.equal(
    saisie.demander({
      id: "1",
      declarations: [{ nom: "TOKEN", mode: "fourni", libelle: "TOKEN" }],
    }),
    false,
  );
  assert.equal(document.body.enfants.length, 0);
});
