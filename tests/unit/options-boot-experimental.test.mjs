import assert from "node:assert/strict";
import test from "node:test";
import { optionsBootExperimental } from "../../src/coquille/options-boot-experimental.mjs";
import { construireDescripteurExperimental } from "../../tools/paquet/descripteur-experimental.mjs";
import { descripteurDEpreuve } from "./support-coffre-de-la-coquille.mjs";
import { creerCourtierDeParametres } from "../../src/coquille/courtier-de-parametres.mjs";
import { creerCanalParametres } from "../../src/vm/canal-parametres.mjs";
import {
  descripteurDeManifeste,
  suiviExperimentalValide,
} from "../../src/coquille/application-de-reference.mjs";

function exemple(variables = ["APP_PASSWORD"]) {
  const base = descripteurDEpreuve();
  return construireDescripteurExperimental(base, {
    schemas: { primary: base.application.schema, cache: "1" },
    empreinteInventaire: "a".repeat(64),
    variables,
  });
}

test("le manifeste expérimental porte le format et l'empreinte, sans changer le contrat courant", () => {
  const experimental = exemple();
  const manifeste = descripteurDeManifeste(experimental);
  assert.equal(manifeste.formatVersion, 5);
  assert.deepEqual(manifeste.app.schemas, experimental.application.schemas);
  assert.equal(manifeste.app.empreinteInventaire, experimental.application.empreinteInventaire);
  assert.equal(descripteurDeManifeste(descripteurDEpreuve()).formatVersion, undefined);
});

test("un démarrage expérimental exige un constat complet avant de se dire réussi", () => {
  assert.equal(suiviExperimentalValide({ ecrit: true }), true);
  assert.equal(suiviExperimentalValide({ ecrit: false, motif: "déjà à jour" }), true);
  assert.equal(suiviExperimentalValide({ ecrit: false, motif: "aucun constat du guest" }), false);
  assert.equal(suiviExperimentalValide(null), false);
});

test("les paramètres ne rejoignent pas la ligne du noyau et sont demandés à la session", async () => {
  const obtenir = async () => ({ APP_PASSWORD: "secret-jetable" });
  const options = optionsBootExperimental(exemple(), "root=/dev/sda", obtenir);
  assert.match(options.cmdline, /vault\.experience-multibases=1/);
  assert.match(options.cmdline, /vault\.experience-ancre=1/);
  assert.match(options.cmdline, /vault\.experience-parametres=1/);
  assert.doesNotMatch(options.cmdline, /secret-jetable|APP_PASSWORD/);
  assert.deepEqual(options.parametresDemarrage.autorises, ["APP_PASSWORD"]);
  assert.deepEqual(options.ancreDemarrage.schemas, exemple().application.schemas);
  assert.deepEqual(await options.parametresDemarrage.obtenirValeurs(), {
    APP_PASSWORD: "secret-jetable",
  });
});

test("le contrat courant reste inchangé et le contrat expérimental ne migre pas", () => {
  assert.deepEqual(optionsBootExperimental(descripteurDEpreuve(), "root=/dev/sda", null), {
    cmdline: "root=/dev/sda",
    parametresDemarrage: null,
    experimental: false,
  });
  assert.throws(
    () => optionsBootExperimental(exemple(), "root=/dev/sda vault.migrer=1", async () => ({})),
    /indisponible/,
  );
  assert.throws(() => optionsBootExperimental(exemple(), "root=/dev/sda", null), /indisponible/);
  assert.equal(
    optionsBootExperimental(exemple([]), "root=/dev/sda", null).parametresDemarrage,
    null,
  );
});

test("la demande du guest passe par le courtier et attend la réponse privée", async () => {
  let notification;
  let trame;
  const courtier = creerCourtierDeParametres({
    identifiant: () => "test",
    notifier: (message) => {
      notification = message;
    },
  });
  const options = optionsBootExperimental(exemple(), "root=/dev/sda", (noms) =>
    courtier.demander(noms),
  );
  const canal = creerCanalParametres({
    ...options.parametresDemarrage,
    envoyer: (message) => {
      trame = message;
    },
  });
  canal.filtrer("@VLC1 PRET\n");
  await Promise.resolve();
  assert.deepEqual(notification, { id: "test", noms: ["APP_PASSWORD"] });
  assert.equal(trame, undefined);
  assert.equal(courtier.recevoir("test", { APP_PASSWORD: "secret-jetable" }), true);
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.ok(trame.startsWith("@VLC1 "));
  assert.equal(canal.filtrer(`${trame}@VLC1 OK\n`), "");
  assert.equal(await canal.resultat, "enregistre");
  assert.equal(JSON.stringify(notification).includes("secret-jetable"), false);
});
