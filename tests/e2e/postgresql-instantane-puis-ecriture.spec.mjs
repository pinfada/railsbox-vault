// E4 (#522, épique #343) : sous PostgreSQL, écrire après une reprise par l'instantané, puis
// perdre l'onglet sans verrouillage ni fermeture propre.
//
// ## Ce que cette épreuve vérifie
//
//  1. Un coffre neuf ouvre l'application témoin `apps/rails-new-postgresql` non modifiée, écrit
//     et acquitte une note A, puis se verrouille : un instantané `.instantane` est capturé dans
//     l'OPFS.
//  2. La première réouverture repart VRAIMENT de cet instantané (`instantaneUtilise: true`) ; si
//     elle démarre à froid, l'épreuve échoue aussitôt en le disant. La note A est relue.
//  3. Sur cette session reprise, une note B est écrite et acquittée par PostgreSQL, puis le
//     navigateur et son onglet meurent brutalement via CDP `Browser.crash`, sans verrouillage ni
//     fermeture propre (`pagehide`, `beforeunload` et `context.close()` ne s'exécutent pas, aucun
//     nouvel instantané n'est capturé).
//  4. Un nouveau processus Chromium sur le même profil persistant constate d'abord que l'ancien
//     instantané du volume applicatif (`application.instantane`) est toujours présent et non vide
//     dans l'OPFS (ADR 0024, décision 8), puis rouvre le coffre : l'instantané périmé est écarté
//     (`instantaneUtilise: false`, motif `VAULT_INSTANTANE_ECART_GENERATION` ou
//     `VAULT_INSTANTANE_ECART_REGION`) et retiré de l'OPFS (fichier absent).
//  5. Les notes A et B sont relues, puis une note C est écrite, acquittée et relue sur la base
//     rouverte.
//
// ## Ce que la mort brutale (`Browser.crash`) reproduit et ce qu'elle ne reproduit pas
//
//  - Reproduit : la mort brutale du processus navigateur Chromium entier (onglet, Worker dédié,
//    Service Worker et processus principal), sans verrouillage, sans `pagehide`/`beforeunload`,
//    sans fermeture propre du profil, sans capture d'instantané ni arrêt propre de PostgreSQL.
//    C'est une coupure plus large que la perte d'un seul onglet demandée par le ticket #522 ; la
//    note B était déjà acquittée avant le crash.
//  - Ne reproduit pas : une panne de courant ou un arrêt brutal de la machine entière — le système
//    d'exploitation reste en marche, ses tampons et le disque matériel sous-jacents à OPFS ne sont
//    pas coupés —, ni une coupure en cours de `CHECKPOINT` avant l'acquittement (E3, #505).
//
// ## Témoin rouge (hors produit livré)
//
//  Pour prouver que l'épreuve rougit si un instantané réellement périmé était repris après
//  l'écriture de B et la mort de l'onglet, le job CI peut neutraliser strictement la comparaison
//  de génération et de région dans sa copie de travail (`postgresql-instantane-temoin.mjs`),
//  sans jamais modifier le dépôt ni le produit livré.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { chromium } from "@playwright/test";

import { exigerLesPrealables, expect, test } from "./contexte-persistant.mjs";
import { E2E_ORIGIN_COQUILLE } from "../../playwright.e2e.config.mjs";
import { allerA, pageServie } from "../support/navigation-application-exterieure.mjs";
import { artefactsV86Absents } from "../../tools/v86-paths.mjs";
import { NOM_DU_VOLUME_APPLICATIF } from "../../src/coquille/application-de-reference.mjs";
import { EN_TETE_OCTETS } from "../../src/vm/instantane/fichier-instantane.mjs";
import { instantaneSidecarName } from "../../src/vm/opfs-sync-access.mjs";
import { GESTE_DU_TEMOIN, ID_DU_TEMOIN } from "../../tools/vm/postgresql-temoin.mjs";
import {
  constaterRepriseParInstantane,
  evaluerReleveE4,
  verifierPaquetTemoin,
} from "./postgresql-instantane-verdict.mjs";

