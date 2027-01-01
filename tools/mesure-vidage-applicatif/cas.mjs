// Les CAS de la mesure #603. Chacun joue d'abord son TÉMOIN — B relit ce que A a déposé, sans vidage —
// puis le même enchaînement avec un vidage. Un cas dont le témoin ne lit rien ne prouve rien.

import {
  LECTURE_DIRECTE,
  ORIGINE_APPLICATION,
  PAGE_DE_LA_COQUILLE,
  VIDER_PAR_ENTETE,
  VIDER_PAR_LES_DEUX,
  VIDER_PAR_SCRIPT,
} from "./banc.mjs";

/** Une ouverture servie prend moins de 500 ms ici : cinq secondes disent « jamais ». */
const DELAI_MS = 5000;

const ETAPE_MS = 5000;

/** Une étape que le moteur laisse sans réponse est un RÉSULTAT : on le note et on continue. */
function borner(promesse, ms = ETAPE_MS) {
  return Promise.race([
    promesse.catch((erreur) => ({ echec: erreur.message.slice(0, 900) })),
    new Promise((rendre) => {
      setTimeout(() => rendre({ echec: `aucune réponse en ${ms} ms` }), ms);
    }),
  ]);
}

/** Recharge la coquille : c'est ce que fait le produit entre deux ouvertures de coffre. */
async function ouvrirLaCoquille(page) {
  await page.goto(PAGE_DE_LA_COQUILLE);
  await page.waitForFunction(() => document.documentElement.dataset.banc === "pret");
}

const absente = Promise.resolve(false);

const courtier = (page) =>
  page.frames().find((cadre) => cadre.url() === `${ORIGINE_APPLICATION}/document-applicatif.html`);

/** Le cadre imbriqué où l'application s'exécute, une fois sa page rendue par le relais. */
async function applicationServie(page) {
  const limite = Date.now() + DELAI_MS;
  while (Date.now() < limite) {
    const cadre = courtier(page)?.childFrames()[0];
    // Sous Firefox, une question posée pendant que le cadre navigue reste parfois sans réponse.
    const prete = await borner(
      cadre?.evaluate(() => globalThis.sonde !== undefined) ?? absente,
      500,
    );
    if (prete === true) return cadre;
    await page.waitForTimeout(25);
  }
  const constat = await courtier(page)
    ?.evaluate(() => document.querySelector("#document-applicatif-rapport")?.textContent)
    .catch(() => null);
  const dansLeCadre = await borner(
    courtier(page)
      ?.childFrames()[0]
      ?.evaluate(() => `${location.pathname} ${document.readyState} ${document.body?.innerText}`) ??
      absente,
    500,
  );
  const resume = constat?.replaceAll(/\s+/g, " ");
  const relayes = await page.evaluate(() => globalThis.banc.relayes.join(" ")).catch(() => "?");
  throw new Error(
    `l'application n'est pas servie : ${JSON.stringify(dansLeCadre).slice(0, 200)}, relayés : ${relayes}, ${resume}`,
  );
}

async function ouvrirLApplication(page) {
  await ouvrirLaCoquille(page);
  const depart = Date.now();
  await page.evaluate(() => globalThis.banc.monter());
  const application = await applicationServie(page);
  return { application, ms: Date.now() - depart };
}

async function deposer(page) {
  const { application } = await ouvrirLApplication(page);
  const depots = await application.evaluate(() => globalThis.sonde.deposer());
  // WebKit écrit `localStorage` en différé : sans ce délai, le témoin le perd parfois.
  await page.waitForTimeout(300);
  return depots;
}

/** Lit tout depuis `/`, puis le cookie de chemin depuis `/a-moi/`, où B a le droit de naviguer. */
async function lireEnEntier(page, application, noter = () => {}) {
  noter("lecture");
  const lectures = await application.evaluate(() => globalThis.sonde.lire());
  noter("navigation vers le chemin de A");
  await application.evaluate(() => {
    delete globalThis.sonde;
    location.assign("/a-moi/");
  });
  noter("constat sur le chemin de A");
  const constat = await page.waitForFunction(
    () => globalThis.banc.relayes.find((chemin) => chemin.startsWith("/constat/")),
    null,
    { timeout: DELAI_MS },
  );
  const cookieDeChemin = (await constat.jsonValue()).slice("/constat/".length);
  return { ...lectures, cookieDeChemin };
}

/** Sans réponse, le relevé dit à quelle étape B s'est arrêtée : ne pas être servie n'est pas lire. */
async function lireDansB(page) {
  const etapes = {};
  const depart = Date.now();
  const noter = (etape) => {
    etapes[etape] = Date.now() - depart;
  };
  const rendu = await borner(ouvrirBEtLire(page, noter), 9000);
  return rendu.echec ? { ...rendu, etapes } : rendu;
}

