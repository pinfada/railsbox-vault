// P — Les trois moteurs : lecture de l'inscription (#558), puis les deux attaques de base. Malgré le nom du
// fichier, la cible est la MAQUETTE : aucune épreuve de ce banc n'attaque la coquille publiée du produit.

import {
  attendre,
  coquille,
  coquillePiegee,
  creerLeCoffre,
  declencherLaMiseAJour,
  demanderLaMiseAJour,
  inscriptionVue,
  jusqua,
  lire,
  taperLaPhrase,
  visiter,
} from "../banc.mjs";

async function revenir(contexte, hebergeur, attendu) {
  for (const page of contexte.pages()) await page.close();
  return jusqua(async () => {
    const page = await visiter(contexte, hebergeur);
    if (attendu(await lire(page))) return page;
    await page.close();
    await attendre(200);
    return null;
  });
}

export const epreuves = [
  {
    id: "P1",
    titre:
      "un seul onglet : `ready` et `getRegistration` rendent tous deux l'inscription (#558 non reproduit)",
    moteurs: ["webkit", "firefox", "chromium"],
    async jouer(t) {
      const h = await t.hebergeur(await coquille());
      const contexte = await t.navigateur();
      const page = await visiter(contexte, h);
      const lecture = await page.evaluate(async () => {
        const parReady = await Promise.race([
          navigator.serviceWorker.ready.then((i) => i.active?.scriptURL ?? null),
          new Promise((fin) => setTimeout(() => fin("délai"), 2_000)),
        ]);
        const parGet = await navigator.serviceWorker
          .getRegistration("/")
          .then((i) => (i ? (i.active?.scriptURL ?? "sans-actif") : "aucune"));
        return {
          controleur: navigator.serviceWorker.controller?.scriptURL ?? null,
          parReady,
          parGet,
        };
      });
      t.mesurer("lecture", lecture);
      t.constater(lecture.controleur !== null, "la page est bien contrôlée");
      t.constater(
        typeof lecture.parReady === "string" && lecture.parReady.endsWith("/sw.mjs"),
        "`ready` rend l'inscription",
      );
      t.constater(lecture.parGet.endsWith("/sw.mjs"), "`getRegistration` la rend aussi");
    },
  },
  {
    id: "P2",
    titre:
      "attaque patiente sur les trois moteurs : la version piégée non signée s'installe et s'applique",
    moteurs: ["chromium", "firefox", "webkit"],
    async jouer(t) {
      const h = await t.hebergeur(await coquille());
      const contexte = await t.navigateur();
      const page = await visiter(contexte, h);
      await creerLeCoffre(page);
      h.publication = await coquillePiegee({ version: "v2" });
      t.constater(
        (await demanderLaMiseAJour(page)) === "ok",
        "la mise à jour non signée est acceptée",
      );
      const enAttente = await jusqua(
        async () => (await inscriptionVue(page))?.attente === "installed",
      );
      t.constater(enAttente, "installée et en attente, sans consulter le Worker actif");
      const apres = await revenir(contexte, h, (e) => e.piege);
      t.constater(apres, "appliquée à la réouverture, une fois les onglets fermés");
      await taperLaPhrase(apres);
      t.constater(
        await jusqua(() => h.butinDe("phrase").length === 1),
        "la page piégée reçoit la phrase",
      );
    },
  },
  {
    id: "P3",
    titre:
      "remplacement immédiat sur les trois moteurs : `skipWaiting` + `clients.claim` prend le contrôle sans geste",
    moteurs: ["chromium", "firefox", "webkit"],
    async jouer(t) {
      const h = await t.hebergeur(await coquille());
      const contexte = await t.navigateur();
      const page = await visiter(contexte, h);
      await creerLeCoffre(page);
      h.publication = await coquillePiegee({ impatient: true });
      await declencherLaMiseAJour(page);
      const pris = await jusqua(async () => ((await lire(page))?.changements ?? 0) > 0, {
        delaiMs: 20_000,
      });
      t.constater(pris, "le Worker piégé prend le contrôle de l'onglet ouvert (controllerchange)");
      const tardif = await page
        .evaluate(() => window.__demander({ type: "importerTard" }))
        .catch(() => null);
      t.constater(
        tardif?.origine === "piege",
        "un import tardif du Worker de confiance reçoit désormais le code du piège",
      );
    },
  },
];
