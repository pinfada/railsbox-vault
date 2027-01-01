// H — Le cache et l'horloge du contrôle de mise à jour. `updateViaCache: "none"` (ce que le produit
// pose) fait relire le script hors du cache HTTP ; la borne des 24 h est la limite HAUTE quand la page
// ne navigue jamais et n'appelle jamais `update()`. Elle n'est pas éprouvée ici (voir le compte rendu).

import { attendre, coquille, coquillePiegee, inscriptionVue, jusqua, visiter } from "../banc.mjs";

const MAX_AGE = { "Cache-Control": "max-age=31536000" };

export const epreuves = [
  {
    id: "H1",
    titre:
      '`updateViaCache: "none" ` : un `max-age` d\'un an sur le script ne cache pas la nouvelle version',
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
      'témoin : `updateViaCache: "all"` laisse le `max-age` cacher le script, la nouvelle version n\'est pas vue',
    async jouer(t) {
      const h = await t.hebergeur(await coquille({ updateViaCache: "all" }));
      h.entetesDe = ({ chemin }) => (chemin === "/sw.mjs" ? MAX_AGE : {});
      const contexte = await t.navigateur();
      const page = await visiter(contexte, h);
      h.journal.length = 0;
      h.publication = await coquillePiegee({ version: "v2" });
      await page.goto(h.url);
      await attendre(4_000);
      const etat = await inscriptionVue(page);
      t.constater(
        etat?.attente === null,
        "le script est servi du cache : aucune version en attente",
      );
      t.mesurer("relecturesReseau", h.requetes("/sw.mjs").length);
      t.constater(
        h.requetes("/sw.mjs").length === 0,
        "le navigateur n'a pas rouvert le réseau pour le script (borne des 24 h non atteinte en quelques secondes)",
      );
    },
  },
];
