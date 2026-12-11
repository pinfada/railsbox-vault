// La PRÉPARATION d'un démarrage et le CONSTAT de la page, avec le repli hors connexion (#247, D1g).
//
// Scindé de `application-de-reference.mjs` (691 lignes avant D1g, seuil d'alerte de 700) : le fichier ne
// pouvait plus accueillir la lecture du descripteur rangé, son refus typé et son rangement. Ce module
// enchaîne ce que `demarrerLaVm` et `dephasagePourLaPage` font AVANT tout boot : lire le descripteur
// (l'origine d'abord, le rangé seulement si elle est injoignable), décider du déphasage, refuser.

import {
  constaterLeDephasage,
  decisionPubliee,
  preparerLeDemarrage,
} from "./mise-a-jour-applicative.mjs";
import { lireLeDescripteur } from "./descripteur-applicatif.mjs";
import {
  appliquerLaDistribution,
  chargerLaRacine,
  lireLEtatDEpinglage,
} from "./distribution-du-demarrage.mjs";
import { IDENTITE_REFERENCE } from "./identite-editeur.mjs";
import { resoudreFragment } from "./lien-distribution.mjs";
import {
  horsConnexionPublie,
  lireLeDescripteurDuDemarrage,
  rangerLeDescripteur,
  refusDuRepli,
} from "./hors-connexion.mjs";
import { CODES_REFUS_COQUILLE as C, messageDeRefus } from "./refus-de-coquille.mjs";
import { ouvrirLeMagasinOpfs } from "../vm/magasin-opfs.mjs";

/** Un démarrage REFUSÉ par le déphasage, avant ou pendant le boot : son code, son message, la décision. */
export function refusDeDemarrage(code, prepare) {
  return { demarree: false, code, motif: messageDeRefus(code), dephasage: prepare.dephasage };
}

/**
 * Résout le fragment effectif d'un démarrage/constat :
 *  - un fragment de distribution mal formé refuse immédiatement (sans réseau) ;
 *  - un coffre déjà épinglé sur un dépôt tiers, rouvert sans fragment (car le fragment a été effacé
 *    de l'URL à la création, ADR 0059 § 6), lit le relais de son dépôt épinglé ;
 *  - si un `&tag=` explicite était demandé dans le lien, il est exigé à la vérification.
 */
function fragmentEtTagEffectifs(fragment, etat) {
  const resolu = resoudreFragment(fragment);
  if (resolu.mode === "refus") return { refus: C.distributionNonSignee };
  if (resolu.mode === "distribution") {
    return { fragmentEffectif: fragment, tagAttendu: resolu.lien.tag };
  }
  if (
    fragment === "" &&
    etat !== null &&
    etat.epinglage?.depot !== undefined &&
    etat.epinglage.depot !== IDENTITE_REFERENCE.depot
  ) {
    return { fragmentEffectif: `#ouvrir=github.com/${etat.epinglage.depot}`, tagAttendu: null };
  }
  return { fragmentEffectif: fragment, tagAttendu: null };
}

/**
 * Si le coffre a un éditeur ÉPINGLÉ (#347, ADR 0059), vérifie que le descripteur lu est SIGNÉ par lui.
 * Rend `{ lu }` — enrichi de la distribution vérifiée, à ranger avec le descripteur — ou `{ refus }`.
 * Sans épinglage (`etat === null`), ou sans descripteur à juger, `lu` passe tel quel : rien ne change.
 */
async function distributionVerifiee({
  lu,
  etat,
  tagAttendu = null,
  distribution,
  cleDeVolume,
  magasin,
  persister,
}) {
  if (etat === null || lu.present !== true) return { lu };
  const verdict = await appliquerLaDistribution({
    lu,
    etat,
    tagAttendu: tagAttendu ?? lu.tag ?? null,
    racine: distribution.racine ?? chargerLaRacine,
    verifierBundle: distribution.verifierBundle,
    magasin,
    cleDeVolume,
    persister,
  });
  return verdict.ok
    ? { lu: { ...lu, distribution: verdict.distribution } }
    : { refus: verdict.code };
}

