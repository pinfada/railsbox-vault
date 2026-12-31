// Le CÂBLAGE de la révocation (#265, ADR 0049 § C2) : le magasin de C1, le rendeur unique, l'affichage et
// les gestionnaires, assemblés sur un DOM factice et un faux canal. Les mêmes parcours sont rejoués sur la
// coquille réelle (`tests/browser/coquille-revocation-page.spec.mjs`).

import assert from "node:assert/strict";
import { test } from "node:test";

import {
  SUCCES,
  differe,
  monterLeCablage,
  reponseDInventaire,
  tourner,
} from "./support-cablage.mjs";

// --- le montage et la première publication -------------------------------------------------------------

test("[montage] demarrer lance UNE lecture ; l'écran imposé « chargement » est publié, puis cède à la vue de la lecture", async () => {
  const p = monterLeCablage();
  assert.equal(p.estampille(), null, "avant tout : aucune estampille");
  p.cablage.demarrer();
  assert.deepEqual(p.messages, ["inventaire"]);
  await tourner();
  assert.equal(p.cablage.etat().phase, "FL");
  assert.equal(p.doc.getElementById("affichage-impose").getAttribute("data-impose"), "chargement");
  assert.equal(p.conteneur.getAttribute("data-occurrence"), String(p.cablage.etat().occurrence));
  await p.repondreALInventaire({ feuilleEprouvee: false });
  assert.equal(p.cablage.etat().phase, "FC");
  assert.equal(
    p.doc.getElementById("affichage-impose"),
    null,
    "la lecture acceptée remplace l'écran imposé",
  );
  assert.equal(p.conteneur.getAttribute("data-occurrence"), String(p.cablage.etat().occurrence));
});

test("[C2-1′] le miroir (`rapport`) n'est écrit QUE par `publier`, après acceptation : une réponse périmée n'écrit rien", async () => {
  const p = monterLeCablage();
  p.cablage.demarrer();
  p.cablage.appliquer({ type: "coffre-ouvert", moyen: "phrase" });
  assert.equal(p.attentes.inventaire.length, 2, "deux lectures : la première est abandonnée");
  p.attentes.inventaire[0].resoudre({
    ...reponseDInventaire(),
    feuilleEprouvee: true,
    tailleDeSauvegarde: 111,
  });
  await tourner();
  assert.equal(p.rapport.feuilleEprouvee, false, "la lecture périmée n'écrit pas le constat");
  assert.equal(p.rapport.tailleDeSauvegarde, null, "ni la taille");
  assert.deepEqual(p.journal.miroirs, []);
  p.attentes.inventaire[1].resoudre({
    ...reponseDInventaire(),
    feuilleEprouvee: true,
    tailleDeSauvegarde: 222,
  });
  await tourner();
  assert.equal(p.rapport.feuilleEprouvee, true);
  assert.equal(p.rapport.tailleDeSauvegarde, 222);
  assert.equal(p.journal.miroirs.length, 1);
});

test("[C2-1′] une lecture échouée ou malformée n'écrit aucun miroir et ne publie aucune donnée", async () => {
  const p = monterLeCablage();
  p.cablage.demarrer();
  p.attentes.inventaire[0].resoudre({ type: "n'importe quoi" });
  await tourner();
  assert.equal(p.journal.miroirs.length, 0);
  assert.equal(p.cablage.lirePublic(), null);
  assert.equal(p.cablage.etat().phase, "FE");
});

test("[C2-1′] lirePublic et lireLeConstat sont les portes : fermées avant la lecture, ouvertes après", async () => {
  const p = monterLeCablage();
  assert.equal(p.cablage.lirePublic(), null);
  await p.jusquAP();
  assert.equal(p.cablage.lirePublic().present, true);
  assert.equal(p.cablage.lireLeConstat().feuilleEprouvee, true);
  assert.equal(p.cablage.identifiantDuVolume(), "coffre");
});

// --- les gestes : première instruction, aucune lecture de `aria-disabled` --------------------------------

