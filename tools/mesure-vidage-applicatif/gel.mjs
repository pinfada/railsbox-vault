// Le blocage de Firefox (#603) : A réécrit dans un second onglet pendant que la coquille vide.
//
// Qui se fige, la borne posée par la coquille se déclenche-t-elle, et un nouvel essai aboutit-il ? Les
// réponses viennent du POULS des pages (`pages/pouls.mjs`), jamais de Playwright : lui aussi se tait.

import { readFile, readdir } from "node:fs/promises";

import { ORIGINE_APPLICATION, PAGE_DE_LA_COQUILLE, PAGE_TEMOIN } from "./banc.mjs";

const BORNE_DE_LA_COQUILLE_MS = 5000;
const OBSERVATION_MS = 8000;

const attendre = (ms) => new Promise((suite) => setTimeout(suite, ms));

const borner = (promesse, ms) =>
  Promise.race([
    promesse.then(
      () => "fait",
      (erreur) => `refus : ${erreur.message.split("\n")[0].slice(0, 120)}`,
    ),
    attendre(ms).then(() => `aucune réponse en ${ms} ms`),
  ]);

/** Le dernier état que cette page a envoyé, ou `undefined`. */
const dernier = (pouls, qui) => pouls.findLast((battement) => battement.qui === qui);

async function jusqua(condition, ms) {
  const limite = Date.now() + ms;
  while (Date.now() < limite) {
    if (condition()) return true;
    await attendre(50);
  }
  return false;
}

/** Le pouls d'une page depuis `t0` : combien de battements, et le plus long silence. */
function silence(pouls, qui, t0, t1) {
  const heures = pouls.filter((b) => b.qui === qui && b.recuA >= t0 && b.recuA <= t1);
  const bornes = [t0, ...heures.map(({ recuA }) => recuA), t1];
  const ecarts = bornes.slice(1).map((heure, rang) => heure - bornes[rang]);
  return { battements: heures.length, plusLongSilenceMs: Math.max(...ecarts) };
}

/** Les processus de ce Firefox, par nom : « Isolated Web Co » quand chaque site a le sien. */
async function processusDuProfil(profil) {
  const tous = [];
  for (const pid of (await readdir("/proc")).filter((nom) => /^\d+$/u.test(nom))) {
    const lu = (nom) => readFile(`/proc/${pid}/${nom}`, "utf8").catch(() => "");
    const [, nom, parent] = (await lu("stat")).match(/^\d+ \((.*)\) \S (\d+)/u) ?? [];
    tous.push({ pid, nom, parent, racine: (await lu("cmdline")).includes(profil) });
  }
  const garder = new Set(tous.filter(({ racine }) => racine).map(({ pid }) => pid));
  for (let taille = -1; taille !== garder.size;) {
    taille = garder.size;
    for (const { pid, parent } of tous) if (garder.has(parent)) garder.add(pid);
  }
  const comptes = {};
  for (const { pid, nom } of tous) if (garder.has(pid)) comptes[nom] = (comptes[nom] ?? 0) + 1;
  return comptes;
}

/** Arme une page de vidage puis vide : rend l'étape atteinte et ce que la coquille en a fait. */
async function essayer({ pouls, ordonner }, qui, voie) {
  const armements = dernier(pouls, qui)?.armements ?? 0;
  ordonner(qui, { geste: "armer", origine: ORIGINE_APPLICATION });
  const pret = () => {
    const etat = dernier(pouls, qui);
    return etat?.armements === armements + 1 && etat.etapes.arme;
  };
  if (!(await jusqua(pret, 4000))) return { abouti: false, etape: "page de vidage non chargée" };
  const avant = dernier(pouls, qui).videA;
  ordonner(qui, { geste: "vider", voie, delaiMs: BORNE_DE_LA_COQUILLE_MS });
  await jusqua(() => dernier(pouls, qui).etapes.relu, BORNE_DE_LA_COQUILLE_MS + 1500);
  const { etapes, videA } = dernier(pouls, qui);
  if (videA === avant) return { abouti: false, etape: "ordre jamais reçu" };
  return {
    abouti: etapes.relu?.relecture.vide === true,
    etape: Object.keys(etapes).at(-1),
    ms: etapes.relu ? etapes.relu.ms - videA : null,
    relecture: etapes.relu?.relecture.dernier,
  };
}

