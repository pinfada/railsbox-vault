/**
 * Épinglage scellé de l'éditeur (#347, ADR 0059 § 2 & § 4).
 *
 * L'épinglage de l'éditeur et le plus haut plancher signé vu sont rangés sous sceau HMAC-SHA-256
 * dérivé de la clé du coffre (domaine séparé de celui du descripteur scellé et des domaines AEAD
 * de l'ADR 0033). Jamais en clair, jamais substituable, plancher strictement monotone.
 */

import assert from "node:assert/strict";
import test from "node:test";

import {
  DOMAINE_DE_L_EPINGLAGE,
  EpinglageEditeurRefuse,
  MAGIE_DE_L_EPINGLAGE_SCELLE,
  deriverCleDEpinglageEditeur,
  mettreAJourLEpinglageScelle,
  ouvrirLEpinglageScelle,
  scellerLEpinglage,
} from "../../src/coquille/epinglage-editeur.mjs";
import { IDENTITE_REFERENCE } from "../../src/coquille/identite-editeur.mjs";
import { CODES_REFUS_COQUILLE as C } from "../../src/coquille/refus-de-coquille.mjs";
import { deriverCleDeScellementDuDescripteur } from "../../src/vm/derivation/cle-du-descripteur-scelle.mjs";

const DEK_A = new Uint8Array(32).fill(0x41);
const DEK_B = new Uint8Array(32).fill(0x42);
const VOLUME_A = "0123456789abcdef0123456789abcdef";
const VOLUME_B = "fedcba9876543210fedcba9876543210";
const DATE = 1_764_800_000_000;

test("la clé d'épinglage est non extractible et séparée du domaine du descripteur scellé", async () => {
  assert.equal(DOMAINE_DE_L_EPINGLAGE, "epinglage-editeur");
  const cleEpinglage = await deriverCleDEpinglageEditeur({
    cleMaitresse: DEK_A,
    identifiantVolume: VOLUME_A,
  });
  assert.equal(cleEpinglage.extractable, false);
  assert.equal(cleEpinglage.algorithm.name, "HMAC");

  // Un épinglage scellé avec la clé d'épinglage ne s'ouvre PAS avec la clé du descripteur scellé.
  const cleDescripteur = await deriverCleDeScellementDuDescripteur({
    cleMaitresse: DEK_A,
    identifiantVolume: VOLUME_A,
  });
  const octets = await scellerLEpinglage({
    epinglage: IDENTITE_REFERENCE,
    plancherSigne: "1.0.0",
    epingleLe: DATE,
    cle: cleEpinglage,
  });
  await assert.rejects(
    () => ouvrirLEpinglageScelle({ octets, cle: cleDescripteur }),
    (e) => e instanceof EpinglageEditeurRefuse && e.contexte.raison === "sceau",
  );
});

test("aller-retour scellé : identité, plancher signé et date sont relus intacts", async () => {
  const cle = await deriverCleDEpinglageEditeur({
    cleMaitresse: DEK_A,
    identifiantVolume: VOLUME_A,
  });
  const octets = await scellerLEpinglage({
    epinglage: IDENTITE_REFERENCE,
    plancherSigne: null,
    epingleLe: DATE,
    cle,
  });
  assert.equal(new TextDecoder().decode(octets.subarray(0, 8)), MAGIE_DE_L_EPINGLAGE_SCELLE);
  const ouvert = await ouvrirLEpinglageScelle({ octets, cle });
  assert.deepEqual(ouvert, {
    epinglage: IDENTITE_REFERENCE,
    plancherSigne: null,
    epingleLe: DATE,
  });
});