test("[C2-2] pendant l'envoi, « Terminer sans révoquer » est REFUSÉ par la table : aucun bouton n'est offert, aucun effet", async () => {
  const p = monterLeCablage();
  await p.jusquAP();
  p.clic("revoquer-en-urgence");
  await tourner();
  p.clic("revocation-oui");
  await tourner();
  assert.equal(p.cablage.etat().phase, "V");
  assert.equal(p.doc.getElementById("parcours-sans-revoquer"), null, "aucune sortie rendue en V");
  const termine = p.journal.termine;
  const resultat = p.cablage.appliquer({ type: "terminer-sans-revoquer" });
  assert.equal(resultat.accepte, false);
  assert.equal(p.journal.termine, termine, "le geste n'a pas été exécuté");
  assert.match(p.doc.getElementById("affichage-annonce").textContent, /en cours/);
});

test("[C2-2] un clic synthétique sur « Révoquer… » rendu `aria-disabled` (K) est REFUSÉ par la table et DIT pourquoi", async () => {
  const p = monterLeCablage();
  await p.jusquAP();
  p.clic("revoquer-en-urgence");
  await tourner();
  p.clic("revocation-oui");
  p.attentes.revoquerEnUrgence[0].resoudre(SUCCES);
  await tourner();
  await p.repondreALInventaire({ emplacements: reponseDInventaire({ codes: 0 }).emplacements });
  assert.equal(p.cablage.etat().phase, "K");
  const bouton = p.doc.getElementById("revoquer-en-urgence");
  assert.equal(bouton.getAttribute("aria-disabled"), "true");
  p.clicSynthetique("revoquer-en-urgence");
  assert.equal(p.cablage.etat().phase, "K");
  assert.equal(p.messages.filter((m) => m === "revoquerEnUrgence").length, 1);
  assert.match(p.doc.getElementById("affichage-annonce").textContent, /déjà été faite/);
});

test("[C2-2] « Révoquer… » ouvre la confirmation ; « Annuler » la ferme et dit qu'aucun geste n'a été fait dans la séance", async () => {
  const p = monterLeCablage();
  await p.jusquAP();
  p.clic("revoquer-en-urgence");
  await tourner();
  assert.equal(p.cablage.etat().phase, "C");
  assert.notEqual(p.doc.getElementById("revocation-confirmation"), null);
  assert.equal(p.messages.includes("revoquerEnUrgence"), false, "rien n'est envoyé à l'ouverture");
  p.clic("revocation-annuler");
  await tourner();
  assert.equal(p.cablage.etat().phase, "P");
  assert.equal(p.doc.getElementById("revocation-confirmation"), null);
  assert.match(p.doc.getElementById("affichage-annonce").textContent, /dans cette séance/);
  assert.equal(p.messages.filter((m) => m === "revoquerEnUrgence").length, 0);
});

test("[C2-2] « Terminer sans révoquer » passe par la table, puis appelle `surTerminer`", async () => {
  const p = monterLeCablage();
  await p.jusquAP();
  p.clic("parcours-sans-revoquer");
  await tourner();
  assert.equal(p.journal.termine, 1);
  assert.match(p.doc.getElementById("affichage-annonce").textContent, /dans cette séance/);
});

// --- la révocation : masquage avant envoi, issues ----------------------------------------------------------

test("[C2-13] « Oui » : le conteneur est MASQUÉ quand le message part, et un seul message `revoquerEnUrgence` est posé", async () => {
  const p = monterLeCablage();
  await p.jusquAP();
  p.clic("revoquer-en-urgence");
  await tourner();
  p.clic("revocation-oui");
  assert.equal(p.messages.filter((m) => m === "revoquerEnUrgence").length, 1);
  assert.equal(
    p.estampille(),
    null,
    "au moment de l'envoi, l'affichage est masqué (pas d'estampille)",
  );
  assert.equal(p.conteneur.hidden, true);
  assert.equal(p.cablage.etat().phase, "V");
  p.clicSynthetique("revocation-oui");
  assert.equal(
    p.messages.filter((m) => m === "revoquerEnUrgence").length,
    1,
    "double clic : un seul envoi",
  );
});

