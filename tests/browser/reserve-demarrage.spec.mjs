// La RÉSERVE au DÉMARRAGE (#299, ADR 0048 §§ 2 à 4 et 7) sur l'arbre PUBLIÉ, sous les en-têtes de
// production, trois moteurs : première visite, garde fermée, origine hostile, fermeture et réouverture du
// navigateur sans origine. Critères 1, 2, 6 et 13 (a, b : sans le boot Rails — il est dans `tests/e2e/`).

import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { expect, test } from "@playwright/test";

import { demarrer } from "../../tools/publier-servir.mjs";
import {
  MAUVAIS,
  Origine,
  RACINE,
  portDe,
  attendreLaCoquille,
  estWebkit,
  fabriquerGeneration,
  jusqua,
  lireLeReleve,
  ouvrirUnNavigateur,
  visiter,
} from "./support-reserve.mjs";

let origine;
let navigateur;
test.beforeEach(async ({ browserName }) => {
  origine = new Origine({ port: portDe(browserName) });
  origine.publier(fabriquerGeneration({ sequence: 1 }));
  await origine.demarrer();
});
test.afterEach(async () => {
  await navigateur?.fermer();
  navigateur = null;
  await origine.arreter();
});

test("PREMIÈRE VISITE : « préparation hors connexion », une installation, un rechargement, puis la coquille démarre sous le portail", async ({
  browserName,
}) => {
  navigateur = await ouvrirUnNavigateur(browserName);
  const page = await navigateur.page();
  const releve = await visiter(page, origine);
  expect(releve.rapport.reserve.refus).toBeNull();
  expect(releve.rapport.reserve.sequence).toBe(1);
  expect(releve.rapport.reserve.fraicheur).toBe("version-verifiee");
  expect(releve.bandeau).toBe("version-verifiee");
  expect(releve.workers).toBeGreaterThanOrEqual(1);
  // La page est contrôlée par le SW de la coquille, à la racine.
  const controle = await page.evaluate(() => ({
    controleur: navigator.serviceWorker.controller?.scriptURL,
    portee: null,
  }));
  expect(controle.controleur).toBe(`${origine.origine}/sw-coquille.mjs`);
  expect(page.erreurs).toEqual([]);
});

test("PAGES : la réserve s'installe quand /index.html redirige vers l'accueil", async ({
  browserName,
}) => {
  origine.regler("/index.html", { redirection: "/" });
  navigateur = await ouvrirUnNavigateur(browserName);
  const page = await navigateur.page();
  const releve = await visiter(page, origine, "/");
  expect(releve.rapport.reserve.refus).toBeNull();
  expect(releve.rapport.reserve.fraicheur).toBe("version-verifiee");
  expect(origine.requetes((requete) => requete.chemin === "/index.html")).toEqual([]);
});

test("PUBLICATION : le courtier reçoit le port sur l’origine applicative déclarée", async ({
  browserName,
}) => {
  test.skip(estWebkit(browserName), "Le WebKit de banc ne monte pas le cadre sans OPFS.");
  const artefacts = join(RACINE, "artifacts");
  mkdirSync(artefacts, { recursive: true });
  const sortie = mkdtempSync(join(artefacts, "publication-origines-"));
  const hoteCoquille = "127.0.0.1";
  const hoteApplication = "localhost";
  const portCoquille = portDe(browserName, 14);
  const portApplication = portCoquille + 7;
  const origineCoquille = `http://${hoteCoquille}:${portCoquille}`;
  const origineApplication = `http://${hoteApplication}:${portApplication}`;
  const serveurs = [];
  try {
    execFileSync(
      process.execPath,
      [
        "tools/publier.mjs",
        "--sortie",
        sortie,
        "--tolerer-incomplet",
        "--origine-coquille",
        origineCoquille,
        "--origine-application",
        origineApplication,
      ],
      { cwd: RACINE },
    );
    for (const [arbre, host, port] of [
      ["coquille", hoteCoquille, portCoquille],
      ["application", hoteApplication, portApplication],
    ]) {
      serveurs.push(await demarrer({ arbre: join(sortie, arbre), host, port, retires: [] }));
    }
    navigateur = await ouvrirUnNavigateur(browserName);
    const page = await navigateur.page();
    const releve = await visiter(page, { origine: origineCoquille }, "/?vue=complete");
    expect(releve.rapport.origineApplicative).toBe(origineApplication);
    const cadre = page.locator("#document-applicatif");
    await expect(cadre).toHaveAttribute("src", `${origineApplication}/document-applicatif.html`);
    await expect(cadre.contentFrame().locator("html")).toHaveAttribute(
      "data-document-applicatif",
      "servi",
    );
    await expect.poll(async () => (await lireLeReleve(page)).rapport.portOctroye).toBe(true);
  } finally {
    await navigateur?.fermer();
    navigateur = null;
    await Promise.all(serveurs.map((serveur) => serveur.arreter()));
    rmSync(sortie, { recursive: true, force: true });
  }
});