async function ouvrirBEtLire(page, noter) {
  noter("ouverture");
  const { application, ms } = await ouvrirLApplication(page);
  return { lectures: await lireEnEntier(page, application, noter), ouvertureMs: ms };
}

/**
 * Un document du courtier SANS port, encadré par la coquille : même partition que l'application, sans
 * application. Son chemin est le seul que le Service Worker en place laisse toujours passer, même
 * quand un autre onglet tient un courtier. On y vide et on y relit tant que A vit ailleurs.
 */
async function atelier(page) {
  await ouvrirLaCoquille(page);
  await page.evaluate(() => globalThis.banc.encadrerSansPort());
  const limite = Date.now() + DELAI_MS;
  while (Date.now() < limite) {
    const cadre = courtier(page);
    const pret = await cadre
      ?.evaluate(() => document.documentElement.dataset.documentApplicatif === "annonce")
      .catch(() => false);
    if (pret) return cadre;
    await page.waitForTimeout(25);
  }
  throw new Error("le document du courtier ne se charge pas");
}

const lireDansLAtelier = (page) =>
  borner(
    atelier(page).then((cadre) =>
      cadre.evaluate(async () => {
        await import("/cadre/sonde-directe.mjs");
        return globalThis.sonde.lire();
      }),
    ),
  );

const viderDansLAtelier = (page, voie) =>
  borner(atelier(page).then(() => dansLeCourtier(voie)(page)));

const vider = (page, chemin) => page.evaluate((c) => globalThis.banc.vider(c), chemin);

const VOIES = { entete: VIDER_PAR_ENTETE, script: VIDER_PAR_SCRIPT, deux: VIDER_PAR_LES_DEUX };

/** Cas principal : A dépose, la coquille se recharge, on vide AVANT le courtier, B relit. */
function avantLeCourtier(voie) {
  return async ({ page }) => {
    const depots = await deposer(page);
    const temoin = await lireDansB(page);
    await ouvrirLaCoquille(page);
    const vidage = await vider(page, VOIES[voie]);
    return { depots, temoin, vidage, apres: await lireDansB(page) };
  };
}

/**
 * Le courtier est DÉJÀ monté, l'application pas encore démarrée : c'est l'ordre réel du produit, où
 * le cadre est créé avant le déverrouillage.
 */
function courtierMonte(geste) {
  return async ({ page, journal }) => {
    await deposer(page);
    const temoin = await lireDansB(page);
    await ouvrirLaCoquille(page);
    await page.evaluate(() => globalThis.banc.monter({ dejaDemarree: false }));
    await page.waitForFunction(() => document.querySelector("iframe") !== null);
    await attendreLAttente(page);
    const avant = journal().length;
    const vidage = await borner(geste(page));
    const demandes = journal().slice(avant);
    const servie = async () => {
      await page.evaluate(() => globalThis.banc.demarrer());
      return lireEnEntier(page, await applicationServie(page));
    };
    const apres = await borner(servie());
    return {
      temoin,
      vidage,
      demandes,
      apres: { lectures: apres },
      suivante: await lireDansB(page),
    };
  };
}

/** Attend que le courtier ait lu « pas encore démarrée » : le Service Worker le contrôle alors. */
async function attendreLAttente(page) {
  const limite = Date.now() + DELAI_MS;
  while (Date.now() < limite) {
    const texte = await courtier(page)
      ?.evaluate(() => document.querySelector("#document-applicatif-rapport").textContent)
      .catch(() => "");
    if (texte?.includes("application-non-demarree")) return;
    await page.waitForTimeout(25);
  }
  throw new Error("le courtier n'a pas atteint l'attente");
}

const parNavigation = (page) => vider(page, VIDER_PAR_ENTETE);
const dansLeCourtier = (voie) => (page) =>
  courtier(page).evaluate(async (v) => {
    const module = await import("/cadre/vidage.mjs");
    const gestes = await module.VOIES[v]();
    const inscriptions = await navigator.serviceWorker.getRegistrations();
    return {
      gestes,
      relecture: await module.relire(),
      serviceWorkersRestants: inscriptions.map(({ scope }) => new URL(scope).pathname),
    };
  }, voie);

/** Le navigateur est fermé puis relancé sur le même profil. Le vidage par les deux voies tient-il encore après un redémarrage ? */
async function apresRedemarrage({ page, relancer }) {
  await deposer(page);
  const temoin = await lireDansB(await relancer());
  const neuve = await relancer();
  await ouvrirLaCoquille(neuve);
  const vidage = await vider(neuve, VIDER_PAR_LES_DEUX);
  return { temoin, vidage, apres: await lireDansB(await relancer()) };
}

