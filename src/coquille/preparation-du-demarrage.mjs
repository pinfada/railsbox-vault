// La PRÉPARATION d'un démarrage et le CONSTAT de la page, avec le repli hors connexion (#247, D1g).
//
// Scindé de `application-de-reference.mjs` (691 lignes avant D1g, seuil d'alerte de 700) : le fichier ne
// pouvait plus accueillir la lecture du descripteur rangé, son refus typé et son rangement. Ce module
// enchaîne ce que `demarrerLaVm` et `dephasagePourLaPage` font AVANT tout boot : lire le descripteur
// (l'origine d'abord, le rangé seulement si elle est injoignable), décider du déphasage, refuser.
//
// ## Une version REFUSÉE n'arrête pas la version INSTALLÉE (#563, ADR 0059 § 3)
//
// Quand l'éditeur est épinglé et que la version servie est refusée par la vérification, la version
// installée est relue exactement comme hors connexion : descripteur scellé sous la clé du coffre,
// signature, identité épinglée, plancher — celui que la version refusée a pu relever compris. Si elle ne
// passe pas, le refus de la version servie reste le seul dit. De la version refusée, rien ne sert : ni ses
// octets, ni son paquet, ni sa version. Une origine qui répond par une erreur n'ouvre toujours aucun repli
// (ADR 0046) : ici, c'est la vérification qui a refusé.

import {
  constaterLeDephasage,
  decisionPubliee,
  preparerLeDemarrage,
} from "./mise-a-jour-applicative.mjs";
import { lireLeDescripteur } from "./descripteur-applicatif.mjs";
import { relireLaDistributionDeCreation } from "./creation-epinglage.mjs";
import {
  appliquerLaDistribution,
  chargerLaRacine,
  lireLEtatDEpinglage,
} from "./distribution-du-demarrage.mjs";
import { resoudreFragment } from "./lien-distribution.mjs";
import { ISSUES_DU_DEPHASAGE } from "./dephasage.mjs";
import {
  distributionRefuseePubliee,
  horsConnexionPublie,
  lireLeDescripteurDuDemarrage,
  lireLeDescripteurInstalle,
  rangerLeDescripteur,
  refusDuRepli,
} from "./hors-connexion.mjs";
import { CODES_REFUS_COQUILLE as C, messageDeRefus } from "./refus-de-coquille.mjs";
import { ouvrirLeMagasinOpfs } from "../vm/magasin-opfs.mjs";

/**
 * Un démarrage REFUSÉ par le déphasage, avant ou pendant le boot : son code, son message, la décision.
 *
 * `prepare.distributionRefusee` (#563) : la version servie a été refusée, et c'est la version installée
 * qui ne peut pas démarrer. Un fichier qui lui manque ne se dit pas « l'adresse ne répond pas » : le
 * refus de la version servie est dit, et sa conduite dit que rien ne démarre.
 */
export function refusDeDemarrage(code, prepare) {
  const { dephasage, distributionRefusee } = prepare;
  const dit =
    distributionRefusee !== undefined && code === C.horsLigneArtefactAbsent
      ? distributionRefusee
      : code;
  return { demarree: false, code: dit, motif: messageDeRefus(dit), dephasage };
}

/**
 * Le code à DIRE quand la version installée, relue à la place d'une version refusée, ne démarre pas.
 *
 * C'est celui de la version refusée : les codes du déphasage et du hors connexion parlent de ce que
 * l'adresse sert, ou de son silence, et seraient faux ici. Deux exceptions, vraies telles quelles : une
 * mise à jour que la personne doit reprendre ou demander, et une migration interrompue sans suite.
 *
 * @param {{ lu: object, code: string, issue?: string }} entrees
 */
function codeSousUneVersionRefusee({ lu, code, issue }) {
  if (lu.distributionRefusee === undefined) return code;
  if (issue === ISSUES_DU_DEPHASAGE.miseAJour || code === C.miseAJourInterrompue) return code;
  return lu.distributionRefusee;
}

