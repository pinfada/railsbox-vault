#!/usr/bin/env node
// TÉMOIN D'EN-TÊTES de la chaîne de publication (#45).
//
//   node tools/publier-temoin.mjs                    Chromium
//   VAULT_MOTEURS=chromium,firefox,webkit node tools/publier-temoin.mjs
//
// Il répond à trois questions, sur les ARBRES PUBLIÉS et non sur le dépôt :
//
//  1. l'hébergement sert-il exactement les en-têtes que `tools/serve-headers.mjs` définit, plus le
//     COOP ajouté par l'ADR 0017 ? Comparaison littérale, en-tête par en-tête, par origine. Depuis
//     l'ADR 0022 la comparaison porte aussi sur les DEUX MOITIÉS des en-têtes de durcissement : les
//     valeurs servies à la coquille, et l'absence décidée sur l'origine applicative et pour HSTS ;
//  2. ce COOP a-t-il l'effet qu'on lui prête ? L'ADR 0010 a nommé la preuve attendue : « un témoin
//     `window.opener === null`, relevé depuis une fenêtre ouverte par un document d'une autre
//     origine ». C'est ce qui est relevé ici, avec son TÉMOIN NÉGATIF — la même manipulation sur un
//     serveur d'où COOP a été retiré, où `window.opener` doit SURVIVRE. Sans lui, un `null` ne
//     prouverait rien : il pourrait venir d'une sonde cassée ;
//  3. l'arbre publié fonctionne-t-il encore ? Une coquille aux en-têtes parfaits qui ne démarre pas
//     n'est pas une publication. Le document est chargé et son Worker doit s'annoncer.
//
// Ce témoin ne rejoue PAS la frontière de CSP : `tests/browser/csp-frontiere.spec.mjs` la mesure
// déjà sur les trois moteurs, à chaque `npm run check`, et la dupliquer ici ferait deux vérités.

import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { join, posix, relative, sep } from "node:path";

import { chromium, firefox, webkit } from "@playwright/test";

import { origineApplicativeDe } from "../src/coquille/origines-de-la-coquille.mjs";
import { adresseDuManifesteEpingle } from "../src/v86-adresses.mjs";
import { enTetesDePublication } from "./publier-en-tetes.mjs";
import { empreinte } from "./publier-inventaire.mjs";
import { demarrer } from "./publier-servir.mjs";
import {
  POLITIQUES_DE_CACHE,
  POLITIQUE_DABSENCE,
  PREFIXE_EPINGLAGE_V86,
} from "./serve-headers.mjs";
import { REPOSITORY_ROOT } from "./v86-paths.mjs";

const MOTEURS = { chromium, firefox, webkit };

/** Ports du témoin, distincts de ceux du serveur de test (4173/4174) et des bancs. */
export const PORTS = Object.freeze({ coquille: 4193, application: 4194, coquilleSansCoop: 4195 });
export const HOTE_COQUILLE = "127.0.0.1";
export const HOTE_APPLICATION = "localhost";

export const ORIGINE_COQUILLE = `http://${HOTE_COQUILLE}:${PORTS.coquille}`;
export const ORIGINE_APPLICATION = `http://${HOTE_APPLICATION}:${PORTS.application}`;
export const ORIGINE_COQUILLE_SANS_COOP = `http://${HOTE_COQUILLE}:${PORTS.coquilleSansCoop}`;

/**
 * Le témoin lit les arbres du BANC, pas ceux de la publication.
 *
 * Les deux ne peuvent pas être le même répertoire : le témoin exige des origines de test — c'est
 * ainsi qu'il obtient deux origines réelles sans DNS — et un arbre construit pour lui porte donc un
 * `frame-src http://localhost:4194` qui n'a rien à faire dans un artefact publiable. Les mélanger
 * laissait `npm run check` écraser `artifacts/publication/` par un hybride : inventaire d'allure
 * normale, en-têtes de banc.
 */
const RACINE_ARBRES = join(REPOSITORY_ROOT, "artifacts", "publication-check");
const RAPPORT = join(REPOSITORY_ROOT, "reports", "publication", "temoin-en-tetes.json");

