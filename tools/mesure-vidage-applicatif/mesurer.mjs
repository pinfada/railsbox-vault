#!/usr/bin/env node
// Mesure #603 : vider le stockage de l'adresse applicative avant d'ouvrir une autre application.
//
//   node tools/mesure-vidage-applicatif/mesurer.mjs [--moteurs=chromium,firefox,webkit]
//        [--cas=<préfixe>] [--repeter=<n>] [--sortie=<fichier.json>]
//
// `--repeter` rejoue chaque cas choisi sur autant de profils neufs : pour un défaut intermittent.
// Les moteurs tournent en parallèle, chacun sur un profil neuf par cas. Voir README.md.

import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { chromium, firefox, webkit } from "@playwright/test";

import { construireLArbre, demarrerLeBanc } from "./banc.mjs";
import { CAS } from "./cas.mjs";
import { CAS_DU_GEL } from "./gel.mjs";

const MOTEURS = { chromium, firefox, webkit };

/**
 * Playwright COUPE le cloisonnement du stockage par site dans deux moteurs sur trois. Sans correction,
 * la mesure décrirait un navigateur que personne n'utilise :
 *
 *  - Chromium reçoit `--disable-features=…,ThirdPartyStoragePartitioning,…`. Le dernier argument du
 *    même nom l'emporte : on repasse la liste de Playwright 1.64.1 sans cet élément ;
 *  - Firefox reçoit `network.cookie.cookieBehavior` à 4 et CHIPS coupé (`playwright.cfg`). On remet les
 *    valeurs livrées par Firefox.
 *
 * Le cas `onglet-direct` en est le témoin : un onglet direct ne doit rien lire de ce que A a déposé.
 */
const COUPES_PAR_PLAYWRIGHT_SAUF_LE_CLOISONNEMENT = [
  "AvoidUnnecessaryBeforeUnloadCheckSync",
  "DestroyProfileOnBrowserClose",
  "DialMediaRouteProvider",
  "GlobalMediaControls",
  "HttpsUpgrades",
  "LensOverlay",
  "MediaRouter",
  "PaintHolding",
  "BlockOriginHeaderModificationOnRedirect",
  "AvoidCorsURLLoaderRestartOnRedirect",
  "Translate",
  "AutoDeElevate",
  "OptimizationHints",
  "NetworkTimeServiceQuerying",
  "AimEnabled",
];

const REGLAGES = {
  chromium: {
    args: [
      "--ignore-certificate-errors",
      `--disable-features=${COUPES_PAR_PLAYWRIGHT_SAUF_LE_CLOISONNEMENT.join(",")}`,
    ],
  },
  firefox: {
    firefoxUserPrefs: {
      "network.cookie.cookieBehavior": 5,
      "network.cookie.CHIPS.enabled": true,
    },
  },
  webkit: {},
};

/** Au-delà, le cas est rendu comme interrompu, et les autres continuent. */
const BORNE_D_UN_CAS_MS = 30_000;

const option = (nom, defaut) =>
  process.argv.find((argument) => argument.startsWith(`--${nom}=`))?.slice(nom.length + 3) ??
  defaut;

const attendre = (ms) => new Promise((suite) => setTimeout(suite, ms));

