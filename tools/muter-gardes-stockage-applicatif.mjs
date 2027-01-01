#!/usr/bin/env node
// CAMPAGNE DE MUTATION du vidage de l'adresse applicative (#603 ; ADR 0069).
//
//     node tools/muter-gardes-stockage-applicatif.mjs [--json]
//
// Le moteur est celui de `tools/moteur-de-mutation.mjs`. Ce fichier ne tient que sa TABLE : chaque garde qui
// fait naître un coffre devant une adresse vide est retirée du source ; l'épreuve qui la porte doit rougir.
//
// Ce que la campagne ne mesure pas : que le navigateur efface réellement, et que la page attend un coffre
// pour créer son cadre. Cela relève de `tests/browser/coquille-stockage-applicatif.spec.mjs`.

import { fileURLToPath } from "node:url";

import { campagneDeMutation } from "./moteur-de-mutation.mjs";

const CREATION = "public/runtime-worker-deverrouillage.mjs";
const PAGE = "public/cadre/vidage.mjs";
const COQUILLE = "public/coquille/vidage-applicatif.mjs";
const REPERE = "src/coquille/repere-de-naissance.mjs";
const FRONTIERE = "public/coquille/frontiere-applicative.mjs";
const EN_TETES = "tools/serve-headers.mjs";

