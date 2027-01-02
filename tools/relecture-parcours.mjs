#!/usr/bin/env node
// La PAGE DE RELECTURE du parcours guidé, GÉNÉRÉE depuis les textes servis (#193, ADR 0040).
//
//     node tools/relecture-parcours.mjs              # réécrit docs/parcours/relecture-p2.md
//     node tools/relecture-parcours.mjs --verifier   # code 1 si la page n'est plus à jour
//
// La revue de la PR #213 (constat 7) a trouvé seize textes affichés à la personne et absents de la
// page de relecture, écrite à la main : la relectrice non technique n'aurait vu ni la moitié des
// consignes de l'étape 3, ni les messages qui disent quoi noter. La page est désormais PRODUITE depuis
// les constantes que la coquille sert — `src/coquille/textes-du-parcours.mjs` et
// `src/coquille/conduites-du-parcours.mjs` — et `tests/unit/coquille-parcours-relecture.test.mjs`
// exige que la régénération ne change rien. Seuls l'introduction et les trois questions par étape sont
// écrites ici.
//
// Les libellés que la mise en forme ajoute (revue de la PR #216, constat 6) viennent de deux sources :
// le repli de l'aide, créé par le branchement, est lu dans `LIBELLES_DE_LA_PAGE` ; le lien d'évitement
// et le repli du relais, écrits dans leurs documents sans script, sont RELUS dans `public/index.html` et
// `public/document-applicatif.html`. Changer l'un d'eux sans régénérer fait échouer l'épreuve.