/**
 * Confronte les en-têtes reçus à ceux que la publication déclare.
 *
 * La comparaison est littérale et exhaustive dans un sens : chaque en-tête attendu doit être là,
 * avec sa valeur exacte. Elle ne l'est pas dans l'autre — un hébergeur réel ajoute `Date`, `ETag`,
 * `Server`, et exiger l'égalité des ensembles ferait échouer le témoin sur du bruit.
 */
export function confronter(attendus, recus) {
  const ecarts = [];
  for (const [nom, valeur] of Object.entries(attendus)) {
    const recu = recus[nom.toLowerCase()];
    if (recu !== valeur) ecarts.push({ enTete: nom, attendu: valeur, recu: recu ?? null });
  }
  return ecarts;
}

/**
 * Natures d'artefact dont le témoin relève la politique de cache RÉELLEMENT servie (#103, ADR 0023,
 * amendée par #123).
 *
 * Trois relevés, sur les DEUX arbres, et sur des chemins qui existent dans TOUT arbre publié — y
 * compris quand `vendor/v86/artefacts/` est absent, ce qui est le cas ordinaire d'un clone vierge
 * et celui de `npm run check` en intégration continue.
 *
 * C'est ce dernier point que #123 a dû reconstruire. L'ADR 0023 relevait la nature épinglée sur le
 * MANIFESTE, versionné donc toujours publié, parce que le préfixe `/vendor/v86/` l'englobait.
 * Depuis que le préfixe immuable est `/vendor/v86/artefacts/`, le manifeste n'en relève plus — il
 * est l'indirection, et il doit être revalidé. Le relevé porte donc sur la COPIE du manifeste
 * adressée par son empreinte, écrite par `ecrireManifesteEpingle` dans tout arbre publié : elle est
 * sous le préfixe immuable, elle nomme son empreinte, et son adresse est DÉRIVÉE du manifeste servi
 * plutôt qu'écrite ici — si bien que ce relevé mesure aussi la dérivation.
 *
 * Sans lui, la seule nature dont la valeur est particulière ne serait jamais mesurée là où elle est
 * servie, et le critère « `npm run publier:check` vérifie la politique sur les deux origines »
 * serait décoratif.
 *
 * @param {string} adresseEpinglee adresse, dans l'arbre publié, de la copie épinglée du manifeste
 * @returns {readonly { nature: string, arbre: string, chemin: string }[]}
 */
export function naturesRelevees(adresseEpinglee) {
  return Object.freeze([
    Object.freeze({ nature: "coquille", arbre: "coquille", chemin: "/index.html" }),
    Object.freeze({ nature: "epinglage-v86", arbre: "coquille", chemin: adresseEpinglee }),
    Object.freeze({
      nature: "territoire-applicatif",
      arbre: "application",
      chemin: "/index.html",
    }),
  ]);
}

/**
 * Adresse épinglée de l'arbre de la coquille, lue dans l'arbre PUBLIÉ et non dans le dépôt.
 *
 * C'est l'arbre servi qui décide : un témoin qui dériverait l'adresse du manifeste du dépôt
 * pourrait relever une politique sur un chemin que l'arbre ne porte pas.
 */
export async function adresseEpingleeDeLArbre(arbreCoquille) {
  const octets = await readFile(join(arbreCoquille, "vendor", "v86", "MANIFEST.json"));
  return adresseDuManifesteEpingle(empreinte(octets));
}

/**
 * Le jeu de relevés du témoin, tel que les épreuves unitaires le lisent sans arbre publié sous la
 * main. L'adresse épinglée y est celle d'un manifeste FICTIF : ce que ces épreuves tiennent est la
 * forme du relevé — quelles natures, sur quels arbres —, pas l'octet servi.
 */
export const NATURES_RELEVEES_PAR_LE_TEMOIN = naturesRelevees(
  `${PREFIXE_EPINGLAGE_V86}MANIFEST-0000000000000000.json`,
);

