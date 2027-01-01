// La DISTRIBUTION SIGNÉE au DÉMARRAGE (#347, tranche 3 ; ADR 0059 §§ 2, 4, 9) : ce qui branche le
// vérificateur de la tranche 2 (`distribution-signee.mjs`) sur la décision de déphasage (ADR 0042).
//
// ## Quand elle s'applique : un éditeur ÉPINGLÉ, et seulement alors
//
// L'épinglage est un fichier SCELLÉ du magasin (`epinglage.scelle`, `epinglage-editeur.mjs`) : l'identité
// de l'éditeur et le plus haut plancher signé vu. Sans ce fichier — tous les coffres d'avant —, rien de
// ceci ne s'exécute : ni octets exacts demandés, ni bundle lu, ni racine chargée. Avec lui, `application
// .json` doit être SIGNÉ par cet éditeur, AVANT que le déphasage ne soit décidé : donc avant toute
// admission, installation ou migration.
//
// **Un fichier d'épinglage qui existe mais ne s'ouvre pas (sceau, format, contenu, lecture) REFUSE.** Il
// ne vaut jamais « non épinglé » : ce serait laisser une altération défaire ce que l'épinglage ferme.
//
// ## Ce qui est vérifié, et sur quoi
//
// L'étiquette est celle de la version SIGNÉE (`v<application.version>` lue des octets reçus) : la
// signature lie le certificat à `refs/tags/<tag>` et `verifierIdentiteEditeur` exige `version = tag`.
// Un tag choisi par l'appelant (URL `#ouvrir=…@v1.2.0`) est l'affaire de la tranche 4.
// Les octets vérifiés sont ceux d'où l'objet à décider est tiré : l'objet servi doit égaler leur lecture.
//
// Hors connexion, les octets et le bundle rangés repassent par la MÊME vérification. Après « Plus
// tard », le descripteur rangé doit être exactement celui du paquet précédent qu'ils désignent.
//
// ## Le plancher : persisté AVANT la décision, monotone
//
// Un plancher signé plus haut que celui vu est rangé dès la vérification, même si la version est ensuite
// refusée (le plancher d'une ancienne version signée reste signé). Il ne recule jamais. Le constat de la
// page ne persiste RIEN (`persister: false`) : seul le démarrage écrit.

import {
  adresseDuDescripteur,
  formeDuDescripteur,
  SUFFIXE_DU_BUNDLE,
} from "./descripteur-applicatif.mjs";
import { comparerVersions, PAQUETS_SERVIS } from "./dephasage.mjs";
import { verifierDistributionSignee } from "./distribution-signee.mjs";
import {
  deriverCleDEpinglageEditeur,
  mettreAJourLEpinglageScelle,
  ouvrirLEpinglageScelle,
  scellerLEpinglage,
} from "./epinglage-editeur.mjs";
import { IDENTIFIANT_DU_COFFRE } from "./identites-du-coffre.mjs";
import { descripteurDuPaquet } from "./mise-a-jour-applicative.mjs";
import { CODES_REFUS_COQUILLE as C } from "./refus-de-coquille.mjs";
import { ouvrirLeMagasinOpfs } from "../vm/magasin-opfs.mjs";

/** L'adresse du bundle d'une distribution : à côté du descripteur qu'il signe. */
export const adresseDuBundle = (fragment = "") =>
  adresseDuDescripteur(fragment) + SUFFIXE_DU_BUNDLE;

const ADRESSE_DE_LA_RACINE = new URL("../../vendor/sigstore/trusted_root.json", import.meta.url)
  .href;

/**
 * La racine de confiance EMBARQUÉE, lue de l'origine de la coquille (épinglée par la réserve du Service
 * Worker, ADR 0048 § 3 : hors connexion, elle vient de la réserve). Jamais d'une autre origine.
 *
 * @param {{ recuperer?: typeof fetch }} [options]
 */
export async function chargerLaRacine({ recuperer = globalThis.fetch } = {}) {
  const reponse = await recuperer(ADRESSE_DE_LA_RACINE, { redirect: "error" });
  if (!reponse.ok) throw new Error(`racine de confiance indisponible (${reponse.status})`);
  return reponse.json();
}

