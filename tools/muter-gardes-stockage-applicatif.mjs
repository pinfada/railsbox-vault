#!/usr/bin/env node
// CAMPAGNE DE MUTATION des gardes du STOCKAGE APPLICATIF (#603, #616 ; ADR 0068).
//
//     node tools/muter-gardes-stockage-applicatif.mjs [--json]
//
// Le moteur est celui de `tools/moteur-de-mutation.mjs`. Ce fichier ne tient que sa TABLE : chaque garde qui
// empêche une application de lire le stockage d'une autre, ou de perdre le sien, est retirée du source ;
// l'épreuve qui la porte doit rougir.
//
// Ce que la campagne ne mesure pas : que le navigateur efface réellement. Cela relève de
// `tests/browser/coquille-stockage-applicatif.spec.mjs`, sur les trois moteurs.

import { fileURLToPath } from "node:url";

import { campagneDeMutation } from "./moteur-de-mutation.mjs";

const STOCKAGE = "src/coquille/stockage-applicatif.mjs";
const IDENTITE = "src/coquille/identite-de-l-application.mjs";
const GESTES = "src/coquille/gestes-du-cycle.mjs";
const DEMARRAGE = "src/coquille/application-de-reference.mjs";
const ROUTAGE = "src/coquille/routage-du-cadre.mjs";
const PAGE = "public/cadre/vidage.mjs";
const COQUILLE = "public/coquille/vidage-applicatif.mjs";
const EN_TETES = "tools/serve-headers.mjs";

const T = Object.freeze({
  stockage: "tests/unit/coquille-stockage-applicatif.test.mjs",
  page: "tests/unit/coquille-page-de-vidage.test.mjs",
  routage: "tests/unit/coquille-routage-du-cadre.test.mjs",
  gestes: "tests/unit/coquille-cycle-sur-la-revocation.test.mjs",
  demarrage: "tests/unit/coquille-application-preparee.test.mjs",
  admission: "tests/unit/coquille-admission.test.mjs",
  controleur: "tests/unit/coquille-controleur-du-cadre.test.mjs",
  reveil: "tests/unit/coquille-reveil-du-cadre.test.mjs",
  frontiere: "tests/unit/coquille-frontiere-applicative.test.mjs",
  publication: "tests/unit/publication-arborescences.test.mjs",
});

const mutant = (nom, garde, fichier, avant, apres, epreuve) => ({
  nom,
  garde,
  fichier,
  avant,
  apres,
  epreuves: [epreuve],
});