/**
 * LIT le descripteur et PRÉPARE le démarrage. Rend `{ lu, prepare }` pour poursuivre, ou `{ rendu }` :
 * la réponse d'un démarrage refusé avant tout boot, qui n'a écrit aucun octet du volume.
 *
 * L'ordre est celui de la défiance : injoignable sans rangé accepté, d'abord ; puis la décision de
 * déphasage (ADR 0042) — qui confronte le rangé à la version du volume ; puis, hors connexion, le
 * coffre sans volume : l'installation demande la graine, que le magasin ne garde pas.
 *
 * **La distribution signée (#347) passe AVANT la décision de déphasage** : si le coffre a un éditeur
 * épinglé, `application.json` est vérifié (signature, sujet, identité, plancher) avant que le manifeste
 * du volume ne soit lu — donc avant toute admission, installation ou migration. Sans épinglage, rien
 * de ceci ne s'exécute.
 *
 * @param {{ cleDeVolume: () => Promise<Uint8Array>, nom: string, miseAJour: boolean,
 *           delaiMs: number, lire?: Function, lireManifeste?: Function,
 *           distribution?: { magasin?: object | null, racine?: object | (() => Promise<object>),
 *                            verifierBundle?: Function } }} entrees
 *   `lire`, `lireManifeste` et `distribution` sont injectés par les épreuves ; le produit n'en passe aucun.
 */
export async function lireEtPreparer({
  cleDeVolume,
  nom,
  miseAJour,
  delaiMs,
  lire = lireLeDescripteurDuDemarrage,
  lireManifeste,
  fragment = "",
  distribution = {},
}) {
  // L'ÉPINGLAGE est lu d'abord : il décide si la lecture réclame les octets signés et le bundle.
  const magasin = distribution.magasin === undefined ? ouvrirLeMagasinOpfs() : distribution.magasin;
  const etat = await lireLEtatDEpinglage({ magasin, cleDeVolume });
  if (etat?.refus !== undefined) return { rendu: refusDeDemarrage(etat.refus, {}) };
  const lien = fragmentEtTagEffectifs(fragment, etat);
  if (lien.refus !== undefined) return { rendu: refusDeDemarrage(lien.refus, {}) };
  // L'origine d'abord ; le descripteur rangé et scellé seulement si elle est INJOIGNABLE (#247, D1g).
  const lue = await lire({
    cleDeVolume,
    ...(lien.fragmentEffectif === "" ? {} : { fragment: lien.fragmentEffectif }),
    ...(etat === null ? {} : { distribution: true }),
  });
  if (lue.horsConnexion === true && lue.present === false) {
    return { rendu: refusDeDemarrage(lue.code, {}) };
  }
  // La SIGNATURE précède le déphasage (#347) : un descripteur non signé par l'éditeur épinglé n'est pas
  // décidé, il est refusé — sans qu'un octet du volume n'ait été lu.
  const verifiee = await distributionVerifiee({
    lu: lue,
    etat,
    tagAttendu: lien.tagAttendu,
    distribution,
    cleDeVolume,
    magasin,
    persister: true,
  });
  if (verifiee.refus !== undefined) return { rendu: refusDeDemarrage(verifiee.refus, {}) };
  const { lu } = verifiee;
  // Le DÉPHASAGE est décidé ICI, avant toute installation et tout boot (#236 T2, ADR 0042) : le
  // manifeste du coffre est lu, confronté au descripteur, et un refus rend la main sans qu'un octet
  // du volume ait été écrit.
  const prepare = await preparerLeDemarrage({ lu, nom, miseAJour, delaiMs, lireManifeste });
  if (prepare.sansApplication) return { rendu: { demarree: false, motif: prepare.motif } };
  if (prepare.refus !== undefined) return { rendu: refusDeDemarrage(prepare.refus, prepare) };
  const refus = refusDuRepli({ lu, manifeste: prepare.manifeste });
  if (refus !== null) return { rendu: refusDeDemarrage(refus, prepare) };
  return { lu, prepare };
}

/** La décision publiée d'un refus du repli : aucun coffre, aucune version, un code — et rien à démarrer. */
function refusPublieHorsConnexion(code) {
  return {
    issue: "refus",
    code,
    coffre: null,
    servie: null,
    migration: false,
    plusTard: false,
    reprise: false,
    cible: null,
    horsConnexion: null,
  };
}