/**
 * Adresse ABSENTE sous le préfixe immuable, relevée par le témoin (constat 1 de la revue de #123).
 *
 * L'empreinte est nulle et le nom délibérément parlant : aucun ré-épinglage ne produira jamais
 * cette adresse, et un lecteur de journal doit comprendre du premier coup d'œil que le 404 est
 * ATTENDU. Ce qui est mesuré est que l'absence n'est pas cachable — sans quoi un client qui
 * demanderait une adresse pendant la fenêtre où elle n'est pas encore déposée garderait son 404 un
 * an, `immutable` supprimant jusqu'au rechargement forcé comme geste de récupération.
 */
export const ADRESSE_ABSENTE_DU_TEMOIN = `${PREFIXE_EPINGLAGE_V86}jamais-deploye-0000000000000000.wasm`;

/** Relève ce qu'une origine sert pour une adresse qui n'existe pas sous le préfixe immuable. */
async function releverLAbsence(page) {
  return page.evaluate(async (chemin) => {
    const reponse = await fetch(chemin, { cache: "no-store" });
    return { chemin, statut: reponse.status, recu: reponse.headers.get("cache-control") };
  }, ADRESSE_ABSENTE_DU_TEMOIN);
}

/**
 * Feuilles de style qu'un document HTML publié référence par `<link rel="stylesheet">` (revue de la
 * PR #216, constat 1).
 *
 * Les arbres publiés sont servis sous `X-Content-Type-Options: nosniff` : une feuille servie sous un
 * autre type que `text/css` y est REFUSÉE par le moteur, et la page s'affiche sans mise en forme
 * pendant que les en-têtes restent parfaits. L'extraction est textuelle et volontairement étroite —
 * les documents publiés sont écrits à la main, sans gabarit —, et le chemin est résolu contre celui
 * du document, comme le ferait le moteur.
 *
 * @param {string} html contenu du document
 * @param {string} cheminDuDocument chemin servi du document, commençant par `/`
 * @returns {string[]}
 */