/** Un onglet ouvert à la main sur l'adresse applicative, hors de la coquille. */
async function ongletDirect({ page, contexte }) {
  const direct = await contexte.newPage();
  const ouvrir = () => direct.goto(`${ORIGINE_APPLICATION}${LECTURE_DIRECTE}`);
  const jouer = (geste) => direct.evaluate((g) => globalThis.sonde[g](), geste);
  await deposer(page);
  await ouvrir();
  const ceQueLOngletLit = await jouer("lire");
  await ouvrirLaCoquille(page);
  const premierVidage = await vider(page, VIDER_PAR_LES_DEUX);
  const apresVidage = await jouer("lire");
  // Avant que l'onglet ne dépose : ce que B lit ici vient de A, ce qu'elle lit ensuite, de l'onglet.
  const ceQueBLitDeA = await lireDansB(page);
  const depotsDansLOnglet = await jouer("deposer");
  const ceQueBLitDeLOnglet = await lireDansB(page);
  await ouvrirLaCoquille(page);
  const vidage = await vider(page, VIDER_PAR_LES_DEUX);
  return {
    ceQueLOngletLit,
    premierVidage,
    apresVidage,
    ceQueBLitDeA,
    depotsDansLOnglet,
    ceQueBLitDeLOnglet,
    vidage,
    resteDansLOnglet: await jouer("lire"),
  };
}

/**
 * A reste vivante dans un second onglet de la coquille pendant le vidage, puis l'onglet se ferme.
 * Deux courtiers ouverts : le produit refuse alors de servir B (`CADRE_COURTIERS_MULTIPLES`). Tant que
 * A vit, on relit donc depuis l'atelier ; B n'est ouverte qu'après la fermeture.
 */
function secondOnglet(voie, { recrire }) {
  return async ({ page, contexte, relancer, releve }) => {
    const second = await contexte.newPage();
    const { application } = await ouvrirLApplication(second);
    await application.evaluate(() => globalThis.sonde.deposer());
    releve.vivante = await application.evaluate(
      (r) => globalThis.sonde.vivre({ recrire: r }),
      recrire,
    );
    releve.temoin = { lectures: await lireDansLAtelier(page) };
    if (voie === "deux") {
      // Une page de vidage dédiée n'est pas atteinte tant qu'un autre onglet tient un courtier : le
      // Service Worker en place refuse ce chemin. Mesuré AVANT tout vidage, qui le désinscrirait.
      await ouvrirLaCoquille(page);
      releve.pageDediee = await vider(page, VIDER_PAR_LES_DEUX);
    }
    releve.pendant = await viderDansLAtelier(page, voie);
    if (releve.pendant.echec) {
      // Le moteur s'est tu. Se remet-il quand A disparaît, ou seulement au redémarrage ?
      await second.close();
      releve.apresFermeture = await viderDansLAtelier(page, voie);
      const neuve = await borner(relancer(), 10000);
      if (neuve.echec) return { ...releve, apresRelance: neuve };
      releve.apresRelance = await viderDansLAtelier(neuve, voie);
      releve.apres = await lireDansB(neuve);
      return releve;
    }
    releve.lecturesPendant = await lireDansLAtelier(page);
    await second.close();
    releve.avantSecondVidage = await lireDansLAtelier(page);
    releve.apresFermeture = await viderDansLAtelier(page, voie);
    releve.apres = await lireDansB(page);
    return releve;
  };
}

/** Même onglet : A réécrit en boucle et dans `pagehide` ; on la retire et on vide aussitôt. */
function retraitImmediat(voie, { tours = 3 } = {}) {
  return async ({ page }) => {
    const essais = [];
    let temoin = null;
    for (let tour = 0; tour <= tours; tour += 1) {
      const { application } = await ouvrirLApplication(page);
      const vivante = await application.evaluate(() =>
        globalThis.sonde.vivre({ recrire: true, aLaFermeture: true }),
      );
      await page.waitForTimeout(150);
      if (tour === 0) {
        temoin = { vivante, ...(await lireDansB(page)) };
        continue;
      }
      const vidage = await page.evaluate((c) => globalThis.banc.retirerPuisVider(c), VOIES[voie]);
      const b = await lireDansB(page);
      essais.push({ vidage, apres: b });
      await ouvrirLaCoquille(page);
      await vider(page, VOIES[voie]);
    }
    return { temoin, essais };
  };
}

/** Suivi du Worker avant puis après le vidage ; allonger le premier pour chercher sa fin de vie. */
const SUIVI_AVANT_MS = Number(process.env.MESURE_603_SUIVI_AVANT_MS ?? 5000);
const SUIVI_APRES_MS = 30000;

/**
 * Un Worker partagé à durée prolongée (`extendedLifetime`) survit-il à A, et combien de temps ? On ne
 * s'y connecte pas — ce serait le prolonger : on efface ce qu'il écrit et on regarde si cela revient.
 */