const refus = (raison, code = C.distributionNonSignee, supplement = {}) =>
  Object.freeze({ ok: false, code, raison, ...supplement });

/** La clé HMAC de l'épinglage, dérivée de la clé du coffre — qui est effacée dès que c'est fait. */
async function cleDEpinglage(cleDeVolume) {
  const dek = await cleDeVolume();
  try {
    return await deriverCleDEpinglageEditeur({
      cleMaitresse: dek,
      identifiantVolume: IDENTIFIANT_DU_COFFRE,
    });
  } finally {
    dek.fill(0);
  }
}

/**
 * L'ÉTAT d'épinglage du coffre : `null` (aucun fichier : un coffre non épinglé, ou pas de magasin),
 * `{ epinglage, plancherSigne, epingleLe }`, ou `{ refus, raison }` — un fichier qui existe mais ne
 * s'ouvre pas ne vaut JAMAIS « non épinglé ».
 *
 * @param {{ magasin?: object | null, cleDeVolume: () => Promise<Uint8Array> }} entrees
 */
export async function lireLEtatDEpinglage({ magasin = ouvrirLeMagasinOpfs(), cleDeVolume }) {
  if (!magasin?.lireLEpinglageScelle) return null;
  let octets;
  try {
    octets = await magasin.lireLEpinglageScelle();
  } catch {
    return { refus: C.distributionNonSignee, raison: "epinglage-illisible" };
  }
  if (octets === null) return null;
  try {
    return Object.freeze(
      await ouvrirLEpinglageScelle({ octets, cle: await cleDEpinglage(cleDeVolume) }),
    );
  } catch (erreur) {
    return {
      refus: C.distributionNonSignee,
      raison: `epinglage-${erreur?.contexte?.raison ?? "illisible"}`,
    };
  }
}

/**
 * RANGE l'épinglage : le PREMIER (l'éditeur et le plancher), ou la mise à jour d'un épinglage existant
 * — jamais un autre éditeur à sa place, jamais un plancher qui recule (`mettreAJourLEpinglageScelle`).
 * Ne lève jamais pour un refus ou une écriture manquée.
 *
 * @param {{ magasin: object | null, cleDeVolume: () => Promise<Uint8Array>, epinglage: object,
 *           plancherSigne?: string | null, maintenant?: () => number }} entrees
 * @returns {Promise<"range" | "refuse" | "absent" | "echec">}
 */
export async function rangerLEpinglage({
  magasin,
  cleDeVolume,
  epinglage,
  plancherSigne = null,
  maintenant = Date.now,
}) {
  if (!magasin?.ecrireLEpinglageScelle) return "absent";
  // Un épinglage ABÎMÉ (`{ refus }`) n'est pas remplacé : `mettreAJourLEpinglageScelle` le refuse
  // (`EpinglageEditeurRefuse`), et c'est « refuse ».
  const precedent = await lireLEtatDEpinglage({ magasin, cleDeVolume });
  try {
    const cle = await cleDEpinglage(cleDeVolume);
    const octets =
      precedent === null
        ? await scellerLEpinglage({ epinglage, plancherSigne, epingleLe: maintenant(), cle })
        : await mettreAJourLEpinglageScelle({
            precedent,
            epinglage,
            plancherSigne,
            epingleLe: precedent.epingleLe,
            cle,
          });
    return (await magasin.ecrireLEpinglageScelle(octets)) ? "range" : "echec";
  } catch (erreur) {
    return erreur?.name === "EpinglageEditeurRefuse" ? "refuse" : "echec";
  }
}

/** Ce que la signature couvre : en ligne, les octets lus et le bundle voisin ; hors ligne, ceux rangés. */
function distributionDe(lu) {
  if (lu.horsConnexion !== undefined) return lu.distribution ?? null;
  const bundle = lu.bundle;
  return lu.octets instanceof Uint8Array && bundle !== null && typeof bundle === "object"
    ? { octets: lu.octets, bundle }
    : null;
}

/** La version et l'objet lus des octets signés, ou `null` : ce ne sont pas un descripteur JSON versionné. */
function descripteurDesOctets(octets) {
  try {
    const objet = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(octets));
    const version = objet?.application?.version;
    return typeof version === "string" ? { objet, version } : null;
  } catch {
    return null;
  }
}