test("[C2-13] masquage IMPOSSIBLE : aucun message n'est posé sur le canal, l'envoi est annulé et dit", async () => {
  const p = monterLeCablage();
  await p.jusquAP();
  p.clic("revoquer-en-urgence");
  await tourner();
  p.saboterLeMasquage();
  p.clic("revocation-oui");
  await tourner();
  assert.equal(p.messages.filter((m) => m === "revoquerEnUrgence").length, 0, "aucun message");
  assert.notEqual(p.cablage.etat().phase, "V");
  assert.match(p.doc.getElementById("affichage-annonce").textContent, /pas été envoyée/);
});

test("[succès] l'acquit du Worker : `noter`, la relecture, la phase K, « La révocation a été faite »", async () => {
  const p = monterLeCablage();
  await p.jusquAP();
  p.clic("revoquer-en-urgence");
  await tourner();
  p.clic("revocation-oui");
  p.attentes.revoquerEnUrgence[0].resoudre(SUCCES);
  await tourner();
  assert.equal(p.journal.notes, 1, "l'indice est écrit une fois, à l'acquit");
  assert.equal(p.journal.succes.length, 1);
  assert.equal(p.journal.succes[0].nombreRetires, 1);
  assert.equal(p.cablage.etat().phase, "RL", "la relecture est lancée");
  assert.equal(p.attentes.inventaire.length, 3);
  await p.repondreALInventaire({ emplacements: reponseDInventaire({ codes: 0 }).emplacements });
  assert.equal(p.cablage.etat().phase, "K");
  assert.match(p.texte(), /La révocation a été faite/);
});

test("[doute] un refus typé après l'envoi dit « peut-être » — jamais « refusée » —, et verrouille la demande", async () => {
  const p = monterLeCablage();
  await p.jusquAP();
  p.clic("revoquer-en-urgence");
  await tourner();
  p.clic("revocation-oui");
  p.attentes.revoquerEnUrgence[0].rejeter(Object.assign(new Error("x"), { code: "VAULT_TEST" }));
  await tourner();
  assert.equal(p.cablage.etat().phase, "I");
  assert.match(p.texte(), /peut-être/);
  assert.doesNotMatch(p.texte(), /refus[ée]e/i);
  assert.equal(
    p.doc.getElementById("revoquer-en-urgence"),
    null,
    "aucune nouvelle révocation offerte",
  );
  assert.equal(p.journal.notes, 0, "aucun indice écrit sans acquit");
});

// --- les modifications d'enveloppe ------------------------------------------------------------------------

test("[C2-3] `modifier` : le lanceur part après le masquage, puis l'inventaire est RELU, même si le lanceur échoue", async () => {
  const p = monterLeCablage();
  await p.jusquAP();
  const lanceur = differe();
  const resultat = p.cablage.modifier(() => lanceur.promesse);
  assert.equal(resultat.accepte, true);
  assert.equal(p.estampille(), null, "masqué avant le lanceur");
  assert.equal(p.cablage.etat().phase, "SM");
  const lectures = p.attentes.inventaire.length;
  lanceur.rejeter(new Error("refusé par le Worker"));
  await tourner();
  assert.equal(p.attentes.inventaire.length, lectures + 1, "une relecture part quand même");
});

test("[C2-3] `modifier` avec un masquage impossible : le lanceur n'est JAMAIS appelé", async () => {
  const p = monterLeCablage();
  p.cablage.demarrer();
  await p.repondreALInventaire({ feuilleEprouvee: false });
  p.saboterLeMasquage();
  let appele = 0;
  const resultat = p.cablage.modifier(() => {
    appele += 1;
    return Promise.resolve();
  });
  assert.equal(resultat.accepte, false);
  assert.equal(appele, 0);
});

test("[C2-3] la confirmation ouverte est OUBLIÉE par une modification d'enveloppe (ajout de code)", async () => {
  const p = monterLeCablage();
  await p.jusquAP();
  p.clic("revoquer-en-urgence");
  await tourner();
  assert.equal(p.cablage.etat().phase, "C");
  p.cablage.modifier(() => Promise.resolve());
  await tourner();
  assert.equal(p.doc.getElementById("revocation-confirmation"), null);
  assert.notEqual(p.cablage.etat().phase, "C");
});

// --- l'indice ----------------------------------------------------------------------------------------------

