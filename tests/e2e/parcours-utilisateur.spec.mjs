// Le PARCOURS UTILISATEUR, joué comme une personne le joue (#193, ADR 0040).
//
// ## Ce qu'il prouve
//
// Les neuf étapes de la Definition of Ready, dans l'ordre, sur la coquille réelle et Rails réel, en
// ne touchant la page QUE par ce qu'une personne voit : les titres (`getByRole('heading')`), les
// libellés des champs (`getByLabel`), le nom des boutons (`getByRole('button')`) et les messages
// annoncés (`getByRole('alert')`, `getByRole('status')`). Aucun identifiant technique, aucun relevé
// JSON : si un bouton perd son nom ou un écran son titre, ce scénario rougit.
//
// Les deux cadres de l'application sont atteints par leur TITRE (« document applicatif », puis
// « application servie par le guest ») : c'est leur nom accessible, lu par `getByTitle` — aucun
// sélecteur CSS (revue de la PR #213, constat 13) —, et ils appartiennent à P1 (#192).
//
// ## Un blocage échoue VITE (revue de la PR #213, constat 14)
//
// Le délai du scénario est de quinze minutes, et non de quarante : un démarrage figé doit rougir tôt
// et laisser ses artefacts — la chronologie et la série du guest, attachées par la fixture — plutôt
// que d'occuper le lot trois quarts d'heure. Sur le chemin, le scénario exige aussi ce que la revue a
// trouvé en défaut : aucune alerte pendant le boot (constat 6), le bouton « Démarrer » fermé pendant
// le geste (8), Entrée qui valide un champ (12), et aucun code en clair laissé dans la page (3).
//
// Sur le chemin, les TROIS échecs les plus probables, chacun à l'endroit où une personne le
// rencontre, et chacun rend la conduite écrite pour elle :
//
//  1. un code MAL RECOPIÉ à l'épreuve de la feuille, après la première action Rails — la somme de contrôle le voit ;
//  2. une MAUVAISE PHRASE à la réouverture (étape 5) ;
//  3. une archive ALTÉRÉE à la restauration (étape 7).
//
// ## L'usage, et non plus seulement la visite (#239, #504)
//
// Après la première action Rails (note et pièce jointe), la feuille s'éprouve en VERROUILLANT puis
// en rouvrant par son code ; l'étape 5 se rouvre par la PHRASE ; après l'étape 6, « Revenir à mon
// application » la redémarre et la note est relue ; après « Parcours terminé », sur l'origine
// restaurée, on revient à l'application, qui démarre à froid, attend que la note soit visible,
// l'ouvre par un seul `click()` Playwright (sous `temoin-du-clic.mjs`), puis vérifie l'empreinte de
// sa pièce jointe. Les durées de ces deux retours sont publiées avec les autres.
//
// ## Ce qu'il ne prouve pas
//
//  - la passkey (aucun authentificateur dans l'exécutant) ;
//  - un autre moteur que Chromium en CI ; Firefox est joué en local, une fois, et son coût publié
//    dans `docs/testing.md` ;
//  - que le texte est COMPRIS : c'est la relecture par une personne non technique
//    (`docs/parcours/relecture-p2.md`), un gate humain.

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { exigerLesPrealables, expect, test } from "./contexte-persistant.mjs";
import { avecTemoinDuClic } from "./temoin-du-clic.mjs";
import { E2E_ORIGIN_COQUILLE, E2E_ORIGIN_COQUILLE_B } from "../../playwright.e2e.config.mjs";
import { artefactsV86Absents } from "../../tools/v86-paths.mjs";
import { exigerAucuneAlerteAvecTexte } from "../support/alertes.mjs";

const RACINE = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const CHEMIN_MANIFESTE = join(RACINE, "tools", "build-reference-image", "manifest.json");
const CHEMIN_DESCRIPTEUR = join(RACINE, "artifacts", "application.json");
const DOSSIER_IMAGE = join(RACINE, "artifacts", "reference-image");
const DOSSIER_RAPPORTS = join(RACINE, "reports", "e2e");

