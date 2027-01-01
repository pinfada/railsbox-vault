// La première réponse réussie est mémorisée à part de la navigation. Réécrire parcours.json ne
// peut donc ni effacer ce rappel ni tenir lieu de preuve du Worker.
import { COFFRE, rappelDuCodeEstDu } from "/src/coquille/parcours.mjs";
import { TEXTES_DE_RECUPERATION as TEXTES } from "/src/coquille/textes-du-parcours.mjs";

/** Les écrans qui mènent au code : une sauvegarde demandée y dit pourquoi elle attend (#609). */
const ECRANS_DU_CODE = [
  "code-annonce",
  "code-feuille",
  "code-a-verrouiller",
  "code-a-verifier",
  "code-verifier",
];

const MARQUEUR = "premiere-reponse-rails";

export function memoriserLaPremiereReponse(navigateur, vueComplete) {
  let reussie = false;
  let ecriture = Promise.resolve();
  const racine = () => navigateur.storage.getDirectory();
  const disponible = !vueComplete && typeof navigateur.storage?.getDirectory === "function";

  function modifier(faire) {
    if (!disponible) return;
    ecriture = ecriture
      .then(async () => faire(await racine()))
      .catch((erreur) => {
        if (erreur?.name !== "NotFoundError") {
          console.warn("[RailsBox Vault] mémoire de la première réponse Rails :", erreur?.name);
        }
      });
  }

  return {
    async charger() {
      if (!disponible) return;
      try {
        await (await racine()).getFileHandle(MARQUEUR);
        reussie = true;
      } catch (erreur) {
        if (erreur?.name !== "NotFoundError") {
          console.warn("[RailsBox Vault] lecture de la première réponse Rails :", erreur?.name);
        }
      }
    },
    noter() {
      if (reussie) return;
      reussie = true;
      modifier((dossier) => dossier.getFileHandle(MARQUEUR, { create: true }));
    },
    reinitialiser() {
      if (!reussie) return;
      reussie = false;
      modifier((dossier) => dossier.removeEntry(MARQUEUR));
    },
    lire: () => reussie,
  };
}

function moyenSansFeuille(moyens) {
  if (moyens.includes("phrase")) {
    return moyens.includes("webauthn-prf") ? TEXTES.phraseEtPasskey : TEXTES.phraseSeule;
  }
  return moyens.includes("webauthn-prf") ? TEXTES.passkeySeule : "";
}

function construireLeRappel(doc, noeud) {
  const rappel = doc.createElement("div");
  const texte = doc.createElement("p");
  const bouton = doc.createElement("button");
  rappel.id = "rappel-de-recuperation";
  rappel.hidden = true;
  texte.id = "parcours-conseil-recuperation";
  texte.setAttribute("role", "status");
  bouton.id = "parcours-enregistrer-code";
  bouton.type = "button";
  bouton.setAttribute("aria-describedby", texte.id);
  rappel.append(texte, bouton);
  noeud("parcours").append(rappel);
  return { rappel, texte, bouton };
}

function monterLOuvertureAutrement({ doc, noeud, dire, etat, allerA, rendre }) {
  const bouton = doc.createElement("button");
  bouton.type = "button";
  bouton.id = "parcours-ouvrir-autrement";
  bouton.hidden = true;
  noeud("deverrouillage").append(bouton);
  dire(bouton.id, TEXTES.ouvrirAutrement);
  bouton.addEventListener("click", () => {
    etat.ouvrirAutrement = true;
    allerA(4);
    rendre();
  });
  return bouton;
}

export function monterLeRappel({ doc, noeud, dire, etat, allerA, rendre, revocation }) {
  const { rappel, texte, bouton } = construireLeRappel(doc, noeud);
  const ouvrirAutrement = monterLOuvertureAutrement({ doc, noeud, dire, etat, allerA, rendre });
  const menu = noeud("menu-du-coffre");
  bouton.addEventListener("click", () => {
    if (revocation.lireLeConstat()?.feuilleEprouvee !== false) return;
    etat.codeDemande = true;
    allerA(3);
    if (doc.documentElement.dataset.travailPret === "true") menu.open = true;
    rendre();
    noeud("parcours-titre").focus();
  });
  menu.addEventListener("toggle", () => rendre({ deplacerLeFocus: false }));

  let feuilleEprouvee = null;
  return function rendreLeRappel({ observation, constat, premiereReponse, enModeTravail }) {
    ouvrirAutrement.hidden = etat.ecran !== "code-verifier";
    const ouvert = observation.coffre === COFFRE.ouvert;
    const verrouille = observation.coffre === COFFRE.verrouille;
    const aUnCode = observation.nombreDeCodes > 0;
    // Une relecture temporaire de l'enveloppe ne change pas le dernier constat de la séance.
    if (typeof constat?.feuilleEprouvee === "boolean") feuilleEprouvee = constat.feuilleEprouvee;
    // Sur l'écran verrouillé après rechargement, le Worker n'a pas encore ouvert le coffre : on ne
    // réaffiche pas l'avertissement si un code existe déjà et que la progression le sait éprouvé.
    // Dès l'ouverture, seul le constat autoritaire du Worker fait foi (VULN-04).
    const eprouveeAvantOuverture = aUnCode && etat.progression?.feuilleEprouvee === true;
    const aProuver =
      feuilleEprouvee === false
        ? ouvert || verrouille
        : feuilleEprouvee === null && (ouvert || verrouille) && !eprouveeAvantOuverture;
    const proposer = ouvert && rappelDuCodeEstDu({ premiereReponse, feuilleEprouvee });
    const conseil = aProuver ? moyenSansFeuille(observation.moyens) : "";
    const sauvegardeEnAttente =
      etat.progression?.sauvegardeDemandee === true &&
      ECRANS_DU_CODE.includes(etat.ecran) &&
      (!enModeTravail || menu.open);
    const message = sauvegardeEnAttente
      ? TEXTES.avantLaSauvegarde
      : conseil || (proposer ? TEXTES.rappelDuCode : "");
    rappel.hidden = message === "" && !proposer;
    bouton.hidden = !proposer || sauvegardeEnAttente;
    bouton.setAttribute("aria-disabled", String(constat === null));
    dire(texte.id, message);
    dire(bouton.id, aUnCode ? TEXTES.verifierLeCode : TEXTES.enregistrerLeCode);
    const cible =
      enModeTravail && !menu.open
        ? noeud("cadre-applicatif").closest('[data-bloc="espace-de-travail"]')
        : noeud("parcours");
    // Menu ouvert, le rappel suit les gestes du panneau pour que le `toggle` ne les décale pas
    // sous le pointeur (#251). Menu fermé, il suit le cadre dans l'ordre de tabulation : le
    // clavier peut l'atteindre en sortant de Rails, avant que Chromium quitte le document.
    if (rappel.parentElement !== cible) {
      if (enModeTravail) cible.append(rappel);
      else cible.prepend(rappel);
    }
  };
}