async function jouerUnCas(moteur, jouer) {
  const banc = await demarrerLeBanc(jouer.banc);
  const profil = await mkdtemp(join(tmpdir(), `mesure-603-${moteur}-`));
  let contexte = null;
  const lancer = async () => {
    await contexte?.close();
    contexte = await MOTEURS[moteur].launchPersistentContext(profil, {
      ignoreHTTPSErrors: true,
      proxy: { server: banc.mandataire },
      ...REGLAGES[moteur],
      ...(moteur === "firefox" && {
        firefoxUserPrefs: { ...REGLAGES.firefox.firefoxUserPrefs, ...jouer.prefs },
      }),
    });
    return contexte.pages()[0] ?? contexte.newPage();
  };
  /** Rempli au fil du cas : un cas interrompu rend ce qu'il avait déjà mesuré. */
  const releve = {};
  const depart = Date.now();
  const duree = () => Date.now() - depart;
  try {
    const page = await lancer();
    const rendu = await Promise.race([
      jouer({ page, contexte, relancer: lancer, journal: banc.journal, releve, banc, profil }),
      attendre(jouer.borneMs ?? BORNE_D_UN_CAS_MS).then(() => {
        throw new Error("cas interrompu : il n'a pas rendu sa mesure à temps");
      }),
    ]);
    return { ...rendu, dureeMs: duree() };
  } catch (erreur) {
    return { ...releve, erreur: String(erreur?.message ?? erreur), dureeMs: duree() };
  } finally {
    // Un moteur bloqué par son propre vidage ne se ferme pas non plus : on n'attend pas plus.
    await Promise.race([contexte?.close().catch(() => {}), attendre(3000)]);
    await banc.arreter();
    await rm(profil, { recursive: true, force: true, maxRetries: 5 });
  }
}

async function version(moteur) {
  const navigateur = await MOTEURS[moteur].launch();
  const lue = navigateur.version();
  await navigateur.close();
  return lue;
}

/**
 * Deux cas à la fois par moteur, plus les cas longs à côté : neuf navigateurs pour quatre cœurs. À
 * quatre par moteur, Firefox manque de temps et ses bornes expirent.
 */
async function mesurerUnMoteur(moteur, filtre, repeter) {
  // Les cas du blocage de Firefox sont longs : ils ne jouent que si on les demande par leur préfixe.
  const connus = Object.entries(filtre.startsWith("gel") ? CAS_DU_GEL : CAS);
  const choisis = connus.filter(([nom]) => nom.startsWith(filtre));
  const aJouer =
    repeter === 1
      ? choisis
      : Array.from({ length: repeter }, (_, rang) =>
          choisis.map(([nom, jouer]) => [`${nom}#${rang + 1}`, jouer]),
        ).flat();
  const ordre = aJouer.map(([nom]) => nom);
  const cas = {};
  const longs = aJouer.filter(([, jouer]) => jouer.borneMs);
  const courts = aJouer.filter(([, jouer]) => !jouer.borneMs);
  const ouvrier = async (file) => {
    for (let suivant = file.shift(); suivant; suivant = file.shift()) {
      const [nom, jouer] = suivant;
      cas[nom] = await jouerUnCas(moteur, jouer);
      const { erreur, dureeMs } = cas[nom];
      process.stderr.write(
        `${moteur} · ${nom} · ${dureeMs} ms${erreur ? ` · ${erreur.split("\n")[0]}` : ""}\n`,
      );
    }
  };
  const lue = await version(moteur);
  const tous = [...aJouer];
  const files = repeter === 1 ? [courts, courts, longs] : [tous, tous, tous];
  await Promise.all(files.map(ouvrier));
  return { version: lue, cas: Object.fromEntries(ordre.map((nom) => [nom, cas[nom]])) };
}

const moteurs = option("moteurs", "chromium,firefox,webkit").split(",");
const filtre = option("cas", "");
const repeter = Number(option("repeter", "1"));
const depart = Date.now();
construireLArbre();
const releves = await Promise.all(
  moteurs.map((moteur) => mesurerUnMoteur(moteur, filtre, repeter)),
);
const mesure = {
  ticket: 603,
  date: new Date().toISOString(),
  systeme: `${process.platform} ${process.arch}, Node ${process.version}`,
  dureeMs: Date.now() - depart,
  moteurs: Object.fromEntries(moteurs.map((moteur, rang) => [moteur, releves[rang]])),
};
const sortie = option("sortie", null);
if (sortie) await writeFile(sortie, `${JSON.stringify(mesure, null, 2)}\n`);
else process.stdout.write(`${JSON.stringify(mesure, null, 2)}\n`);
// Un navigateur resté bloqué garderait ce processus en vie.
process.exit(0);