/** La PHRASE du scénario. Publique, sans valeur : elle ouvre un coffre que l'épreuve fabrique. */
const PHRASE = "une phrase de parcours utilisateur assez longue pour la calibration";
const MAUVAISE_PHRASE = "une phrase qui ressemble mais qui n'est pas la bonne du tout";
const LIBELLE = "note écrite pendant le parcours utilisateur";
const NOM_PIECE = "piece-parcours.bin";
const PIECE = Buffer.from(
  Array.from({ length: 64 * 1024 }, (_, indice) => (indice * 31 + 7) % 251),
);
const PIECE_SHA256 = createHash("sha256").update(PIECE).digest("hex");

/** Le délai du SCÉNARIO : un blocage échoue en quinze minutes au plus (constat 14). */
const DELAI_DU_SCENARIO_MS = 900_000;
const BUDGET_DEMARRAGE_MS = 420_000;
const BUDGET_DEVERROUILLAGE_MS = 120_000;
const BUDGET_PREMIERE_PAGE_MS = 120_000;
const BUDGET_PORTABILITE_MS = 180_000;
const BUDGET_ECRAN_MS = 60_000;

/** Un code de récupération tel que la feuille l'affiche : sept groupes de quatre symboles. */
const FORME_DU_CODE = /^[0-9A-HJKMNP-TV-Z]{4}(-[0-9A-HJKMNP-TV-Z]{4}){6}$/;

/** Un code en clair, tel que la revue le cherche dans `document.body.innerHTML`. */
const CODE_EN_CLAIR = /[0-9A-Z]{4}(-[0-9A-Z]{4}){6}/;

function raisonDIndisponibilite() {
  if (!existsSync(CHEMIN_MANIFESTE)) return "manifeste de l'image absent : « npm run image:build »";
  const manifeste = JSON.parse(readFileSync(CHEMIN_MANIFESTE, "utf8"));
  const absents = manifeste.artifacts
    .map((artefact) => artefact.name)
    .filter((nom) => !existsSync(join(DOSSIER_IMAGE, nom)));
  if (absents.length > 0) return `artefacts de l'image absents (${absents.join(", ")})`;
  if (!existsSync(CHEMIN_DESCRIPTEUR))
    return "descripteur applicatif absent : « npm run image:manifest »";
  const manquantsV86 = artefactsV86Absents(["libv86.mjs", "v86.wasm"]);
  if (manquantsV86.length > 0) return `artefacts v86 absents (${manquantsV86.join(", ")})`;
  return null;
}

const raison = raisonDIndisponibilite();

const ecran = (page, titre) => page.getByRole("heading", { level: 2, name: titre, exact: true });
const bouton = (page, nom) => page.getByRole("button", { name: nom, exact: true });
const alerte = (page) => page.getByRole("alert");
const pageServie = (page) =>
  page
    .getByTitle("document applicatif", { exact: true })
    .contentFrame()
    .getByTitle("application servie par le guest", { exact: true })
    .contentFrame();

async function attendreLEcran(page, titre, budget = BUDGET_ECRAN_MS) {
  await expect(ecran(page, titre)).toBeVisible({ timeout: budget });
}

/**
 * VERROUILLE et attend le NOUVEAU document : le verrouillage recharge la coquille, mais l'ancien
 * document voit le coffre verrouillé un instant avant — et y montre déjà l'écran d'après. Attendre un
 * titre ou un champ laissait l'épreuve agir dans un document condamné (#239, Firefox en CI).
 */
async function verrouillerEtRecharger(a) {
  const recharge = a.waitForEvent("load");
  await bouton(a, "Verrouiller mon coffre").click();
  await recharge;
}

async function aucunCodeEnClair(page, moment) {
  const html = await page.evaluate(() => document.body.innerHTML);
  expect(CODE_EN_CLAIR.exec(html)?.[0] ?? null, `aucun code en clair ${moment}`).toBeNull();
}