test("PUBLICATION : un arrêt pendant une lecture tardive du serveur applicatif ne provoque aucun ENOENT (#529)", async ({
  browserName,
}) => {
  test.skip(estWebkit(browserName), "Le WebKit de banc ne monte pas le cadre sans OPFS.");
  const artefacts = join(RACINE, "artifacts");
  mkdirSync(artefacts, { recursive: true });
  const sortie = mkdtempSync(join(artefacts, "publication-origines-"));
  const hoteCoquille = "127.0.0.1";
  const hoteApplication = "localhost";
  const portCoquille = portDe(browserName, 14);
  const portApplication = portCoquille + 7;
  const origineCoquille = `http://${hoteCoquille}:${portCoquille}`;
  const origineApplication = `http://${hoteApplication}:${portApplication}`;
  const serveurs = [];
  let lecturesOrigines = 0;
  let signalerDeuxiemeLecture;
  const deuxiemeLectureEnVol = new Promise((resoudre) => {
    signalerDeuxiemeLecture = resoudre;
  });
  let relacherBarriere;
  const barriere = new Promise((resoudre) => {
    relacherBarriere = resoudre;
  });
  try {
    execFileSync(
      process.execPath,
      [
        "tools/publier.mjs",
        "--sortie",
        sortie,
        "--tolerer-incomplet",
        "--origine-coquille",
        origineCoquille,
        "--origine-application",
        origineApplication,
      ],
      { cwd: RACINE },
    );
    serveurs.push(
      await demarrer({
        arbre: join(sortie, "coquille"),
        host: hoteCoquille,
        port: portCoquille,
        retires: [],
      }),
    );
    serveurs.push(
      await demarrer({
        arbre: join(sortie, "application"),
        host: hoteApplication,
        port: portApplication,
        retires: [],
        avantLecture: async (chemin) => {
          if (chemin !== "/src/coquille/origines-de-la-coquille.mjs") return;
          lecturesOrigines += 1;
          if (lecturesOrigines === 2) {
            signalerDeuxiemeLecture();
            await barriere;
          }
        },
      }),
    );
    navigateur = await ouvrirUnNavigateur(browserName);
    const page = await navigateur.page();
    await visiter(page, { origine: origineCoquille }, "/?vue=complete");
    await expect.poll(async () => (await lireLeReleve(page)).rapport.portOctroye).toBe(true);
    await deuxiemeLectureEnVol;
    await Promise.all(serveurs.map((serveur) => serveur.arreter()));
    rmSync(sortie, { recursive: true, force: true });
    relacherBarriere();
  } finally {
    relacherBarriere();
    await navigateur?.fermer();
    navigateur = null;
    await Promise.all(serveurs.map((serveur) => serveur.arreter()));
    rmSync(sortie, { recursive: true, force: true });
  }
});