import { writeFile, readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

import prettier from "prettier";

import { annonceDAttente } from "../src/coquille/attente-annoncee.mjs";
import { textesEditeurVerifie } from "../src/coquille/creation-epinglage.mjs";
import { CONSEIL_DE_REOUVERTURE } from "../src/coquille/interface-de-deverrouillage.mjs";
import { dureeDeLaPhrase } from "../src/coquille/durees-annoncees.mjs";
import { LIMITES } from "../src/coquille/limites-de-cette-version.mjs";
import { evaluerPhrase } from "../src/coquille/politique-de-phrase.mjs";
import {
  CLASSEMENT_DES_CONDUITES,
  CLASSES_DE_CONDUITE,
  CONDUITES_DU_PARCOURS,
  CONDUITE_GENERIQUE,
  REFUS_SANS_CODE,
} from "../src/coquille/conduites-du-parcours.mjs";
import {
  LIBELLES_CONFIRMATION,
  TEXTES_PAR_CLE,
  confirmationDeRevocation,
  detailDeRevocation,
} from "../src/coquille/textes-de-la-revocation.mjs";
import { TEXTES_DE_LA_SAUVEGARDE_SANS_CODE } from "../src/coquille/sauvegarde-sans-code.mjs";
import { CLES_DE_TEXTE } from "../src/coquille/cles-de-la-revocation.mjs";
import {
  ECRANS,
  ETAPES,
  LIBELLES_DE_LA_PAGE,
  LIBELLES_DES_BLOCS,
  LIMITE_DE_FIREFOX,
  MESSAGES,
  PROMESSE,
  STATUTS,
  TEXTES_DE_RECUPERATION,
  texteDAttenteDeLaPhrase,
} from "../src/coquille/textes-du-parcours.mjs";

export const CHEMIN_DE_LA_RELECTURE = fileURLToPath(
  new URL("../docs/parcours/relecture-p2.md", import.meta.url),
);

/** Les messages de la page, rattachés à l'écran où la personne les lit. Une valeur vaut « N ». */
export const MESSAGES_PAR_ECRAN = Object.freeze({
  creer: ["limiteDeFirefox"],
  choisir: ["limiteDeFirefox", "passkeyALaCreation", "ouvertureEnCours", "coffreOuvert"],
  "code-feuille": ["consigneDeLaFeuille"],
  "code-a-verrouiller": ["verrouillageEnCours"],
  "code-verifier": [
    "saisieIncomplete",
    "saisieComplete",
    "saisieFausse",
    "ouvertureEnCours",
    "feuilleEprouvee",
    "coffreOuvert",
  ],
  "code-annonce": ["codesDejaRendus"],
  "code-a-verifier": ["verrouillageEnCours", "codesDejaRendus"],
  travailler: [
    "applicationEnAttente",
    "demarrageSurCetAppareil",
    "demarrageEnCours",
    "signesDeVie",
    "premierSigneDeVie",
    "applicationDemarree",
    "horsConnexionVersionDu",
    "applicationAffichee",
    "attenduAvantLeCadre",
    "applicationAvantLeCadre",
    "cadreInjoignable",
    "attenduSansLeCadre",
    "applicationSansLeCadre",
    "repriseEnCours",
    "miseAJourProposee",
    "miseAJourPlusTard",
    "miseAJourSansPlusTard",
    "miseAJourEnCours",
    "miseAJourFaite",
    // Recette QA de la PR #249 : reprise, durée et phase, réussite, version, refus qui tient.
    "miseAJourAReprendre",
    "miseAJourSauvegardeAvantReprise",
    "boutonMettreAJour",
    "boutonReprendreLaMiseAJour",
    "miseAJourEnCoursDepuis",
    "plusTardEnCoursDepuis",
    "phaseTelechargement",
    "phasePreparation",
    "phaseDemarrage",
    "phaseDonnees",
    "versionDeLApplication",
    "attenduSousUnRefus",
    "attenduDeLaReprise",
    "dureeDeLaMiseAJour",
    "dureeDeLaReprise",
    "applicationEnAttenteDeLaReprise",
    "applicationEnAttenteSousUnRefus",
    // Une installation inachevée (#250) : « Reprendre l'installation », et le coffre à l'abri.
    "attenduDeLInstallationInachevee",
    "applicationEnAttenteDeLInstallation",
  ],
  accueil: [
    "applicationEnAttente",
    "demarrageEnCours",
    "applicationDemarree",
    "horsConnexionVersionDu",
    "miseAJourProposee",
    "miseAJourPlusTard",
    "miseAJourSansPlusTard",
    "miseAJourEnCours",
    "miseAJourFaite",
    // Recette QA de la PR #249 : reprise, durée et phase, réussite, version, refus qui tient.
    "miseAJourAReprendre",
    "miseAJourSauvegardeAvantReprise",
    "boutonMettreAJour",
    "boutonReprendreLaMiseAJour",
    "miseAJourEnCoursDepuis",
    "plusTardEnCoursDepuis",
    "phaseTelechargement",
    "phasePreparation",
    "phaseDemarrage",
    "phaseDonnees",
    "versionDeLApplication",
    "attenduSousUnRefus",
    "attenduDeLaReprise",
    "dureeDeLaMiseAJour",
    "dureeDeLaReprise",
    "applicationEnAttenteDeLaReprise",
    "applicationEnAttenteSousUnRefus",
    // Une installation inachevée (#250) : « Reprendre l'installation », et le coffre à l'abri.
    "attenduDeLInstallationInachevee",
    "applicationEnAttenteDeLInstallation",
    "verrouillageEnCours",
    "sauvegardeEnCours",
    "sauvegardeAnnoncee",
    "sauvegardePrete",
    "sauvegardeEnregistree",
    "arreteePourLaSauvegarde",
    "redemarrerApresSauvegarde",
    "sauvegardeFaite",
    "codesRetires",
    "codesRetiresSansRien",
    "passkeyALAjout",
    "phraseAjoutee",
    "passkeyAjoutee",
    "revoque",
  ],
  verrouiller: ["verrouillageEnCours"],
  rouvrir: ["passkeyALOuverture", "ouvertureEnCours", "coffreOuvert"],
  sauvegarder: [
    "sauvegardeAnnoncee",
    "sauvegardeEnCours",
    "sauvegardePrete",
    "sauvegardeEnregistree",
    "arreteePourLaSauvegarde",
    "redemarrerApresSauvegarde",
    "sauvegardeFaite",
  ],
  restaurer: ["restaurationEnCours", "restauree"],
  "recuperer-preparer": ["verrouillageEnCours"],
  recuperer: [
    "saisieIncomplete",
    "saisieComplete",
    "saisieFausse",
    "ouvertureEnCours",
    "coffreOuvert",
  ],
  revoquer: ["avertissementDeRevocation", "revoque", "revoqueSansRien"],
});

/** Les messages de STRUCTURE, communs à tous les écrans, dits une fois dans l'introduction. */
export const MESSAGES_DE_STRUCTURE = Object.freeze([
  "rang",
  "attendu",
  "duree",
  "suivante",
  "continuer",
  "codeMasque",
]);

/** Les trois questions de chaque étape, par rang. */
export const QUESTIONS = Object.freeze({
  1: [
    "Après avoir lu cet écran, pouvez-vous dire avec vos mots ce qu'est « un coffre » ?",
    "Savez-vous sur quel bouton cliquer si vous avez déjà une sauvegarde ?",
    "Un mot vous a-t-il arrêté ou inquiété ? Lequel ?",
  ],
  2: [
    "Comprenez-vous que le coffre est créé dès le clic, et qu'il faudra retenir la phrase ?",
    "L'annonce de durée (« l'onglet peut sembler figé ») vous aurait-elle évité de fermer la page ?",
    "La phrase sur les passkeys est-elle claire, ou vaudrait-il mieux ne pas en parler ?",
  ],
  3: [
    "Quel moyen vous permet de rouvrir le coffre dès maintenant ?",
    "Savez-vous comment passer à l'application une fois le coffre ouvert ?",
    "À quel moment le coffre vous propose-t-il d'enregistrer un code de récupération ?",
  ],
  4: [
    "L'attente de deux minutes est-elle annoncée assez clairement pour que vous patientiez ?",
    "La progression affichée pendant le démarrage vous rassure-t-elle ?",
    "Comprenez-vous que ce que vous écrivez reste sur cet appareil ?",
  ],
  5: [
    "Savez-vous ce que « verrouiller » change, et que la page va se recharger ?",
    "Le champ « numéro de feuille » vous paraît-il utile, ou déroutant ?",
    "Si la phrase est refusée, le message vous rassure-t-il (rien de perdu, essais illimités) ?",
  ],
  6: [
    "Comprenez-vous que la sauvegarde est un fichier téléchargé, à copier ailleurs ?",
    "Savez-vous que l'application est arrêtée pendant la sauvegarde ?",
    "Que feriez-vous si le téléchargement ne démarrait pas ?",
  ],
  7: [
    "Comprenez-vous qu'on ne restaure pas là où il y a déjà un coffre ?",
    "Si le fichier est abîmé, le message vous dit-il quoi faire ?",
    "Savez-vous avec quoi le coffre restauré s'ouvrira ensuite ?",
  ],
  8: [
    "Comprenez-vous que le code sert quand la phrase est oubliée ?",
    "Savez-vous où trouver le numéro de feuille à taper ?",
    "Si vous faites une faute de recopie, le message vous aide-t-il à la trouver ?",
  ],
  9: [
    "Savez-vous QUAND il faut révoquer (et quand il ne le faut pas) ?",
    "Comprenez-vous que les sauvegardes déjà faites restent ouvrables par les anciens moyens ?",
    "Comprenez-vous que cette étape est facultative, et ce que la révocation retire (votre phrase, si vous avez ouvert avec le code) ; sauriez-vous revenir à votre application ?",
  ],
});

const INTRODUCTION = `# Relecture du parcours guidé (P2, #193)

<!-- Page GÉNÉRÉE par tools/relecture-parcours.mjs depuis les textes servis : ne pas la modifier à la main. -->

Cette page est destinée à **une personne non technique**, désignée par le mainteneur, pour une
relecture d'environ trois quarts d'heure. Elle reproduit, **mot pour mot**, ce que RailsBox Vault
affiche à chaque étape — elle est produite à partir des mêmes textes que la page elle-même —, puis
pose trois questions par étape. Il n'y a pas de bonne réponse : ce qui compte est ce que vous
comprenez en lisant, et ce qui vous arrête.

**Comment répondre** : sous chaque question, écrivez librement (quelques mots suffisent). Signalez
aussi tout mot inconnu, toute phrase trop longue, et tout moment où vous ne sauriez pas quoi faire.
Vos retours seront consignés dans la PR, sans votre nom.

**La séance** : la relecture se fait en présence du mainteneur, qui observe le logiciel et non
vous. Le matériel est dans \`docs/parcours/seance-de-relecture/\` : les
[consignes pour la personne](seance-de-relecture/consignes.md), la
[grille d'observation](seance-de-relecture/grille.md) et la
[conduite de la séance, pour le mainteneur](seance-de-relecture/conduite.md).`;

/** Les documents servis d'où les libellés sans script sont relus. */
const DOCUMENT_DE_LA_COQUILLE = new URL("../public/index.html", import.meta.url);
const DOCUMENT_DU_RELAIS = new URL("../public/document-applicatif.html", import.meta.url);

/** Le texte que capture `motif` dans `html`, ou une erreur qui nomme ce qui n'a pas été trouvé. */
function libelleDuDocument(html, motif, nom) {
  const trouve = motif.exec(html)?.[1]?.replace(/\s+/g, " ").trim();
  if (!trouve) throw new Error(`Libellé introuvable dans le document servi : ${nom}.`);
  return trouve;
}

/** Les libellés de la mise en forme, lus là où la page les prend. */
export async function libellesDeLaMiseEnForme() {
  const coquille = await readFile(DOCUMENT_DE_LA_COQUILLE, "utf8");
  const relais = await readFile(DOCUMENT_DU_RELAIS, "utf8");
  return {
    evitement: libelleDuDocument(
      coquille,
      /<a [^>]*class="evitement"[^>]*>\s*([^<]+?)\s*<\/a\s*>/u,
      "lien d'évitement",
    ),
    aide: LIBELLES_DE_LA_PAGE.aideDeLEtape,
    relais: libelleDuDocument(
      relais,
      /<details id="details-du-courtier">\s*<summary>([^<]+)<\/summary>/u,
      "repli du relais applicatif",
    ),
  };
}

/** La valeur montrée à la place d'un nombre. */
const N = "N";

/** Le disque de données d'un coffre neuf : 512 Mio, quel que soit son contenu. */
const TAILLE_DU_DISQUE_PAR_DEFAUT = 512 * 1024 * 1024;

function texteDuMessage(nom) {
  if (nom === "limiteDeFirefox") return `${LIMITE_DE_FIREFOX} (seulement dans Firefox)`;
  const message = MESSAGES[nom];
  if (nom.startsWith("dureeDe")) return MESSAGES.duree(message);
  if (typeof message !== "function") return message;
  if (nom === "demarrageEnCours") {
    return `${message(N, MESSAGES.signesDeVie(N))} (la phrase dit en plus l'étape en cours : « ${MESSAGES.phasePreparation} », « ${MESSAGES.phaseTelechargement} » ou « ${MESSAGES.phaseDemarrage} »)`;
  }
  // Le pluriel, puis le SINGULIER : un seul moyen retiré se lit autrement (#246).
  if (nom === "revoque") return `${message(N, "V")} — ou, pour un seul moyen — ${message(1, "V")}`;
  if (nom === "codesRetires") return message(N, "V");
  if (nom === "codesRetiresSansRien") return message("V");
  if (nom === "miseAJourEnCoursDepuis" || nom === "plusTardEnCoursDepuis") {
    return message(N, MESSAGES.phaseDemarrage);
  }
  if (nom === "miseAJourSauvegardeAvantReprise" || nom === "versionDeLApplication") {
    return message("V");
  }
  // La date de la dernière vérification de la version gardée, en toutes lettres.
  if (nom === "horsConnexionVersionDu") return message("7 novembre 2026");
  if (nom === "saisieIncomplete") return message(N, 28);
  // Le disque par défaut, 512 Mio : la taille d'une sauvegarde est celle du disque (#269).
  if (nom === "sauvegardeAnnoncee" || nom === "sauvegardeEnregistree") {
    return message(TAILLE_DU_DISQUE_PAR_DEFAUT);
  }
  if (nom === "miseAJourProposee") {
    return `${message("A", "B", true)} — ou, sans migration — ${message("A", "B", false)}`;
  }
  if (nom === "avertissementDeRevocation") {
    return ["phrase", "webauthn-prf", "recuperation"]
      .map(
        (moyen) =>
          `(ouvert par ${moyen === "recuperation" ? "le code" : moyen === "phrase" ? "la phrase" : "la passkey"}) ${message(moyen)}`,
      )
      .join(" — ou — ");
  }
  return message(N);
}

/**
 * Ce que l'interface écrit SOUS le champ de la phrase (#242, défaut 10) : à la création, la règle et
 * ses trois verdicts ; à la réouverture, un seul conseil. Ils ne sont pas dans `MESSAGES` : ils
 * viennent de `politique-de-phrase.mjs`, que la création applique.
 */
function textesSousLeChamp(id) {
  if (id !== "choisir") return [CONSEIL_DE_REOUVERTURE];
  return [
    evaluerPhrase("").message,
    evaluerPhrase("aaaaaaaaaaaa").message,
    evaluerPhrase("une phrase assez longue").message.replace(
      /\(\d+ caractères\)/,
      "(N caractères)",
    ),
  ];
}

function citation(lignes) {
  return lignes.map((ligne) => `> ${ligne}`).join("\n>\n");
}

function attenteDeLaPhraseRelue(reouverture) {
  const duree = (moteur) =>
    dureeDeLaPhrase(annonceDAttente({ moyen: "phrase", moteur }).attenteMs, { reouverture });
  return texteDAttenteDeLaPhrase(`${duree("chromium")} (dans Firefox : « ${duree("firefox")} »)`);
}

function sectionDEcran(id, libelles) {
  const ecran = ECRANS[id];
  const lignes = [ecran.ceQuiVaSePasser, MESSAGES.attendu(ecran.attendu)];
  if (ecran.casRares !== null)
    lignes.push(`Replié sous « Je n'ai plus ma feuille » : ${ecran.casRares}`);
  const attente =
    ecran.attente ??
    (ecran.blocs.includes("phrase") ? attenteDeLaPhraseRelue(id !== "choisir") : null);
  if (attente !== null) lignes.push(MESSAGES.duree(attente));
  const morceaux = [`### Écran : ${ecran.titre}`, "", citation(lignes)];
  const libellesDesBlocs = ecran.blocs.flatMap((bloc) => LIBELLES_DES_BLOCS[bloc]);
  if (libellesDesBlocs.length > 0)
    morceaux.push("", `Boutons et champs : ${libellesDesBlocs.join(", ")}.`);
  if (ecran.blocs.includes("phrase")) {
    morceaux.push("", "Sous le champ « Votre phrase », selon ce qui est tapé :", "");
    morceaux.push(...textesSousLeChamp(id).map((texte) => `- ${texte}`));
  }
  if (id === "creer") {
    const editeur = textesEditeurVerifie({
      depot: "owner/repo",
      idDepot: "N",
      tag: "vX.Y.Z",
      workflow: ".github/workflows/ouvrir-dans-un-coffre.yml",
      origine: "https://origine-du-coffre",
    });
    morceaux.push(
      "",
      `Lorsque le coffre est créé depuis un lien de distribution signée (« ${editeur.titre} ») :`,
      "",
      citation([editeur.identite, editeur.publication, editeur.epinglage, editeur.origineCoquille]),
    );
  }
  if (id === "travailler" || id === "accueil") {
    morceaux.push(
      "",
      `Dès que le démarrage commence, les explications ci-dessus se replient sous « ${libelles.aide} » ` +
        "(un clic ou la touche Entrée les rouvre) et le bouton « Démarrer l'application » s'efface : " +
        "pendant le démarrage, la progression est seule à parler, et rien ne bouge plus sous votre " +
        "main. L'application s'affiche ensuite près du haut de la page. Au-dessus d'elle, un repli " +
        `« ${libelles.relais} » contient des informations techniques, qu'il n'est pas utile d'ouvrir.`,
    );
  }
  const messages = MESSAGES_PAR_ECRAN[id] ?? [];
  if (messages.length > 0) {
    morceaux.push("", "Messages qui peuvent s'afficher sur cet écran :", "");
    morceaux.push(...messages.map((nom) => `- ${texteDuMessage(nom)}`));
  }
  return morceaux.join("\n");
}

function lignesDeQuestions(questions) {
  return questions.map((question, index) => `${index + 1}. ${question}\n\n   _Votre réponse :_`);
}

function sectionDuCode(libelles) {
  const ecrans = Object.keys(ECRANS).filter((id) => id.startsWith("code-"));
  return [
    "## Enregistrer et vérifier le code de récupération",
    "Après la première utilisation de l'application, le coffre propose d'enregistrer le code.",
    citation(Object.values(TEXTES_DE_RECUPERATION)),
    "Quand une sauvegarde a été demandée sans code vérifié, ces écrans disent aussi :",
    citation(Object.values(TEXTES_DE_LA_SAUVEGARDE_SANS_CODE)),
    ...ecrans.map((id) => sectionDEcran(id, libelles)),
    "**Questions**",
    ...lignesDeQuestions([
      "Avant de cliquer, avez-vous compris que le code ne s'affichera qu'une fois ?",
      "Savez-vous ce qu'il faut recopier (le code et le numéro de feuille) et où ranger la feuille ?",
      "Si votre code a été mal recopié, savez-vous comment rouvrir le coffre et demander une nouvelle feuille ?",
    ]),
  ].join("\n\n");
}

function sectionDEtape({ rang, titre }, libelles) {
  const ecrans = Object.keys(ECRANS).filter((id) => ECRANS[id].etape === rang);
  return [
    `## ${MESSAGES.rang(rang)} — ${titre}`,
    ...(rang === 3
      ? ["Une fois votre coffre ouvert, vous pouvez démarrer l'application à l'étape 4."]
      : []),
    ...ecrans.map((id) => sectionDEcran(id, libelles)),
    "**Questions**",
    ...lignesDeQuestions(QUESTIONS[rang]),
    ...(rang === 4 ? [sectionDuCode(libelles)] : []),
  ].join("\n\n");
}

function sectionDeStructure(libelles) {
  return [
    "## Ce que chaque écran affiche",
    [
      `Dans cet ordre : « ${MESSAGES.rang(N)} », le titre, ce qui va se passer, « ${MESSAGES.attendu("…")} »,`,
      `« ${MESSAGES.duree("…")} » quand le geste dure, les boutons, « ${MESSAGES.suivante("titre de l'étape")} », puis`,
      `un repli « Où suis-je ? » qui liste les neuf étapes. Le bouton qui fait passer à l'étape suivante`,
      `s'appelle « ${MESSAGES.continuer("…")} ». Si un code de récupération devait apparaître ailleurs`,
      `que sur sa feuille, il serait remplacé par « ${MESSAGES.codeMasque} ».`,
    ].join(" "),
    `Au clavier, le premier appui sur la touche Tab fait apparaître en haut de la page un lien « ${libelles.evitement} », qui mène directement au titre de l'étape.`,
    "Dans « Où suis-je ? », chaque étape porte l'une de ces mentions :",
    Object.values(STATUTS)
      .map((statut) => `- ${statut}`)
      .join("\n"),
    sectionDEcran("chargement", libelles),
  ].join("\n\n");
}

/**
 * L'écran d'ENTRÉE : la promesse, puis ce que cette version ne promet pas (#195, étape 4 du 26/11/2026).
 * Les deux sont lus des constantes que la page écrit (`PROMESSE`, `LIMITES`).
 */
function sectionDeLEntree() {
  return [
    "## Ce que l'écran d'entrée dit avant l'étape 1",
    "Au-dessus du titre de l'étape 1, la page dit une phrase, trois garanties, puis ce que cette " +
      "version **ne promet pas**. Les limites ne sont pas repliées : elles se lisent sans cliquer. " +
      "Elles ne reviennent pas à l'écran « Rouvrir votre coffre ».",
    citation([PROMESSE.phrase]),
    PROMESSE.garanties.map(({ titre, preuve }) => `- **${titre}.** ${preuve}`).join("\n"),
    `### ${LIMITES.titre}`,
    LIMITES.limites.map(({ titre, texte }) => `- **${titre}.** ${texte}`).join("\n"),
    `Lien affiché sous la liste : [${LIMITES.detail.libelle}](${LIMITES.detail.lien}).`,
  ].join("\n\n");
}

/**
 * Ce que la VUE écrit de la révocation (#265, ADR 0049) : un texte par clé du catalogue, tel que la page
 * l'écrit selon l'état du coffre, puis la confirmation pour chacun des trois moyens d'ouverture. C'est la
 * section que la relectrice lit pour juger si la page dit vrai : chaque texte annonce ce qu'il AFFIRME.
 */
function exemplesDeConfirmation() {
  return [
    ["la phrase", "phrase", ["phrase", "recuperation"], 2],
    ["la passkey", "webauthn-prf", ["webauthn-prf", "phrase", "recuperation"], 1],
    ["le code", "recuperation", ["recuperation", "phrase"], 2],
    ["la phrase seule", "phrase", ["phrase"], 0],
  ].map(([ouverture, moyen, presents, codes]) => {
    const options = { codes };
    const { conserve, retires } = detailDeRevocation(moyen, presents, options);
    const liste = retires.length ? retires.join(", ") + "." : LIBELLES_CONFIRMATION.aucunRetrait;
    return [
      `- Ouvert par ${ouverture} : ${confirmationDeRevocation(moyen, presents, options)}`,
      `  - ${LIBELLES_CONFIRMATION.conserve} ${conserve}.`,
      `  - ${LIBELLES_CONFIRMATION.retires} ${liste}`,
    ].join("\n");
  });
}

function sectionDeLaRevocation(libelles) {
  const AFFIRME = {
    aucune: "n'affirme rien du coffre",
    revoque: "dit que la révocation a été faite (seulement après la réponse du coffre)",
    "peut-etre": "dit qu'une révocation a peut-être eu lieu",
    seance: "dit qu'aucun geste de révocation n'a été fait dans cette séance",
    "non-lancee": "dit que la demande n'a pas été lancée",
  };
  const textes = Object.keys(CLES_DE_TEXTE).map((cle) => {
    const { titre, corps } = TEXTES_PAR_CLE[cle];
    const entete = titre === null ? "" : `**${titre}**\n\n`;
    return `### Message « ${cle} »\n\n_Ce message ${AFFIRME[CLES_DE_TEXTE[cle].affirme]}._\n\n${citation([`${entete}${corps}`.trim()])}`;
  });
  return [
    "## Ce que la page dit de la révocation d'urgence",
    "La révocation retire des moyens d'ouvrir le coffre : elle ne se défait pas. La page la demande en " +
      "deux temps (un premier bouton ouvre la confirmation, un second envoie), et elle ne dit « révoqué » " +
      "qu'après la réponse du coffre. Chacun des messages ci-dessous dit ce qu'il affirme ; signalez " +
      "tout message qui vous paraît dire plus que ce que la page peut savoir.",
    sectionDEcran("etat-du-coffre", libelles),
    ...textes,
    "### La confirmation, selon le moyen avec lequel le coffre a été ouvert",
    exemplesDeConfirmation().join("\n"),
  ].join("\n\n");
}

function sectionDesConduites() {
  const parClasse = Object.values(CLASSES_DE_CONDUITE).map((classe) => {
    const conduites = [
      ...new Set([
        ...Object.entries(CONDUITES_DU_PARCOURS)
          .filter(([code]) => CLASSEMENT_DES_CONDUITES[code] === classe)
          .map(([, conduite]) => conduite),
        ...Object.values(REFUS_SANS_CODE)
          .filter((refus) => refus.classe === classe)
          .map((refus) => refus.conduite),
      ]),
    ];
    if (conduites.length === 0) return null;
    return [`### Ce qu'il faut faire : ${classe}`, conduites.map((c) => `- ${c}`).join("\n")].join(
      "\n\n",
    );
  });
  return [
    "## Messages quand quelque chose ne va pas",
    "Voici les messages qu'une personne peut lire quand une opération est refusée, regroupés par ce " +
      "qu'ils demandent de faire. Signalez ceux que vous ne comprenez pas, ou qui ne vous disent pas " +
      "quoi faire.",
    ...parClasse.filter((section) => section !== null),
    "### Quand la cause n'est pas connue",
    `- ${CONDUITE_GENERIQUE}`,
  ].join("\n\n");
}

/** Le texte de la page, formaté comme le dépôt formate son Markdown. */
export async function genererLaRelecture() {
  const libelles = await libellesDeLaMiseEnForme();
  const brut = [
    INTRODUCTION,
    sectionDeStructure(libelles),
    sectionDeLEntree(),
    ...ETAPES.map((etape) => sectionDEtape(etape, libelles)),
    sectionDeLaRevocation(libelles),
    sectionDesConduites(),
  ].join("\n\n");
  const options = (await prettier.resolveConfig(CHEMIN_DE_LA_RELECTURE)) ?? {};
  return prettier.format(`${brut}\n`, { ...options, parser: "markdown" });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const attendue = await genererLaRelecture();
  if (process.argv.includes("--verifier")) {
    const actuelle = await readFile(CHEMIN_DE_LA_RELECTURE, "utf8");
    if (actuelle !== attendue) {
      process.stderr.write(
        `${CHEMIN_DE_LA_RELECTURE} n'est plus à jour : « node tools/relecture-parcours.mjs ».\n`,
      );
      process.exitCode = 1;
    }
  } else {
    await writeFile(CHEMIN_DE_LA_RELECTURE, attendue);
    process.stdout.write(`${CHEMIN_DE_LA_RELECTURE} régénérée.\n`);
  }
}