/**
 * Résout le fragment effectif d'un démarrage/constat :
 *  - un lien de distribution mal formé ou présenté sans épinglage refuse avant toute lecture réseau ;
 *  - un coffre déjà épinglé, y compris sur la référence, rouvert sans fragment (car le fragment a
 *    été effacé de l'URL à la création, ADR 0059 § 6), lit le relais de son dépôt authentifié ;
 *  - si un `&tag=` explicite était demandé dans le lien, il est exigé à la vérification.
 */
function fragmentEtTagEffectifs(fragment, etat) {
  const resolu = resoudreFragment(fragment);
  if (resolu.mode === "refus") return { refus: C.distributionNonSignee };
  if (resolu.mode === "distribution") {
    if (etat === null) return { refus: C.distributionNonSignee };
    const depotEpingle = etat.epinglage?.depot;
    const memeDepot = depotEpingle?.toLowerCase() === resolu.lien.depot.toLowerCase();
    return {
      fragmentEffectif: memeDepot
        ? `#ouvrir=github.com/${depotEpingle}${resolu.lien.tag === null ? "" : `&tag=${resolu.lien.tag}`}`
        : fragment,
      tagAttendu: resolu.lien.tag,
    };
  }
  if (fragment === "" && etat !== null && etat.epinglage?.depot !== undefined) {
    return { fragmentEffectif: `#ouvrir=github.com/${etat.epinglage.depot}`, tagAttendu: null };
  }
  return { fragmentEffectif: fragment, tagAttendu: null };
}

/**
 * Si le coffre a un éditeur ÉPINGLÉ (#347, ADR 0059), vérifie que le descripteur lu est SIGNÉ par lui.
 * Rend `{ lu }` — enrichi de la distribution vérifiée, à ranger avec le descripteur — ou `{ refus }`.
 * Sans épinglage (`etat === null`), ou sans descripteur à juger, `lu` passe tel quel : rien ne change.
 *
 * Le refus d'une version SERVIE rend aussi `installee` : l'état d'épinglage sous lequel juger la version
 * installée, avec le plancher que la version refusée a pu relever (#563).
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
  if (verdict.ok) {
    // Le plancher EFFECTIF suit la lecture : la décision le tient sur le paquet qu'elle fait démarrer.
    const { distribution: signee, nouveauPlancher } = verdict;
    return { lu: { ...lu, distribution: signee, plancherSigne: nouveauPlancher } };
  }
  if (lu.horsConnexion !== undefined) return { refus: verdict.code };
  const plancherSigne = verdict.plancherSigne ?? etat.plancherSigne;
  return { refus: verdict.code, installee: { etat: { ...etat, plancherSigne } } };
}

/** Lit le descripteur sous l'épinglage du coffre avant toute décision ou reprise. */
export async function lireLeDescripteurVerifie({
  cleDeVolume,
  fragment = "",
  distribution = {},
  magasin = ouvrirLeMagasinOpfs(),
  lire = lireLeDescripteur,
  persister = false,
  reutiliserCreation = false,
}) {
  const etat =
    cleDeVolume === undefined ? null : await lireLEtatDEpinglage({ magasin, cleDeVolume });
  if (etat?.refus !== undefined) return { refus: etat.refus };
  const lien = fragmentEtTagEffectifs(fragment, etat);
  if (lien.refus !== undefined) return { refus: lien.refus };
  const surDemande = etat === null ? {} : { distribution: true };
  const luDeCreation =
    !reutiliserCreation || etat === null
      ? undefined
      : relireLaDistributionDeCreation({ fragment, etat, consommer: persister });
  const lu =
    luDeCreation ??
    (await lire({
      cleDeVolume,
      ...(lien.fragmentEffectif === "" ? {} : { fragment: lien.fragmentEffectif }),
      ...surDemande,
    }));
  return distributionVerifiee({
    lu,
    etat,
    tagAttendu: lien.tagAttendu,
    distribution,
    cleDeVolume,
    magasin,
    persister,
  });
}

/**
 * Lit la version SERVIE et, si la vérification la refuse, la version INSTALLÉE (#563, ADR 0059 § 3).
 *
 * L'étiquette demandée par un lien est exigée de la version installée aussi, comme hors connexion : un
 * lien qui nomme une version n'en ouvre pas une autre. Un lien vers un autre dépôt n'ouvre rien : le
 * descripteur scellé reste lié au préfixe demandé.
 */