test("un épinglage altéré, tronqué, en clair ou d'un autre coffre est refusé", async () => {
  const cleA = await deriverCleDEpinglageEditeur({
    cleMaitresse: DEK_A,
    identifiantVolume: VOLUME_A,
  });
  const cleB = await deriverCleDEpinglageEditeur({
    cleMaitresse: DEK_B,
    identifiantVolume: VOLUME_A,
  });
  const cleAutreVolume = await deriverCleDEpinglageEditeur({
    cleMaitresse: DEK_A,
    identifiantVolume: VOLUME_B,
  });
  const octets = await scellerLEpinglage({
    epinglage: IDENTITE_REFERENCE,
    plancherSigne: "1.2.0",
    epingleLe: DATE,
    cle: cleA,
  });

  // Un bit altéré dans la charge → refus sceau
  const altere = new Uint8Array(octets);
  altere[25] ^= 0x01;
  await assert.rejects(
    () => ouvrirLEpinglageScelle({ octets: altere, cle: cleA }),
    (e) =>
      e instanceof EpinglageEditeurRefuse &&
      e.code === C.editeurInattendu &&
      e.contexte.raison === "sceau",
  );

  // Mauvaise clé / autre volume → refus sceau
  await assert.rejects(
    () => ouvrirLEpinglageScelle({ octets, cle: cleB }),
    (e) => e instanceof EpinglageEditeurRefuse && e.contexte.raison === "sceau",
  );
  await assert.rejects(
    () => ouvrirLEpinglageScelle({ octets, cle: cleAutreVolume }),
    (e) => e instanceof EpinglageEditeurRefuse && e.contexte.raison === "sceau",
  );

  // JSON en clair (sans magie ni sceau) → refus format
  const enClair = new TextEncoder().encode(
    JSON.stringify({ epinglage: IDENTITE_REFERENCE, plancherSigne: null }),
  );
  await assert.rejects(
    () => ouvrirLEpinglageScelle({ octets: enClair, cle: cleA }),
    (e) => e instanceof EpinglageEditeurRefuse && e.contexte.raison === "format",
  );

  // Tronqué → refus format
  await assert.rejects(
    () => ouvrirLEpinglageScelle({ octets: octets.subarray(0, 30), cle: cleA }),
    (e) => e instanceof EpinglageEditeurRefuse && e.contexte.raison === "format",
  );
});

test("mise à jour de l'épinglage : refuse toute substitution d'éditeur et tout recul de plancher", async () => {
  const cle = await deriverCleDEpinglageEditeur({
    cleMaitresse: DEK_A,
    identifiantVolume: VOLUME_A,
  });
  const initial = {
    epinglage: IDENTITE_REFERENCE,
    plancherSigne: "1.4.0",
    epingleLe: DATE,
  };

  // Relever le plancher avec la même identité → accepté
  const octetsMaj = await mettreAJourLEpinglageScelle({
    precedent: initial,
    epinglage: IDENTITE_REFERENCE,
    plancherSigne: "1.5.0",
    epingleLe: DATE + 1000,
    cle,
  });
  const relu = await ouvrirLEpinglageScelle({ octets: octetsMaj, cle });
  assert.equal(relu.plancherSigne, "1.5.0");

  // Substitution d'éditeur (autre dépôt ou autre idDepot) → refusée
  await assert.rejects(
    () =>
      mettreAJourLEpinglageScelle({
        precedent: initial,
        epinglage: { ...IDENTITE_REFERENCE, depot: "evil/railsbox-vault" },
        plancherSigne: "1.5.0",
        epingleLe: DATE + 1000,
        cle,
      }),
    (e) => e instanceof EpinglageEditeurRefuse && e.contexte.raison === "substitution",
  );
  await assert.rejects(
    () =>
      mettreAJourLEpinglageScelle({
        precedent: initial,
        epinglage: { ...IDENTITE_REFERENCE, idDepot: "999999999" },
        plancherSigne: "1.5.0",
        epingleLe: DATE + 1000,
        cle,
      }),
    (e) => e instanceof EpinglageEditeurRefuse && e.contexte.raison === "substitution",
  );

  // Recul du plancher signé (ou effacement vers null) → refusé
  await assert.rejects(
    () =>
      mettreAJourLEpinglageScelle({
        precedent: initial,
        epinglage: IDENTITE_REFERENCE,
        plancherSigne: "1.3.9",
        epingleLe: DATE + 1000,
        cle,
      }),
    (e) => e instanceof EpinglageEditeurRefuse && e.contexte.raison === "recul-plancher",
  );
  await assert.rejects(
    () =>
      mettreAJourLEpinglageScelle({
        precedent: initial,
        epinglage: IDENTITE_REFERENCE,
        plancherSigne: null,
        epingleLe: DATE + 1000,
        cle,
      }),
    (e) => e instanceof EpinglageEditeurRefuse && e.contexte.raison === "recul-plancher",
  );
});
