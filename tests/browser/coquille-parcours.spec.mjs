// Le PARCOURS GUIDÉ sur la coquille réelle, sans machine virtuelle : l'ORDRE et ce qu'il laisse dans
// la page (#193, ADR 0040 ; revue de la PR #213, constats 1, 2, 3, 9 et 12).
//
// L'E2E `tests/e2e/parcours-utilisateur.spec.mjs` joue le chemin nominal avec Rails. Cette suite-ci
// joue ce que la revue a ATTAQUÉ, là où aucun boot n'est nécessaire :
//
//  1. **un rechargement après l'affichage du code** ne fait créer aucun second code DE LUI-MÊME :
//     l'écran demande d'abord de vérifier le code rendu, et c'est lui qui rouvre le coffre. La
//     personne qui n'a plus sa feuille en demande une nouvelle, et les DEUX codes ouvrent (#214) ;
//  2. **une première ouverture sans code** : l'étape de travail s'ouvre, la phrase est présentée
//     comme seul moyen et une URL trop avancée est ramenée à l'étape atteinte ;
//  3. **aucun code en clair ne subsiste** dans `document.body.innerHTML` ni dans `parcours.json`
//     après le verrouillage qui éprouve la feuille, ni après l'ouverture par le code ;
//  4. **Firefox** : l'étape 4 dit sa limite avant toute attente, et n'offre pas « Démarrer » ;
//  5. **#239** : la feuille s'éprouve en rouvrant par le code, UNE fois ; ensuite la phrase rouvre,
//     l'étape 5 se joue par la phrase, et « Revenir à mon application » ramène à l'étape 4 ; un
//     `parcours.json` falsifié ne masque pas le rappel ; un coffre d'avant la correction demande son code une
//     fois, puis plus ; une enveloppe pleine dit sa sortie, et la sortie marche.
//
// Les gestes sont joués par les libellés visibles. Le compte des `creer-recuperation` est pris par un
// enregistreur posé par l'ÉPREUVE (`addInitScript`) et tenu dans `sessionStorage` pour survivre aux
// rechargements : le produit n'en tient aucun.

import {
  demanderLeCode,
  lireLaProgression,
  simulerPremiereReponseRails,
} from "../support/progression-du-parcours.mjs";
import { expect, test } from "../support/test.mjs";

import { TYPES_PRIVILEGIES } from "../../src/coquille/contrat-de-messages.mjs";
import { SHELL_ORIGIN } from "../../src/spike/origin-topology.mjs";

const PHRASE = "marqueur-de-phrase-du-parcours-193-une-phrase-assez-longue";
const DELAI = 60_000;

/** Un code de récupération en clair, tel que la revue le cherche dans la page. */
const CODE_EN_CLAIR = /[0-9A-Z]{4}(-[0-9A-Z]{4}){6}/;
const FORME_DU_CODE = /^[0-9A-HJKMNP-TV-Z]{4}(-[0-9A-HJKMNP-TV-Z]{4}){6}$/;

const ecran = (page, titre) => page.getByRole("heading", { level: 2, name: titre, exact: true });
const bouton = (page, nom) => page.getByRole("button", { name: nom, exact: true });

async function installerLeCompteur(page, type) {
  await page.addInitScript((typeCompte) => {
    const posteur = MessagePort.prototype.postMessage;
    MessagePort.prototype.postMessage = function (donnee, ...reste) {
      if (donnee?.type === typeCompte) {
        const avant = Number(sessionStorage.getItem("epreuve-parcours-creations") ?? "0");
        sessionStorage.setItem("epreuve-parcours-creations", String(avant + 1));
      }
      return posteur.call(this, donnee, ...reste);
    };
  }, type);
}

const creations = (page) =>
  page.evaluate(() => Number(sessionStorage.getItem("epreuve-parcours-creations") ?? "0"));

async function ouvrirLaCoquille(page, requete = "") {
  await page.goto(new URL(`/index.html${requete}`, SHELL_ORIGIN).toString(), {
    waitUntil: "commit",
  });
  await expect(page.locator("#deverrouillage-moyens")).not.toBeEmpty({ timeout: DELAI });
}

/**
 * La raison, lisible au rapport, pour laquelle ces scénarios ne se jouent pas sous WebKit : dans le contexte
 * ÉPHÉMÈRE de la fixture, `getDirectory()` y rejette `UnknownError` (mesuré, `docs/compatibility.md`),
 * aucun coffre ne s'y crée et la coquille n'offre pas la création (ADR 0047). Le moteur est celui du
 * PROJET, jamais ce que la page affiche : sous Chromium et Firefox, ces scénarios sont COMPLETS, et un
 * écran « inaccessible » les fait ÉCHOUER. L'écran inaccessible a ses épreuves
 * (`coquille-stockage-indetermine.spec.mjs`).
 */
