// C — Ce que le coffre et le Worker de confiance peuvent vérifier, une fois la coquille remplacée.

import {
  attendreLaPage,
  coquille,
  coquillePiegee,
  creerLeCoffre,
  declencherLaMiseAJour,
  jusqua,
  lire,
  taperLaPhrase,
  visiter,
} from "../banc.mjs";

const demander = (page, message) => page.evaluate((m) => window.__demander(m), message);
const IDENTITE = "identite-de-la-coquille-signee";

export const epreuves = [
  {
    id: "C1",
    titre: "un module importé tard entre dans le Worker honnête qui détient la clé",
    async jouer(t) {
      const h = await t.hebergeur(await coquille());
      const contexte = await t.navigateur();
      const page = await visiter(contexte, h);
      await creerLeCoffre(page);
      t.constater(
        (await demander(page, { type: "lire" })).ok,
        "témoin : le coffre est ouvert en mémoire",
      );
      h.publication = await coquillePiegee({ impatient: true });
      await declencherLaMiseAJour(page);
      const etat = await attendreLaPage(page, (e) => e.changements > 0);
      t.constater(
        etat && !etat.piege,
        "le piège contrôle l'onglet ; la page affichée est toujours l'honnête",
      );
      t.constater(
        (await demander(page, { type: "lire" })).ok,
        "le Worker honnête lit encore le coffre",
      );
      t.constater(
        h.butinDe("contenu-en-clair").length === 0,
        "témoin : sans import tardif, rien ne fuit",
      );
      const tardif = await demander(page, { type: "importerTard" });
      t.constater(
        tardif.origine === "piege",
        "l'import tardif du Worker honnête reçoit le code du piège",
      );
      await demander(page, { type: "lire" });
      const fuite = await jusqua(() => h.butinDe("contenu-en-clair")[0]);
      t.constater(fuite?.valeur === "note privée", "le contenu en clair part chez l'hébergeur");
    },
  },
  {
    id: "C2",
    titre: "témoin de C1 : le module importé AVANT la prise de contrôle reste celui de la coquille",
    async jouer(t) {
      const h = await t.hebergeur(await coquille());
      const contexte = await t.navigateur();
      const page = await visiter(contexte, h);
      await creerLeCoffre(page);
      t.constater(
        (await demander(page, { type: "importerTard" })).origine === "honnete",
        "importé tôt : honnête",
      );
      h.publication = await coquillePiegee({ impatient: true });
      await declencherLaMiseAJour(page);
      t.constater(
        await attendreLaPage(page, (e) => e.changements > 0),
        "le piège contrôle l'onglet",
      );
      t.constater(
        (await demander(page, { type: "importerTard" })).origine === "honnete",
        "réimporté : toujours honnête",
      );
      t.constater((await demander(page, { type: "lire" })).ok, "le coffre se lit");
      t.constater(h.butinDe("contenu-en-clair").length === 0, "rien ne fuit");
    },
  },
  {
    id: "C3",
    // Rejouée sur Chromium et Firefox : sous le WebKit de Playwright, la boucle « fermer, rouvrir »
    // de `revenir` ne voit pas la nouvelle inscription (défaut multi-onglets de #558/#561), et
    // l'épreuve expire. La LIAISON elle-même ne dépend pas du moteur (voir C1/C2 sous WebKit).
    moteurs: ["chromium", "firefox"],
    titre: "lier le coffre à l'identité de la coquille : l'accident est refusé, le menteur ouvre",
    async jouer(t) {
      const h = await t.hebergeur(await coquille({ identiteDeclaree: IDENTITE }));
      const contexte = await t.navigateur();
      const page = await visiter(contexte, h);
      await creerLeCoffre(page);
      const phrase = "phrase de la personne";
      t.constater(
        (await demander(page, { type: "ouvrir", phrase })).ok,
        "témoin : la coquille liée ouvre",
      );
      t.constater(
        !(await demander(page, { type: "ouvrir", phrase: "autre phrase" })).ok,
        "témoin : une autre phrase est refusée",
      );
      await page.close();
      const ouvrirAvec = async (publication, attendu) => {
        h.publication = publication;
        return jusqua(async () => {
          const onglet = await visiter(contexte, h);
          await declencherLaMiseAJour(onglet);
          if (!attendu(await lire(onglet))) {
            await onglet.close();
            return null;
          }
          await taperLaPhrase(onglet, phrase);
          const etat = await attendreLaPage(onglet, (e) => e.resultats.length > 0);
          await onglet.close();
          return etat.resultats[0];
        });
      };
      const franche = await ouvrirAvec(
        await coquille({ version: "v2", identiteDeclaree: "une-autre-coquille" }),
        (e) => e.version === "v2",
      );
      t.constater(
        franche?.ok === false,
        "une autre coquille qui dit son vrai nom est refusée, bonne phrase comprise",
      );
      const menteuse = await ouvrirAvec(
        await coquillePiegee({ version: "v3", identiteDeclaree: IDENTITE }),
        (e) => e.piege,
      );
      t.constater(
        menteuse?.contenu === "note privée",
        "la coquille piégée qui déclare le nom attendu ouvre le coffre",
      );
      t.constater(await jusqua(() => h.butinDe("phrase").length > 0), "et elle a reçu la phrase");
    },
  },
];
