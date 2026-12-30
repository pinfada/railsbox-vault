#!/usr/bin/env node
// CAMPAGNE DE MUTATION des gardes du cycle de vie assemblé (#163, ADR 0030).
//
//     node tools/muter-gardes-cycle-de-vie.mjs [--json]
//
// Le moteur est celui de `tools/moteur-de-mutation.mjs`, partagé avec les quatre campagnes
// précédentes : recopie du dépôt dans un atelier temporaire, `NODE_TEST_CONTEXT` retiré de
// l'enfant, épreuve jouée SANS mutation d'abord, `node --check` sur le fichier muté, arrêt sans
// verdict compté NON CONCLUANT. Ce fichier ne tient que sa TABLE.
//
// ## Pourquoi ces gardes-là, et pas celles de la page
//
// Le même partage que pour #161 : les gardes du cycle sont des FONCTIONS PURES de `src/coquille/`,
// et la page comme le Worker ne font que les appeler. Une garde écrite dans `public/main.mjs` ne
// serait éprouvable que par un navigateur, donc jamais par un enfant borné — et une garde qu'aucune
// mutation ne peut atteindre est une garde qu'on croit sur parole.
//
// C'est pour cela que le constat d'exclusivité reçoit ses primitives de support en paramètre, et que
// la lecture du descripteur reçoit son `fetch` : sans cette injection, deux décisions de cette
// tranche seraient hors de portée de toute campagne.
//
// ## Ce que la campagne ne peut PAS mesurer, et il faut le dire
//
// Elle ne mesure pas ce que le NAVIGATEUR fait de ces décisions : qu'un Worker qui jette livre bien
// un événement `error`, qu'une borne de trente secondes expire, que `Cross-Origin-Opener-Policy`
// coupe une relation d'ouverture, que Rails boote sur un volume OPFS. Cela relève de
// `tests/browser/coquille-cycle-de-vie.spec.mjs` et `tests/browser/entetes-durcissement.spec.mjs`
// sur les trois moteurs, et de `tests/e2e/reprise-coquille-boot-froid.spec.mjs` en intégration
// continue. Les deux se complètent : la campagne dit que la décision sait rougir, le navigateur dit
// qu'elle porte sur quelque chose.

import { fileURLToPath } from "node:url";

import { campagneDeMutation } from "./moteur-de-mutation.mjs";

const CYCLE = "src/coquille/cycle-de-vie.mjs";
const MORT = "src/coquille/mort-du-worker.mjs";
const CAPACITES = "src/coquille/capacites-de-la-coquille.mjs";
const EXCLUSIVITE = "src/coquille/exclusivite-du-volume.mjs";
const APPLICATION = "src/coquille/application-de-reference.mjs";
/** La LECTURE et la FORME du descripteur, scindées de `APPLICATION` par #236 (ADR 0041). */
const DESCRIPTEUR = "src/coquille/descripteur-applicatif.mjs";

const EPREUVE_CYCLE = "tests/unit/coquille-cycle-de-vie.test.mjs";
const EPREUVE_APPLICATION = "tests/unit/coquille-application.test.mjs";
/** L'installation interrompue reconnue dès le premier échec, et la garde de sa reprise (#250). */
const INSTALLATION = "src/coquille/installation-interrompue.mjs";
const ACQUISITION = "src/vm/acquisition-des-artefacts.mjs";
const REPRISE = "src/coquille/reprise-installation.mjs";
const ACCUEIL = "src/coquille/accueil-de-la-mise-a-jour.mjs";
const CAUSE = "src/coquille/cause-du-demarrage.mjs";
const EPREUVE_INSTALLATION = "tests/unit/coquille-installation-interrompue.test.mjs";
const EPREUVE_CATALOGUE = "tests/unit/coquille-catalogue-ouvrir.test.mjs";

/**
 * Les gardes de #163, et la façon exacte de les retirer.
 *
 * `avant` doit apparaître EXACTEMENT UNE FOIS dans le fichier : deux occurrences voudraient dire que
 * la mutation ne décrit pas ce qu'elle croit décrire, et l'outil refuse plutôt que d'en muter une au
 * hasard.
 */