const RAISON_WEBKIT_EPHEMERE =
  "WebKit éphémère : getDirectory() rejette UnknownError (mesuré), aucun coffre ne s'y crée ; l'écran inaccessible a ses épreuves";

const RAPPEL = "#rappel-de-recuperation";
const PHRASE_SEULE = /votre phrase est le seul moyen d'ouvrir le coffre/;

async function attendreLaProgression(page, condition) {
  await expect(page.locator("#parcours-progression-etat")).toHaveText("progression:ecrite", {
    timeout: DELAI,
  });
  // Le signal peut désigner une écriture précédente : vérifier aussi le pas attendu.
  await expect
    .poll(async () => condition(await lireLaProgression(page).catch(() => null)), {
      timeout: DELAI,
    })
    .toBe(true);
}

async function creerLeCoffre(page) {
  await expect(ecran(page, "Créer votre coffre")).toBeVisible({ timeout: DELAI });
  await bouton(page, "Commencer").click();
  await page.getByLabel("Votre phrase", { exact: true }).fill(PHRASE);
  await bouton(page, "Créer mon coffre").click();
  await expect(ecran(page, "Travailler dans l'application")).toBeVisible({ timeout: DELAI });
  await attendreLaProgression(page, (progression) => progression?.etapeAtteinte >= 4);
}

async function creerEtAfficherLeCode(page) {
  await creerLeCoffre(page);
  await demanderLeCode(page);
  await expect(ecran(page, "Recevoir votre code de récupération")).toBeVisible({ timeout: DELAI });
  await bouton(page, "Afficher mon code de récupération").click();
  await expect(ecran(page, "Recopier votre code de récupération")).toBeVisible({ timeout: DELAI });
  const code = ((await page.getByText(FORME_DU_CODE).textContent()) ?? "").trim();
  expect(code).toMatch(FORME_DU_CODE);
  await attendreLaProgression(page, (progression) => progression?.code?.rendu === true);
  return code;
}

/**
 * VERROUILLE et attend le NOUVEAU document : le verrouillage recharge la coquille, mais l'ancien
 * document voit le coffre verrouillé un instant avant — et y montre déjà l'écran d'après. Attendre un
 * titre ou un champ laissait l'épreuve agir dans un document condamné (#239, Firefox en CI).
 */
async function verrouillerEtRecharger(page) {
  const recharge = page.waitForEvent("load");
  await bouton(page, "Verrouiller mon coffre").click();
  await recharge;
}

async function aucunCodeEnClair(page, moment) {
  const html = await page.evaluate(() => document.body.innerHTML);
  expect(CODE_EN_CLAIR.exec(html)?.[0] ?? null, `aucun code en clair ${moment}`).toBeNull();
}

/**
 * ÉPROUVE la feuille affichée (#239) : « J'ai recopié », verrouiller — la page se recharge et le code
 * part avec elle —, puis rouvrir par le code, lu sur la feuille. Mène à l'étape 4.
 */
async function eprouverLaFeuille(page, code) {
  await bouton(page, "J'ai recopié mon code").click();
  await expect(ecran(page, "Vérifier votre code de récupération")).toBeVisible();
  await expect(bouton(page, "Revoir mon code")).toBeVisible();
  // Le verrouillage RECHARGE la page : l'écran d'après porte le même titre, et c'est le champ du code,
  // absent avant, qui dit que le nouveau document est là.
  await verrouillerEtRecharger(page);
  await expect(page.getByLabel("Code de récupération", { exact: true })).toBeVisible({
    timeout: DELAI,
  });
  await page.waitForLoadState("load");
  await expect(ecran(page, "Vérifier votre code de récupération")).toBeVisible();
  await expect(bouton(page, "Revoir mon code")).toBeHidden();
  await aucunCodeEnClair(page, "après le verrouillage qui éprouve la feuille");
  await page.getByLabel("Code de récupération", { exact: true }).fill(code);
  await bouton(page, "Ouvrir mon coffre avec le code").click();
  await expect(ecran(page, "Travailler dans l'application")).toBeVisible({ timeout: DELAI });
  await expect(page.getByText(/Votre feuille est juste/)).toBeVisible();
  await attendreLaProgression(page, (progression) => progression?.feuilleEprouvee === true);
}

/** Rouvre par la PHRASE depuis « Rouvrir votre coffre ». */
async function rouvrirParLaPhrase(page) {
  await expect(ecran(page, "Rouvrir votre coffre")).toBeVisible({ timeout: DELAI });
  await page.getByLabel("Votre phrase", { exact: true }).fill(PHRASE);
  await bouton(page, "Ouvrir mon coffre").click();
}

/** Écrit `parcours.json` tel qu'un script de l'origine le réécrirait (VULN-04). */
async function ecrireLaProgression(page, progression) {
  await page.evaluate(async (texte) => {
    const racine = await navigator.storage.getDirectory();
    const fichier = await racine.getFileHandle("parcours.json", { create: true });
    const flux = await fichier.createWritable();
    await flux.write(texte);
    await flux.close();
  }, JSON.stringify(progression));
}