test("[S3] l'indice persisté ne fait offrir que « aucun geste de révocation dans cette séance », seulement dans P", async () => {
  const p = monterLeCablage({ indice: true });
  await p.jusquAP();
  assert.match(p.doc.getElementById("affichage-fin").textContent, /dans cette séance/);
  assert.doesNotMatch(p.texte(), /La révocation a été faite|révoqué\b/);
});

test("[D4] `definirLIndice` suit la progression lue après coup (L12)", async () => {
  const p = monterLeCablage();
  await p.jusquAP();
  assert.equal(p.doc.getElementById("affichage-fin"), null);
  p.cablage.definirLIndice(true);
  await tourner();
  assert.notEqual(p.doc.getElementById("affichage-fin"), null);
});

// --- les événements externes -------------------------------------------------------------------------------

test("[e7] la mort du Worker pendant l'envoi : « peut-être » ; en P : l'écran à relire", async () => {
  const p = monterLeCablage();
  await p.jusquAP();
  p.cablage.appliquer({ type: "worker-mort" });
  await tourner();
  assert.equal(p.cablage.etat().phase, "SE");
  assert.match(p.texte(), /Votre coffre doit être relu/);
});

test("[e14] verrouiller est refusé pendant l'envoi et accepté ailleurs", async () => {
  const p = monterLeCablage();
  await p.jusquAP();
  assert.equal(p.cablage.appliquer({ type: "verrouiller" }).accepte, true);
  p.clic("revoquer-en-urgence");
  await tourner();
  p.clic("revocation-oui");
  assert.equal(p.cablage.appliquer({ type: "verrouiller" }).accepte, false);
});

test("[e18] « Revenir à mon application » est accepté en P, K, I et appelle `surRevenir`", async () => {
  const p = monterLeCablage();
  await p.jusquAP();
  const resultat = p.cablage.appliquer({ type: "revenir-a-l-application" });
  assert.equal(resultat.accepte, true);
  assert.equal(p.journal.revenu, 1);
});

test("[abonnés] chaque changement d'occurrence prévient les abonnés APRÈS la transition, et `attendre` se règle sur l'état", async () => {
  const p = monterLeCablage();
  const vus = [];
  p.cablage.abonner(() => vus.push(p.cablage.etat().phase));
  const attente = p.cablage.attendre((etat) => etat.phase === "FC");
  p.cablage.demarrer();
  await tourner();
  assert.deepEqual(vus, ["FL"], "prévenu après la transition, avec l'état déjà posé");
  await p.repondreALInventaire({ feuilleEprouvee: false });
  await attente;
  assert.equal(p.cablage.etat().phase, "FC");
  await p.cablage.attendre((etat) => etat.phase === "FC");
});

test("[abonnés] un abonné peut APPLIQUER un événement : il s'exécute hors de la transition", async () => {
  const p = monterLeCablage();
  await p.jusquAP();
  let reentree = null;
  p.cablage.abonner(() => {
    try {
      p.cablage.appliquer({ type: "changer-d-etape" });
    } catch (erreur) {
      reentree = erreur;
    }
  });
  p.cablage.appliquer({ type: "demander-la-revocation" });
  await tourner();
  assert.equal(reentree, null, "aucune réentrance : l'abonné est appelé après la transition");
  assert.equal(p.cablage.etat().phase, "P", "« changer d'étape » a oublié la confirmation");
});

test("[annonce] l'annonce d'un geste est EFFACÉE à la transition suivante : elle ne survit pas à l'état qu'elle décrit", async () => {
  const p = monterLeCablage();
  await p.jusquAP();
  p.clic("revoquer-en-urgence");
  await tourner();
  p.clic("revocation-annuler");
  await tourner();
  assert.match(p.doc.getElementById("affichage-annonce").textContent, /dans cette séance/);
  p.clic("revoquer-en-urgence");
  await tourner();
  assert.equal(p.doc.getElementById("affichage-annonce").textContent, "");
});

test("[miroirs] chaque publication accepte annonce le rapport ; une lecture périmée n'en publie aucun", async () => {
  const p = monterLeCablage();
  p.cablage.demarrer();
  p.cablage.appliquer({ type: "coffre-ouvert", moyen: "phrase" });
  p.attentes.inventaire[0].resoudre({ ...reponseDInventaire(), feuilleEprouvee: true });
  await tourner();
  assert.equal(p.journal.publications, 0, "rien n'est publié pour une lecture abandonnée");
  p.attentes.inventaire[1].resoudre({ ...reponseDInventaire(), feuilleEprouvee: true });
  await tourner();
  assert.equal(p.journal.publications, 1);
});