export const MUTATIONS = Object.freeze([
  mutant(
    "une AUTRE application fait vider",
    "conduiteDuStockage — la comparaison d'identité",
    STOCKAGE,
    "repere.identite === identite ?",
    "repere.identite !== null ?",
    T.stockage,
  ),
  mutant(
    "la MÊME application ne perd rien",
    "conduiteDuStockage — garder",
    STOCKAGE,
    "repere.identite === identite ? CONDUITES_DU_STOCKAGE.garder",
    "repere.identite === identite ? CONDUITES_DU_STOCKAGE.vider",
    T.stockage,
  ),
  mutant(
    "un coffre d'AVANT le repère ne perd rien",
    "conduiteDuStockage — adopter",
    STOCKAGE,
    "installee ? CONDUITES_DU_STOCKAGE.adopter",
    "installee ? CONDUITES_DU_STOCKAGE.vider",
    T.stockage,
  ),
  mutant(
    "sans repère NI application installée, on vide",
    "conduiteDuStockage — l'absence seule ne suffit pas à adopter",
    STOCKAGE,
    "    return installee ?",
    "    return true ?",
    T.stockage,
  ),
  mutant(
    "un coffre CRÉÉ exige un vidage",
    "enMarquantLesCoffresNeufs — la création",
    STOCKAGE,
    " || rendu?.coffreCree === true",
    "",
    T.stockage,
  ),
  mutant(
    "un coffre RESTAURÉ exige un vidage",
    "enMarquantLesCoffresNeufs — la restauration",
    STOCKAGE,
    'const naissance = type === "restaurer" || ',
    "const naissance = ",
    T.stockage,
  ),
  mutant(
    "« à vider » est dit AVANT d'effacer",
    "creerLaPreparationDuStockage — l'ordre du repère",
    STOCKAGE,
    "      repere.exigerLeVidage();\n      // Un cadre",
    "      // Un cadre",
    T.stockage,
  ),
  mutant(
    "un vidage raté n'ouvre RIEN",
    "creerLaPreparationDuStockage — le verdict du vidage",
    STOCKAGE,
    "      if (rendu?.vide !== true) throw refusDuStockage();\n",
    "",
    T.stockage,
  ),
  mutant(
    "seul un `true` franc vaut « vide »",
    "creerLaPreparationDuStockage — la forme du verdict",
    STOCKAGE,
    "rendu?.vide !== true",
    "!rendu?.vide",
    T.stockage,
  ),
  mutant(
    "sans application désignée, aucun cadre",
    "creerLaPreparationDuStockage — l'identité nulle",
    STOCKAGE,
    "    if (identite === null) return null;\n",
    "",
    T.stockage,
  ),
  mutant(
    "un épinglage ILLISIBLE ne désigne personne",
    "identiteDeLApplication — aucun repli",
    IDENTITE,
    "  if (etat?.refus !== undefined) return { identite: null, installee };\n",
    "  if (etat?.refus !== undefined) etat = null;\n",
    T.stockage,
  ),
  mutant(
    "un coffre épinglé est identifié par son DÉPÔT",
    "identiteDeLApplication — l'éditeur",
    IDENTITE,
    "`editeur:${idDepot}:${workflow}`",
    "`editeur:${workflow}`",
    T.stockage,
  ),
  mutant(
    "l'application INSTALLÉE passe avant celle que l'adresse sert",
    "identiteDeLApplication — l'ordre des sources",
    IDENTITE,
    "manifeste?.app?.id ?? servie?.id ?? null",
    "servie?.id ?? manifeste?.app?.id ?? null",
    T.stockage,
  ),
  mutant(
    "le cycle refuse de se brancher sans préparation",
    "brancherLesGestesDuCycle — l'obligation",
    GESTES,
    'typeof liaison.preparerLeStockage !== "function"',
    "false",
    T.gestes,
  ),
  mutant(
    "le Worker ne démarre que l'application PRÉPARÉE",
    "refusSansPreparation — la comparaison",
    DEMARRAGE,
    "identite !== null && identite === applicationPreparee",
    "identite !== null",
    T.demarrage,
  ),
  mutant(
    "aucune identité des DEUX côtés n'est pas un accord",
    "refusSansPreparation — l'identité nulle",
    DEMARRAGE,
    "identite !== null && identite === applicationPreparee",
    "identite === applicationPreparee",
    T.demarrage,
  ),
  mutant(
    "un Worker PARTAGÉ est refusé",
    "routerLaRequete — la destination",
    ROUTAGE,
    '  if (destination === "sharedworker") {\n',
    "  if (false) {\n",
    T.routage,
  ),
  mutant(
    "la réponse qui efface a RÉELLEMENT effacé",
    "effacerParEnTete — le témoin",
    PAGE,
    "!(await monde.caches.has(TEMOIN))",
    "true",
    T.page,
  ),
  mutant(
    "une réponse REFUSÉE n'efface pas",
    "effacerParEnTete — le statut",
    PAGE,
    "    if (!reponse.ok) return false;\n",
    "    if (!reponse.ok) return true;\n",
    T.page,
  ),
  mutant(
    "un mécanisme ILLISIBLE est une présence possible",
    "relire — l'échec de lecture",
    PAGE,
    "      } catch {\n        return nom;\n",
    "      } catch {\n        return null;\n",
    T.page,
  ),
  mutant(
    "« vide » n'est dit qu'après RELECTURE",
    "viderPuisRelire — le verdict",
    PAGE,
    "  return reste.length === 0 ?",
    "  return true ?",
    T.page,
  ),
  mutant(
    "la page n'obéit qu'à celui qui l'ENCADRE",
    "ecouterLaCoquille — la source",
    PAGE,
    "    if (source !== fenetre.parent || source === fenetre) return;\n",
    "",
    T.page,
  ),
  mutant(
    "ouverte À LA MAIN, la page ne vide rien",
    "ecouterLaCoquille — son propre parent",
    PAGE,
    " || source === fenetre",
    "",
    T.page,
  ),
  mutant(
    "une page MUETTE est bornée par la coquille",
    "viderLAdresseApplicative — la borne",
    COQUILLE,
    'conclure({ vide: false, motif: "sans-reponse" })',
    'conclure({ vide: true, motif: "sans-reponse" })',
    T.page,
  ),
  mutant(
    "la coquille ne parle qu'à l'adresse applicative",
    "viderLAdresseApplicative — l'origine visée",
    COQUILLE,
    "{ type: TYPES_DU_VIDAGE.demande }, origineApplicative,",
    '{ type: TYPES_DU_VIDAGE.demande }, "*",',
    T.page,
  ),
  mutant(
    "la COQUILLE ne sert jamais la réponse qui efface",
    "securityHeaders — le rôle",
    EN_TETES,
    'role === "app" && pathname === CHEMIN_DE_L_EFFACEMENT',
    "pathname === CHEMIN_DE_L_EFFACEMENT",
    T.publication,
  ),
  mutant(
    "UN SEUL chemin applicatif efface",
    "securityHeaders — le chemin",
    EN_TETES,
    'role === "app" && pathname === CHEMIN_DE_L_EFFACEMENT',
    'role === "app"',
    T.publication,
  ),
  mutant(
    "une CRÉATION est marquée avant d'être demandée",
    "enMarquantLesCoffresNeufs — la création, avant l'écriture",
    STOCKAGE,
    " || (ouverture && coffreAbsent())",
    "",
    T.stockage,
  ),
  mutant(
    "un coffre déjà là ne perd pas son repère sur un refus",
    "enMarquantLesCoffresNeufs — le retour en arrière",
    STOCKAGE,
    "REFUS_SANS_ECRITURE.has(erreur?.code)) rendre();",
    "REFUS_SANS_ECRITURE.has(erreur?.code)) void 0;",
    T.stockage,
  ),
  mutant(
    "une restauration ROMPUE garde le vidage exigé",
    "enMarquantLesCoffresNeufs — les refus sans écriture",
    STOCKAGE,
    " && REFUS_SANS_ECRITURE.has(erreur?.code)",
    "",
    T.stockage,
  ),
  mutant(
    "le repère d'un AUTRE onglet n'est pas effacé",
    "exigerAvantDEcrire — la valeur unique",
    STOCKAGE,
    "        if (stockage.getItem(CLE_DU_REPERE) !== posee) return;\n",
    "",
    T.stockage,
  ),
  mutant(
    "un cadre en place est retiré AVANT le vidage",
    "creerLaPreparationDuStockage — le cadre d'avance",
    STOCKAGE,
    "      retirerLeCadre();\n",
    "",
    T.stockage,
  ),
  mutant(
    "un LIEN ne charge pas une réponse réservée",
    "cheminApplicatifAdmis — les chemins réservés",
    "src/coquille/origines-de-la-coquille.mjs",
    "admis === null || estReserveAuxLiens(admis.split(/[?#]/u)[0])",
    "admis === null",
    T.admission,
  ),
  mutant(
    "un chemin réservé ENCODÉ reste réservé",
    "estReserveAuxLiens — le décodage",
    "src/coquille/relais-http.mjs",
    "    decode = decodeURIComponent(chemin);\n",
    "    decode = chemin;\n",
    T.admission,
  ),
  mutant(
    "l'application ne s'ouvre pas sous l'ANCIEN Service Worker",
    "porteLesGardes — l'adresse",
    "public/cadre/courtier-du-cadre.mjs",
    "  return `${pathname}${search}` === ADRESSE_DU_SERVICE_WORKER;\n",
    "  return `${pathname}${search}` !== null;\n",
    T.controleur,
  ),
  mutant(
    "une annonce pendant le chargement attend la fin du chargement",
    "reveillerLeCadre — la page en vol",
    "public/cadre/courtier-du-cadre.mjs",
    "    if (!charge) return;\n",
    "",
    T.reveil,
  ),
  mutant(
    "la fin du chargement redemande la page restée en attente",
    "reveillerLeCadre — la redemande au chargement",
    "public/cadre/courtier-du-cadre.mjs",
    "    if (annonceEnSuspens && courtier.resteAReveiller()) reveiller();\n    else annonceEnSuspens = false;\n",
    "",
    T.reveil,
  ),
  mutant(
    "une page servie n'est pas redemandée sous les pieds du lecteur",
    "reveillerLeCadre — ce qui reste à réveiller",
    "public/cadre/courtier-du-cadre.mjs",
    "    if (annonceEnSuspens && courtier.resteAReveiller()) reveiller();\n",
    "    if (annonceEnSuspens) reveiller();\n",
    T.reveil,
  ),
  mutant(
    "retirer le cadre d'avance ne ferme pas le relais pour de bon",
    "retirerLeCadreAvantVidage — l'observateur",
    "public/coquille/frontiere-applicative.mjs",
    "  function retirerLeCadreAvantVidage() {\n    observerLeCadre?.disconnect();\n",
    "  function retirerLeCadreAvantVidage() {\n",
    T.frontiere,
  ),
  mutant(
    "aucune demande en attente ne survit au vidage",
    "retirerLeCadreAvantVidage — la file",
    "public/coquille/frontiere-applicative.mjs",
    "    for (const correlation of [...enAttente.keys()]) {\n",
    "    for (const correlation of []) {\n",
    T.frontiere,
  ),
  mutant(
    "l'ancien cadre ne garde aucune place",
    "retirerLeCadreAvantVidage — les places",
    "public/coquille/frontiere-applicative.mjs",
    "    correlationsEnVol.clear();\n",
    "",
    T.frontiere,
  ),
  mutant(
    "la fin d'une demande de l'ancien cadre ne touche pas au nouveau",
    "terminerLeService — le port",
    "public/coquille/frontiere-applicative.mjs",
    "    if (correlationsEnVol.get(correlation) !== port) return;\n",
    "",
    T.frontiere,
  ),
]);

function rapporter({ resultats }, json) {
  if (json) {
    process.stdout.write(`${JSON.stringify({ resultats }, null, 2)}\n`);
    return resultats;
  }
  for (const resultat of resultats) {
    const verdict = resultat.tue ? "TUÉ" : resultat.applicable ? "SURVIVANT" : "NON APPLICABLE";
    process.stdout.write(`[${verdict}] ${resultat.nom}\n        garde : ${resultat.garde}\n`);
    if (resultat.raison) process.stdout.write(`        ${resultat.raison}\n`);
  }
  const tues = resultats.filter(({ tue }) => tue).length;
  process.stdout.write(`\n${tues}/${resultats.length} mutants tués.\n`);
  return resultats;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const resultats = rapporter(
    campagneDeMutation({ mutations: MUTATIONS, etiquette: "stockage-applicatif" }),
    process.argv.includes("--json"),
  );
  process.exitCode = resultats.every(({ tue }) => tue) ? 0 : 1;
}