/**
 * « Démarrer l'application » depuis l'étape 4 ou l'accueil, puis RELIRE la note écrite à l'étape 4 :
 * le démarrage choisit seul entre installation, instantané et boot à froid (#239).
 */
/** Après un geste du coffre, l'application redémarre SANS clic (#610) : l'épreuve ne fait qu'attendre. */
async function attendreLApplication(page) {
  // Le message vit dans le panneau du coffre (ADR 0043) : on attend l'état publié par le cycle.
  await expect(page.locator("#cycle-etat")).toContainText("application-demarree", {
    timeout: BUDGET_DEMARRAGE_MS,
  });
}

/** Application affichée, la visite continue par le menu « Coffre » (#610). */
async function continuerParLeMenu(page, nom) {
  const menu = page.locator("#menu-du-coffre");
  if ((await menu.getAttribute("open")) === null) await menu.locator("> summary").click();
  await bouton(page, nom).click();
}

async function relireLaNote(page) {
  await attendreLApplication(page);
  await expect(pageServie(page).getByText(LIBELLE).first()).toBeVisible({
    timeout: BUDGET_PREMIERE_PAGE_MS,
  });
}

/**
 * Après que la note restaurée est visible dans la liste, clique une seule fois sur son lien avec le
 * `click()` ordinaire de Playwright (qui attend la stabilité de l'élément et peut le faire
 * défiler), sans attente de composition ajoutée, sans second clic ni `force` (#504). Cela ne couvre
 * pas un clic donné avant la fin d'un mouvement de la page.
 *
 * `avecTemoinDuClic` enveloppe uniquement le clic et l'arrivée du détail de la note : après la
 * navigation, le document qui portait les écouteurs a disparu. L'empreinte de la pièce est ensuite
 * relue et vérifiée hors du témoin, en distinguant pièce absente et pièce altérée.
 */
async function ouvrirLaNoteEtVerifierLaPiece(page, noter) {
  const servie = pageServie(page);
  await avecTemoinDuClic(
    page,
    async () => {
      await servie.getByRole("link", { name: LIBELLE, exact: true }).click();
      await expect(servie.getByRole("heading", { name: LIBELLE, exact: true })).toBeVisible({
        timeout: BUDGET_PREMIERE_PAGE_MS,
      });
    },
    (constat) => noter("9-detail-note-absent", constat),
  );
  const piece = servie.getByText(NOM_PIECE, { exact: true });
  await expect(piece, "la pièce jointe de la note restaurée est absente du détail").toBeVisible();
  const etatPiece = await piece.getAttribute("data-piece-etat");
  const empreinteLue = await piece.getAttribute("data-piece-sha256");
  noter("9-piece-relue", { empreinteLue, etatPiece });
  expect(
    empreinteLue,
    etatPiece === "fichier-introuvable"
      ? "la pièce jointe de la note restaurée est absente du disque (fichier-introuvable)"
      : "la pièce jointe de la note restaurée est absente (aucune empreinte calculée par Rails)",
  ).not.toBeNull();
  expect(
    empreinteLue,
    `la pièce jointe de la note restaurée est altérée (empreinte attendue ${PIECE_SHA256}, lue ${empreinteLue})`,
  ).toBe(PIECE_SHA256);
}

async function ouvrirLaCoquille(contexte, origine, erreurs) {
  const page = await contexte.newPage();
  page.on("pageerror", (erreur) => erreurs.push(erreur.message));
  await page.goto(`${origine}/index.html`, { waitUntil: "load" });
  return page;
}