const RACINE = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const CHEMIN_MANIFESTE = join(RACINE, "tools", "build-reference-image", "manifest.json");
const CHEMIN_DESCRIPTEUR = join(RACINE, "artifacts", "application.json");
const DOSSIER_IMAGE = join(RACINE, "artifacts", "reference-image");
const DOSSIER_RAPPORTS = join(RACINE, "reports", "e2e");

/** Phrase publique sans valeur : elle ouvre un coffre jetable fabriqué par l'épreuve. */
const PHRASE = "une phrase de reprise instantane puis ecriture postgresql assez longue";

const BUDGET_DEMARRAGE_MS = 900_000;
const BUDGET_DEVERROUILLAGE_MS = 180_000;
const BUDGET_PAGE_MS = 180_000;
const BUDGET_VERROUILLAGE_MS = 600_000;
const BUDGET_NAVIGATEUR_MS = 60_000;

/** Borne une étape de mécanique navigateur pour qu'un blocage échoue en 60 s en nommant l'étape. */
async function bornerEtapeNavigateur(nom, promesse) {
  let minuterie;
  try {
    return await Promise.race([
      promesse,
      new Promise((_, rejeter) => {
        minuterie = setTimeout(
          () => rejeter(new Error(`délai dépassé (${BUDGET_NAVIGATEUR_MS} ms) à l'étape : ${nom}`)),
          BUDGET_NAVIGATEUR_MS,
        );
      }),
    ]);
  } finally {
    clearTimeout(minuterie);
  }
}

function raisonDIndisponibilite() {
  if (!existsSync(CHEMIN_MANIFESTE)) return "manifeste de l'image absent : « npm run image:build »";
  const manifeste = JSON.parse(readFileSync(CHEMIN_MANIFESTE, "utf8"));
  const erreurPaquet = verifierPaquetTemoin(manifeste, {
    idAttendu: ID_DU_TEMOIN,
    geste: GESTE_DU_TEMOIN,
  });
  if (erreurPaquet !== null) return erreurPaquet;
  const absents = manifeste.artifacts
    .map((artefact) => artefact.name)
    .filter((nom) => !existsSync(join(DOSSIER_IMAGE, nom)));
  if (absents.length > 0) return `artefacts absents (${absents.join(", ")})`;
  if (!existsSync(CHEMIN_DESCRIPTEUR)) {
    return `descripteur applicatif absent (${CHEMIN_DESCRIPTEUR}) : « npm run image:manifest »`;
  }
  const manquantsV86 = artefactsV86Absents(["libv86.mjs", "v86.wasm"]);
  if (manquantsV86.length > 0) {
    return `artefacts v86 absents (${manquantsV86.join(", ")}) : « npm run vm:fetch »`;
  }
  return null;
}

const raison = raisonDIndisponibilite();

const releve = async (page) => JSON.parse(await page.locator("#coquille-rapport").textContent());

async function sansNavigation(page, fonction, argument) {
  try {
    return await page.evaluate(fonction, argument);
  } catch {
    return null;
  }
}

async function ouvrirCoquille(context, erreurs, etiquette) {
  const page = await bornerEtapeNavigateur(`ouvrir un onglet (${etiquette})`, context.newPage());
  page.on("pageerror", (erreur) => erreurs.push(erreur.message));
  await bornerEtapeNavigateur(
    `charger la coquille (${etiquette})`,
    page.goto(`${E2E_ORIGIN_COQUILLE}/index.html?vue=complete`, {
      waitUntil: "load",
      timeout: BUDGET_NAVIGATEUR_MS,
    }),
  );
  await expect(page.locator("html")).toHaveAttribute("data-coquille", "prete", {
    timeout: BUDGET_NAVIGATEUR_MS,
  });
  return page;
}

