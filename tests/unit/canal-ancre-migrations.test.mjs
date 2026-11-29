import assert from "node:assert/strict";
import test from "node:test";
import { construireAncreMigrations } from "../../src/vm/ancre-migrations.mjs";
import { creerCanalAncreMigrations } from "../../src/vm/canal-ancre-migrations.mjs";
import { creerCanalParametres } from "../../src/vm/canal-parametres.mjs";

const app = {
  id: "app",
  schema: "0",
  schemas: { primary: "0", cache: "0" },
  empreinteInventaire: "a".repeat(64),
};
const ancre = construireAncreMigrations({ manifeste: null, application: app });

test("la transmission attend PRET, puis un acquittement complet", async () => {
  const envois = [];
  let autorise = false;
  const canal = creerCanalAncreMigrations({
    ancre,
    envoyer: (trame) => envois.push(trame),
    surAccord: () => {
      autorise = true;
    },
  });
  canal.ingerer("journal\n@VLA1 PR");
  assert.equal(envois.length, 0);
  canal.ingerer("ET\r\n");
  assert.match(envois[0], /^@VLA1 /);
  canal.ingerer("@VLA1 OK\n");
  assert.equal(autorise, true, "le disque est autorisé dès la réception complète de l'accord");
  await canal.resultat;
  canal.annuler();
});

test("un accord refusé par la garde ne valide pas le canal", async () => {
  const canal = creerCanalAncreMigrations({
    ancre,
    envoyer: () => {},
    surAccord: () => {
      throw new Error("refus");
    },
  });
  canal.ingerer("@VLA1 PRET\n@VLA1 OK\n");
  await assert.rejects(canal.resultat, /refusée/);
});

test("les échanges série successifs gardent la valeur sensible hors du diagnostic", async () => {
  let trameSecrete;
  let trameAncre;
  let diagnostic = "";
  const secret = creerCanalParametres({
    valeurs: { APP_PASSWORD: "valeur-jetable" },
    autorises: ["APP_PASSWORD"],
    envoyer: (trame) => {
      trameSecrete = trame;
    },
  });
  const canal = creerCanalAncreMigrations({
    ancre,
    envoyer: (trame) => {
      trameAncre = trame;
    },
  });
  const recevoir = (texte) => {
    const public_ = secret.filtrer(texte);
    canal.ingerer(public_);
    diagnostic += public_;
  };
  recevoir("@VLC1 PRET\n");
  recevoir(`${trameSecrete}@VLC1 OK\n`);
  recevoir("@VLA1 PRET\n");
  assert.match(trameAncre, /^@VLA1 /);
  recevoir("@VLA1 OK\n");
  await Promise.all([secret.resultat, canal.resultat]);
  assert.doesNotMatch(diagnostic, /valeur-jetable/);
  assert.equal(diagnostic.includes(trameSecrete.trim()), false);
});

test("un ordre invalide, un refus ou une annulation interrompt le démarrage", async () => {
  for (const action of [
    (canal) => canal.ingerer("@VLA1 OK\n"),
    (canal) => canal.ingerer("@VLA1 REFUS\n"),
    (canal) => canal.annuler(),
  ]) {
    const canal = creerCanalAncreMigrations({ ancre, envoyer: () => {} });
    action(canal);
    await assert.rejects(canal.resultat, /refusée/);
  }
});