test("une personne suit les neuf étapes, de la création à la révocation, par les libellés visibles", async ({
  context,
  chronologie,
}, testInfo) => {
  exigerLesPrealables(raison, "parcours-utilisateur.spec.mjs");
  test.setTimeout(DELAI_DU_SCENARIO_MS);
  const depart = Date.now();
  const durees = {};
  const erreurs = [];
  const noter = (evenement, detail = {}) => chronologie.etape(evenement, detail);
  const chrono = async (nom, geste) => {
    const debut = Date.now();
    noter(nom);
    await geste();
    durees[nom] = Date.now() - debut;
  };

  const a = await ouvrirLaCoquille(context, E2E_ORIGIN_COQUILLE, erreurs);
  let code = "";
  let version = "";

  // --- 1. Créer ------------------------------------------------------------------------------------
  await chrono("1-creer", async () => {
    await attendreLEcran(a, "Créer votre coffre");
    await expect(a.getByText(/^Étape \d+ sur 9$/)).toHaveCount(0);
    await bouton(a, "Commencer").click();
  });

  // --- 2. Choisir comment l'ouvrir -----------------------------------------------------------------
  await chrono("2-choisir", async () => {
    await attendreLEcran(a, "Choisir comment l'ouvrir");
    await expect(a.getByText(/Durée : Après votre clic/)).toBeVisible();
    await a.getByLabel("Votre phrase", { exact: true }).fill(PHRASE);
    await bouton(a, "Créer mon coffre").click();
    await attendreLEcran(a, "Travailler dans l'application", BUDGET_DEVERROUILLAGE_MS);
    await expect(a.locator("#rappel-de-recuperation")).toContainText(
      "votre phrase est le seul moyen d'ouvrir le coffre",
    );
    await expect(bouton(a, "Enregistrer mon code de récupération")).toBeHidden();
  });

  // --- 4. Travailler -------------------------------------------------------------------------------
  await chrono("4-travailler", async () => {
    await expect(a.getByText(/Durée : Le premier démarrage installe l'application/)).toBeVisible();
    await expect(alerte(a), "aucune alerte en arrivant à l'étape 4").toBeEmpty();
    await bouton(a, "Démarrer l'application").click();
    await expect(a.getByText(/Démarrage en cours depuis/)).toBeVisible({
      timeout: BUDGET_ECRAN_MS,
    });
    // Pendant le boot, UN SEUL état lisible : l'attente annoncée, et aucun geste long OFFERT (#251).
    //
    // Le mode travail s'installe dès le DÉBUT du démarrage, pendant que tous les gestes longs sont
    // fermés : c'est le seul instant où replier la page ne déplace rien sous une main. « Démarrer
    // l'application » n'est donc plus seulement désactivé, il n'est plus OFFERT — il sort de l'arbre
    // d'accessibilité, et le rôle ne le trouve plus. Fermé ET retiré de l'affichage, il est hors de
    // portée du pointeur comme de la tabulation. Ce qui reste à l'écran est la progression, et elle
    // seule (constat 8, constat 6 ; « Écran : Travailler dans l'application » de relecture-p2.md).
    await expect(bouton(a, "Démarrer l'application")).toBeHidden();
    await expect(a.locator("#demarrer-application")).toBeHidden();
    await expect(a.locator("#demarrer-application")).toBeDisabled();
    await expect(a.locator("#parcours-progression")).toBeVisible();
    // ADR 0043 (Conséquences) : dès le début du démarrage, le panneau du coffre est `visibility: hidden`,
    // et une région d'alerte VIDE n'est plus dans l'arbre d'accessibilité — `getByRole('alert')` ne la
    // trouve plus (#302). L'exigence est la même : AUCUNE alerte n'a de texte. On la lit sur toutes les
    // régions `role="alert"` du document, cachées ou non, ET on exige que `#parcours-refus` existe, soit
    // en `role="alert"` et vide (`tests/support/alertes.mjs`) ; un refus, lui, paraîtrait en bandeau.
    await exigerAucuneAlerteAvecTexte(a, "aucune alerte pendant le boot");
    // Le message vit dans le panneau du coffre (ADR 0043) : on attend l'état publié par le cycle.
    await expect(a.locator("#cycle-etat")).toContainText("application-demarree", {
      timeout: BUDGET_DEMARRAGE_MS,
    });
    const servie = pageServie(a);
    await servie
      .getByLabel("Libellé", { exact: true })
      .fill(LIBELLE, { timeout: BUDGET_PREMIERE_PAGE_MS });
    await servie.getByLabel("Pièce jointe", { exact: true }).setInputFiles({
      name: NOM_PIECE,
      mimeType: "application/octet-stream",
      buffer: PIECE,
    });
    await servie.getByRole("button", { name: "Enregistrer" }).click();
    await expect(servie.getByRole("heading", { name: LIBELLE })).toBeVisible({ timeout: 120_000 });
    await expect(servie.getByText(NOM_PIECE, { exact: true })).toHaveAttribute(
      "data-piece-sha256",
      PIECE_SHA256,
    );
    await expect(bouton(a, "Enregistrer mon code de récupération")).toBeVisible();
  });

  // --- Enregistrer et éprouver la feuille après la première action Rails ------------------------
  await chrono("code-apres-premiere-action", async () => {
    await bouton(a, "Enregistrer mon code de récupération").click();
    await attendreLEcran(a, "Recevoir votre code de récupération");
    await expect(a.getByText(/QU'UNE SEULE FOIS/)).toBeVisible();
    await bouton(a, "Afficher mon code de récupération").click();
    await attendreLEcran(a, "Recopier votre code de récupération");
    code = ((await a.getByText(FORME_DU_CODE).textContent()) ?? "").trim();
    expect(code).toMatch(FORME_DU_CODE);
    const consigne = await a.getByText(/Numéro de feuille à noter à côté du code/).textContent();
    version = /: (\d+)\./.exec(consigne ?? "")?.[1] ?? "";
    expect(version).toMatch(/^\d+$/);
    await bouton(a, "J'ai recopié mon code").click();
    await attendreLEcran(a, "Vérifier votre code de récupération");
    await expect(a.getByText(/verrouillez votre coffre/)).toBeVisible();

    // La feuille s'éprouve en S'EN SERVANT : verrouiller recharge la page, et le code part avec elle.
    await verrouillerEtRecharger(a);
    const champ = a.getByLabel("Code de récupération", { exact: true });
    await expect(champ).toBeVisible({ timeout: BUDGET_DEVERROUILLAGE_MS });
    await a.waitForLoadState("load");
    await aucunCodeEnClair(a, "après le verrouillage qui éprouve la feuille");

    // ÉCHEC 1 : un symbole mal recopié. La somme de contrôle le voit, et rien ne part.
    const symboles = code.replaceAll("-", "").split("");
    symboles[5] = symboles[5] === "7" ? "8" : "7";
    await champ.fill(symboles.join(""));
    await expect(a.getByText(/faute de recopie/).first()).toBeVisible();
    await expect(bouton(a, "Ouvrir mon coffre avec le code")).toBeDisabled();
    await expect(ecran(a, "Vérifier votre code de récupération")).toBeVisible();
    noter("echec-code-mal-recopie-conduit");

    // Entrée valide le champ, comme le bouton (constat 12).
    await champ.fill(code);
    await champ.press("Enter");
    await attendreLApplication(a);
    // Dit AU-DESSUS de l'application, menu « Coffre » fermé : la personne le voit.
    await expect(a.locator("#annonce-du-geste")).toBeVisible();
    await expect(a.locator("#annonce-du-geste")).toContainText("Votre feuille est juste");
    await aucunCodeEnClair(a, "après l'ouverture par le code");
    await expect(a.locator("#rappel-de-recuperation")).toBeHidden();
  });

  await continuerParLeMenu(a, "Continuer : Verrouiller et rouvrir");

  // --- 5. Verrouiller et rouvrir — avec l'échec « mauvaise phrase » --------------------------------
  await chrono("5-verrouiller-rouvrir", async () => {
    await attendreLEcran(a, "Verrouiller votre coffre");
    await verrouillerEtRecharger(a);
    await attendreLEcran(a, "Rouvrir votre coffre", BUDGET_DEVERROUILLAGE_MS);

    // ÉCHEC 2 : une mauvaise phrase. Le coffre reste fermé, et la conduite le dit.
    await a.getByLabel("Votre phrase", { exact: true }).fill(MAUVAISE_PHRASE);
    await bouton(a, "Ouvrir mon coffre").click();
    await expect(alerte(a)).toContainText("n'ouvre pas ce coffre", {
      timeout: BUDGET_DEVERROUILLAGE_MS,
    });
    await expect(ecran(a, "Rouvrir votre coffre")).toBeVisible();
    noter("echec-mauvaise-phrase-conduit");

    // La bonne phrase rouvre : la feuille déjà éprouvée ne se redemande pas (#239).
    await a.getByLabel("Votre phrase", { exact: true }).fill(PHRASE);
    await bouton(a, "Ouvrir mon coffre").click();
    await relireLaNote(a);
    await continuerParLeMenu(a, "Continuer : Sauvegarder votre coffre");
    await attendreLEcran(a, "Sauvegarder votre coffre");
  });

  // --- 6. Sauvegarder ------------------------------------------------------------------------------
  const archive = testInfo.outputPath("coffre-parcours.rbvault");
  await chrono("6-sauvegarder", async () => {
    const telechargement = a.waitForEvent("download", { timeout: BUDGET_PORTABILITE_MS });
    await bouton(a, "Sauvegarder mon coffre").click();
    await (await telechargement).saveAs(archive);
    // Même exigence : le message de fin se voit, au-dessus de l'application qui revient (#610). Sa forme
    // longue, avec la TAILLE (#269), se lit dans le menu « Coffre ».
    const annonce = a.locator("#annonce-du-geste");
    await expect(annonce).toBeVisible({ timeout: BUDGET_PORTABILITE_MS });
    await expect(annonce).toContainText("Votre sauvegarde est faite");
  });

  // --- Après l'étape 6 : l'application redémarre SEULE et relit la note (#239, #610) ------------
  await chrono("6-retour-application", async () => {
    await relireLaNote(a);
    await expect(a.locator("#menu-du-coffre")).not.toHaveAttribute("open", "");
    await a.locator("#menu-du-coffre > summary").click();
    await expect(
      a.getByText(/^Sauvegarde de \d+ Mo enregistrée dans votre dossier de téléchargements/),
    ).toBeVisible();
    const continuer = bouton(a, "Continuer : Restaurer sur un autre appareil");
    await continuer.click();
    try {
      await attendreLEcran(a, "Restaurer sur un autre appareil");
    } catch (erreur) {
      // #457 : le clic a abouti pour Playwright, mais le panneau peut encore afficher le travail.
      // Lire sans attendre et sans publier le contenu du coffre ni le texte d'un éventuel refus.
      const etat = await Promise.all([
        a.locator("#menu-du-coffre[open]").isVisible(),
        ecran(a, "Travailler dans l'application").isVisible(),
        continuer.isVisible(),
        // Le gestionnaire de clic efface ce message. Sa présence est un indice sur
        // la réception du geste, pas une mesure de l’état du moteur.
        a
          .getByRole("status")
          .filter({ hasText: "L'application est démarrée." })
          .first()
          .isVisible(),
        alerte(a).filter({ hasText: /\S/ }).first().isVisible(),
      ]).catch(() => null);
      if (etat) {
        const [
          menuOuvert,
          travailVisible,
          continuerVisible,
          messageDemarrageVisible,
          alerteVisible,
        ] = etat;
        noter("6-retour-restauration-absente", {
          menuOuvert,
          travailVisible,
          continuerVisible,
          messageDemarrageVisible,
          alerteVisible,
        });
      } else {
        noter("6-retour-restauration-absente", { etatIllisible: true });
      }
      throw erreur;
    }
  });

  // --- Sur A : les étapes 8 et 9, et la sortie SANS révoquer (décision du 19/09/2026) -------------
  await chrono("8-9-sans-revoquer", async () => {
    await bouton(a, "Continuer : Récupérer votre coffre avec le code").click();
    await attendreLEcran(a, "Récupérer votre coffre avec le code");
    await verrouillerEtRecharger(a);
    await a.getByLabel("Code de récupération", { exact: true }).fill(code);
    await bouton(a, "Ouvrir mon coffre avec le code").click();
    await attendreLApplication(a);
    await continuerParLeMenu(a, "Continuer : Révoquer en urgence");
    await attendreLEcran(a, "Révoquer en urgence");
    await expect(
      a.getByText(
        /— le code de votre feuille — continuera de l.ouvrir. Votre phrase ne fonctionnera plus/,
      ),
    ).toBeVisible();
    await bouton(a, "Terminer sans révoquer").click();
    // D4 (#265) : le titre est neutre ; ce que la page affirme de la séance est dit par l'annonce du geste,
    // et se limite à « aucun geste de révocation dans cette séance » — jamais « révoqué », jamais « rien
    // n'a été révoqué » ni « chacun des moyens l'ouvre toujours ».
    await attendreLEcran(a, "Parcours terminé");
    await expect(
      a.getByText("Aucun geste de révocation n'a été fait dans cette séance.", { exact: false }),
    ).toBeVisible();
    await expect(a.locator("#affichage")).not.toHaveText(/révoqué\b|l'ouvre toujours/i);
    // La phrase ouvre TOUJOURS : la visite n'a rien détruit.
    await bouton(a, "Revenir à mon application").click();
    await attendreLEcran(a, "Votre application");
    await verrouillerEtRecharger(a);
    await attendreLEcran(a, "Rouvrir votre coffre", BUDGET_DEVERROUILLAGE_MS);
    await a.getByLabel("Votre phrase", { exact: true }).fill(PHRASE);
    await bouton(a, "Ouvrir mon coffre").click();
    await attendreLApplication(a);
  });
  await a.close();

  // --- 7. Restaurer ailleurs — avec l'échec « archive altérée » ------------------------------------
  const b = await ouvrirLaCoquille(context, E2E_ORIGIN_COQUILLE_B, erreurs);
  await chrono("7-restaurer", async () => {
    await attendreLEcran(b, "Créer votre coffre");
    await bouton(b, "J'ai déjà une sauvegarde").click();
    await attendreLEcran(b, "Restaurer une sauvegarde");

    // ÉCHEC 3 : un octet du contenu retourné. Rien n'est écrit, et la conduite le dit.
    const octets = readFileSync(archive);
    const alteree = Buffer.from(octets);
    alteree[12 + octets.readUInt32BE(8) + 700] ^= 0x01;
    const cheminAltere = testInfo.outputPath("coffre-parcours-altere.rbvault");
    writeFileSync(cheminAltere, alteree);
    await b.getByLabel("Fichier de sauvegarde", { exact: true }).setInputFiles(cheminAltere);
    await bouton(b, "Restaurer ma sauvegarde sur cet appareil").click();
    await expect(alerte(b)).toContainText("abîmée ou modifiée", { timeout: BUDGET_PORTABILITE_MS });
    await expect(ecran(b, "Restaurer une sauvegarde")).toBeVisible();
    await expect(bouton(b, "Enregistrer mon code de récupération")).toBeHidden();
    noter("echec-archive-alteree-conduit");

    await b.getByLabel("Fichier de sauvegarde", { exact: true }).setInputFiles(archive);
    await bouton(b, "Restaurer ma sauvegarde sur cet appareil").click();
    await attendreLEcran(b, "Récupérer votre coffre avec le code", BUDGET_PORTABILITE_MS);
  });

  // --- 8. Récupérer par le code --------------------------------------------------------------------
  await chrono("8-recuperer", async () => {
    await b
      .getByLabel("Numéro de feuille noté sur votre feuille (facultatif)", { exact: true })
      .fill(version);
    await b
      .getByLabel("Code de récupération", { exact: true })
      .fill(code.toLowerCase().replaceAll("-", " "));
    await bouton(b, "Ouvrir mon coffre avec le code").click();
    // La personne retrouve ses données, pas la révocation (#610).
    await relireLaNote(b);
    await aucunCodeEnClair(b, "après l'ouverture par le code");
    await continuerParLeMenu(b, "Continuer : Révoquer en urgence");
    await attendreLEcran(b, "Révoquer en urgence");
  });

  // --- 9. Révoquer en urgence ----------------------------------------------------------------------
  await chrono("9-revoquer", async () => {
    const etape = b.getByRole("region", { name: "Révoquer en urgence" });
    await expect(etape.getByText(/sauvegardes déjà faites restent ouvrables/)).toBeVisible();
    await bouton(b, "Révoquer tous les autres moyens d'ouvrir ce coffre").click();
    // Deux temps (#265) : la confirmation dit l'irréversible, puis « Oui » envoie.
    await expect(b.getByText(/Révoquer est irréversible/)).toBeVisible();
    await bouton(b, "Oui, révoquer les autres moyens").click();
    await attendreLEcran(b, "Parcours terminé", BUDGET_DEVERROUILLAGE_MS);
    // Le coffre restauré ne s'ouvre que par le code qui vient de servir : il n'y a rien d'autre à
    // retirer, et la page ne fait pas noter un numéro pour rien (revue #213, constat 15).
    await expect(
      b.getByText(
        "Aucun autre moyen n'ouvrait ce coffre : rien n'a été retiré, et votre feuille reste juste.",
      ),
    ).toBeVisible();
  });

  // --- Après « Parcours terminé » : l'application, sur l'origine RESTAURÉE, à froid (#239, #504) ---
  await chrono("9-retour-application", async () => {
    await bouton(b, "Revenir à mon application").click();
    await attendreLEcran(b, "Votre application");
    // L'application tourne : l'explication de l'écran est dans l'aide repliée du menu « Coffre ».
    const aide = b.getByText("Aide pour cette étape", { exact: true });
    await aide.click();
    await expect(b.getByText(/La visite est finie/)).toBeVisible();
    await aide.click();
    await expect(bouton(b, "Verrouiller mon coffre")).toBeVisible();
    await expect(bouton(b, "Sauvegarder mon coffre")).toBeVisible();
    await b.locator("#menu-du-coffre > summary").click();
    await relireLaNote(b);
    await chrono("9-ouvrir-note-et-piece", async () => {
      await ouvrirLaNoteEtVerifierLaPiece(b, noter);
    });
  });

  // « Où suis-je ? » résume les neuf étapes. L'application de B tourne : le panneau du coffre, où il vit,
  // est `visibility: hidden` menu fermé (ADR 0043, Conséquences) — on ouvre le menu « Coffre » d'abord (#302).
  await b.locator("#menu-du-coffre > summary").click();
  // L'ouverture du menu rétrécit le cadre inter-origine (`right: 440px`) et fait défiler le panneau :
  // deux trames de composition assurent que le hit-test OOPIF de Chromium est à jour avant le clic.
  const ouSuisJe = b.getByText("Où suis-je ?");
  await ouSuisJe.scrollIntoViewIfNeeded();
  await b.evaluate(
    () =>
      new Promise((resoudre) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resoudre())),
      ),
  );
  await ouSuisJe.click();
  await expect(b.getByRole("listitem")).toHaveCount(9);
  expect(erreurs, "aucune erreur de page").toEqual([]);

  const totalMs = Date.now() - depart;
  const rapport = { mesureLe: new Date().toISOString(), durees, totalMs };
  mkdirSync(DOSSIER_RAPPORTS, { recursive: true });
  writeFileSync(
    join(DOSSIER_RAPPORTS, "parcours-utilisateur.json"),
    `${JSON.stringify(rapport, null, 2)}\n`,
  );
  await testInfo.attach("parcours-utilisateur.json", {
    body: JSON.stringify(rapport, null, 2),
    contentType: "application/json",
  });
});
