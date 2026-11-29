import assert from "node:assert/strict";
import test from "node:test";
import { creerCanalParametres } from "../../src/vm/canal-parametres.mjs";

test("envoie seulement après PRET et masque même un écho fragmenté", async () => {
  let envoyee = null;
  const canal = creerCanalParametres({
    valeurs: { APP_PASSWORD: "secret-jetable" },
    autorises: ["APP_PASSWORD"],
    envoyer: (trame) => {
      envoyee = trame;
    },
  });
  assert.equal(canal.filtrer("[init] pret\n@VLC1 PR"), "[init] pret\n@VLC1 PR");
  assert.equal(envoyee, null);
  assert.equal(canal.filtrer("ET\n"), "ET\n");
  assert.ok(envoyee);
  let visible = "";
  for (const caractere of `${envoyee}@VLC1 OK\n[init] suite\n`) visible += canal.filtrer(caractere);
  assert.equal(visible, "[init] suite\n");
  assert.equal(await canal.resultat, "enregistre");
});

test("un coffre déjà configuré ne transmet aucune valeur", async () => {
  const canal = creerCanalParametres({
    valeurs: { APP_PASSWORD: "x" },
    autorises: ["APP_PASSWORD"],
    envoyer: () => assert.fail("aucun envoi attendu"),
  });
  canal.filtrer("@VLC1 EXISTANT\n");
  assert.equal(await canal.resultat, "existant");
});

test("un paramètre existant ne demande pas de nouvelle saisie", async () => {
  const canal = creerCanalParametres({
    autorises: ["APP_PASSWORD"],
    obtenirValeurs: () => assert.fail("aucune saisie attendue"),
    envoyer: () => assert.fail("aucun envoi attendu"),
  });
  canal.filtrer("@VLC1 EXISTANT\n");
  assert.equal(await canal.resultat, "existant");
});

test("la saisie est demandée après PRET et transmise uniquement si elle aboutit", async () => {
  let resoudre;
  let envoyee;
  const canal = creerCanalParametres({
    autorises: ["APP_PASSWORD"],
    obtenirValeurs: () =>
      new Promise((resolve) => {
        resoudre = resolve;
      }),
    envoyer: (trame) => {
      envoyee = trame;
    },
  });
  canal.filtrer("@VLC1 PRET\n");
  await Promise.resolve();
  assert.equal(envoyee, undefined);
  resoudre({ APP_PASSWORD: "valeur de test" });
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.ok(envoyee);
  canal.filtrer("@VLC1 OK\n");
  assert.equal(await canal.resultat, "enregistre");
});

test("une saisie arrivée après annulation n'est jamais transmise", async () => {
  let resoudre;
  const canal = creerCanalParametres({
    autorises: ["APP_PASSWORD"],
    obtenirValeurs: () =>
      new Promise((resolve) => {
        resoudre = resolve;
      }),
    envoyer: () => assert.fail("aucun envoi attendu"),
  });
  canal.filtrer("@VLC1 PRET\n");
  await Promise.resolve();
  canal.annuler();
  resoudre({ APP_PASSWORD: "tardif" });
  await assert.rejects(canal.resultat, /refusée/);
  await new Promise((resolve) => setTimeout(resolve, 0));
});

test("un refus ou une sortie trop longue interrompt et masque la suite", async () => {
  for (const suite of ["@VLC1 REFUS\n", "a".repeat(20001)]) {
    const canal = creerCanalParametres({
      valeurs: { APP_PASSWORD: "x" },
      autorises: ["APP_PASSWORD"],
      envoyer: () => {},
    });
    canal.filtrer("@VLC1 PRET\n");
    assert.equal(canal.filtrer(suite), "");
    await assert.rejects(canal.resultat, /refusée/);
    assert.equal(canal.filtrer("suite sensible"), "");
  }
});