test("PUBLICATION : une barrière jamais relâchée ne bloque pas l'arrêt du serveur (#529)", async ({
  browserName,
}) => {
  test.skip(estWebkit(browserName), "Le WebKit de banc ne monte pas le cadre sans OPFS.");
  const artefacts = join(RACINE, "artifacts");
  mkdirSync(artefacts, { recursive: true });
  const sortie = mkdtempSync(join(artefacts, "publication-origines-"));
  const hoteApplication = "127.0.0.1";
  const portApplication = portDe(browserName, 14) + 7;
  const origineCoquille = `http://localhost:${portDe(browserName, 14)}`;
  const origineApplication = `http://${hoteApplication}:${portApplication}`;
  const cheminCible = "/src/coquille/origines-de-la-coquille.mjs";
  let signalerLecture;
  const lectureEnVol = new Promise((resoudre) => {
    signalerLecture = resoudre;
  });
  let serveur = null;
  try {
    execFileSync(
      process.execPath,
      [
        "tools/publier.mjs",
        "--sortie",
        sortie,
        "--tolerer-incomplet",
        "--origine-coquille",
        origineCoquille,
        "--origine-application",
        origineApplication,
      ],
      { cwd: RACINE },
    );
    serveur = await demarrer({
      arbre: join(sortie, "application"),
      host: hoteApplication,
      port: portApplication,
      retires: [],
      avantLecture: (chemin) => {
        if (chemin !== cheminCible) return;
        signalerLecture();
        return new Promise(() => {});
      },
    });
    const requete = fetch(`${origineApplication}${cheminCible}`).catch(() => {});
    await lectureEnVol;
    await serveur.arreter();
    serveur = null;
    rmSync(sortie, { recursive: true, force: true });
    await requete;
  } finally {
    await serveur?.arreter();
    rmSync(sortie, { recursive: true, force: true });
  }
});

test("PUBLICATION : un fichier supprimé avant ouverture fait échouer le processus, y compris pendant l'arrêt (#529)", async ({
  browserName,
}) => {
  test.skip(estWebkit(browserName), "Le WebKit de banc ne monte pas le cadre sans OPFS.");
  const artefacts = join(RACINE, "artifacts");
  mkdirSync(artefacts, { recursive: true });
  const hoteApplication = "127.0.0.1";
  const portApplication = portDe(browserName, 14) + 7;
  const origineCoquille = `http://localhost:${portDe(browserName, 14)}`;
  const origineApplication = `http://${hoteApplication}:${portApplication}`;
  const cheminCible = "/src/coquille/origines-de-la-coquille.mjs";
  const script = `
    import { rmSync } from "node:fs";
    import { join } from "node:path";
    import { demarrer } from "./tools/publier-servir.mjs";
    const sortie = process.env.SORTIE_EPREUVE;
    const arreterPendantOuverture = process.env.ARRET_PENDANT_OUVERTURE === "1";
    const fichier = join(sortie, "application", "src", "coquille", "origines-de-la-coquille.mjs");
    let serveur;
    serveur = await demarrer({
      arbre: join(sortie, "application"),
      host: "${hoteApplication}",
      port: ${portApplication},
      retires: [],
      avantLecture: (chemin) => {
        if (chemin !== "${cheminCible}") return;
        rmSync(fichier, { force: true });
        if (arreterPendantOuverture) setImmediate(() => serveur.arreter().catch(() => {}));
      },
    });
    await fetch("${origineApplication}${cheminCible}").catch(() => {});
    await serveur.arreter().catch(() => {});
  `;
  for (const arretPendantOuverture of ["0", "1"]) {
    const sortie = mkdtempSync(join(artefacts, "publication-origines-"));
    try {
      execFileSync(
        process.execPath,
        [
          "tools/publier.mjs",
          "--sortie",
          sortie,
          "--tolerer-incomplet",
          "--origine-coquille",
          origineCoquille,
          "--origine-application",
          origineApplication,
        ],
        { cwd: RACINE },
      );
      const resultat = spawnSync(process.execPath, ["--input-type=module", "-e", script], {
        cwd: RACINE,
        encoding: "utf8",
        env: {
          ...process.env,
          SORTIE_EPREUVE: sortie,
          ARRET_PENDANT_OUVERTURE: arretPendantOuverture,
        },
        timeout: 15_000,
      });
      expect(resultat.status, `arretPendantOuverture=${arretPendantOuverture}`).not.toBe(0);
      expect(resultat.stderr, `arretPendantOuverture=${arretPendantOuverture}`).toMatch(
        /ENOENT.*origines-de-la-coquille\.mjs/,
      );
    } finally {
      rmSync(sortie, { recursive: true, force: true });
    }
  }
});