test("[doute] un doute est consigné dans le relevé : l'événement et le code, pour un diagnostic", async () => {
  const p = monterLeCablage();
  await p.jusquAP();
  p.clic("revoquer-en-urgence");
  await tourner();
  p.clic("revocation-oui");
  p.attentes.revoquerEnUrgence[0].rejeter(Object.assign(new Error("x"), { code: "VAULT_TEST" }));
  await tourner();
  assert.deepEqual(p.rapport.revocation, { evenement: "refus-type", code: "VAULT_TEST" });
});

test("[#319] refus `VAULT_COQUILLE_GESTE_EN_COURS` dans le câblage : relecture SL → P, sans écran de doute", async () => {
  const p = monterLeCablage();
  await p.jusquAP();
  p.clic("revoquer-en-urgence");
  await tourner();
  p.clic("revocation-oui");
  const lecturesAvant = p.attentes.inventaire.length;
  p.attentes.revoquerEnUrgence[0].rejeter(
    Object.assign(new Error("geste long en cours"), { code: "VAULT_COQUILLE_GESTE_EN_COURS" }),
  );
  await tourner();
  assert.equal(p.cablage.etat().phase, "SL");
  assert.equal(p.attentes.inventaire.length, lecturesAvant + 1, "une relecture doit être lancée");
  assert.equal(p.rapport.revocation, undefined, "aucun doute consigné au relevé");
  assert.equal(p.cablage.projection().region, null, "la région de doute ne doit pas rester");
  await p.repondreALInventaire();
  assert.equal(p.cablage.etat().phase, "P");
  assert.equal(p.cablage.revocation.accepte("demander-la-revocation"), true);
});

test("[e1] `coffreOuvert` dit l'ouverture au magasin : relecture, moyen de la séance dans la vue", async () => {
  const p = monterLeCablage();
  p.cablage.demarrer();
  await p.repondreALInventaire({ feuilleEprouvee: false });
  const resultat = p.cablage.coffreOuvert("recuperation");
  assert.equal(resultat.accepte, true);
  assert.equal(p.cablage.etat().phase, "SL");
  await p.repondreALInventaire();
  assert.equal(p.cablage.etat().session.moyen, "recuperation");
  assert.match(
    p.doc.getElementById("parcours-avertissement-revocation").textContent,
    /code de votre feuille/,
  );
});

test("[envoi] les comptes du succès arrivent à `surRevocationAcquittee` tels que le Worker les a rendus", async () => {
  const p = monterLeCablage();
  await p.jusquAP();
  p.clic("revoquer-en-urgence");
  await tourner();
  p.clic("revocation-oui");
  p.attentes.revoquerEnUrgence[0].resoudre(SUCCES);
  await tourner();
  assert.deepEqual(p.journal.succes, [SUCCES]);
});

test("[e5] un échec d'écriture de l'indice ne perd pas la révocation : K est atteint, l'indice n'est pas posé", async () => {
  const p = monterLeCablage({ noterRejette: true });
  await p.jusquAP();
  p.clic("revoquer-en-urgence");
  await tourner();
  p.clic("revocation-oui");
  p.attentes.revoquerEnUrgence[0].resoudre(SUCCES);
  await tourner();
  await p.repondreALInventaire({ emplacements: reponseDInventaire({ codes: 0 }).emplacements });
  assert.equal(p.cablage.etat().phase, "K");
  assert.equal(p.cablage.etat().indice, false);
});

test("[gestes] un clic sur un texte du conteneur ne déclenche aucun geste et ne lève pas", async () => {
  const p = monterLeCablage();
  await p.jusquAP();
  const avant = p.cablage.etat();
  p.doc.getElementById("parcours-avertissement-revocation").click();
  assert.equal(p.cablage.etat(), avant);
});