export const MUTATIONS = Object.freeze([
  {
    nom: "#408 : la datation attend effectivement la barrière",
    garde: "daterCreationContinue — attente du flush",
    fichier: "src/vm/opfs-creation-continue.mjs",
    avant: "  await backend.flush();",
    apres: "  backend.flush();",
    epreuves: ["tests/unit/coquille-installation-exclusive.test.mjs"],
  },
  {
    nom: "#408 : le handle reste tenu avant la datation",
    garde: "    await dater({ backend });",
    fichier: "src/coquille/application-de-reference.mjs",
    avant: "    await dater({ backend });",
    apres: "    await backend.close();\n    await dater({ backend });",
    epreuves: ["tests/unit/coquille-installation-exclusive.test.mjs"],
  },
  {
    nom: "#408 : le handle reste tenu jusqu’au manifeste",
    garde: "    await inscrireLeManifeste({",
    fichier: "src/coquille/application-de-reference.mjs",
    avant: "    await inscrireLeManifeste({",
    apres: "    await backend.close();\n    await inscrireLeManifeste({",
    epreuves: ["tests/unit/coquille-installation-exclusive.test.mjs"],
  },
  {
    nom: "#408 : la racine précède le manifeste",
    garde: "    await dater({ backend });",
    fichier: "src/coquille/application-de-reference.mjs",
    avant: "    await dater({ backend });",
    apres: "",
    epreuves: ["tests/unit/coquille-installation-exclusive.test.mjs"],
  },
  {
    nom: "#408 : la barrière précède le retrait de racine",
    garde: "  await backend.flush();",
    fichier: "src/vm/opfs-creation-continue.mjs",
    avant: "  await backend.flush();",
    apres: "",
    epreuves: ["tests/unit/coquille-installation-exclusive.test.mjs"],
  },
  {
    nom: "#408 : une capacité ne se consomme qu’une fois",
    garde: "  creationsContinues.delete(backend);",
    fichier: "src/vm/opfs-volume-ouverture.mjs",
    avant: "  creationsContinues.delete(backend);",
    apres: "",
    epreuves: ["tests/unit/coquille-installation-exclusive.test.mjs"],
  },
  {
    nom: "#408 : une réouverture ne reçoit jamais la capacité",
    garde: "saisi.naissance && clotureParDatation && datationContinue",
    fichier: "src/vm/opfs-volume-ouverture.mjs",
    avant: "saisi.naissance && clotureParDatation && datationContinue",
    apres: "clotureParDatation && datationContinue",
    epreuves: ["tests/unit/coquille-installation-exclusive.test.mjs"],
  },
  {
    nom: "#408 : la capacité exige la clôture par datation",
    garde: "saisi.naissance && clotureParDatation && datationContinue",
    fichier: "src/vm/opfs-volume-ouverture.mjs",
    avant: "saisi.naissance && clotureParDatation && datationContinue",
    apres: "saisi.naissance && datationContinue",
    epreuves: ["tests/unit/coquille-installation-exclusive.test.mjs"],
  },
  {
    nom: "#408 : la voie historique conserve son attestation",
    garde: "saisi.naissance && clotureParDatation && datationContinue",
    fichier: "src/vm/opfs-volume-ouverture.mjs",
    avant: "saisi.naissance && clotureParDatation && datationContinue",
    apres: "saisi.naissance && clotureParDatation",
    epreuves: ["tests/unit/coquille-installation-exclusive.test.mjs"],
  },
  {
    nom: "#408 : le versement continu ne relit pas le fichier entier",
    garde: "!creationContinue(backend) && typeof backend.empreinteDuFichier",
    fichier: "src/vm/versement-de-disque.mjs",
    avant: "!creationContinue(backend) && typeof backend.empreinteDuFichier",
    apres: "typeof backend.empreinteDuFichier",
    epreuves: ["tests/unit/coquille-installation-exclusive.test.mjs"],
  },
  {
    nom: "une étape inconnue du cycle est refusée plutôt qu'inscrite",
    garde: "exigerLOrdre — la table des étapes connues",
    fichier: CYCLE,
    avant:
      "  if (rang === undefined) {\n" +
      "    throw refus(\n" +
      "      CODES_REFUS_COQUILLE.etapeHorsOrdre,\n" +
      "      `Étape inconnue du cycle de vie : ${String(etape)}.`,\n" +
      "    );\n" +
      "  }\n",
    apres: "",
    epreuves: [EPREUVE_CYCLE],
  },
  {
    nom: "une issue hors de la table est refusée : « conclue » n'est pas un mot libre",
    garde: "exigerLOrdre — la table des issues",
    fichier: CYCLE,
    avant:
      "  if (!ISSUES_CONNUES.has(issue)) {\n" +
      "    throw refus(\n" +
      "      CODES_REFUS_COQUILLE.etapeHorsOrdre,\n" +
      "      `Issue inconnue pour l'étape « ${etape} » : ${String(issue)}.`,\n" +
      "    );\n" +
      "  }\n",
    apres: "",
    epreuves: [EPREUVE_CYCLE],
  },
  {
    nom: "une étape déjà conclue passe par la garde de RÉVISION, jamais par la porte de devant",
    garde: "exigerLOrdre — l'aiguillage vers `exigerUneRevisionAdmise`",
    fichier: CYCLE,
    avant:
      "  const conclue = parEtape.get(etape);\n" +
      "  if (conclue !== undefined) return exigerUneRevisionAdmise(etape, conclue, issue);\n",
    apres: "",
    epreuves: [EPREUVE_CYCLE],
  },
  {
    nom: "une étape demandée AVANT celle dont elle dépend est refusée",
    garde: "exigerLOrdre — la boucle sur les étapes antérieures, c'est-à-dire L'ORDRE",
    fichier: CYCLE,
    avant:
      "  for (let anterieur = 0; anterieur < rang; anterieur += 1) {\n" +
      "    const attendue = ETAPES_DU_CYCLE[anterieur];\n" +
      "    if (parEtape.has(attendue)) continue;\n" +
      "    throw refus(\n" +
      "      CODES_REFUS_COQUILLE.etapeHorsOrdre,\n" +
      "      `L'étape « ${etape} » a été demandée avant « ${attendue} », dont elle dépend.`,\n" +
      "    );\n" +
      "  }\n",
    apres: "",
    epreuves: [EPREUVE_CYCLE],
  },
  {
    nom: "la VM démarre APRÈS le backend, et pas avant",
    garde: "exigerLeBackend — l'exigence d'un volume OUVERT",
    fichier: CYCLE,
    avant: "  if (etatDuVolume === ETATS_DU_VOLUME.ouvert) return;\n",
    apres: "  return;\n",
    epreuves: [EPREUVE_CYCLE],
  },
  {
    nom: "le cadre n'est créé qu'une fois l'étape du backend et de la VM conclue",
    garde: "peutEncadrer — la condition sur l'étape 3",
    fichier: CYCLE,
    avant: '    peutEncadrer: () => parEtape.has("backendPuisVm"),',
    apres: "    peutEncadrer: () => true,",
    epreuves: [EPREUVE_CYCLE],
  },
  {
    nom: "une cause hors table est refusée : on ne constate pas une mort par défaut",
    garde: "conduiteApresLaMort — la table des causes",
    fichier: MORT,
    avant:
      "  if (!CAUSES_CONNUES.has(cause)) {\n" +
      "    throw new Error(\n" +
      "      `Cause de mort inconnue : ${String(cause)}. La coquille ne constate pas une mort par défaut.`,\n" +
      "    );\n" +
      "  }\n",
    apres: "",
    epreuves: [EPREUVE_CYCLE],
  },
  {
    nom: "un moteur INDISPONIBLE reste indisponible : la mort ne lui invente pas un verrou",
    garde: "conduiteApresLaMort — la préservation de l'état « indisponible »",
    fichier: MORT,
    avant:
      "  const etat =\n" +
      "    etatConnu === ETATS_DU_VOLUME.indisponible || etatConnu === ETATS_DU_VOLUME.indetermine\n" +
      "      ? etatConnu\n" +
      "      : ETATS_DU_VOLUME.verrouille;",
    apres: "  const etat = ETATS_DU_VOLUME.verrouille;",
    epreuves: [EPREUVE_CYCLE],
  },
  {
    nom: "un stockage INDÉTERMINÉ reste indéterminé : la mort ne lui invente pas un verrou",
    garde: "conduiteApresLaMort — la préservation de l'état « indetermine » (#231)",
    fichier: MORT,
    avant:
      "    etatConnu === ETATS_DU_VOLUME.indisponible || etatConnu === ETATS_DU_VOLUME.indetermine\n",
    apres: "    etatConnu === ETATS_DU_VOLUME.indisponible\n",
    epreuves: [EPREUVE_CYCLE],
  },
  {
    nom: "le refus d'un Worker mort porte SON code, et non celui d'un type inconnu",
    garde: "conduiteApresLaMort — le code rendu",
    fichier: MORT,
    avant: "    code: CODES_REFUS_COQUILLE.workerMort,",
    apres: "    code: CODES_REFUS_COQUILLE.typeInconnu,",
    epreuves: [EPREUVE_CYCLE],
  },
  {
    nom: "`estUneMortDuWorker` ne reconnaît QUE le refus qu'elle a posé",
    garde: "estUneMortDuWorker — la comparaison de code",
    fichier: MORT,
    avant: "  return erreur?.code === CODES_REFUS_COQUILLE.workerMort;",
    apres: "  return erreur?.code !== undefined;",
    epreuves: [EPREUVE_CYCLE],
  },
  {
    nom: "une capacité EXIGÉE absente rend la coquille insuffisante",
    garde: "mesurerLesCapacites — le filtre des capacités exigées",
    fichier: CAPACITES,
    avant: "    suffisante: manquantes.every((nom) => !exigees.has(nom)),",
    apres: "    suffisante: true,",
    epreuves: [EPREUVE_CYCLE],
  },
  {
    nom: "une sonde de capacité qui LÈVE rend « absente », et non une exception",
    garde: "mesurerLesCapacites — le try/catch autour de chaque sonde",
    fichier: CAPACITES,
    avant:
      "    let vue;\n" +
      "    try {\n" +
      "      vue = capacite.presente(portee) === true;\n" +
      "    } catch {\n" +
      "      vue = false;\n" +
      "    }\n",
    apres: "    const vue = capacite.presente(portee) === true;\n",
    epreuves: [EPREUVE_CYCLE],
  },
  {
    nom: "un volume ABSENT n'est pas ouvert pour poser la question : cela le créerait",
    garde: "constaterLExclusivite — le constat « sans-volume » avant toute ouverture",
    fichier: EXCLUSIVITE,
    avant: "  if (!observe.present) return constat(VERDICTS_DEXCLUSIVITE.sansVolume);\n",
    apres: "",
    epreuves: [EPREUVE_APPLICATION],
  },
  {
    nom: "le handle pris pour constater l'exclusivité est RELÂCHÉ",
    garde: "constaterLExclusivite — la fermeture du handle",
    fichier: EXCLUSIVITE,
    avant: "    handle.close();",
    apres: "    void handle;",
    epreuves: [EPREUVE_APPLICATION],
  },
  {
    nom: "un moteur sans OPFS synchrone ne dérange pas le support pour le savoir",
    garde: "constaterLExclusivite — le court-circuit sur `peutOuvrir`",
    fichier: EXCLUSIVITE,
    avant: "  if (!peutOuvrir) return constat(VERDICTS_DEXCLUSIVITE.indisponible);\n",
    apres: "",
    epreuves: [EPREUVE_APPLICATION],
  },
  {
    nom: "un descripteur d'une AUTRE version est refusé, jamais deviné",
    garde: "formeDuDescripteur — le contrôle de version",
    fichier: DESCRIPTEUR,
    avant:
      "  if (descripteur.descripteurVersion !== DESCRIPTEUR_VERSION_ATTENDUE) {\n" +
      "    if (descripteur.descripteurVersion !== 4 || autoriserParametres !== true) {\n" +
      "      return refus(`version de descripteur inconnue : ${String(descripteur.descripteurVersion)}`);\n" +
      "    }\n" +
      "    if (!declarationParametresValide(descripteur.parametres)) {\n" +
      '      return refus("déclaration des paramètres refusée");\n' +
      "    }\n" +
      "  } else if (descripteur.parametres !== undefined) {\n" +
      '    return refus("les paramètres exigent un descripteur de version 4");\n' +
      "  }\n",
    apres: "",
    epreuves: [EPREUVE_APPLICATION],
  },
  {
    nom: "une origine sans application rend son motif, et non un descripteur vide",
    garde: "lireLeDescripteur — le contrôle du statut HTTP",
    fichier: DESCRIPTEUR,
    avant:
      "  if (!reponse.ok) {\n" +
      "    return { present: false, motif: `aucun descripteur servi (${reponse.status})` };\n" +
      "  }\n",
    apres: "",
    epreuves: [EPREUVE_APPLICATION],
  },

  // --- Les gardes ajoutées après la revue de sécurité de la PR #171 ---------------------------
  {
    nom: "une étape conclue FRANCHIE ne se révise pas : l'issue est finale",
    garde: "exigerUneRevisionAdmise — le refus d'une issue finale",
    fichier: CYCLE,
    avant:
      "  if (conclue.issue !== ISSUES_DETAPE.differee) {\n" +
      "    throw refus(\n" +
      "      CODES_REFUS_COQUILLE.etapeHorsOrdre,\n" +
      "      `L'étape « ${etape} » est conclue « ${conclue.issue} », et cette issue est finale.`,\n" +
      "    );\n" +
      "  }\n",
    apres: "",
    epreuves: [EPREUVE_CYCLE],
  },
  {
    nom: "une révision LÈVE un « pas encore » : elle ne le repose pas",
    garde: "exigerUneRevisionAdmise — le refus d'une révision qui rediffère",
    fichier: CYCLE,
    avant:
      "  if (issue === ISSUES_DETAPE.differee) {\n" +
      "    throw refus(\n" +
      "      CODES_REFUS_COQUILLE.etapeHorsOrdre,\n" +
      "      `Une révision LÈVE un « pas encore » : elle ne le repose pas sur « ${etape} ».`,\n" +
      "    );\n" +
      "  }\n",
    apres: "",
    epreuves: [EPREUVE_CYCLE],
  },
  {
    nom: "un manifeste voisin PRÉSENT et LISIBLE n'est jamais réinstallé",
    garde: "constaterLInstallation — le court-circuit sur le manifeste existant",
    fichier: APPLICATION,
    avant: "  if (manifesteLisible) return true;\n",
    apres: "",
    epreuves: [EPREUVE_APPLICATION],
  },
  {
    nom: "un manifeste PRÉSENT mais ILLISIBLE n'est jamais pris pour une installation achevée (#188, MEDIUM-2)",
    garde: "constaterLInstallation — la lecture du manifeste, pas sa seule présence",
    fichier: APPLICATION,
    avant:
      "  const manifesteLisible =\n" +
      "    manifesteExistant.present && (await manifesteEstLisible(nom, lireLeManifeste));\n",
    apres: "  const manifesteLisible = manifesteExistant.present;\n",
    epreuves: [EPREUVE_APPLICATION],
  },
  {
    nom: "un fichier de volume SANS manifeste est REFUSÉ, jamais écrasé",
    garde: "installerSiNecessaire — le refus d'écraser un volume anonyme",
    fichier: APPLICATION,
    avant:
      "  throw Object.assign(\n" +
      "    refus(\n" +
      "      CODES_REFUS_COQUILLE.volumeApplicatifSansManifeste,\n" +
      "      manifesteExistant.present\n" +
      "        ? `Le volume « ${nom} » porte un manifeste voisin illisible : la coquille ne l'écrase pas pour installer.`\n" +
      "        : `Le volume « ${nom} » existe sans manifeste : la coquille ne l'écrase pas pour installer.`,\n" +
      "    ),\n" +
      "    {\n" +
      "      installationInterrompue: signature.interrompue,\n" +
      "      motifDeLaSignature: signature.motif,\n" +
      "      tailleDuVolume: volumeExistant.size,\n" +
      "    },\n" +
      "  );\n",
    apres: "",
    epreuves: [EPREUVE_APPLICATION],
  },
  {
    nom: "un versement TRONQUÉ ne produit pas un volume qui se croit complet",
    garde: "installerSiNecessaire — la confrontation des octets reçus à la taille annoncée",
    fichier: APPLICATION,
    avant:
      "    if (ecrits !== descripteur.graine.octets) {\n" +
      "      throw refus(\n" +
      "        CODES_REFUS_COQUILLE.applicationAbsente,\n" +
      "        `Graine tronquée : ${ecrits} octets reçus sur ${descripteur.graine.octets}.`,\n" +
      "      );\n" +
      "    }\n",
    apres: "",
    epreuves: [EPREUVE_APPLICATION],
  },
  {
    nom: "la clé de volume ne survit pas à l'ouverture, même quand l'ouverture échoue",
    garde: "ouvrirLeVolumeNeuf — le `finally` qui efface la clé",
    fichier: APPLICATION,
    avant: "  } finally {\n    cle.fill(0);\n  }\n}\n\n/**\n * L'OUVREUR du volume applicatif",
    apres: "  } finally {\n  }\n}\n\n/**\n * L'OUVREUR du volume applicatif",
    epreuves: [EPREUVE_APPLICATION],
  },
  {
    nom: "le PRÉFIXE des artefacts reste dans le chemin servi",
    garde: "formeDuDescripteur — le contrôle du préfixe",
    fichier: DESCRIPTEUR,
    avant:
      '  if (!PREFIXE_SERVI.test(String(descripteur.prefixeDesArtefacts ?? ""))) {\n' +
      '    return refus("préfixe d\'artefacts hors du chemin servi");\n' +
      "  }\n",
    apres: "",
    epreuves: [EPREUVE_APPLICATION],
  },
  {
    nom: "la LIGNE DE COMMANDE du guest reste sur un alphabet clos",
    garde: "formeDeLaLigneDeCommande — le contrôle de l'alphabet",
    fichier: DESCRIPTEUR,
    avant: '  if (!LIGNE_DE_COMMANDE.test(ligne)) return "ligne de commande du guest refusée";\n',
    apres: "",
    epreuves: [EPREUVE_APPLICATION],
  },
  {
    nom: "la RACINE et l'INIT du guest sont ceux de l'image, pas ceux du descripteur (revue #237, 7)",
    garde: "formeDeLaLigneDeCommande — les deux paramètres exigés mot pour mot",
    fichier: DESCRIPTEUR,
    avant:
      "  for (const exige of [RACINE_EXIGEE, INIT_EXIGE]) {\n" +
      "    if (!parametres.includes(exige)) {\n" +
      "      return `ligne de commande du guest refusée : « ${exige} » est exigé`;\n" +
      "    }\n" +
      "  }\n",
    apres: "",
    epreuves: [EPREUVE_APPLICATION],
  },
  {
    nom: "la GRAINE déclare la même taille que son disque (revue #237, 3)",
    garde: "formeDesMorceaux — la cohérence des deux tailles de la graine",
    fichier: DESCRIPTEUR,
    avant: "  if (descripteur.graine.octets !== descripteur.graine.disqueOctets) {\n",
    apres: "  if (false) {\n",
    epreuves: [EPREUVE_APPLICATION],
  },
  {
    nom: "le DISQUE SYSTÈME reste sous son budget de mémoire (revue #237, 4)",
    garde: "formeDesMorceaux — la borne de la somme rootfs + paquet",
    fichier: DESCRIPTEUR,
    avant: "  if (disqueSysteme > DISQUE_SYSTEME_MAX_OCTETS) {\n",
    apres: "  if (false) {\n",
    epreuves: [EPREUVE_APPLICATION],
  },
  {
    nom: "chaque MORCEAU du paquet porte une empreinte bien formée (#236)",
    // Depuis #236 T2, le contrôle vit dans `formeDUnMorceau`, commun aux trois morceaux et au
    // paquet précédent de la rétention 1.
    garde: "formeDUnMorceau — le contrôle de l'empreinte des morceaux",
    fichier: DESCRIPTEUR,
    avant:
      '  if (!EMPREINTE.test(String(morceau?.sha256 ?? ""))) {\n' +
      "    return `empreinte absente ou mal formée : ${cle}`;\n" +
      "  }\n",
    apres: "",
    epreuves: [EPREUVE_APPLICATION],
  },
  {
    nom: "les NOMS d'artefacts du boot restent des noms de fichier",
    garde: "formeDuDescripteur — le contrôle des quatre noms du boot",
    fichier: DESCRIPTEUR,
    avant:
      '  for (const cle of ["kernel", "initrd", "bios", "vgaBios"]) {\n' +
      '    if (!NOM_DARTEFACT.test(String(descripteur.boot?.[cle] ?? ""))) {\n' +
      "      return refus(`nom d'artefact refusé : ${cle}`);\n" +
      "    }\n" +
      "  }\n",
    apres: "",
    epreuves: [EPREUVE_APPLICATION],
  },
  {
    nom: "le compte rendu publié est une liste FERMÉE",
    garde: "compteRenduPublie — le COMPTE des pannes, jamais leur liste",
    fichier: APPLICATION,
    avant: "    pannes: rendu.failures.length,",
    apres: "    pannes: rendu.failures,",
    epreuves: [EPREUVE_APPLICATION],
  },
  // --- #250 : la GARDE de la reprise, et les mots de la page ---------------------------------------
  {
    nom: "un volume qui a SERVI (journal avancé, ou absent) n'est jamais « à reprendre » (#250)",
    garde: "signatureDInstallationInterrompue — le journal réduit à la racine de naissance",
    fichier: INSTALLATION,
    avant:
      "  if (!creation.creationSeule) {\n" +
      "    return { interrompue: false, motif: creation.motif, tailleLogique: creation.tailleLogique };\n" +
      "  }\n",
    apres: "",
    epreuves: [EPREUVE_INSTALLATION],
  },
  {
    nom: "une installation qui a DÉJÀ démarré n'est jamais dite « inachevée » (#250)",
    garde: "echecDuPremierBoot — le volume jamais démarré",
    fichier: INSTALLATION,
    avant: "  if (!(await jamaisDemarree({ nom }))) return null;\n",
    apres: "",
    epreuves: [EPREUVE_INSTALLATION],
  },
  {
    nom: "un refus TYPÉ du support n'est pas traduit en installation interrompue (#250)",
    garde: "echecDInstallationReconnu — seuls les échecs d'acquisition sont reconnus",
    fichier: INSTALLATION,
    avant: "  if (!acquisition) return erreur;\n",
    apres: "",
    epreuves: [EPREUVE_INSTALLATION],
  },
  {
    nom: "une reprise n'avale que l'échec RECONNU : tout autre refus remonte (#250)",
    garde: "reprendreSiSignatureConfirmee — le code de l'échec de la réinstallation",
    fichier: REPRISE,
    avant:
      "    if (erreur?.code !== CODES_REFUS_COQUILLE.volumeApplicatifSansManifeste) throw erreur;\n",
    apres: "",
    epreuves: [EPREUVE_INSTALLATION],
  },
  // --- #255 : l'adresse qui n'a pas fourni l'application, sur un coffre QUI A SERVI ----------------
  {
    nom: "un volume qui a SERVI n'est JAMAIS renvoyé à une reprise d'installation (#255)",
    garde: "echecDUnArtefactDuDemarrage — le volume qui a déjà démarré",
    fichier: INSTALLATION,
    avant: "  if (await jamaisDemarree({ nom })) return null;\n",
    apres: "",
    epreuves: [EPREUVE_INSTALLATION],
  },
  {
    nom: "seule une ACQUISITION d'artefact fait accuser l'adresse ; tout autre échec remonte (#255)",
    garde: "echecDUnArtefactDuDemarrage — le marquage posé à l'acquisition",
    fichier: INSTALLATION,
    avant:
      "  if (erreur?.code !== undefined || erreur?.artefactDuDemarrage !== true) return null;\n",
    apres: "  if (erreur?.code !== undefined) return null;\n",
    epreuves: [EPREUVE_INSTALLATION],
  },
  {
    nom: "un échec d'acquisition TYPÉ n'est jamais marqué : il nomme déjà sa cause (#255)",
    garde: "marquerLAcquisitionDesArtefacts — les erreurs typées ressortent intactes",
    fichier: ACQUISITION,
    avant: "    if (erreur?.code !== undefined) throw erreur;\n",
    apres: "",
    epreuves: [EPREUVE_INSTALLATION],
  },
  {
    nom: "la page dit l'installation inachevée d'après la SIGNATURE, pas d'après le code (#250)",
    garde: "codeDuDemarrageRefuse — la signature publiée",
    fichier: ACCUEIL,
    avant: "  if (application?.installationInterrompue === true) return C.installationInachevee;\n",
    apres: "",
    epreuves: [EPREUVE_INSTALLATION],
  },
  // --- #368 : le catalogue `#ouvrir=<id>` et la liaison de son préfixe -----------------------------
  {
    nom: "un identifiant `#ouvrir=<id>` contenant `..` est refusé (#368)",
    garde: "estIdentifiantDuCatalogue — le refus de la remontée `..`",
    fichier: DESCRIPTEUR,
    avant:
      '  return typeof valeur === "string" && NOM_DARTEFACT.test(valeur) && !valeur.includes("..");',
    apres: '  return typeof valeur === "string" && NOM_DARTEFACT.test(valeur);',
    epreuves: [EPREUVE_CATALOGUE],
  },
  {
    nom: "un identifiant `#ouvrir=<id>` hors de l'alphabet clos ou de la borne est refusé (#368)",
    garde: "estIdentifiantDuCatalogue — la règle `NOM_DARTEFACT`",
    fichier: DESCRIPTEUR,
    avant:
      '  return typeof valeur === "string" && NOM_DARTEFACT.test(valeur) && !valeur.includes("..");\n}',
    apres: '  return typeof valeur === "string" && valeur.length > 0 && !valeur.includes("..");\n}',
    epreuves: [EPREUVE_CATALOGUE],
  },
  {
    nom: "un descripteur chargé par `#ouvrir=<id>` exige `prefixeDesArtefacts === /artifacts/<id>/` (#368)",
    garde: "formeDuDescripteur — la liaison du préfixe au catalogue",
    fichier: DESCRIPTEUR,
    avant:
      "  if (prefixeAttendu !== null && descripteur.prefixeDesArtefacts !== prefixeAttendu) {\n" +
      "    return refus(\n" +
      "      `préfixe d'artefacts hors du catalogue : attendu « ${prefixeAttendu} », reçu « ${descripteur.prefixeDesArtefacts} »`,\n" +
      "    );\n" +
      "  }\n",
    apres: "",
    epreuves: [EPREUVE_CATALOGUE],
  },
  {
    nom: "le repli hors connexion sous `#ouvrir=<id>` refuse un descripteur scellé d'un autre préfixe (#368)",
    garde: "lireLeDescripteur — la liaison du préfixe sur le repli hors connexion",
    fichier: DESCRIPTEUR,
    avant:
      "      if (\n" +
      "        repli.present === true &&\n" +
      "        prefixeAttendu !== null &&\n" +
      "        repli.descripteur?.prefixeDesArtefacts !== prefixeAttendu\n" +
      "      ) {\n" +
      "        return {\n" +
      "          present: false,\n" +
      "          motif: `préfixe d'artefacts hors du catalogue : attendu « ${prefixeAttendu} », reçu « ${repli.descripteur?.prefixeDesArtefacts} »`,\n" +
      "        };\n" +
      "      }\n",
    apres: "",
    epreuves: [EPREUVE_CATALOGUE],
  },
  {
    nom: "la conduite « application étrangère » n'affiche `#ouvrir=` que pour un identifiant valide (#368)",
    garde: "conduiteApplicationEtrangere — le filtrage de l'identifiant du coffre",
    fichier: CAUSE,
    avant: "  if (!estIdentifiantDuCatalogue(idDuCoffre)) return conduite;\n",
    apres: "",
    epreuves: [EPREUVE_CATALOGUE],
  },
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
    campagneDeMutation({ mutations: MUTATIONS, etiquette: "cycle-de-vie" }),
    process.argv.includes("--json"),
  );
  process.exitCode = resultats.every(({ tue }) => tue) ? 0 : 1;
}