test("GARDE FERMÉE : sous contrôle, tout ce qui n'est pas listé est refusé par le SW et n'atteint JAMAIS l'origine (critère 6)", async ({
  browserName,
}) => {
  // Un fichier que l'origine SERT mais que la liste n'épingle pas : le SW ne doit pas le laisser passer.
  origine.regler("/pas-epingle.mjs", { corps: "export const PIRE = 1;\n" });
  origine.regler("/MAIN.mjs", { corps: "export const PIRE = 2;\n" });
  origine.regler("//main.mjs", { corps: "export const PIRE = 3;\n" });
  navigateur = await ouvrirUnNavigateur(browserName);
  const page = await navigateur.page();
  await visiter(page, origine);
  origine.vider();
  const resultats = await page.evaluate(async () => {
    const sortie = {};
    const refus = async (nom, essai) => {
      try {
        const reponse = await essai();
        sortie[nom] =
          reponse instanceof Response
            ? [reponse.status, reponse.headers.get("X-Vault-Refus")]
            : "ok";
      } catch (erreur) {
        sortie[nom] = "echec:" + erreur.name;
      }
    };
    await refus("fetch", () => fetch("/pas-epingle.mjs"));
    await refus("fetch-requete", () => fetch("/MAIN.mjs"));
    await refus("fetch-double-barre", () => fetch(location.origin + "//main.mjs"));
    await refus("fetch-post", () => fetch("/main.mjs", { method: "POST", body: "x" }));
    await refus("import", () => import("/pas-epingle.mjs"));
    await refus("worker", () => {
      const travailleur = new Worker("/pas-epingle.mjs", { type: "module" });
      return new Promise((resoudre, rejeter) => {
        travailleur.onerror = () => rejeter(new Error("worker-refuse"));
        travailleur.onmessage = () => resoudre("charge");
        setTimeout(() => rejeter(new Error("worker-sans-reponse")), 3000);
      });
    });
    await refus(
      "script",
      () =>
        new Promise((resoudre, rejeter) => {
          const balise = document.createElement("script");
          balise.src = "/pas-epingle.mjs";
          balise.onload = () => resoudre("charge");
          balise.onerror = () => rejeter(new Error("script-refuse"));
          document.head.append(balise);
        }),
    );
    await refus("hors-origine", () =>
      fetch("http://localhost:4194/document-applicatif.html", { mode: "no-cors" }),
    );
    await refus("artefacts-importes", () => import("/artifacts/application.json"));
    return sortie;
  });
  for (const nom of ["fetch", "fetch-requete", "fetch-double-barre"]) {
    expect(resultats[nom][0], nom).toBe(503);
    expect(resultats[nom][1], nom).toBeTruthy();
  }
  for (const nom of ["fetch-post", "import", "worker", "script", "artefacts-importes"]) {
    expect(String(resultats[nom]), nom).toMatch(/echec|^503|refuse|,/);
  }
  expect(String(resultats.import)).toMatch(/^echec/);
  expect(String(resultats.worker)).not.toBe("ok");
  expect(
    origine.requetes(
      (r) =>
        r.chemin === "/pas-epingle.mjs" || r.chemin === "/MAIN.mjs" || r.chemin === "//main.mjs",
    ),
    "l'origine n'a reçu aucune de ces requêtes",
  ).toEqual([]);
  expect(origine.requetes((r) => r.chemin === "/main.mjs" && r.methode === "POST")).toEqual([]);
});