function gel({ voie = "deux", vivre, prefs, armerAvant = true }) {
  const jouer = async ({ page, contexte, banc, profil }) => {
    const { pouls, ordonner } = banc;
    const ouvrirA = async (onglet, options) => {
      await onglet.goto(`${PAGE_DE_LA_COQUILLE}?qui=ecrivain`);
      await onglet.waitForFunction(() => document.documentElement.dataset.banc === "pret");
      await onglet.evaluate((o) => globalThis.banc.monter({ vivre: o }), options);
      if (!(await jusqua(() => dernier(pouls, "ecrivain")?.etapes["a-vivante"], 8000)))
        throw new Error("A n'a pas démarré");
    };
    contexte.setDefaultNavigationTimeout(8000);
    const premier = await contexte.newPage();
    // Une première ouverture inscrit le Service Worker du cadre, comme dans un coffre déjà utilisé.
    await ouvrirA(premier, { recrire: false, avecWorker: false });
    await premier.close();
    const second = await contexte.newPage();
    const tiers = await contexte.newPage();
    await tiers.goto(`${PAGE_TEMOIN}?qui=tiers`);
    await page.goto(`${PAGE_TEMOIN}?qui=coquille`);

    const armer = async () => {
      ordonner("coquille", { geste: "armer", origine: ORIGINE_APPLICATION });
      return jusqua(() => dernier(pouls, "coquille")?.etapes.arme, 4000);
    };
    let atteinte = armerAvant ? await armer() : null;
    pouls.length = 0;
    await ouvrirA(second, vivre);
    if (!armerAvant) atteinte = await armer();
    let vuParLeCadre = null;
    if (atteinte) {
      ordonner("coquille", { geste: "inventorier" });
      await jusqua(() => dernier(pouls, "coquille")?.etapes.inventaire, 3000);
      vuParLeCadre = dernier(pouls, "coquille")?.etapes.inventaire?.vu ?? "aucune réponse";
    }

    const t0 = Date.now();
    ordonner("coquille", { geste: "vider", voie, delaiMs: BORNE_DE_LA_COQUILLE_MS });
    await attendre(OBSERVATION_MS);
    const t1 = Date.now();
    const coquille = dernier(pouls, "coquille");
    const depuis = (nom) => pouls.filter((b) => b.qui === nom && b.recuA >= t0);
    const battementsDuCadre = depuis("coquille").filter((b) => b.refusA === undefined);
    const releve = {
      processus: await processusDuProfil(profil),
      atteinte,
      vuParLeCadre,
      abouti: coquille?.etapes.relu?.relecture.vide ?? null,
      etapes: Object.keys(coquille?.etapes ?? {}),
      entete: coquille?.etapes["gestes-finis"]?.gestes.entete ?? null,
      pouls: {
        coquille: silence(pouls, "coquille", t0, t1),
        ecrivain: silence(pouls, "ecrivain", t0, t1),
        tiers: silence(pouls, "tiers", t0, t1),
      },
      battementsDuCadre: battementsDuCadre.length
        ? battementsDuCadre.at(-1).cadre - battementsDuCadre[0].cadre
        : null,
      battementsDeA: (depuis("ecrivain").at(-1)?.cadre ?? 0) - (depuis("ecrivain")[0]?.cadre ?? 0),
      imagesDeLaCoquille:
        (depuis("coquille").at(-1)?.images ?? 0) - (depuis("coquille")[0]?.images ?? 0),
      borneDeclencheeApresMs: coquille?.refusA ? coquille.refusA - coquille.videA : null,
    };
    if (coquille?.refusA) {
      releve.clicSurLeRefus = await borner(page.click("button", { timeout: 2000 }), 2500);
      await attendre(500);
      releve.clicRecu = dernier(pouls, "coquille").clicRecuA !== undefined;
    }

    // L'autre onglet se ferme. Un nouvel essai aboutit-il, et où ?
    releve.fermeture = await borner(second.close(), 3000);
    const ferme = Date.now();
    await attendre(1000);
    releve.ecrivainEncoreVivant = pouls.some((b) => b.qui === "ecrivain" && b.recuA > ferme + 500);
    releve.memePage = await essayer(banc, "coquille", voie);
    if (!releve.memePage.abouti) {
      ordonner("coquille", { geste: "recharger" });
      await jusqua(() => dernier(pouls, "coquille").armements === 0, 4000);
      releve.pageRechargee = await essayer(banc, "coquille", voie);
      if (!releve.pageRechargee.abouti) {
        releve.ongletNeufOuvert = await borner(
          contexte.newPage().then((neuf) => neuf.goto(`${PAGE_TEMOIN}?qui=neuf`)),
          4000,
        );
        releve.ongletNeuf = await essayer(banc, "neuf", voie);
        if (!releve.ongletNeuf.abouti) {
          // Le blocage se lève-t-il tout seul ? Puis : le navigateur se ferme-t-il encore ?
          await attendre(15000);
          releve.plusTard = await essayer(banc, "neuf", voie);
        }
      }
    }
    releve.tiersVivantALaFin = dernier(pouls, "tiers").recuA > Date.now() - 1000;
    releve.fermetureDuNavigateur = await borner(contexte.close(), 10000);
    return releve;
  };
  jouer.borneMs = 90000;
  jouer.prefs = prefs;
  return jouer;
}

/** Firefox livré isole chaque site dans son processus ; Playwright met cette préférence à 0. */
const ISOLE = { "fission.webContentIsolationStrategy": 1 };
const TOUT = { recrire: true };

const ECRITURES = ["localStorage", "indexedDB", "cacheStorage", "opfsFichier", "cookieIntersite"];
const ecrit = (ecritures) =>
  gel({ vivre: { recrire: true, ecritures, avecWorker: false }, prefs: ISOLE });

export const CAS_DU_GEL = {
  "gel-livre": gel({ vivre: TOUT, prefs: ISOLE }),
  "gel-playwright": gel({ vivre: TOUT }),
  "gel-apres-l-ouverture": gel({ vivre: TOUT, prefs: ISOLE, armerAvant: false }),
  "gel-sans-reecriture": gel({ vivre: { recrire: false }, prefs: ISOLE }),
  "gel-script-seul": gel({ vivre: TOUT, prefs: ISOLE, voie: "script" }),
  ...Object.fromEntries(ECRITURES.map((nom) => [`gel-par-${nom}`, ecrit([nom])])),
  ...Object.fromEntries(
    ECRITURES.slice(1).map((nom) => [`gel-paire-${nom}`, ecrit(["localStorage", nom])]),
  ),
  "gel-sans-localStorage": ecrit(ECRITURES.slice(1)),
  "gel-par-worker": gel({ vivre: { recrire: true, ecritures: [] }, prefs: ISOLE }),
};