async function lireLaServieOuLInstallee(entrees) {
  const servie = await lireLeDescripteurVerifie(entrees);
  if (servie.installee === undefined) return servie;
  const { etat } = servie.installee;
  const { cleDeVolume, distribution, persister } = entrees;
  const magasin = entrees.magasin ?? ouvrirLeMagasinOpfs();
  const { fragmentEffectif, tagAttendu } = fragmentEtTagEffectifs(entrees.fragment, etat);
  const lu = await lireLeDescripteurInstalle({ cleDeVolume, magasin, fragment: fragmentEffectif });
  const installee = await distributionVerifiee({
    lu,
    etat,
    tagAttendu,
    distribution,
    cleDeVolume,
    magasin,
    persister,
  });
  if (installee.refus !== undefined || installee.lu.present !== true) {
    return { refus: servie.refus };
  }
  return { lu: { ...installee.lu, distributionRefusee: servie.refus } };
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
  const verifiee = await lireLaServieOuLInstallee({
    cleDeVolume,
    fragment,
    distribution,
    magasin: distribution.magasin,
    lire,
    reutiliserCreation: !miseAJour && lire === lireLeDescripteurDuDemarrage,
    persister: true,
  });
  if (verifiee.refus !== undefined) return { rendu: refusDeDemarrage(verifiee.refus, {}) };
  const { lu } = verifiee;
  if (lu.horsConnexion === true && lu.present === false) {
    return { rendu: refusDeDemarrage(lu.code, {}) };
  }
  // Le DÉPHASAGE est décidé ICI, avant toute installation et tout boot (#236 T2, ADR 0042) : le
  // manifeste du coffre est lu, confronté au descripteur, et un refus rend la main sans qu'un octet
  // du volume ait été écrit.
  const prepare = await preparerLeDemarrage({ lu, nom, miseAJour, delaiMs, lireManifeste });
  if (prepare.sansApplication) return { rendu: { demarree: false, motif: prepare.motif } };
  const { issue } = prepare.dephasage;
  if (prepare.refus !== undefined) {
    const code = codeSousUneVersionRefusee({ lu, code: prepare.refus, issue });
    return { rendu: refusDeDemarrage(code, prepare) };
  }
  const refus = refusDuRepli({ lu, manifeste: prepare.manifeste });
  if (refus !== null) {
    return { rendu: refusDeDemarrage(codeSousUneVersionRefusee({ lu, code: refus }), prepare) };
  }
  if (lu.distributionRefusee === undefined) return { lu, prepare };
  return { lu, prepare: { ...prepare, distributionRefusee: lu.distributionRefusee } };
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
    distributionRefusee: null,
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
  // Le constat NE PERSISTE RIEN : seul le démarrage écrit le plancher.
  const verifiee = await lireLaServieOuLInstallee({
    cleDeVolume,
    fragment,
    distribution,
    magasin: distribution.magasin ?? magasin,
    lire: ({ fragment = "", cleDeVolume, ...surDemande }) =>
      lireLePourLaPage({ ...entrees, fragment, cleDeVolume, surDemande }),
    reutiliserCreation: entrees.lire === undefined && entrees.recuperer === undefined,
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
  if (refus !== null) {
    return refusPublieHorsConnexion(codeSousUneVersionRefusee({ lu, code: refus }));
  }
  const publiee = decisionPubliee(decision);
  const code =
    publiee.issue === ISSUES_DU_DEPHASAGE.refus
      ? codeSousUneVersionRefusee({ lu, code: publiee.code })
      : publiee.code;
  return {
    ...publiee,
    code,
    horsConnexion: horsConnexionPublie(lu),
    // Le refus de la version servie est dit UNE fois : par la conduite s'il est le code, sinon par le bandeau.
    distributionRefusee:
      code !== null && code === lu.distributionRefusee
        ? null
        : distributionRefuseePubliee({ lu, version: publiee.coffre?.version ?? null }),
  };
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