test("[attendre] la promesse n'est PAS réglée tant que l'état ne vérifie pas le prédicat", async () => {
  const p = monterLeCablage();
  let reglee = false;
  void p.cablage
    .attendre((etat) => etat.phase === "FC")
    .then(() => {
      reglee = true;
    });
  p.cablage.demarrer();
  await tourner();
  assert.equal(reglee, false, "en FL : pas encore");
  await p.repondreALInventaire({ feuilleEprouvee: false });
  assert.equal(reglee, true);
});

test("[data-vue] l'estampille porte l'identité du CONTENU : l'empreinte canonique de la vue publiée", async () => {
  const p = monterLeCablage();
  await p.jusquAP();
  assert.equal(p.estampille(), p.cablage.projection().empreinte);
});

test("[C2-1′] le miroir du constat suit l'instantané accepté : faux coffre fermé, faux si non éprouvée, vrai si éprouvée", async () => {
  const p = monterLeCablage();
  p.cablage.demarrer();
  await p.repondreALInventaire({ feuilleEprouvee: true });
  assert.equal(
    p.rapport.feuilleEprouvee,
    false,
    "coffre fermé : aucun constat, jamais « éprouvée »",
  );
  p.cablage.appliquer({ type: "coffre-ouvert", moyen: "phrase" });
  await p.repondreALInventaire({ feuilleEprouvee: false });
  assert.equal(p.rapport.feuilleEprouvee, false);
  p.cablage.modifier(() => Promise.resolve());
  await tourner();
  await p.repondreALInventaire({ feuilleEprouvee: true });
  assert.equal(p.rapport.feuilleEprouvee, true);
});

// --- #308 : les constats que C1 + C2 ferment ensemble, sur le câblage réel -----------------------------

async function jusquAuDoute(p) {
  await p.jusquAP();
  p.clic("revoquer-en-urgence");
  await tourner();
  p.clic("revocation-oui");
  p.attentes.revoquerEnUrgence[0].rejeter(Object.assign(new Error("x"), { code: "VAULT_TEST" }));
  await tourner();
  assert.equal(p.cablage.etat().phase, "I");
}

test("[#308 n°10] l'avertissement d'incertitude SURVIT à la navigation permise : il n'est jamais effacé par un clic", async () => {
  const p = monterLeCablage();
  await jusquAuDoute(p);
  assert.match(p.doc.getElementById("affichage-region").textContent, /peut-être/);
  p.cablage.appliquer({ type: "changer-d-etape" });
  await tourner();
  assert.match(p.doc.getElementById("affichage-region").textContent, /peut-être/);
  assert.equal(p.cablage.appliquer({ type: "revenir-a-l-application" }).accepte, true);
  await tourner();
  assert.match(p.doc.getElementById("affichage-region").textContent, /peut-être/);
  assert.equal(p.journal.revenu, 1);
});

test("[#308 n°11] après un doute, aucune nouvelle révocation : « Révoquer… » n'existe plus, et la table refuse", async () => {
  const p = monterLeCablage();
  await jusquAuDoute(p);
  assert.equal(p.doc.getElementById("revoquer-en-urgence"), null);
  const resultat = p.cablage.appliquer({ type: "demander-la-revocation" });
  assert.equal(resultat.accepte, false);
  assert.match(p.doc.getElementById("affichage-annonce").textContent, /Rouvrez votre coffre/);
  assert.equal(p.messages.filter((m) => m === "revoquerEnUrgence").length, 1);
});