async function workerProlonge({ page }) {
  const { application } = await ouvrirLApplication(page);
  const vivante = await application.evaluate(() => globalThis.sonde.vivre({ recrire: true }));
  let cadre = await atelier(page);
  const suivre = async (dureeMs) => {
    const depart = Date.now();
    let derniereReecritureMs = null;
    while (Date.now() - depart < dureeMs) {
      const revenu = await cadre.evaluate(async () => {
        for (const nom of await caches.keys()) await caches.delete(nom);
        await new Promise((suite) => setTimeout(suite, 250));
        return (await caches.keys()).length > 0;
      });
      if (revenu) derniereReecritureMs = Date.now() - depart;
      else if (Date.now() - depart - (derniereReecritureMs ?? 0) > 3000) break;
    }
    return derniereReecritureMs;
  };
  const avantVidageMs = await suivre(SUIVI_AVANT_MS);
  cadre = await atelier(page);
  const vidage = await dansLeCourtier("deux")(page);
  // Le vidage dit « vide » : le Worker de A est-il mort, ou seulement muet un instant ?
  return { vivante, avantVidageMs, vidage, apresVidageMs: await suivre(SUIVI_APRES_MS) };
}
workerProlonge.borneMs = SUIVI_AVANT_MS + SUIVI_APRES_MS + 15000;

/**
 * Le même A, sous un Service Worker du cadre qui refuse de servir le script d'un Worker partagé
 * (variante du banc, pas le produit) : reste-t-il encore un contexte de A qui survive au retrait ?
 */
async function workerPartageRefuse({ page }) {
  const { application } = await ouvrirLApplication(page);
  await application.evaluate(() => globalThis.sonde.deposer());
  const vivante = await application.evaluate(() =>
    globalThis.sonde.vivre({ recrire: true, aLaFermeture: true }),
  );
  const temoin = await lireDansB(page);
  const { application: encore } = await ouvrirLApplication(page);
  await encore.evaluate(() => globalThis.sonde.vivre({ recrire: true, aLaFermeture: true }));
  const vidage = await page.evaluate(
    (c) => globalThis.banc.retirerPuisVider(c),
    VIDER_PAR_LES_DEUX,
  );
  await page.waitForTimeout(1500);
  return { vivante, temoin, vidage, apres: await lireDansB(page) };
}
workerPartageRefuse.banc = { refuserLesWorkersPartages: true };

/** La voie proposée, rejouée : un seul passage vert ne vaut pas une mesure. */
async function deuxRepete({ page }) {
  const essais = [];
  for (let tour = 0; tour < 5; tour += 1) {
    await deposer(page);
    const temoin = await lireDansB(page);
    await ouvrirLaCoquille(page);
    const vidage = await vider(page, VIDER_PAR_LES_DEUX);
    essais.push({ temoin, vidage, apres: await lireDansB(page) });
  }
  return { essais };
}

deuxRepete.borneMs = 45000;

/** Le contrôle du précédent : la même ouverture de B, répétée sans aucun vidage. */
async function temoinRepete({ page }) {
  await deposer(page);
  const essais = [];
  for (let tour = 0; tour < 10; tour += 1) essais.push({ apres: await lireDansB(page) });
  return { essais };
}

temoinRepete.borneMs = 45000;

export const CAS = {
  // Le plus long d'abord : il attend, il ne calcule pas.
  "worker-prolonge": workerProlonge,
  "entete-avant-le-courtier": avantLeCourtier("entete"),
  "script-avant-le-courtier": avantLeCourtier("script"),
  "deux-avant-le-courtier": avantLeCourtier("deux"),
  "deux-repete": deuxRepete,
  "temoin-repete": temoinRepete,
  "navigation-courtier-monte": courtierMonte(parNavigation),
  "entete-dans-le-courtier": courtierMonte(dansLeCourtier("entete")),
  "script-dans-le-courtier": courtierMonte(dansLeCourtier("script")),
  redemarrage: apresRedemarrage,
  "onglet-direct": ongletDirect,
  "second-onglet-entete": secondOnglet("entete", { recrire: false }),
  "second-onglet-script": secondOnglet("script", { recrire: false }),
  "second-onglet-deux": secondOnglet("deux", { recrire: false }),
  "recrit-entete": secondOnglet("entete", { recrire: true }),
  "recrit-script": secondOnglet("script", { recrire: true }),
  "recrit-deux": secondOnglet("deux", { recrire: true }),
  "retrait-entete": retraitImmediat("entete"),
  "retrait-script": retraitImmediat("script"),
  "retrait-deux": retraitImmediat("deux"),
  "worker-partage-refuse": workerPartageRefuse,
};