/** Lit le descripteur pour le constat : l'origine d'abord ; le rangé seulement avec la clé du coffre. */
function lireLePourLaPage({ lire, cleDeVolume, recuperer, magasin, fragment, surDemande }) {
  if (lire !== undefined) return lire({ cleDeVolume, fragment, ...surDemande });
  if (cleDeVolume === undefined) return lireLeDescripteur({ recuperer, fragment });
  return lireLeDescripteurDuDemarrage({
    cleDeVolume,
    ...(recuperer === undefined ? {} : { recuperer }),
    ...(magasin === undefined ? {} : { magasin }),
    fragment,
    ...surDemande,
  });
}

/**
 * Ce que la PAGE apprend du déphasage, après le déverrouillage et avant tout boot (#236 T2) : la
 * décision publiée — refus, ou bloc « Mettre à jour l'application » — et, si l'origine est injoignable,
 * la date de la dernière vérification de la version gardée. Rien n'est écrit, rien n'est booté ; le
 * démarrage REDÉCIDE de lui-même, la page n'est pas crue.
 *
 * Sans clé du coffre, pas de repli : le descripteur rangé est scellé sous elle.
 */
export async function constaterPourLaPage(entrees) {
  const { nom, cleDeVolume, magasin, lireManifeste, fragment = "", distribution = {} } = entrees;
  const magasinDePin = distribution.magasin ?? magasin;
  // Sans clé du coffre, l'épinglage — scellé sous elle — ne se lit pas : la page ne vérifie rien, et le
  // démarrage REDÉCIDE de lui-même (#347).
  const etat =
    cleDeVolume === undefined
      ? null
      : await lireLEtatDEpinglage({
          cleDeVolume,
          ...(magasinDePin === undefined ? {} : { magasin: magasinDePin }),
        });
  if (etat?.refus !== undefined) return refusPublieHorsConnexion(etat.refus);
  const lien = fragmentEtTagEffectifs(fragment, etat);
  if (lien.refus !== undefined) return refusPublieHorsConnexion(lien.refus);
  const surDemande = etat === null ? {} : { distribution: true };
  const lue = await lireLePourLaPage({ ...entrees, fragment: lien.fragmentEffectif, surDemande });
  // Le constat NE PERSISTE RIEN : seul le démarrage écrit le plancher.
  const verifiee = await distributionVerifiee({
    lu: lue,
    etat,
    tagAttendu: lien.tagAttendu,
    distribution,
    cleDeVolume,
    magasin: magasinDePin,
    persister: false,
  });
  if (verifiee.refus !== undefined) return refusPublieHorsConnexion(verifiee.refus);
  const { lu } = verifiee;
  const { decision, manifeste } = await constaterLeDephasage({
    lu,
    nom,
    ...(lireManifeste === undefined ? {} : { lireManifeste }),
  });
  const refus = refusDuRepli({ lu, manifeste });
  if (refus !== null) return refusPublieHorsConnexion(refus);
  return { ...decisionPubliee(decision), horsConnexion: horsConnexionPublie(lu) };
}

/**
 * Ce qui précède l'inscription de l'intention, une fois TOUT acquis et vérifié : le rangement du
 * descripteur (jamais avant : #247, décision n° 5), sauf hors connexion, où il vient d'être lu du
 * magasin et n'a rien de neuf à y mettre.
 *
 * `distributionSignee` (#347) : les octets signés et le bundle, rangés avec le descripteur pour le
 * revérifier hors connexion — `null` sans épinglage.
 *
 * @param {{ horsConnexion: object | null, cleDeVolume: () => Promise<Uint8Array>,
 *           descripteur: object, runtime: { manifesteV86: object },
 *           distributionSignee?: { octets: Uint8Array, bundle: object } | null }} entrees
 */
export function rangementAvantLIntention({
  horsConnexion,
  cleDeVolume,
  descripteur,
  runtime,
  distributionSignee = null,
  magasin = ouvrirLeMagasinOpfs(),
}) {
  return async ({ reserveComplete }) => {
    if (horsConnexion !== null) return;
    await rangerLeDescripteur({
      magasin,
      cleDeVolume,
      descripteur,
      manifesteV86: runtime.manifesteV86,
      complet: reserveComplete,
      distribution: distributionSignee,
    });
  };
}

/** Le refus typé d'un artefact absent hors connexion, ou `null` : toute autre erreur n'est pas de ce module. */
export function refusDeLArtefactAbsent(erreur) {
  return erreur?.code === C.horsLigneArtefactAbsent ? erreur.code : null;
}
