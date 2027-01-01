// H — Le cache HTTP et l'horloge du contrôle de mise à jour. Le navigateur n'a pas de minuterie qui relirait le
// script toutes les 24 h : il le relit à une navigation, sur `update()`, ou à un événement (`push`, `sync`). Les
// 24 h sont l'âge au-delà duquel cette relecture contourne le cache HTTP, même sous `updateViaCache: "all"`.

import { existsSync } from "node:fs";

import {
  attendre,
  attendreLaPage,
  coquille,
  coquillePiegee,
  inscriptionVue,
  jusqua,
  visiter,
} from "../banc.mjs";

const MAX_AGE = { "Cache-Control": "max-age=31536000" };
const FAKETIME = "/usr/lib/x86_64-linux-gnu/faketime/libfaketimeMT.so.1";

/** Une coquille sous `"all"`, dont le script porte un an de `max-age` : le cache peut en cacher une nouvelle. */
async function hebergeurAuCacheLong(t) {
  const h = await t.hebergeur(await coquille({ updateViaCache: "all" }));
  h.entetesDe = ({ chemin }) => (chemin === "/sw.mjs" ? MAX_AGE : {});
  return h;
}

export const epreuves = [
  {
    id: "H1",
    titre:
      '`updateViaCache: "none"` : un `max-age` d\'un an sur le script ne cache pas la nouvelle version',
    async jouer(t) {
      const h = await t.hebergeur(await coquille({ updateViaCache: "none" }));
      h.entetesDe = ({ chemin }) => (chemin === "/sw.mjs" ? MAX_AGE : {});
      const contexte = await t.navigateur();
      const page = await visiter(contexte, h);
      h.publication = await coquille({ version: "v2", updateViaCache: "none" });
      await page.goto(h.url);
      const vue = await jusqua(async () => (await inscriptionVue(page))?.attente === "installed");
      t.constater(vue, "malgré le `max-age`, la navigation relit le script et installe la v2");
    },
  },
  {
    id: "H2",
    titre:
      "garde « cache long » : `updateViaCache: \"all\"` cache la version piégée, jusqu'à ce que l'hébergeur vide le cache",
    moteurs: ["chromium"],
    async jouer(t) {
      const h = await hebergeurAuCacheLong(t);
      const contexte = await t.navigateur();
      const page = await visiter(contexte, h);
      h.journal.length = 0;
      h.publication = await coquillePiegee({ version: "v2", impatient: true, naviguer: true });
      await page.goto(h.url);
      await attendre(4_000);
      t.constater(
        h.requetes("/sw.mjs").length === 0 && (await inscriptionVue(page))?.attente === null,
        "moins de 24 h après : le script vient du cache, la version piégée n'est pas vue",
      );
      h.entetesDe = ({ chemin }) =>
        chemin.startsWith("/donnees/") ? { "Clear-Site-Data": '"cache"' } : {};
      await page.evaluate(() => fetch("/donnees/d.json").then((r) => r.status));
      await page.goto(h.url).catch(() => {});
      const etat = await attendreLaPage(page, (e) => e.piege);
      t.constater(
        etat?.piege === true,
        '`Clear-Site-Data: "cache"` sur une donnée relayée : la visite suivante installe le piège',
      );
    },
  },
  {
    id: "H3",
    titre:
      "garde « cache long » : passé 24 h, la visite suivante relit le script malgré un an de `max-age`",
    moteurs: ["chromium"],
    longue: true, // demande `libfaketime` (paquet système `faketime`), absent de la CI
    delaiMs: 120_000,
    async jouer(t) {
      t.constater(existsSync(FAKETIME), "l'horloge du navigateur peut être décalée (`faketime`)");
      const h = await hebergeurAuCacheLong(t);
      const profil = t.profil();
      const premier = await t.navigateur({ profil });
      const page = await visiter(premier, h);
      await page.goto(h.url); // une navigation de plus : le script entre dans le cache HTTP
      await attendre(3_000);
      await premier.close();
      h.publication = await coquillePiegee({ version: "v2" });
      /** Relance le même profil avec une horloge avancée, et compte les relectures sur le réseau. */
      const revenirApres = async (heures, attendues) => {
        h.journal.length = 0;
        const env = {
          ...process.env,
          LD_PRELOAD: FAKETIME,
          FAKETIME: `+${heures}h`,
          FAKETIME_DONT_FAKE_MONOTONIC: "1",
        };
        const contexte = await t.navigateur({ profil, options: { env } });
        const onglet = await visiter(contexte, h);
        const avance = (await onglet.evaluate(() => Date.now())) - Date.now();
        const installee = attendues
          ? await jusqua(async () => (await inscriptionVue(onglet))?.attente === "installed")
          : await attendre(5_000);
        const relectures = h.requetes("/sw.mjs").length;
        await contexte.close();
        t.mesurer(`+${heures}h`, { avanceHeures: Math.round(avance / 3_600_000), relectures });
        return { relectures, installee };
      };
      t.constater(
        (await revenirApres(0, false)).relectures === 0,
        "témoin : relancé aussitôt, le navigateur ne relit rien",
      );
      t.constater(
        (await revenirApres(23, false)).relectures === 0,
        "témoin : à +23 h, il ne relit rien",
      );
      const passe = await revenirApres(25, true);
      t.constater(passe.relectures > 0, "à +25 h, il relit le script sur le réseau");
      t.constater(passe.installee, "et la version piégée est installée, en attente");
    },
  },
  {
    id: "H4",
    titre:
      "garde « nom portant l'empreinte » : le navigateur ne compare pas les octets au nom du script",
    async jouer(t) {
      const publication = await coquille({ sansInscription: true });
      const script = publication.fichiers.get("/sw.mjs");
      const empreinte = async (octets) =>
        Buffer.from(await crypto.subtle.digest("SHA-256", octets)).toString("hex");
      const nom = `/sw-${await empreinte(script)}.mjs`;
      publication.fichiers.set(nom, script);
      const h = await t.hebergeur(publication);
      const contexte = await t.navigateur();
      const premiere = await contexte.newPage();
      await premiere.goto(h.url);
      await premiere.evaluate(async (chemin) => {
        await navigator.serviceWorker.register(chemin, { scope: "/", updateViaCache: "none" });
        await navigator.serviceWorker.ready;
      }, nom);
      await premiere.close();
      const page = await visiter(contexte, h);
      t.constater(
        (await inscriptionVue(page))?.attente === null,
        "témoin : tant que les octets ne changent pas, rien ne s'installe",
      );
      const piegee = await coquillePiegee({ version: "v2" });
      const autres = piegee.fichiers.get("/sw.mjs");
      piegee.fichiers.set(nom, autres);
      t.constater(
        !nom.includes(await empreinte(autres)),
        "l'hébergeur sert, sous le même nom, des octets qui n'ont pas cette empreinte",
      );
      h.publication = piegee;
      await page.goto(h.url);
      const vue = await jusqua(async () => (await inscriptionVue(page))?.attente === "installed");
      t.constater(vue, "le navigateur les relit à cette adresse et les installe");
    },
  },
];
