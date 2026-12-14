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

test("l'hôte borne la trame d'ajouts à 16 Kio avec son préfixe et son LF", async (t) => {
  const valeurs = { CLE_A: "x".repeat(4096), CLE_B: "x".repeat(4096), CLE_C: "" };
  // 12 282 octets JSON donnent 16 376 caractères base64. Avec les 7 octets
  // d'encadrement, ajouter un seul octet JSON fait passer de 16 383 à 16 387.
  valeurs.CLE_C = "x".repeat(12282 - JSON.stringify(valeurs).length);
  const noms = Object.keys(valeurs);
  const champs = noms.map((nom) => ({ nom, mode: "fourni", libelle: `Valeur ${nom}` }));
  const envois = [];
  function ouvrir(saisies) {
    const canal = creerCanalParametres({
      declarations: champs,
      envoyer: (trame) => envois.push(trame),
      obtenirValeurs: () => saisies,
    });
    t.after(canal.annuler);
    canal.filtrer(annonce(noms));
    return canal;
  }
  const admis = ouvrir(valeurs);
  await tour();
  assert.equal(envois[0]?.length, 16383);
  assert.deepEqual(JSON.parse(atob(envois[0].slice(6, -1))), valeurs);
  admis.filtrer("@VLP2 OK\n");
  await admis.resultat;
  const refuse = ouvrir({ ...valeurs, CLE_C: valeurs.CLE_C + "x" });
  await tour();
  assert.equal(envois.length, 1);
  await assert.rejects(refuse.resultat, /refusé/);
});

test("la ligne reçue accepte 16 Kio UTF-8 et refuse le premier octet en trop", async (t) => {
  const canal = creerCanalParametres({
    declarations,
    envoyer: () => assert.fail("transmission inattendue"),
    obtenirValeurs: () => assert.fail("saisie inattendue"),
  });
  t.after(canal.annuler);
  const limite = 16 * 1024;
  const ascii = "x".repeat(limite);
  assert.equal(canal.filtrer(ascii + "\n"), ascii + "\n");
  const unicode = "é".repeat((limite - 4) / 2) + "😀";
  assert.equal(new TextEncoder().encode(unicode).length, limite);
  assert.equal(canal.filtrer(unicode.slice(0, -1)), "");
  assert.equal(canal.filtrer(unicode.slice(-1) + "\n"), unicode + "\n");
  assert.equal(canal.filtrer(unicode + "x\n"), "");
  await assert.rejects(canal.resultat, /refusé/);
});