test("un rechargement après l'affichage du code ne crée aucun second code : le code rendu rouvre le coffre", async ({
  page,
  browserName,
}) => {
  test.skip(browserName === "webkit", RAISON_WEBKIT_EPHEMERE);
  await installerLeCompteur(page, TYPES_PRIVILEGIES.creerRecuperation);
  await ouvrirLaCoquille(page);
  const code = await creerEtAfficherLeCode(page);
  expect(await creations(page)).toBe(1);

  // Le rechargement perd la feuille : l'écran ne propose PAS d'en afficher une autre.
  await page.reload({ waitUntil: "commit" });
  await expect(ecran(page, "Vérifier votre code de récupération")).toBeVisible({ timeout: DELAI });
  await expect(bouton(page, "Afficher mon code de récupération")).toHaveCount(0);
  // L'écran nomme les deux sorties — en demander une nouvelle, ou révoquer si quelqu'un l'a vue —
  // et il ne conseille plus d'abandonner le coffre, ce qui n'était vrai que faute de mieux (#214).
  // Depuis l'ADR 0043 (R1-bis), ces cas rares sont repliés sous « Je n'ai plus ma feuille » : on
  // ouvre le repli, comme le ferait la personne qui a perdu sa feuille.
  await page.getByText("Je n'ai plus ma feuille", { exact: true }).click();
  await expect(page.getByText(/afficher un nouveau code/).first()).toBeVisible();
  await expect(page.getByText(/ouvrirez donc d'abord avec votre phrase/)).toBeVisible();

  // Le code rendu, tapé depuis la feuille et validé par Entrée, rouvre le coffre et vaut confirmation.
  const champ = page.getByLabel("Code de récupération", { exact: true });
  await champ.fill(code.toLowerCase().replaceAll("-", " "));
  await expect(bouton(page, "Ouvrir mon coffre avec le code")).toBeEnabled();
  await champ.press("Enter");
  await expect(ecran(page, "Travailler dans l'application")).toBeVisible({ timeout: DELAI });
  await aucunCodeEnClair(page, "après l'ouverture par le code");
  expect(await creations(page), "un seul geste « créer un moyen de récupération »").toBe(1);
});

test("« je n'ai plus cette feuille » affiche un SECOND code, et les DEUX ouvrent le coffre", async ({
  page,
  browserName,
}) => {
  test.skip(browserName === "webkit", RAISON_WEBKIT_EPHEMERE);
  await installerLeCompteur(page, TYPES_PRIVILEGIES.creerRecuperation);
  await ouvrirLaCoquille(page);
  const premier = await creerEtAfficherLeCode(page);

  // Le rechargement perd la feuille ET verrouille le coffre. La personne ne l'a plus : elle demande
  // une nouvelle feuille, et le coffre s'ouvre d'abord par la phrase — verrouillé, il n'affiche
  // aucun code.
  await page.reload({ waitUntil: "commit" });
  await expect(ecran(page, "Vérifier votre code de récupération")).toBeVisible({ timeout: DELAI });
  expect(await creations(page)).toBe(1);
  await bouton(page, "Je n'ai plus cette feuille — afficher un nouveau code").click();
  await expect(ecran(page, "Rouvrir votre coffre")).toBeVisible();
  await page.getByLabel("Votre phrase", { exact: true }).fill(PHRASE);
  await bouton(page, "Ouvrir mon coffre").click();

  // La sortie ne crée RIEN d'un clic : elle mène à l'annonce, qui dit de préparer son papier.
  await expect(ecran(page, "Recevoir votre code de récupération")).toBeVisible({ timeout: DELAI });
  await expect(page.getByText(/porte déjà un code de récupération/)).toBeVisible();
  expect(await creations(page), "le retour à l'annonce n'a créé aucun code").toBe(1);
  await bouton(page, "Afficher mon code de récupération").click();
  await expect(ecran(page, "Recopier votre code de récupération")).toBeVisible({ timeout: DELAI });
  const second = ((await page.getByText(FORME_DU_CODE).textContent()) ?? "").trim();
  expect(second).toMatch(FORME_DU_CODE);
  expect(second, "deux gestes rendent deux codes distincts").not.toBe(premier);
  expect(await creations(page)).toBe(2);

  // Le second code s'éprouve comme le premier : verrouiller, puis rouvrir par ce code (#239).
  await eprouverLaFeuille(page, second);
  await aucunCodeEnClair(page, "après l'ouverture par le second code");

  // `parcours.json` porte le NOUVEAU rendu, et n'a pas perdu l'origine du coffre. L'écran de
  // l'étape 4 peut précéder l'écriture du fichier : la lecture est ATTENDUE, sans délai fixe (revue
  // de la PR #219, constat 3 — intermittent sur Firefox).
  const resume = async () => {
    const progression = await lireLaProgression(page).catch(() => null);
    return {
      origine: progression?.origine,
      feuilleEprouvee: progression?.feuilleEprouvee,
      etapeQuatreAtteinte: (progression?.etapeAtteinte ?? 0) >= 4,
    };
  };
  await expect
    .poll(resume, { timeout: DELAI })
    .toEqual({ origine: "creation", feuilleEprouvee: true, etapeQuatreAtteinte: true });

  // Les DEUX codes ouvrent, dans les deux ordres : le second d'abord, l'ancien ensuite.
  for (const code of [second, premier]) {
    await recupererParLeCode(page, code);
  }
});

/**
 * ROUVRE le coffre par le code présenté — le chemin de l'étape 8.
 *
 * Le rechargement suffit à verrouiller : le Worker de confiance meurt avec la page, et le coffre
 * avec lui. Selon l'étape déjà atteinte, la coquille montre « Rouvrir » (d'où l'on déclare la
 * phrase perdue) ou directement « Récupérer ».
 */
async function recupererParLeCode(page, code) {
  await ouvrirLaCoquille(page, "?etape=8");
  const entree = page.getByRole("heading", {
    level: 2,
    name: /^(Rouvrir votre coffre|Récupérer votre coffre avec le code|Vérifier votre code de récupération)$/,
  });
  await expect(entree).toBeVisible({ timeout: DELAI });
  const verification = (await entree.textContent()) === "Vérifier votre code de récupération";
  if ((await entree.textContent()) === "Rouvrir votre coffre") {
    await bouton(page, "J'ai oublié ma phrase : utiliser mon code de récupération").click();
  }
  await expect(
    ecran(
      page,
      verification ? "Vérifier votre code de récupération" : "Récupérer votre coffre avec le code",
    ),
  ).toBeVisible();
  await page.getByLabel("Code de récupération", { exact: true }).fill(code);
  await bouton(page, "Ouvrir mon coffre avec le code").click();
  await expect(ecran(page, "Travailler dans l'application")).toBeVisible({ timeout: DELAI });
}

test("la première ouverture mène directement à l'application et la phrase rouvre le coffre", async ({
  page,
  browserName,
}) => {
  test.skip(browserName === "webkit", RAISON_WEBKIT_EPHEMERE);
  // Le retard permanent conserve la preuve de la course sur une écriture lente.
  await page.addInitScript(() => {
    const creer = FileSystemFileHandle.prototype.createWritable;
    FileSystemFileHandle.prototype.createWritable = async function (...args) {
      await new Promise((resolve) => setTimeout(resolve, 400));
      return creer.apply(this, args);
    };
  });
  await ouvrirLaCoquille(page);
  await expect(page.getByRole("link", { name: /vue complète/ })).toHaveCount(0);
  // La création et le premier démarrage partagent le document du préchargement (#348).
  await page.evaluate(() => document.documentElement.setAttribute("data-document-de-creation", ""));
  await creerLeCoffre(page);
  await expect(page.locator("html")).toHaveAttribute("data-document-de-creation", "");
  await expect(page.locator(RAPPEL).getByText(PHRASE_SEULE)).toBeVisible();
  await expect(bouton(page, "Enregistrer mon code de récupération")).toBeHidden();
  if (browserName !== "firefox") {
    await expect(bouton(page, "Démarrer l'application")).toBeVisible();
  }

  await ouvrirLaCoquille(page, "?etape=9");
  await expect(page).toHaveURL(/etape=4/);
  await expect(page.locator(RAPPEL).getByText(PHRASE_SEULE)).toBeVisible();
  await page.getByLabel("Votre phrase", { exact: true }).fill(PHRASE + "-incorrecte");
  await bouton(page, "Ouvrir mon coffre").click();
  await expect(page.getByRole("alert")).toContainText("n'ouvre pas ce coffre");
  await expect(page.locator(RAPPEL).getByText(PHRASE_SEULE)).toBeVisible();
  await rouvrirParLaPhrase(page);
  await expect(ecran(page, "Travailler dans l'application")).toBeVisible({ timeout: DELAI });
  await expect(page.locator(RAPPEL).getByText(PHRASE_SEULE)).toBeVisible();
  await expect(bouton(page, "Enregistrer mon code de récupération")).toBeHidden();
});

test("#239 : la feuille s'éprouve UNE fois ; ensuite la phrase rouvre, l'étape 5 se joue par la phrase, et l'on revient à l'application ; Firefox dit sa limite", async ({
  page,
  browserName,
}) => {
  test.skip(browserName === "webkit", RAISON_WEBKIT_EPHEMERE);
  if (process.env.RETARD_PROGRESSION) {
    await page.addInitScript(() => {
      const creer = FileSystemFileHandle.prototype.createWritable;
      FileSystemFileHandle.prototype.createWritable = async function (...args) {
        if (this.name === "parcours.json") await new Promise((resolve) => setTimeout(resolve, 400));
        return creer.apply(this, args);
      };
    });
  }
  await ouvrirLaCoquille(page);
  const code = await creerEtAfficherLeCode(page);
  await eprouverLaFeuille(page, code);
  await aucunCodeEnClair(page, "après l'ouverture par le code");
  const progression = await lireLaProgression(page);
  expect(JSON.stringify(progression)).not.toMatch(CODE_EN_CLAIR);

  if (browserName === "firefox") {
    // La limite est DITE avant toute attente, et rien n'y envoie attendre dix minutes.
    await expect(page.getByText(/l'application ne démarre pas dans Firefox/)).toBeVisible();
    await expect(bouton(page, "Démarrer l'application")).toBeHidden();
    return;
  }
  await expect(bouton(page, "Démarrer l'application")).toBeVisible();

  // L'étape 5 : verrouiller, puis rouvrir par la PHRASE — la feuille éprouvée ne se redemande pas.
  await bouton(page, "Continuer : Verrouiller et rouvrir").click();
  await expect(ecran(page, "Verrouiller votre coffre")).toBeVisible();
  await verrouillerEtRecharger(page);
  await rouvrirParLaPhrase(page);
  // Rouvrir ramène à l'application (#610) ; « Continuer » mène à l'étape non jouée.
  await expect(ecran(page, "Travailler dans l'application")).toBeVisible({ timeout: DELAI });
  await bouton(page, "Continuer : Sauvegarder votre coffre").click();
  await expect(ecran(page, "Sauvegarder votre coffre")).toBeVisible();

  // De l'étape 6, l'application est à un geste ; « Continuer » mène à l'étape non jouée.
  await bouton(page, "Revenir à mon application").click();
  await expect(ecran(page, "Travailler dans l'application")).toBeVisible();
  await expect(bouton(page, "Démarrer l'application")).toBeVisible();
  await expect(bouton(page, "Continuer : Sauvegarder votre coffre")).toBeVisible();

  // Une ouverture de ROUTINE, de n'importe quelle étape : l'application.
  await attendreLaProgression(page, (progression) => progression?.etapeAtteinte >= 6);
  await ouvrirLaCoquille(page, "?etape=6");
  await rouvrirParLaPhrase(page);
  await expect(ecran(page, "Travailler dans l'application")).toBeVisible({ timeout: DELAI });
});

test("QA de #244 : « J'ai oublié ma phrase » ouvre par le code et ramène à l'application, sans rien marquer de la visite", async ({
  page,
  browserName,
}) => {
  test.skip(browserName === "webkit", RAISON_WEBKIT_EPHEMERE);
  await ouvrirLaCoquille(page);
  const code = await creerEtAfficherLeCode(page);
  await eprouverLaFeuille(page, code);
  // Verrouillé depuis l'étape 4 : la phrase est oubliée.
  await ouvrirLaCoquille(page, "?etape=4");
  await expect(ecran(page, "Rouvrir votre coffre")).toBeVisible({ timeout: DELAI });
  await expect(page.getByText(/^Étape \d sur 9$/)).toHaveCount(0);
  await bouton(page, "J'ai oublié ma phrase : utiliser mon code de récupération").click();
  await expect(ecran(page, "Récupérer votre coffre avec le code")).toBeVisible();
  await expect(page.getByText("Étape 8 sur 9", { exact: true })).toHaveCount(0);
  await page.getByLabel("Code de récupération", { exact: true }).fill(code);
  await bouton(page, "Ouvrir mon coffre avec le code").click();
  await expect(ecran(page, "Travailler dans l'application")).toBeVisible({ timeout: DELAI });
  await expect.poll(async () => (await lireLaProgression(page)).etapeAtteinte).toBe(4);
  await page.getByText("Où suis-je ?").click();
  await expect(page.getByRole("listitem").nth(4)).toHaveText(/à venir/);
  await expect(page.getByRole("listitem").nth(8)).toHaveText(/à venir/);
});

test("#239 : un coffre d'avant la correction demande son code UNE fois, puis la phrase suffit", async ({
  page,
  browserName,
}) => {
  test.skip(browserName === "webkit", RAISON_WEBKIT_EPHEMERE);
  await ouvrirLaCoquille(page);
  const code = await creerEtAfficherLeCode(page);
  await expect.poll(async () => (await lireLaProgression(page)).code.rendu).toBe(true);
  // Le coffre porte un code, mais son secteur 1 n'a jamais été écrit : c'est l'état exact d'un coffre
  // d'avant #239. Son `parcours.json` est du format 1, et disait « confirmé ».
  await ecrireLaProgression(page, {
    version: 1,
    etapeAtteinte: 9,
    origine: "creation",
    code: { rendu: true, version: 2, confirme: true },
  });
  await ouvrirLaCoquille(page, "?etape=3");
  await expect(ecran(page, "Vérifier votre code de récupération")).toBeVisible({ timeout: DELAI });
  await expect(page.getByText(/cela ne vous est demandé qu'une fois/)).toBeVisible();
  await page.getByLabel("Code de récupération", { exact: true }).fill(code);
  await bouton(page, "Ouvrir mon coffre avec le code").click();
  await expect(ecran(page, "Travailler dans l'application")).toBeVisible({ timeout: DELAI });

  // L'écran précède l'écriture de l'indice qui choisit le formulaire au prochain chargement.
  await expect.poll(async () => (await lireLaProgression(page)).feuilleEprouvee).toBe(true);

  // Puis plus : verrouillé, le coffre se rouvre par la phrase, et la preuve tient.
  await ouvrirLaCoquille(page);
  await rouvrirParLaPhrase(page);
  await expect(ecran(page, "Travailler dans l'application")).toBeVisible({ timeout: DELAI });
  // Sous Firefox aussi : l'étape 4 y dit sa limite, et la visite continue (#610).
  await expect(bouton(page, "Continuer : Révoquer en urgence")).toBeVisible();
});

test("#239 : une enveloppe pleine dit sa sortie, et la révocation fait de la place", async ({
  page,
  browserName,
}) => {
  test.skip(browserName === "webkit", RAISON_WEBKIT_EPHEMERE);
  test.setTimeout(240_000);
  await ouvrirLaCoquille(page);
  await creerEtAfficherLeCode(page);
  // La phrase et un code : deux emplacements sur huit. Six codes de plus remplissent l'enveloppe ;
  // le suivant est refusé. Chaque code demande une page neuve : un même Worker n'en rend qu'un.
  for (let rendus = 1; rendus <= 7; rendus += 1) {
    await ouvrirLaCoquille(page, "?etape=3");
    await expect(ecran(page, "Vérifier votre code de récupération")).toBeVisible({
      timeout: DELAI,
    });
    await bouton(page, "Je n'ai plus cette feuille — afficher un nouveau code").click();
    await rouvrirParLaPhrase(page);
    await expect(ecran(page, "Recevoir votre code de récupération")).toBeVisible({
      timeout: DELAI,
    });
    if (rendus === 1) {
      // L'annonce offre de revenir : la feuille retrouvée ne coûte aucun emplacement.
      await bouton(page, "Revenir : j'ai toujours ma feuille").click();
      await expect(ecran(page, "Vérifier votre code de récupération")).toBeVisible();
      await bouton(page, "Je n'ai plus cette feuille — afficher un nouveau code").click();
      await expect(ecran(page, "Recevoir votre code de récupération")).toBeVisible();
    }
    await bouton(page, "Afficher mon code de récupération").click();
    if (rendus < 7) {
      await expect(ecran(page, "Recopier votre code de récupération")).toBeVisible({
        timeout: DELAI,
      });
      const version = Number(
        (await page.locator("#feuille-version").textContent()).match(/\d+/)?.[0],
      );
      await attendreLaProgression(page, (progression) => progression?.code?.version === version);
    }
  }
  // Le huitième code : l'enveloppe est pleine, la conduite dit la sortie, et la sortie est là.
  await expect(page.getByRole("alert")).toContainText("huit moyens de l'ouvrir", {
    timeout: DELAI,
  });
  await expect(page.getByRole("alert")).not.toContainText("Rechargez la page");
  await expect(ecran(page, "Recevoir votre code de récupération")).toBeVisible();
  await bouton(page, "Révoquer tous les autres moyens d'ouvrir ce coffre").click();
  // La révocation est CONFIRMÉE en deux temps (#265) : « Révoquer… » n'envoie rien.
  await bouton(page, "Oui, révoquer les autres moyens").click();
  await expect(page.getByText(/^7 moyen\(s\) retiré\(s\)/)).toBeVisible({ timeout: DELAI });
  await bouton(page, "Afficher mon code de récupération").click();
  await expect(ecran(page, "Recopier votre code de récupération")).toBeVisible({ timeout: DELAI });
});

test("une phrase trop courte est refusée avant la création, avec un conseil à chaque saisie", async ({
  page,
  browserName,
}) => {
  test.skip(browserName === "webkit", RAISON_WEBKIT_EPHEMERE);
  await ouvrirLaCoquille(page);
  await bouton(page, "Commencer").click();
  const phrase = page.getByLabel("Votre phrase", { exact: true });
  await expect(phrase).toHaveAttribute("minlength", "12");
  for (const faible of ["a", "aaaaaaaaaaaa"]) {
    await phrase.fill(faible);
    await bouton(page, "Créer mon coffre").click();
    await expect(page.locator("#deverrouillage-refus")).toContainText(
      /12 caractères|trop prévisible/,
    );
    await expect(page.locator("#deverrouillage-moyens")).toContainText("Aucun coffre");
    // #240 : la personne lit la règle, jamais « rechargez la page… demandez de l'aide ».
    await expect(page.getByRole("alert")).toContainText("au moins 12");
    await expect(page.getByRole("alert")).not.toContainText("Rechargez la page");
  }
  await phrase.fill(PHRASE);
  await expect(page.locator("#phrase-conseil")).toContainText("Longueur suffisante");
});

test("#347, VULN-04 : seul le constat du Worker fait disparaître le rappel", async ({
  page,
  browserName,
}) => {
  test.skip(browserName === "webkit", RAISON_WEBKIT_EPHEMERE);
  await ouvrirLaCoquille(page);
  await creerLeCoffre(page);
  await simulerPremiereReponseRails(page);
  const rappel = page.locator(RAPPEL);
  await expect(rappel.getByText(PHRASE_SEULE)).toBeVisible();
  await expect(bouton(page, "Enregistrer mon code de récupération")).toBeVisible();
  await expect
    .poll(() =>
      page.evaluate(async () => {
        const racine = await navigator.storage.getDirectory();
        return (await racine.getFileHandle("premiere-reponse-rails").catch(() => null)) !== null;
      }),
    )
    .toBe(true);
  // Même un parcours vide ou antidaté ne perd pas la première réponse.
  await ecrireLaProgression(page, {});
  await ouvrirLaCoquille(page);
  await rouvrirParLaPhrase(page);
  await bouton(page, "Enregistrer mon code de récupération").click();
  await bouton(page, "Afficher mon code de récupération").click();
  const feuille = page.locator("#feuille-code");
  await expect(feuille).toHaveText(FORME_DU_CODE, { timeout: DELAI });
  const code = (await feuille.textContent()).trim();
  await expect(rappel.getByText(PHRASE_SEULE)).toBeVisible();
  await expect.poll(async () => (await lireLaProgression(page)).code.rendu).toBe(true);
  await ecrireLaProgression(page, {
    version: 2,
    etapeAtteinte: 9,
    origine: "creation",
    code: { rendu: true, version: 2 },
    feuilleEprouvee: true,
    visiteTerminee: false,
  });
  await ouvrirLaCoquille(page, "?etape=4");
  await rouvrirParLaPhrase(page);
  await expect(ecran(page, "Travailler dans l'application")).toBeVisible({ timeout: DELAI });
  await expect(rappel.getByText(PHRASE_SEULE)).toBeVisible();
  await expect.poll(async () => (await lireLaProgression(page)).feuilleEprouvee).toBe(false);

  await bouton(page, "Vérifier mon code de récupération").click();
  await verrouillerEtRecharger(page);
  await aucunCodeEnClair(page, "après le verrouillage");
  await page.getByLabel("Code de récupération", { exact: true }).fill(code);
  await bouton(page, "Ouvrir mon coffre avec le code").click();
  await expect(ecran(page, "Travailler dans l'application")).toBeVisible({ timeout: DELAI });
  await expect(rappel).toBeHidden();
  await expect(page.getByText(/Votre feuille est juste/)).toBeVisible();
});

test("contre-recette de #244 : « je n'ai plus cette feuille », puis la même feuille ouvre — c'est une preuve, étape 4", async ({
  page,
  browserName,
}) => {
  test.skip(browserName === "webkit", RAISON_WEBKIT_EPHEMERE);
  await ouvrirLaCoquille(page);
  const code = await creerEtAfficherLeCode(page);
  await ouvrirLaCoquille(page, "?etape=3");
  await expect(ecran(page, "Vérifier votre code de récupération")).toBeVisible({ timeout: DELAI });
  await bouton(page, "Je n'ai plus cette feuille — afficher un nouveau code").click();
  await expect(ecran(page, "Rouvrir votre coffre")).toBeVisible();
  await bouton(page, "J'ai oublié ma phrase : utiliser mon code de récupération").click();
  await page.getByLabel("Code de récupération", { exact: true }).fill(code);
  await bouton(page, "Ouvrir mon coffre avec le code").click();
  await expect(ecran(page, "Travailler dans l'application")).toBeVisible({ timeout: DELAI });
});

test("contre-recette de #244 : l'avertissement de révocation dépend du moyen de la séance", async ({
  page,
  browserName,
}) => {
  test.skip(browserName === "webkit", RAISON_WEBKIT_EPHEMERE);
  await ouvrirLaCoquille(page);
  const code = await creerEtAfficherLeCode(page);
  await eprouverLaFeuille(page, code);
  const avertissement = page.locator("#parcours-avertissement-revocation");
  // Ouvert par le CODE : la phrase serait retirée ; ce coffre n'a pas de passkey, l'écran n'en parle
  // donc pas (#266 Q3).
  await expect(avertissement).toContainText("— le code de votre feuille — continuera de l'ouvrir");
  await expect(avertissement).toContainText("Votre phrase ne fonctionnera plus");
  await expect(avertissement).not.toContainText("passkey");
  // Ouvert par la PHRASE : c'est la feuille qui serait retirée, et l'écran le dit en toutes lettres.
  await expect.poll(async () => (await lireLaProgression(page)).feuilleEprouvee).toBe(true);
  await ouvrirLaCoquille(page);
  await rouvrirParLaPhrase(page);
  await expect(ecran(page, "Travailler dans l'application")).toBeVisible({ timeout: DELAI });
  await expect(avertissement).toContainText("— votre phrase — continuera de l'ouvrir");
  await expect(avertissement).toContainText(
    "votre feuille de récupération ne servira plus à rien, créez-en une nouvelle ensuite",
  );
});

test("#245 : après une révocation d'urgence, l'accueil permet de redonner une phrase qui rouvre le coffre", async ({
  page,
  browserName,
}) => {
  test.skip(browserName === "webkit", RAISON_WEBKIT_EPHEMERE);
  const NOUVELLE_PHRASE = "nouvelle-phrase-245-apres-revocation-cheval-batterie";
  await ouvrirLaCoquille(page);
  const code = await creerEtAfficherLeCode(page);
  await eprouverLaFeuille(page, code);
  // Ouvrir par le code, aller à l'étape 9 et révoquer l'ancienne phrase.
  await expect.poll(async () => (await lireLaProgression(page)).feuilleEprouvee).toBe(true);
  await ecrireLaProgression(page, {
    version: 2,
    etapeAtteinte: 9,
    origine: "creation",
    code: { rendu: true, version: 2 },
    feuilleEprouvee: true,
    visiteTerminee: false,
  });
  await ouvrirLaCoquille(page, "?etape=8");
  await page.getByLabel("Code de récupération", { exact: true }).fill(code);
  await bouton(page, "Ouvrir mon coffre avec le code").click();
  await expect(ecran(page, "Travailler dans l'application")).toBeVisible({ timeout: DELAI });
  await bouton(page, "Continuer : Révoquer en urgence").click();
  await expect(ecran(page, "Révoquer en urgence")).toBeVisible();
  await bouton(page, "Révoquer tous les autres moyens d'ouvrir ce coffre").click();
  await bouton(page, "Oui, révoquer les autres moyens").click();
  await expect(ecran(page, "Parcours terminé")).toBeVisible({ timeout: DELAI });
  await bouton(page, "Revenir à mon application").click();

  const accueil = browserName === "firefox" ? "Travailler dans l'application" : "Votre application";
  await expect(ecran(page, accueil)).toBeVisible({ timeout: DELAI });
  if (browserName === "firefox") return;

  // Après révocation, la phrase manque : l'accueil propose « Choisir une nouvelle phrase ».
  const champ = page.getByLabel("Nouvelle phrase", { exact: true });
  const ajouter = bouton(page, "Choisir une nouvelle phrase");
  await expect(champ).toBeVisible({ timeout: DELAI });
  await expect(ajouter).toBeVisible();

  // Politique de création (#225, #240) : une phrase trop courte est refusée sans rien modifier.
  await champ.fill("courte");
  await ajouter.click();
  await expect(page.locator("#parcours-refus")).toContainText("12 caractères");

  // Nouvelle phrase valide : enregistrée, puis le bloc se referme dès que la phrase existe.
  await champ.fill(NOUVELLE_PHRASE);
  await ajouter.click();
  await expect(page.locator("#parcours-reussite")).toContainText("Nouvelle phrase enregistrée", {
    timeout: DELAI,
  });
  await expect(ajouter).toBeHidden({ timeout: DELAI });

  // Verrouiller puis vérifier que l'ancienne phrase échoue et que la nouvelle ouvre le coffre.
  await verrouillerEtRecharger(page);
  await expect(page.getByLabel("Votre phrase", { exact: true })).toBeVisible({ timeout: DELAI });
  await page.getByLabel("Votre phrase", { exact: true }).fill(PHRASE);
  await bouton(page, "Ouvrir mon coffre").click();
  await expect(page.locator("#parcours-refus")).not.toBeEmpty({ timeout: DELAI });

  await page.getByLabel("Votre phrase", { exact: true }).fill(NOUVELLE_PHRASE);
  await bouton(page, "Ouvrir mon coffre").click();
  await expect(ecran(page, "Votre application")).toBeVisible({ timeout: DELAI });
  await expect(ajouter).toBeHidden();
});

test("après preuve du code, le rechargement sur l'écran verrouillé ne réaffiche pas l'avertissement", async ({
  page,
  browserName,
}) => {
  test.skip(browserName === "webkit", RAISON_WEBKIT_EPHEMERE);
  await ouvrirLaCoquille(page);
  const code = await creerEtAfficherLeCode(page);
  await eprouverLaFeuille(page, code);
  await expect.poll(async () => (await lireLaProgression(page)).feuilleEprouvee).toBe(true);
  await ouvrirLaCoquille(page);
  await expect(ecran(page, "Rouvrir votre coffre")).toBeVisible({ timeout: DELAI });
  await expect(page.locator(RAPPEL)).toBeHidden();
});