export function feuillesReferencees(html, cheminDuDocument) {
  const feuilles = [];
  for (const [balise] of html.matchAll(/<link\b[^>]*>/giu)) {
    if (!/\brel\s*=\s*["']?stylesheet["'\s/>]/iu.test(balise)) continue;
    const href = /\bhref\s*=\s*["']([^"']+)["']/iu.exec(balise)?.[1];
    if (href === undefined) continue;
    feuilles.push(new URL(href, `http://arbre${cheminDuDocument}`).pathname);
  }
  return feuilles;
}

/** Les feuilles référencées par tous les documents HTML d'un arbre publié, sans doublon. */
export async function feuillesDeLArbre(racine) {
  const entrees = await readdir(racine, { recursive: true, withFileTypes: true });
  const feuilles = new Set();
  for (const entree of entrees) {
    if (!entree.isFile() || !entree.name.endsWith(".html")) continue;
    const fichier = join(entree.parentPath, entree.name);
    const chemin = `/${relative(racine, fichier).split(sep).join(posix.sep)}`;
    for (const feuille of feuillesReferencees(await readFile(fichier, "utf8"), chemin)) {
      feuilles.add(feuille);
    }
  }
  return [...feuilles].sort();
}

/**
 * Relève le type servi pour chaque feuille de l'arbre courant, par un `fetch` émis depuis la page :
 * c'est la réponse que le moteur reçoit, et `nosniff` la juge sur ce seul en-tête.
 */
async function releverLesFeuilles(page, arbre, feuilles) {
  const releves = [];
  for (const chemin of feuilles) {
    const { statut, recu } = await page.evaluate(async (adresse) => {
      const reponse = await fetch(adresse, { cache: "no-store" });
      return { statut: reponse.status, recu: reponse.headers.get("content-type") };
    }, chemin);
    releves.push({ arbre, chemin, statut, recu });
  }
  return releves;
}

/**
 * Motifs de refus tirés du relevé des feuilles (revue de la PR #216, constat 1).
 *
 * Deux conditions. Chaque feuille doit rendre 200 sous `text/css`. Et le relevé ne peut pas être
 * vide : la coquille publiée porte sa feuille, et un relevé sans feuille dirait « conforme » d'un
 * témoin qui n'a rien regardé — une extraction cassée ressemblerait à un arbre sans mise en forme.
 */
export function motifsDesFeuilles(feuilles) {
  if (!Array.isArray(feuilles) || feuilles.length === 0) {
    return [
      'aucune feuille de style relevée : le type servi aux `<link rel="stylesheet">` n\'a pas été mesuré',
    ];
  }
  return feuilles
    .filter(({ statut, recu }) => statut !== 200 || !/^text\/css(\s*;|$)/iu.test(recu ?? ""))
    .map(
      ({ arbre, chemin, statut, recu }) =>
        `feuille de style ${chemin} (arbre ${arbre}) : attendu 200 en text/css, reçu ${statut} en ` +
        `${recu ?? "(absent)"} — sous \`nosniff\`, le moteur la refuse et la page perd sa mise en forme`,
    );
}

/** Un en-tête qui ne doit PAS être servi. L'origine applicative n'en reçoit aucune CSP (ADR 0002). */
export function confronterAbsences(absents, recus) {
  return absents
    .filter((nom) => recus[nom.toLowerCase()] !== undefined)
    .map((nom) => ({ enTete: nom, attendu: null, recu: recus[nom.toLowerCase()] }));
}

async function relevePage(page, url) {
  const reponse = await page.goto(url, { waitUntil: "load" });
  return reponse.headers();
}

/**
 * Ouvre la coquille depuis un document de l'AUTRE origine et relève `window.opener`.
 *
 * L'ouverture est faite par `window.open` depuis le document applicatif : c'est exactement la
 * relation que COOP gouverne, et que `frame-ancestors` ne couvre pas (ADR 0010).
 */
async function releverOpener(contexte, urlCoquille) {
  const ouvreur = await contexte.newPage();
  await ouvreur.goto(`${ORIGINE_APPLICATION}/index.html`, { waitUntil: "load" });
  const [popup] = await Promise.all([
    contexte.waitForEvent("page"),
    ouvreur.evaluate((url) => globalThis.open(url, "_blank"), urlCoquille),
  ]);
  await popup.waitForLoadState("load");
  const openerEstNul = await popup.evaluate(() => globalThis.opener === null);
  await popup.close();
  await ouvreur.close();
  return openerEstNul;
}

/**
 * Relève la politique de cache RÉELLEMENT reçue, pour chaque nature servie par l'arbre courant.
 *
 * Le relevé passe par un `fetch` émis DEPUIS la page, c'est-à-dire par la pile réseau du moteur, et
 * non par le client HTTP du harnais : c'est ce qui distingue « l'hébergeur envoie cet en-tête » de
 * « le navigateur le reçoit ». `cache: "no-store"` sur le fetch lui-même empêche qu'une réponse
 * déjà gardée par le moteur — désormais possible, c'est tout l'objet de l'ADR 0023 — masque ce que
 * le serveur envoie.
 */
async function releverPolitiqueDeCache(page, arbre, natures) {
  const releves = [];
  for (const releve of natures.filter((candidat) => candidat.arbre === arbre)) {
    const recu = await page.evaluate(async (chemin) => {
      const reponse = await fetch(chemin, { cache: "no-store" });
      return reponse.headers.get("cache-control");
    }, releve.chemin);
    releves.push({ ...releve, attendu: POLITIQUES_DE_CACHE[releve.nature], recu });
  }
  return releves;
}

/**
 * Relève l'état ATTEINT par la coquille de produit sur l'arbre publié (#161, ADR 0028).
 *
 * Deux issues sont conformes, et il faut les distinguer plutôt que d'attendre la seule « prête » :
 *
 *  - `prete` — la règle d'origine a conclu ; sans coffre, aucun cadre n'existe encore (ADR 0069) ;
 *  - `sans-cadre` — la règle n'a pas su traduire l'origine servie en origine applicative. C'est le
 *    cas d'un arbre de BANC servi sur `127.0.0.1`, où le témoin sert les deux origines sur des ports
 *    que la règle locale ne relie pas. La coquille n'invente alors aucun cadre, et c'est la conduite
 *    voulue : encadrer une origine devinée reviendrait à choisir soi-même celui qu'on va croire.
 *
 * Ce que le témoin refuse, c'est `erreur` et `refusee` — et l'absence d'état, c'est-à-dire une
 * coquille qui n'a pas démarré du tout.
 */
async function releverDemarrage(page) {
  await page.waitForFunction(
    () => ["prete", "sans-cadre"].includes(globalThis.document.documentElement.dataset.coquille),
    undefined,
    { timeout: 15000 },
  );
  return page.getAttribute("html", "data-coquille");
}

/** Les origines du TÉMOIN, telles que la table d'en-têtes attendus doit les lire. */
const ORIGINES_DU_TEMOIN = Object.freeze({
  origineCoquille: ORIGINE_COQUILLE,
  origineApplication: ORIGINE_APPLICATION,
});

/**
 * Une visite de chaque origine, dans l'ordre où elles se mesurent.
 *
 * L'ordre n'est pas indifférent : le démarrage de la coquille est relevé pendant que sa page est
 * encore chargée, et la politique de cache d'un arbre par un `fetch` émis DEPUIS un document de cet
 * arbre — c'est ce qui en fait un relevé de même origine, sans CORS entre le témoin et sa mesure.
 */
async function releverLesDeuxOrigines(page, natures, feuilles, demarrage) {
  const enTetesCoquille = await relevePage(page, `${ORIGINE_COQUILLE}/index.html`);
  const cacheCoquille = await releverPolitiqueDeCache(page, "coquille", natures);
  const feuillesCoquille = await releverLesFeuilles(page, "coquille", feuilles.coquille);
  const absence = await releverLAbsence(page);
  const enTetesApplication = await relevePage(page, `${ORIGINE_APPLICATION}/index.html`);
  const cacheApplication = await releverPolitiqueDeCache(page, "application", natures);
  const feuillesApplication = await releverLesFeuilles(page, "application", feuilles.application);
  return {
    feuilles: [...feuillesCoquille, ...feuillesApplication],
    enTetesCoquille,
    demarrage,
    cacheCoquille,
    absence,
    enTetesApplication,
    cacheApplication,
  };
}

/** Ce que la COQUILLE doit servir, et le seul en-tête dont l'ABSENCE y est une décision. */
function mesureDeLaCoquille(enTetes) {
  return {
    ecarts: [
      ...confronter(enTetesDePublication("coquille", ORIGINES_DU_TEMOIN), enTetes),
      // HSTS est ÉCARTÉ par l'ADR 0022, et une décision d'écarter que rien ne relève redevient un
      // oubli. Le témoin sert en `http:`, là où l'en-tête serait de toute façon ignoré : ce qui
      // est vérifié ici n'est donc pas son effet, c'est qu'aucun maillon de la chaîne — table
      // d'ajouts, `_headers`, serveur de l'artefact — ne l'a réintroduit en route.
      ...confronterAbsences(["Strict-Transport-Security"], enTetes),
    ],
    recus: enTetes,
  };
}

/** Ce que l'origine APPLICATIVE doit servir, et surtout les quatre en-têtes qu'elle ne doit pas. */
function mesureDeLApplication(enTetes) {
  return {
    ecarts: [
      ...confronter(enTetesDePublication("application", ORIGINES_DU_TEMOIN), enTetes),
      // Quatre en-têtes n'ont rien à faire sur cette origine, et leur présence serait la marque
      // d'une politique recopiée d'un arbre à l'autre. COOP y serait sans effet — un document
      // encadré n'est pas un contexte de navigation de plus haut niveau (ADR 0017 § 3).
      // `Referrer-Policy` et `Permissions-Policy` y seraient pires que sans effet : ils
      // gouvernent ce que le document ÉMET et ce qu'il PEUT, donc le contenu rendu par le guest,
      // que l'ADR 0002 s'interdit de contraindre. HSTS est écarté des deux côtés. L'ADR 0022
      // décide les trois par RÔLE ; c'est ici que la moitié « écartée » de cette décision est
      // relevée, sur l'origine où elle s'applique.
      ...confronterAbsences(
        [
          "Cross-Origin-Opener-Policy",
          "Referrer-Policy",
          "Permissions-Policy",
          "Strict-Transport-Security",
        ],
        enTetes,
      ),
    ],
    // La CSP de l'origine applicative doit être `frame-ancestors` et RIEN d'autre : l'ADR 0002
    // interdit d'imposer une politique au CONTENU rendu par le guest, et `frame-ancestors` ne le
    // fait pas. Une directive de plus — `default-src`, `script-src`, `connect-src` — trahirait
    // que la politique de la coquille a débordé sur le territoire applicatif.
    cspApplicativeSolitaire: (enTetes["content-security-policy"] ?? "")
      .split(";")
      .map((directive) => directive.trim())
      .filter(Boolean),
    recus: enTetes,
  };
}

async function mesurerMoteur(nom, natures, feuilles) {
  const navigateur = await MOTEURS[nom].launch();
  // Le DÉMARRAGE se relève dans un contexte ORDINAIRE : depuis #299, la coquille publiée ne démarre que sous
  // le Service Worker de la réserve (première visite : installation, rechargement, puis `prete`).
  const contexteDeDemarrage = await navigateur.newContext();
  const pageDeDemarrage = await contexteDeDemarrage.newPage();
  await pageDeDemarrage.goto(`${ORIGINE_COQUILLE}/index.html`);
  const demarrage = await releverDemarrage(pageDeDemarrage);
  await contexteDeDemarrage.close();
  // Les en-têtes, la politique de cache et l'absence se relèvent SERVICE WORKERS BLOQUÉS : le témoin mesure ce
  // que le SERVEUR sert. Sans cela, la page publiée enregistrerait le SW, qui répondrait à la place du serveur
  // (503 sur une adresse non listée) : la mesure porterait sur le SW, pas sur la politique d'hébergement.
  const contexte = await navigateur.newContext({ serviceWorkers: "block" });
  const page = await contexte.newPage();
  const releves = await releverLesDeuxOrigines(page, natures, feuilles, demarrage);
  await page.close();

  const mesure = {
    moteur: nom,
    coquille: mesureDeLaCoquille(releves.enTetesCoquille),
    application: mesureDeLApplication(releves.enTetesApplication),
    // La politique de cache est la SEULE dimension que l'ADR 0023 autorise à varier selon le
    // chemin : elle est donc relevée par nature d'artefact, et pas une fois par origine.
    politiqueDeCache: [...releves.cacheCoquille, ...releves.cacheApplication],
    // Une ADRESSE ABSENTE sous le préfixe immuable : ce que `_headers` annonce pour un CHEMIN
    // n'est pas ce qu'un serveur doit servir pour une RÉPONSE d'absence (constat 1, revue de #123).
    absence: releves.absence,
    // Les feuilles référencées par les documents publiés, et le type sous lequel elles sont servies.
    feuilles: releves.feuilles,
    demarrage: releves.demarrage,
    openerAvecCoop: await releverOpener(contexte, `${ORIGINE_COQUILLE}/index.html`),
    openerSansCoop: await releverOpener(contexte, `${ORIGINE_COQUILLE_SANS_COOP}/index.html`),
  };

  await navigateur.close();
  return mesure;
}

/**
 * Motifs de refus tirés du relevé de politique de cache (#103, ADR 0023).
 *
 * Trois conditions, et les deux dernières sont là pour que le relevé ne puisse pas être vert sans
 * avoir mesuré ce que la décision a de propre : qu'elle DISTINGUE. Un témoin qui ne relèverait
 * qu'une nature, ou trois natures portant la même valeur, dirait « conforme » d'une politique
 * uniforme — exactement l'état que cette tranche corrige.
 */
function motifsDePolitiqueDeCache(releves) {
  const motifs = releves
    .filter(({ recu, attendu }) => recu !== attendu)
    .map(
      ({ nature, chemin, attendu, recu }) =>
        `politique de cache « ${nature} » sur ${chemin} : attendu ${attendu}, reçu ${recu ?? "(absent)"}`,
    );
  // UNE garde, et pas deux. La campagne de mutation de #103 a relevé qu'une garde « au moins deux
  // natures » posée à côté de celle-ci ne pouvait JAMAIS échouer seule — un relevé mono-nature porte
  // par construction une seule politique — et qu'aucune épreuve ne pouvait donc la tuer. C'était du
  // code mort qui donnait l'apparence de deux protections.
  const politiques = new Set(releves.map(({ attendu }) => attendu));
  if (politiques.size < 2) {
    motifs.push(
      `le témoin a relevé ${releves.length} nature(s) d'artefact pour ${politiques.size} ` +
        "politique(s) de cache distincte(s) : il en faut au moins DEUX natures portant DEUX " +
        "politiques différentes, sans quoi une décision « par nature » serait déclarée conforme " +
        "sans avoir jamais été mesurée",
    );
  }
  return motifs;
}

/**
 * Motifs de refus tirés du relevé d'ABSENCE (constat 1 de la revue de #123).
 *
 * Deux conditions, et la seconde tient la première par le bas : une adresse qui rendrait 200 ne
 * serait pas une absence, et le relevé mesurerait alors la politique d'un octet servi.
 */
function motifsDeLAbsence(absence) {
  if (absence === undefined || absence === null) {
    return ["aucun relevé d'adresse absente : la cachabilité d'un 404 n'a pas été mesurée"];
  }
  const motifs = [];
  if (absence.statut !== 404) {
    motifs.push(
      `l'adresse ${absence.chemin} devait être ABSENTE et rend ${absence.statut} : le relevé ` +
        "mesure la politique d'un octet servi, pas celle d'une absence",
    );
  }
  if (absence.recu !== POLITIQUE_DABSENCE) {
    motifs.push(
      `absence sous le préfixe immuable sur ${absence.chemin} : attendu ${POLITIQUE_DABSENCE}, ` +
        `reçu ${absence.recu ?? "(absent)"}. Un 404 gardé sous \`immutable\` n'a aucun geste de ` +
        "récupération côté client",
    );
  }
  return motifs;
}

/** Un moteur passe si les en-têtes sont conformes, que la coquille démarre, et que COOP agit. */
export function verdict(mesure) {
  const motifs = [...motifsDePolitiqueDeCache(mesure.politiqueDeCache ?? [])];
  motifs.push(...motifsDeLAbsence(mesure.absence));
  motifs.push(...motifsDesFeuilles(mesure.feuilles));
  if (mesure.coquille.ecarts.length > 0) motifs.push("en-têtes de la coquille");
  if (mesure.application.ecarts.length > 0) motifs.push("en-têtes de l'origine applicative");
  const csp = mesure.application.cspApplicativeSolitaire;
  if (csp.length !== 1 || !csp[0].startsWith("frame-ancestors ")) {
    motifs.push(
      `la CSP de l'origine applicative doit être « frame-ancestors » SEUL (ADR 0002) ; reçu : ${
        csp.join(" ; ") || "(absente)"
      }`,
    );
  }
  // `sans-cadre` n'est conforme QUE si la règle d'origine ne sait rien faire de l'origine servie.
  // L'accepter inconditionnellement — ce que faisait la version d'avant — empêchait le témoin de
  // distinguer « la frontière tient » de « la frontière n'a jamais été exercée » (revue de la PR
  // #166, constat 9). Sur les origines de `publier:check` la règle CONCLUT, et `prete` est exigée.
  const attendus =
    origineApplicativeDe(ORIGINE_COQUILLE) === null ? ["prete", "sans-cadre"] : ["prete"];
  if (!attendus.includes(mesure.demarrage)) {
    motifs.push(
      `démarrage de la coquille : ${mesure.demarrage} (attendu : ${attendus.join(" ou ")})`,
    );
  }
  if (mesure.openerAvecCoop !== true) motifs.push("COOP servi mais `window.opener` a survécu");
  if (mesure.openerSansCoop !== false) {
    motifs.push("témoin négatif cassé : `window.opener` est nul SANS COOP");
  }
  return { moteur: mesure.moteur, conforme: motifs.length === 0, motifs };
}

function decrire(mesure) {
  const { conforme, motifs } = verdict(mesure);
  const lignes = [
    `[${mesure.moteur}] ${conforme ? "CONFORME" : "ÉCART"}`,
    `  démarrage de la coquille        ${mesure.demarrage}`,
    `  CSP de l'origine applicative    ${mesure.application.cspApplicativeSolitaire.join(" ; ") || "(absente)"}`,
    `  window.opener avec COOP         ${mesure.openerAvecCoop ? "null (attendu)" : "SURVIT"}`,
    `  window.opener sans COOP         ${mesure.openerSansCoop ? "null (TÉMOIN CASSÉ)" : "survit (attendu)"}`,
  ];
  if (mesure.absence !== undefined) {
    lignes.push(
      `  absence (${String(mesure.absence.statut).padEnd(3)})                 ` +
        `${mesure.absence.recu ?? "(absent)"}   ${mesure.absence.chemin}`,
    );
  }
  for (const feuille of mesure.feuilles ?? []) {
    lignes.push(`  feuille (${feuille.statut})  ${feuille.recu ?? "(absent)"}   ${feuille.chemin}`);
  }
  for (const releve of mesure.politiqueDeCache ?? []) {
    lignes.push(
      `  cache ${releve.nature.padEnd(24)} ${releve.recu ?? "(absent)"}   ${releve.chemin}`,
    );
  }
  for (const ecart of [...mesure.coquille.ecarts, ...mesure.application.ecarts]) {
    lignes.push(`  ÉCART ${ecart.enTete}`);
    lignes.push(`        attendu ${ecart.attendu ?? "(absent)"}`);
    lignes.push(`        reçu    ${ecart.recu ?? "(absent)"}`);
  }
  for (const motif of motifs) lignes.push(`  MOTIF ${motif}`);
  return lignes.join("\n");
}

async function principal() {
  const moteurs = (process.env.VAULT_MOTEURS ?? "chromium")
    .split(",")
    .map((nom) => nom.trim())
    .filter(Boolean);
  for (const moteur of moteurs) {
    if (!(moteur in MOTEURS)) {
      throw new Error(
        `Moteur inconnu : ${moteur}. Valeurs admises : ${Object.keys(MOTEURS).join(", ")}.`,
      );
    }
  }

  const natures = naturesRelevees(await adresseEpingleeDeLArbre(join(RACINE_ARBRES, "coquille")));
  const feuilles = {
    coquille: await feuillesDeLArbre(join(RACINE_ARBRES, "coquille")),
    application: await feuillesDeLArbre(join(RACINE_ARBRES, "application")),
  };

  const serveurs = await Promise.all([
    demarrer({
      arbre: join(RACINE_ARBRES, "coquille"),
      host: HOTE_COQUILLE,
      port: PORTS.coquille,
      retires: [],
    }),
    demarrer({
      arbre: join(RACINE_ARBRES, "application"),
      host: HOTE_APPLICATION,
      port: PORTS.application,
      retires: [],
    }),
    // Témoin négatif : le MÊME arbre, servi sans COOP. La seule variable est l'en-tête.
    demarrer({
      arbre: join(RACINE_ARBRES, "coquille"),
      host: HOTE_COQUILLE,
      port: PORTS.coquilleSansCoop,
      retires: ["Cross-Origin-Opener-Policy"],
    }),
  ]);

  const mesures = [];
  try {
    for (const moteur of moteurs) mesures.push(await mesurerMoteur(moteur, natures, feuilles));
  } finally {
    await Promise.all(serveurs.map(({ arreter }) => arreter()));
  }

  const verdicts = mesures.map(verdict);
  for (const mesure of mesures) process.stdout.write(`${decrire(mesure)}\n`);
  await mkdir(join(RAPPORT, ".."), { recursive: true });
  await writeFile(RAPPORT, `${JSON.stringify({ mesures, verdicts }, null, 2)}\n`, "utf8");
  process.stdout.write(`\nRapport : ${RAPPORT}\n`);
  return verdicts.every(({ conforme }) => conforme) ? 0 : 1;
}

if (process.argv[1]?.endsWith("publier-temoin.mjs")) {
  process.exitCode = await principal();
}