async function ouvrirEtDemarrer(page) {
  await page.fill("#saisie-phrase", PHRASE);
  await page.click("#ouvrir-par-phrase");
  await expect
    .poll(async () => (await releve(page)).etat, { timeout: BUDGET_DEVERROUILLAGE_MS })
    .toBe("ouvert");
  await page.click("#demarrer-application");
  await expect(page.locator("#cycle-etat")).toHaveText(
    /^cycle:(application-demarree|demarrage-refuse)/,
    { timeout: BUDGET_DEMARRAGE_MS },
  );
  await expect(page.locator("#cycle-etat")).toHaveText("cycle:application-demarree");
  // Attendre que la première page servie (`/`, page 404 Rails par défaut) soit affichée afin de
  // protéger `allerA` de la navigation initiale du cadre applicatif (#513, PR #515).
  await expect(pageServie(page).locator("body")).toContainText("doesn't exist", {
    timeout: BUDGET_PAGE_MS,
  });
  return (await releve(page)).application;
}

async function ecrireUneNote(page, libelle) {
  await allerA(page, "/notes/new", BUDGET_PAGE_MS);
  const servie = pageServie(page);
  await servie.locator("#note_libelle").fill(libelle, { timeout: BUDGET_PAGE_MS });
  await servie.locator('input[type="submit"]').click();
  // L'acquittement : Rails ne redirige vers la page de la note qu'après le COMMIT PostgreSQL.
  await expect(servie.locator("body")).toContainText(libelle, { timeout: BUDGET_PAGE_MS });
  await expect(servie.locator("body")).toContainText("successfully created");
  return { libelle, acquittee: true };
}

async function lireListeDesNotes(page) {
  await allerA(page, "/notes", BUDGET_PAGE_MS);
  const servie = pageServie(page);
  await expect(servie.locator("h1")).toHaveText("Notes", { timeout: BUDGET_PAGE_MS });
  return (await servie.locator("body").textContent()) ?? "";
}

async function verrouiller(page) {
  const origine = await sansNavigation(page, () => performance.timeOrigin);
  await page.click("#verrouiller-le-coffre");
  await expect
    .poll(
      () =>
        sansNavigation(
          page,
          (avant) =>
            performance.timeOrigin !== avant &&
            document.documentElement.dataset.coquille === "prete",
          origine,
        ),
      { timeout: BUDGET_VERROUILLAGE_MS, intervals: [500] },
    )
    .toBe(true);
  expect((await releve(page)).etat, "la coquille rechargée est verrouillée").toBe("verrouille");
}

/** Nom exact du fichier d'instantané du volume applicatif (`application.instantane`). */
const NOM_INSTANTANE_APPLICATION = instantaneSidecarName(NOM_DU_VOLUME_APPLICATIF);

/**
 * Observe `application.instantane` dans l'OPFS : présence, taille, date et génération lue dans
 * l'en-tête en clair (u64 petit-boutiste à l'offset 40, ADR 0024). Cela permet de distinguer
 * l'instantané pris au verrouillage d'un instantané plus récent capturé après 4 s de repos.
 */
async function observerInstantaneApplication(page) {
  return page.evaluate(
    async ({ nomAttendu, tailleEnTete }) => {
      const OFFSET_GENERATION = 40;
      const racine = await navigator.storage.getDirectory();
      let volumes;
      try {
        volumes = await racine.getDirectoryHandle("vault-volumes");
      } catch {
        return {
          nom: nomAttendu,
          present: false,
          octets: 0,
          generationEnTete: null,
          modifieLe: null,
        };
      }
      try {
        const poignee = await volumes.getFileHandle(nomAttendu);
        const fichier = await poignee.getFile();
        let generationEnTete = null;
        if (fichier.size >= tailleEnTete) {
          const entete = await fichier.slice(0, tailleEnTete).arrayBuffer();
          generationEnTete = Number(new DataView(entete).getBigUint64(OFFSET_GENERATION, true));
        }
        return {
          nom: nomAttendu,
          present: true,
          octets: fichier.size,
          generationEnTete,
          modifieLe: fichier.lastModified,
        };
      } catch {
        return {
          nom: nomAttendu,
          present: false,
          octets: 0,
          generationEnTete: null,
          modifieLe: null,
        };
      }
    },
    { nomAttendu: NOM_INSTANTANE_APPLICATION, tailleEnTete: EN_TETE_OCTETS },
  );
}