test("[#308 n°12] une relecture ÉCHOUÉE après un succès : « révocation faite, mais à relire » — aucune ancienne donnée", async () => {
  const p = monterLeCablage();
  await p.jusquAP();
  p.clic("revoquer-en-urgence");
  await tourner();
  p.clic("revocation-oui");
  p.attentes.revoquerEnUrgence[0].resoudre(SUCCES);
  await tourner();
  p.attentes.inventaire
    .at(-1)
    .rejeter(Object.assign(new Error("relecture"), { code: "VAULT_TEST" }));
  await tourner();
  assert.equal(p.cablage.etat().phase, "RE");
  assert.match(p.texte(), /La révocation a été faite\. Mais votre coffre n'a pas pu relire/);
  assert.equal(p.cablage.lirePublic(), null, "les moyens d'avant ne sont plus lisibles");
  assert.equal(p.cablage.lireLeConstat(), null, "le constat d'avant non plus");
  assert.equal(p.doc.getElementById("revoquer-en-urgence"), null);
});

test("[#308 n°13] une relecture ÉCHOUÉE SANS révocation ne dit JAMAIS « la révocation a été faite »", async () => {
  const p = monterLeCablage();
  await p.jusquAP();
  p.cablage.modifier(() => Promise.resolve());
  await tourner();
  p.attentes.inventaire
    .at(-1)
    .rejeter(Object.assign(new Error("relecture"), { code: "VAULT_TEST" }));
  await tourner();
  assert.equal(p.cablage.etat().phase, "SE");
  assert.match(p.texte(), /Votre coffre doit être relu/);
  assert.doesNotMatch(p.texte(), /La révocation a été faite|révoqué/i);
});

test("[#308 n°14] après une relecture échouée, aucune valeur par défaut ne réactive de données périmées", async () => {
  const p = monterLeCablage();
  await p.jusquAP();
  p.cablage.modifier(() => Promise.resolve());
  await tourner();
  p.attentes.inventaire.at(-1).rejeter(new Error("relecture"));
  await tourner();
  const observation = p.cablage.projection();
  assert.equal(observation.vue.moyens, null);
  assert.equal(observation.vue.nombreDeCodes, null);
  assert.equal(observation.vue.feuilleEprouvee, null);
  assert.equal(observation.gestes["demander-la-revocation"].ouvert, false);
});

test("[#308 n°9] un geste fermé par la table ne dépend d'aucun rendu : le refus est SYNCHRONE, même avant la republication", async () => {
  const p = monterLeCablage();
  await p.jusquAP();
  p.clic("revoquer-en-urgence");
  await tourner();
  const oui = p.doc.getElementById("revocation-oui");
  // Premier clic : part (V). Le bouton est encore dans le DOM — aucun rendu n'a eu lieu —, et le second
  // clic sur le MÊME nœud est refusé par la table, de façon synchrone.
  oui.click();
  assert.equal(p.cablage.etat().phase, "V");
  // `dispatchEvent` arrive même sur un nœud que le masquage a rendu inatteignable à la main.
  oui.dispatchEvent(new p.doc.Evenement("click"));
  assert.equal(p.messages.filter((m) => m === "revoquerEnUrgence").length, 1);
  assert.match(p.doc.getElementById("affichage-annonce").textContent, /en cours/);
});

test("[DoR 4] Échap annule la confirmation ouverte ; sans confirmation, la touche ne dit rien", async () => {
  const p = monterLeCablage();
  await p.jusquAP();
  const echap = () => new p.doc.Evenement("keydown", { key: "Escape" });
  p.conteneur.dispatchEvent(echap());
  assert.equal(p.cablage.etat().phase, "P");
  assert.equal(
    p.doc.getElementById("affichage-annonce").textContent,
    "",
    "aucune annonce sans objet",
  );
  p.clic("revoquer-en-urgence");
  await tourner();
  assert.equal(p.cablage.etat().phase, "C");
  const evenement = echap();
  p.doc.getElementById("revocation-annuler").dispatchEvent(evenement);
  assert.equal(p.cablage.etat().phase, "P", "Échap depuis un bouton de la confirmation annule");
  assert.equal(evenement.defaultPrevented, true);
  assert.match(p.doc.getElementById("affichage-annonce").textContent, /dans cette séance/);
  assert.equal(p.messages.filter((m) => m === "revoquerEnUrgence").length, 0);
  p.conteneur.dispatchEvent(new p.doc.Evenement("keydown", { key: "a" }));
  assert.equal(p.cablage.etat().phase, "P");
});

test("[#231] « Réessayer » : une relecture demandée au MAGASIN (e19 puis e20), attendue jusqu'au repos ; refusée si la table ferme", async () => {
  const p = monterLeCablage();
  p.cablage.demarrer();
  await p.repondreALInventaire({ feuilleEprouvee: false });
  assert.equal(p.cablage.etat().phase, "FC");
  let fini = false;
  const reessai = p.cablage.reessayerLaLecture().then((r) => {
    fini = true;
    return r;
  });
  await tourner();
  assert.equal(
    p.attentes.inventaire.length,
    2,
    "une seconde lecture, demandée au canal par le magasin",
  );
  assert.equal(fini, false, "attendue jusqu'à ce que l'état soit de nouveau au repos");
  await p.repondreALInventaire({ feuilleEprouvee: false });
  assert.equal((await reessai).accepte, true);
  assert.equal(p.cablage.etat().phase, "FC");
  // fermé pour de bon : la table refuse, rien n'est relancé
  p.cablage.appliquer({ type: "worker-mort" });
  await tourner();
  const lectures = p.attentes.inventaire.length;
  assert.equal((await p.cablage.reessayerLaLecture()).accepte, false);
  assert.equal(p.attentes.inventaire.length, lectures);
});

test("[#317] definirRepliSecurite range la révocation dans le repli fermé sur l'accueil sans changer data-occurrence", async () => {
  const p = monterLeCablage();
  await p.jusquAP();
  assert.equal(p.doc.getElementById("revocation-securite"), null, "pas de repli hors accueil");
  const occurrence = String(p.cablage.etat().occurrence);

  p.cablage.definirRepliSecurite(true);
  assert.equal(p.cablage.rendeur.diagnostic().enVol, true, "le rendeur autorise la republication");
  await tourner();
  const repli = p.doc.getElementById("revocation-securite");
  assert.notEqual(repli, null, "le repli est publié dans #affichage");
  assert.equal(p.conteneur.contains(repli), true);
  assert.equal(repli.hasAttribute("open"), false, "fermé par défaut");
  assert.equal(repli.querySelector("summary").textContent, "Sécurité");
  assert.equal(p.conteneur.getAttribute("data-occurrence"), occurrence);

  p.clic("revoquer-en-urgence");
  await tourner();
  assert.equal(p.cablage.etat().phase, "C");
  assert.equal(p.doc.getElementById("revocation-securite").hasAttribute("open"), true);
  assert.notEqual(p.doc.getElementById("revocation-confirmation"), null);

  p.clic("revocation-annuler");
  await tourner();
  assert.equal(p.cablage.etat().phase, "P");
  assert.equal(p.doc.getElementById("revocation-securite").hasAttribute("open"), true);

  p.cablage.definirRepliSecurite(false);
  await tourner();
  assert.equal(p.doc.getElementById("revocation-securite"), null, "retiré hors accueil");
  assert.notEqual(p.doc.getElementById("revoquer-en-urgence"), null);

  p.cablage.definirRepliSecurite(true);
  await tourner();
  assert.equal(
    p.doc.getElementById("revocation-securite").hasAttribute("open"),
    false,
    "fermé par défaut au retour sur l'accueil",
  );
});

test("[#317] definirRepliSecurite appelé pendant un rendu en vol synchronise le repli dès la clôture du rendu", async () => {
  const p = monterLeCablage();
  p.cablage.demarrer();
  await p.repondreALInventaire({ feuilleEprouvee: true });
  p.cablage.coffreOuvert("phrase");
  await tourner();
  const publications = [];
  const remplacer = p.conteneur.replaceChildren.bind(p.conteneur);
  p.conteneur.replaceChildren = (fragment) => {
    publications.push(fragment.querySelector("#revocation-securite") !== null);
    remplacer(fragment);
  };
  p.attentes.inventaire.at(-1).resoudre(reponseDInventaire({ feuilleEprouvee: true }));
  for (let tour = 0; tour < 10 && !p.cablage.rendeur.diagnostic().enVol; tour += 1) {
    await Promise.resolve();
  }
  assert.equal(p.cablage.etat().phase, "P");
  assert.equal(p.cablage.rendeur.diagnostic().enVol, true);
  // Le fragment de P a été construit sans repli ; seul le rendu suivant doit être publié.
  p.cablage.definirRepliSecurite(true);
  await tourner();
  const repli = p.doc.getElementById("revocation-securite");
  assert.deepEqual(publications, [true], "seule la variante courante est publiée");
  assert.notEqual(repli, null, "le repli est synchronisé après la clôture du rendu en vol");
  assert.equal(repli.hasAttribute("open"), false);
});