test("TOUT ce que la coquille charge hors `/artifacts/` est SERVI PAR LE SW (`fromServiceWorker`), pas par l'origine", async ({
  browserName,
}) => {
  navigateur = await ouvrirUnNavigateur(browserName);
  const page = await navigateur.page();
  await visiter(page, origine);
  const horsSW = [];
  page.on("response", (reponse) => {
    const chemin = new URL(reponse.url()).pathname;
    if (
      new URL(reponse.url()).origin === origine.origine &&
      !chemin.startsWith("/artifacts/") &&
      chemin !== "/sw-coquille.mjs" &&
      !reponse.fromServiceWorker()
    )
      horsSW.push(chemin);
  });
  origine.vider();
  await page.reload({ waitUntil: "load" });
  await attendreLaCoquille(page);
  expect(horsSW).toEqual([]);
  expect(
    origine.requetes((r) => !r.chemin.startsWith("/artifacts/") && r.chemin !== "/sw-coquille.mjs"),
    "le seul fichier que l'origine voit est le script du SW",
  ).toEqual([]);
});

test("ORIGINE HOSTILE : après l'installation, l'origine répond « MAUVAIS » à tout — un client contrôlé n'exécute JAMAIS ses octets (critère 2)", async ({
  browserName,
}) => {
  navigateur = await ouvrirUnNavigateur(browserName);
  const page = await navigateur.page();
  await visiter(page, origine);
  origine.hostile = true;
  origine.vider();
  const page2 = await navigateur.page();
  const releve = await visiter(page2, origine);
  expect(releve.rapport.reserve.refus).toBeNull();
  expect(releve.coquille).not.toBe("reserve-refusee");
  const html = await page2.content();
  expect(html).not.toContain(MAUVAIS.trim());
  const exemples = await page2.evaluate(
    async () =>
      (await import("/src/coquille/refus-de-coquille.mjs")).CODES_REFUS_COQUILLE.reserveAbsente,
  );
  expect(exemples).toBe("VAULT_COQUILLE_RESERVE_ABSENTE");
  expect(
    origine.requetes((r) => r.chemin.endsWith(".mjs") && r.chemin !== "/sw-coquille.mjs"),
    "aucune requête de code à l'origine",
  ).toEqual([]);
});

test("FERMETURE ET RÉOUVERTURE du navigateur, ORIGINE ARRÊTÉE : la page, le code et le Worker sont servis par la réserve (critères 1 et 13b, sans boot)", async ({
  browserName,
}) => {
  const profil = mkdtempSync(join(tmpdir(), "reserve-profil-"));
  try {
    navigateur = await ouvrirUnNavigateur(browserName, { profil });
    const page = await navigateur.page();
    const premier = await visiter(page, origine);
    expect(premier.rapport.reserve.refus).toBeNull();
    await navigateur.fermer();
    await origine.arreter();
    navigateur = await ouvrirUnNavigateur(browserName, { profil });
    const page2 = navigateur.contexte.pages()[0] ?? (await navigateur.page());
    const releve = await visiter(page2, origine);
    expect(
      releve.rapport.reserve.refus,
      "l'origine est arrêtée : la coquille s'ouvre depuis la réserve",
    ).toBeNull();
    expect(releve.coquille).not.toBe("reserve-refusee");
    expect(releve.workers).toBeGreaterThanOrEqual(1);
    expect(releve.rapport.reserve.fraicheur).toBe("version-courante-non-verifiable");
    expect(
      await jusqua(
        async () => (await lireLeReleve(page2)).bandeau === "version-courante-non-verifiable",
      ),
    ).toBe(true);
  } finally {
    await navigateur?.fermer();
    navigateur = null;
    rmSync(profil, { recursive: true, force: true });
  }
});