/** Le repli sans étiquette explicite peut relire le résultat exact de « Plus tard ». */
function descripteurNonConcordant(lu, lue, tagAttendu) {
  const retenu = JSON.stringify(lu.descripteur);
  const descripteurDifferent = JSON.stringify(lue.objet) !== retenu;
  return (
    descripteurDifferent &&
    (lu.horsConnexion === undefined ||
      tagAttendu !== null ||
      lue.objet.precedent === undefined ||
      !formeDuDescripteur(lue.objet, {
        prefixeAttendu: lu.descripteur.prefixeDesArtefacts,
        autoriserParametres: true,
      }).valide ||
      JSON.stringify(descripteurDuPaquet(lue.objet, PAQUETS_SERVIS.precedent)) !== retenu)
  );
}

/** Le plancher à persister, ou `null` : celui qui dépasse le plancher vu. */
function plancherARelever(nouveauPlancher, plancherVu) {
  if (typeof nouveauPlancher !== "string") return null;
  return plancherVu === null || comparerVersions(nouveauPlancher, plancherVu) > 0
    ? nouveauPlancher
    : null;
}

/** La racine (objet, ou fonction qui la charge), ou `null` si elle ne se charge pas. */
async function racineDe(racine) {
  try {
    return typeof racine === "function" ? await racine() : racine;
  } catch {
    return null;
  }
}

/**
 * VÉRIFIE la distribution d'un descripteur lu, contre l'éditeur épinglé, et persiste le plancher.
 *
 * Rend `{ ok: true, version, distribution, nouveauPlancher }`, ou `{ ok: false, code, raison }`. Ne
 * lève pas pour un refus : un code typé du registre. Une version refusée qui RELÈVE le plancher — signée
 * par l'éditeur, mais sous son propre plancher — rend aussi `plancherSigne` : la version installée se juge
 * contre lui, même quand rien n'est persisté ou que l'écriture a manqué (#563).
 *
 * @param {{ lu: object, etat: { epinglage: object, plancherSigne: string | null },
 *           racine: object | (() => Promise<object>), verifierBundle?: Function,
 *           magasin?: object | null, cleDeVolume: () => Promise<Uint8Array>,
 *           persister?: boolean }} entrees
 */
export async function appliquerLaDistribution({
  lu,
  etat,
  tagAttendu = null,
  racine,
  verifierBundle,
  magasin,
  cleDeVolume,
  persister = true,
}) {
  const signee = distributionDe(lu);
  if (signee === null) return refus("bundle-absent");
  const lue = descripteurDesOctets(signee.octets);
  if (lue === null) return refus("descripteur-illisible");
  if (descripteurNonConcordant(lu, lue, tagAttendu)) return refus("descripteur-different");
  const racineChargee = await racineDe(racine);
  if (racineChargee === null) return refus("racine-illisible");
  const verdict = await verifierDistributionSignee(
    {
      bundle: signee.bundle,
      octets: signee.octets,
      racine: racineChargee,
      epinglage: etat.epinglage,
      tag: tagAttendu ?? `v${lue.version}`,
      plancherVu: etat.plancherSigne,
    },
    { verifierBundle },
  );
  const releve = plancherARelever(verdict.nouveauPlancher, etat.plancherSigne);
  if (persister && releve !== null) {
    const { epinglage } = etat;
    await rangerLEpinglage({ magasin, cleDeVolume, epinglage, plancherSigne: releve });
  }
  return verdictPourLePaquet(lu, verdict, releve, signee);
}

/** Après le verdict de la signature, le plancher juge aussi la version du paquet démarré. */
function verdictPourLePaquet(lu, verdict, releve, signee) {
  if (!verdict.ok) {
    return refus(verdict.raison, verdict.code, releve === null ? {} : { plancherSigne: releve });
  }
  if (
    verdict.nouveauPlancher !== null &&
    comparerVersions(lu.descripteur.application.version, verdict.nouveauPlancher) < 0
  ) {
    return refus(
      "version-sous-plancher",
      C.applicationAnterieure,
      releve === null ? {} : { plancherSigne: releve },
    );
  }
  return Object.freeze({
    ok: true,
    version: verdict.version,
    distribution: signee,
    nouveauPlancher: verdict.nouveauPlancher,
  });
}