const T = Object.freeze({
  naissance: "tests/unit/coquille-vidage-avant-naissance.test.mjs",
  restauration: "tests/unit/coquille-portabilite-du-worker.test.mjs",
  page: "tests/unit/coquille-page-de-vidage.test.mjs",
  repere: "tests/unit/coquille-repere-de-naissance.test.mjs",
  frontiere: "tests/unit/coquille-frontiere-applicative.test.mjs",
  courtier: "tests/unit/cadre-refus-service-worker.test.mjs",
  admission: "tests/unit/coquille-admission.test.mjs",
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
    "aucun coffre n'est CRÉÉ avant le vidage",
    "creerLeCoffre — le vidage, avant creerEnveloppe",
    CREATION,
    "    await viderLAdresseApplicative(correlation);\n",
    "",
    T.naissance,
  ),
  mutant(
    "un code sans coffre, une place prise : rien n'est vidé",
    "creerLeCoffre — le vidage, après le constat sous le verrou",
    CREATION,
    "    verrou = await ouvrirLeHandle(volume);\n",
    "    verrou = await ouvrirLeHandle(volume);\n    await viderLAdresseApplicative(correlation);\n",
    T.naissance,
  ),
  mutant(
    "aucun coffre n'est RESTAURÉ avant le vidage",
    "cibleDuCoffre — vider avant d'ouvrir la cible",
    "src/coquille/portabilite-du-coffre.mjs",
    "      await avantDEcrire();\n",
    "",
    T.restauration,
  ),
  mutant(
    "une archive abîmée ne fait rien vider",
    "restaurerSousLeVerrou — le vidage, après la vérification",
    "public/portabilite-du-worker.mjs",
    "  const verrou = await prim.prendreLeVolume();\n",
    "  const verrou = await prim.prendreLeVolume();\n  await contexte.vider().catch(() => {});\n",
    T.restauration,
  ),
  mutant(
    "seul un `true` franc laisse écrire",
    "creerLeVidageAvantNaissance — le verdict",
    "src/coquille/vidage-avant-naissance.mjs",
    "if (vide === true) return;",
    "if (vide) return;",
    T.naissance,
  ),
  mutant(
    "un en-tête absent n'accuse pas une ancienne application",
    "creerLeVidageAvantNaissance — le code selon le motif",
    "src/coquille/vidage-avant-naissance.mjs",
    "motif === MOTIF_EFFACEMENT_REFUSE",
    "false",
    T.naissance,
  ),
  mutant(
    "un en-tête servi SANS la directive « cookies » est vu",
    "effacerParEnTete — les cookies témoins",
    PAGE,
    "return restes.length < poses && restes.every((nom) => nom === cloisonne);",
    "return true;",
    T.page,
  ),
  mutant(
    "un témoin cloisonné resté SEUL ne prouve pas l'en-tête",
    "effacerParEnTete — un autre témoin a disparu",
    PAGE,
    "restes.length < poses && ",
    "",
    T.page,
  ),
  mutant(
    "un cookie ORDINAIRE qui reste dit que l'en-tête manque",
    "effacerParEnTete — seul le cloisonné peut rester",
    PAGE,
    " && restes.every((nom) => nom === cloisonne)",
    "",
    T.page,
  ),
  mutant(
    "Firefox, protection relâchée, peut créer un coffre",
    "effacerParEnTete — le témoin cloisonné peut rester",
    PAGE,
    "return restes.length < poses && restes.every((nom) => nom === cloisonne);",
    "return false;",
    T.page,
  ),
  mutant(
    "aucun coffre ne naît sans son REPÈRE",
    "viderLAdresseApplicative — la naissance inscrite",
    COQUILLE,
    "if (rendu.vide && !(await naitre()))",
    "if (rendu.vide && (await naitre(), false))",
    T.page,
  ),
  mutant(
    "un vidage manqué n'inscrit aucune naissance",
    "viderLAdresseApplicative — le vidage d'abord",
    COQUILLE,
    "if (rendu.vide && !(await naitre()))",
    "if (!(await naitre()))",
    T.page,
  ),
  mutant(
    "un coffre né AILLEURS fait effacer cet onglet",
    "sessionAVider — la comparaison",
    REPERE,
    "return session().getItem(CLE_DE_L_ONGLET) !== repere;",
    "return session().getItem(CLE_DE_L_ONGLET) === null;",
    T.repere,
  ),
  mutant(
    "un onglet qui ne retient RIEN est effacé",
    "sessionAVider — l'onglet sans repère",
    REPERE,
    "return session().getItem(CLE_DE_L_ONGLET) !== repere;",
    "return ![null, repere].includes(session().getItem(CLE_DE_L_ONGLET));",
    T.repere,
  ),
  mutant(
    "un repère ou un onglet ILLISIBLE fait effacer",
    "sessionAVider — l'échec de lecture",
    REPERE,
    "      } catch {\n        return true;\n",
    "      } catch {\n        return false;\n",
    T.repere,
  ),
  mutant(
    "un repère illisible n'est pas pris pour absent, ni remplacé",
    "lire — seule l'absence vaut absence",
    REPERE,
    'if (erreur?.name === "NotFoundError") return null;',
    "return null;",
    T.repere,
  ),
  mutant(
    "un repère qui ne s'écrit pas est DIT",
    "naitre — l'échec d'écriture",
    REPERE,
    "      } catch {\n        return false;\n",
    "      } catch {\n        return true;\n",
    T.repere,
  ),
  mutant(
    "sans session effacée, AUCUN port",
    "surAnnonce — la demande d'effacer",
    FRONTIERE,
    "if (decode.message.sessionVide !== true) return demanderDeViderLaSession(event.source);",
    "if (decode.message.sessionVide !== true) demanderDeViderLaSession(event.source);",
    T.frontiere,
  ),
  mutant(
    "seul un `true` franc dit la session effacée",
    "surAnnonce — le constat du document",
    FRONTIERE,
    "decode.message.sessionVide !== true",
    "!decode.message.sessionVide",
    T.frontiere,
  ),
  mutant(
    "une décision ABSENTE fait effacer",
    "creerLeCadre — seul un `false` dispense",
    FRONTIERE,
    "onglet?.sessionAVider !== false",
    "onglet?.sessionAVider === true",
    T.frontiere,
  ),
  mutant(
    "l'onglet effacé est RETENU, et garde ensuite sa session",
    "surAnnonce — retenir",
    FRONTIERE,
    "      pont.repere.retenir();\n",
    "",
    T.frontiere,
  ),
  mutant(
    "le courtier RELIT la session qu'il efface",
    "viderLaSession — la relecture",
    "public/cadre/courtier-du-cadre.mjs",
    "if (session().length === 0) return true;",
    "return true;",
    T.courtier,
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
    "un LIEN extérieur n'efface pas les brouillons",
    "EFFACEMENT_DEMANDE — les cookies, et rien d'autre",
    "src/coquille/contrat-du-vidage.mjs",
    "= '\"cookies\"';",
    '= \'"cookies", "storage"\';',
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