async function tuerOngletBrutalement(context, page) {
  const cdp = await bornerEtapeNavigateur("ouvrir la session CDP", context.newCDPSession(page));
  const fermeture = new Promise((resoudre) => {
    context.once("close", resoudre);
  });
  void cdp.send("Browser.crash").catch(() => {});
  await bornerEtapeNavigateur("arrêt du processus navigateur après Browser.crash", fermeture);
  return { geste: "Browser.crash", crashConstate: true };
}

async function lancerProfilPersistant(profilDir, testInfo, etiquette) {
  return bornerEtapeNavigateur(
    `lancer le profil persistant (${etiquette})`,
    chromium.launchPersistentContext(profilDir, {
      baseURL: testInfo.project.use?.baseURL,
      headless: testInfo.project.use?.headless ?? true,
      channel: testInfo.project.use?.channel,
    }),
  );
}

function resumeflotBoot(application) {
  return {
    bootMs: application.bootMs ?? null,
    installee: application.installation?.installee ?? null,
    instantaneUtilise: application.instantaneUtilise ?? null,
    instantane: application.instantane ?? null,
  };
}

test("PostgreSQL : écrire après une reprise par l'instantané, puis perdre l'onglet (E4)", async ({
  chronologie,
}, testInfo) => {
  exigerLesPrealables(raison, "postgresql-instantane-puis-ecriture.spec.mjs");
  test.setTimeout(3_600_000);

  const profilDir = testInfo.outputPath("profil-navigateur-e4");
  const erreurs = [];
  const rapport = {
    mesureLe: new Date().toISOString(),
    bootInitial: null,
    noteA: null,
    verrouillage: null,
    reprise1: null,
    noteB: null,
    mortOnglet: null,
    avantReprise2: null,
    reprise2: null,
    apresReprise2: null,
    relectureApresReprise2: null,
    noteC: null,
    erreurs,
  };

  const ecrireLeReleve = () => {
    mkdirSync(DOSSIER_RAPPORTS, { recursive: true });
    writeFileSync(
      join(DOSSIER_RAPPORTS, "postgresql-instantane-puis-ecriture.json"),
      `${JSON.stringify(rapport, null, 2)}\n`,
      "utf8",
    );
  };

  const libelleA = "note A avant verrouillage PostgreSQL (#522)";
  const libelleB = "note B apres reprise par instantane PostgreSQL (#522)";
  const libelleC = "note C apres reouverture a froid PostgreSQL (#522)";

  let context1 = null;
  let context2 = null;
  try {
    // 1. Démarrage initial, note A acquittée, verrouillage qui capture l'instantané.
    context1 = await lancerProfilPersistant(profilDir, testInfo, "session-1");
    const page1 = await ouvrirCoquille(context1, erreurs, "session-1");
    const appInitiale = await ouvrirEtDemarrer(page1);
    rapport.bootInitial = resumeflotBoot(appInitiale);
    chronologie.etape("boot-initial", rapport.bootInitial);
    ecrireLeReleve();

    rapport.noteA = await ecrireUneNote(page1, libelleA);
    chronologie.etape("note-a-acquittee", rapport.noteA);

    const departVerrou = Date.now();
    await verrouiller(page1);
    const instantaneVerrou = await observerInstantaneApplication(page1);
    rapport.verrouillage = {
      verrouillageMs: Date.now() - departVerrou,
      instantaneApplication: instantaneVerrou,
    };
    chronologie.etape("verrouille", {
      verrouillageMs: rapport.verrouillage.verrouillageMs,
      instantanePresent: instantaneVerrou.present,
      instantaneOctets: instantaneVerrou.octets,
    });
    ecrireLeReleve();

    // 2. Première réouverture : doit vraiment partir de l'instantané.
    const appReprise1 = await ouvrirEtDemarrer(page1);
    const constatReprise1 = constaterRepriseParInstantane(appReprise1);
    rapport.reprise1 = {
      ...resumeflotBoot(appReprise1),
      noteAListee: false,
    };
    chronologie.etape("reprise-1", rapport.reprise1);
    ecrireLeReleve();
    expect(constatReprise1.ok, constatReprise1.message ?? "").toBe(true);

    const listeReprise1 = await lireListeDesNotes(page1);
    rapport.reprise1.noteAListee = listeReprise1.includes(libelleA);
    expect(
      rapport.reprise1.noteAListee,
      "la note A est lisible après la reprise par instantané",
    ).toBe(true);

    // 3. Note B acquittée après reprise par l'instantané, puis mort brutale de l'onglet.
    rapport.noteB = await ecrireUneNote(page1, libelleB);
    chronologie.etape("note-b-acquittee", rapport.noteB);
    ecrireLeReleve();

    rapport.mortOnglet = await tuerOngletBrutalement(context1, page1);
    context1 = null;
    chronologie.etape("onglet-tue", rapport.mortOnglet);
    ecrireLeReleve();

    // 4. Deuxième réouverture dans un nouveau processus Chromium sur le même profil persistant.
    context2 = await lancerProfilPersistant(profilDir, testInfo, "session-2");
    const page2 = await ouvrirCoquille(context2, erreurs, "session-2");
    const instantaneAvant2 = await observerInstantaneApplication(page2);
    rapport.avantReprise2 = {
      instantaneApplication: instantaneAvant2,
    };
    chronologie.etape("avant-reprise-2", instantaneAvant2);

    const appReprise2 = await ouvrirEtDemarrer(page2);
    rapport.reprise2 = resumeflotBoot(appReprise2);
    const instantaneApres2 = await observerInstantaneApplication(page2);
    rapport.apresReprise2 = {
      instantaneApplication: instantaneApres2,
    };
    chronologie.etape("reprise-2", {
      ...rapport.reprise2,
      instantanePresentApres: instantaneApres2.present,
      instantaneOctetsApres: instantaneApres2.octets,
    });
    ecrireLeReleve();

    // 5. Relecture de A et B, puis écriture et relecture de C.
    //    En cas d'erreur applicative (notamment sur le témoin rouge qui reprend une mémoire périmée),
    //    le constat est relevé avant le verdict afin de publier ce qu'il est advenu de A, B et C.
    try {
      const listeReprise2 = await lireListeDesNotes(page2);
      rapport.relectureApresReprise2 = {
        noteAListee: listeReprise2.includes(libelleA),
        noteBListee: listeReprise2.includes(libelleB),
        erreur: null,
      };
    } catch (erreur) {
      rapport.relectureApresReprise2 = {
        noteAListee: false,
        noteBListee: false,
        erreur: erreur instanceof Error ? erreur.message : String(erreur),
      };
    }
    chronologie.etape("relecture-apres-reprise-2", rapport.relectureApresReprise2);

    try {
      const noteCEcrite = await ecrireUneNote(page2, libelleC);
      const listeApresC = await lireListeDesNotes(page2);
      rapport.noteC = {
        ...noteCEcrite,
        listee: listeApresC.includes(libelleC),
        erreur: null,
      };
    } catch (erreur) {
      rapport.noteC = {
        libelle: libelleC,
        acquittee: false,
        listee: false,
        erreur: erreur instanceof Error ? erreur.message : String(erreur),
      };
    }
    chronologie.etape("note-c-relue", rapport.noteC);
    ecrireLeReleve();
  } finally {
    if (context2 !== null) {
      await bornerEtapeNavigateur("fermer le profil (session-2)", context2.close()).catch(() => {});
    }
    if (context1 !== null) {
      await bornerEtapeNavigateur("fermer le profil (session-1)", context1.close()).catch(() => {});
    }
  }

  await testInfo.attach("postgresql-instantane-puis-ecriture.json", {
    body: JSON.stringify(rapport, null, 2),
    contentType: "application/json",
  });

  process.stdout.write(
    `\n[postgresql-instantane-puis-ecriture] ${JSON.stringify({
      reprise1: rapport.reprise1,
      reprise2: rapport.reprise2,
      relectureApresReprise2: rapport.relectureApresReprise2,
      noteC: rapport.noteC,
    })}\n`,
  );

  const verdict = evaluerReleveE4(rapport);
  expect(verdict.echecs, "toutes les exigences de l'épreuve E4 sont tenues").toEqual([]);
});
