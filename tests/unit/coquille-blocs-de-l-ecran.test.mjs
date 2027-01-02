// Les BLOCS de l'écran selon le cadre (#640) : aucun démarrage offert avant la réponse de l'adresse.

import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";

registerHooks({
  resolve(specifier, contexte, suivant) {
    if (specifier.startsWith("/src/")) {
      return suivant(new URL(`../..${specifier}`, import.meta.url).href, contexte);
    }
    return suivant(specifier, contexte);
  },
});

const { blocsDeLEcran } = await import("../../public/coquille/blocs-de-l-ecran.mjs");

const offre = (ecranId, courtier, demarrageEnCours = false) =>
  blocsDeLEcran({
    ecranId,
    observation: { moyens: ["phrase"] },
    rapport: courtier === undefined ? {} : { courtier },
    passkeyConnue: false,
    demarrageEnCours,
  }).includes("application");

test("le bloc « application » attend la réponse du courtier ; sans cadre, rien ne change", () => {
  for (const ecranId of ["travailler", "accueil"]) {
    for (const courtier of [undefined, null, "present"]) {
      assert.equal(offre(ecranId, courtier), true, `${ecranId} ${courtier}`);
    }
    for (const courtier of ["attendu", "injoignable"]) {
      assert.equal(offre(ecranId, courtier), false, `${ecranId} ${courtier}`);
      // Un démarrage déjà en cours garde sa progression.
      assert.equal(offre(ecranId, courtier, true), true, `${ecranId} ${courtier} en cours`);
    }
  }
});
