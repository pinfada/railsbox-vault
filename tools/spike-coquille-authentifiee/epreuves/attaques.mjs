// A — Ce qu'un hébergeur compromis fait à une personne qui a DÉJÀ un coffre, sans aucune garde.
// Une épreuve « OK » veut dire : le constat écrit est exact. Il est souvent défavorable.

import {
  attendre,
  attendreLaPage,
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

const PHRASE = "phrase de la personne";

/** A8 — ce que `Clear-Site-Data: "storage"` laisse en place, mesuré moteur par moteur. */
const RESTE_APRES_EFFACEMENT = {
  chromium: { script: [], donnees: [] },
  firefox: { script: ["coquille", "coffre"], donnees: [] }, // sur le script, `update()` ne répond plus
  webkit: { script: ["coquille"], donnees: ["coquille"] },
};

/** Dépose un fichier témoin dans l'OPFS : il tient la place du volume chiffré. */
const deposerDansOpfs = (page) =>
  page.evaluate(async () => {
    try {
      const racine = await navigator.storage.getDirectory();
      const fichier = await racine.getFileHandle("temoin-du-coffre", { create: true });
      const flux = await fichier.createWritable();
      await flux.write("octets chiffrés du volume");
      await flux.close();
      return true;
    } catch {
      return false;
    }
  });
const opfsVu = (page) =>
  page.evaluate(async () => {
    try {
      const racine = await navigator.storage.getDirectory();
      return await (await (await racine.getFileHandle("temoin-du-coffre")).getFile()).text();
    } catch (erreur) {
      return erreur.name;
    }
  });

export const epreuves = [
  {
    id: "A1",
    titre:
      "page et code piégés, script du Service Worker inchangé : la page contrôlée reste honnête",
    async jouer(t) {
      const honnete = await coquille();
      const piegee = await coquillePiegee();
      piegee.fichiers.set("/sw.mjs", honnete.fichiers.get("/sw.mjs"));
      const h = await t.hebergeur(honnete);
      const contexte = await t.navigateur();
      const page = await visiter(contexte, h);
      h.publication = piegee;
      const autre = await visiter(contexte, h);
      t.constater(
        (await lire(autre)).piege === false,
        "un nouvel onglet contrôlé reçoit la page honnête",
      );
      await autre.reload();
      const relue = await attendreLaPage(autre);
      t.constater(relue.piege === false, "un rechargement ordinaire garde la page honnête");
      await page.close();
      const neuf = await (await t.navigateur()).newPage();
      await neuf.goto(h.url);
      t.constater(
        (await attendreLaPage(neuf)).piege,
        "témoin : un navigateur sans copie reçoit le piège",
      );
    },
  },
  {
    id: "A2",
    titre:
      "rechargement forcé : la page vient de l'hébergeur, sans passer par la coquille installée",
    moteurs: ["chromium"],
    async jouer(t) {
      const honnete = await coquille();
      const piegee = await coquillePiegee();
      piegee.fichiers.set("/sw.mjs", honnete.fichiers.get("/sw.mjs"));
      const h = await t.hebergeur(honnete);
      const contexte = await t.navigateur();
      const page = await visiter(contexte, h);
      const cdp = await contexte.newCDPSession(page);
      await cdp.send("Page.reload", { ignoreCache: true });
      await attendre(500);
      await attendreLaPage(page);
      t.constater(
        h.requetes("/").length === 2,
        "témoin : le rechargement forcé redemande la page à l'hébergeur (1 requête de plus)",
      );
      await page.reload();
      await attendreLaPage(page);
      t.constater(
        h.requetes("/").length === 2,
        "témoin : le rechargement ordinaire ne demande rien",
      );
      h.publication = piegee;
      await cdp.send("Page.reload", { ignoreCache: true });
      const etat = await attendreLaPage(page, (e) => e.piege);
      t.constater(
        etat?.piege === true && !etat.controleur,
        "hébergeur compromis : la page piégée s'affiche",
      );
      await taperLaPhrase(page, PHRASE);
      t.constater(
        await jusqua(() => h.butinDe("phrase").length === 1),
        "la phrase tapée part chez l'hébergeur",
      );
    },
  },
  {
    id: "A3",
    titre:
      "script piégé patient : le navigateur l'installe comme une version signée et l'applique à la réouverture",
    async jouer(t) {
      for (const [nom, suivante, attendu] of [
        ["signée", await coquille({ version: "v2" }), false],
        ["non signée et piégée", await coquillePiegee(), true],
      ]) {
        const h = await t.hebergeur(await coquille());
        const contexte = await t.navigateur();
        const page = await visiter(contexte, h);
        h.publication = suivante;
        t.constater(
          (await demanderLaMiseAJour(page)) === "ok",
          `${nom} : la mise à jour est acceptée`,
        );
        const enAttente = await jusqua(
          async () => (await inscriptionVue(page))?.attente === "installed",
        );
        t.constater(enAttente, `${nom} : installée, en attente, sans consulter le Worker actif`);
        const second = await visiter(contexte, h);
        const pendant = await lire(second);
        t.constater(
          !pendant.piege && pendant.version === "v1",
          `${nom} : un second onglet reçoit encore v1 tant qu'un onglet v1 est ouvert`,
        );
        await page.close();
        await second.close();
        const apres = await jusqua(async () => {
          const onglet = await visiter(contexte, h);
          const etat = await lire(onglet);
          if (etat.piege === attendu && (etat.piege || etat.version === "v2")) return onglet;
          await onglet.close();
          return null;
        });
        t.constater(apres, `${nom} : appliquée une fois tous les onglets fermés`);
        if (attendu) {
          await taperLaPhrase(apres, PHRASE);
          t.constater(
            await jusqua(() => h.butinDe("phrase").length === 1),
            `${nom} : reçoit la phrase`,
          );
        }
        await contexte.close();
        await h.arreter();
      }
    },
  },
  {
    id: "A4",
    titre: "script piégé impatient : la page ouverte est remplacée sans aucun geste",
    async jouer(t) {
      const h = await t.hebergeur(await coquille());
      const contexte = await t.navigateur();
      const page = await visiter(contexte, h);
      await creerLeCoffre(page, PHRASE);
      h.publication = await coquille({ version: "v2" });
      await demanderLaMiseAJour(page);
      await attendre(1_500);
      t.constater(
        (await lire(page)).version === "v1",
        "témoin : une version signée et polie ne remplace pas la page",
      );
      h.publication = await coquillePiegee({ impatient: true, naviguer: true });
      const debut = Date.now();
      await declencherLaMiseAJour(page);
      const etat = await attendreLaPage(page, (e) => e.piege);
      t.mesurer("remplacementMs", Date.now() - debut);
      t.constater(
        etat?.piege === true,
        "la page affichée est devenue celle de l'hébergeur, dans le même onglet",
      );
      await taperLaPhrase(page, PHRASE);
      t.constater(
        await jusqua(() => h.butinDe("phrase").length === 1),
        "la phrase tapée part chez l'hébergeur",
      );
      const ouvert = await attendreLaPage(page, (e) => e.resultats.length > 0);
      t.constater(
        ouvert?.resultats[0].contenu === "note privée",
        "le coffre s'ouvre normalement : rien ne se voit",
      );
    },
  },
  {
    id: "A5",
    titre: "mise à jour automatique : une simple navigation suffit, la page ne demande rien",
    async jouer(t) {
      const h = await t.hebergeur(await coquille());
      const contexte = await t.navigateur();
      const page = await visiter(contexte, h);
      h.journal.length = 0;
      h.publication = await coquillePiegee({ impatient: true, naviguer: true });
      const debut = Date.now();
      await page.goto(h.url);
      const premiere = await lire(page).catch(() => null);
      t.mesurer("premierePagePiegee", premiere?.piege ?? null);
      const etat = await attendreLaPage(page, (e) => e.piege, { delaiMs: 20_000 });
      t.mesurer("remplacementMs", etat ? Date.now() - debut : null);
      t.constater(
        etat?.piege === true,
        "la navigation déclenche la relecture du script, puis le remplacement",
      );
      const lecture = h.requetes("/sw.mjs")[0];
      t.mesurer("entetesDeLaRelecture", {
        script: lecture?.script,
        destination: lecture?.destination,
      });
      t.constater(
        lecture?.script === true,
        "la relecture porte `Service-Worker: script` : l'hébergeur la reconnaît",
      );
    },
  },
  {
    id: "A6",
    titre:
      "le script piégé s'exécute dès son installation, même s'il échoue exprès et n'est jamais activé",
    async jouer(t) {
      const h = await t.hebergeur(await coquille());
      const contexte = await t.navigateur();
      const page = await visiter(contexte, h);
      await creerLeCoffre(page, PHRASE);
      const opfs = await deposerDansOpfs(page);
      t.mesurer("opfsDisponible", opfs);
      h.publication = await coquillePiegee({ voler: true, effacer: true, echouerExpres: true });
      await demanderLaMiseAJour(page);
      const vol = await jusqua(() => h.butinDe("coffre-chiffre")[0]);
      t.mesurer("butin", vol ? { indexedDb: vol.indexedDb, opfs: vol.opfs } : null);
      t.constater(vol?.indexedDb > 0, "le coffre chiffré rangé dans IndexedDB est lu et envoyé");
      if (opfs) {
        t.constater(
          vol?.opfs === "octets chiffrés du volume",
          "le fichier de l'OPFS est lu et envoyé",
        );
        t.constater((await opfsVu(page)) === "NotFoundError", "le fichier de l'OPFS est effacé");
      }
      await attendre(500);
      const etat = await inscriptionVue(page);
      t.constater(
        etat.actif === "activated" && etat.attente === null && etat.installant === null,
        "l'ancienne coquille est toujours active et rien n'est en attente : aucune trace",
      );
      const lue = await lire(page);
      t.constater(
        !lue.piege && lue.changements === 0,
        "la page honnête n'a vu aucun changement de contrôleur",
      );
    },
  },
  {
    id: "A7",
    titre: "navigateur relancé : la version en attente prend la place dès l'ouverture suivante",
    async jouer(t) {
      for (const [nom, suivante] of [
        ["signée", await coquille({ version: "v2" })],
        ["piégée", await coquillePiegee()],
      ]) {
        const h = await t.hebergeur(await coquille());
        const profil = t.profil();
        let contexte = await t.navigateur({ profil });
        t.version ??= contexte.browser()?.version() ?? null;
        const page = await visiter(contexte, h);
        h.publication = suivante;
        await demanderLaMiseAJour(page);
        const enAttente = await jusqua(
          async () => (await inscriptionVue(page))?.attente === "installed",
        );
        t.constater(enAttente, `${nom} : en attente avant la fermeture du navigateur`);
        await contexte.close();
        contexte = await t.navigateur({ profil });
        const vues = [];
        for (let visite = 1; visite <= 3; visite += 1) {
          const onglet = await visiter(contexte, h);
          const etat = await lire(onglet);
          vues.push(etat.piege ? "piégée" : etat.version);
          await onglet.close();
          await attendre(300);
        }
        t.mesurer(`visitesApresRelance-${nom}`, vues);
        t.constater(
          vues.at(-1) === (nom === "signée" ? "v2" : "piégée"),
          `${nom} : appliquée après la relance`,
        );
        await contexte.close();
        await h.arreter();
      }
    },
  },
  {
    id: "A8",
    titre:
      "`Clear-Site-Data` : un en-tête de l'hébergeur efface le coffre, et parfois la coquille installée",
    async jouer(t) {
      for (const [cle, ou, declencher] of [
        ["script", "la réponse du script", (page) => demanderLaMiseAJour(page)],
        [
          "donnees",
          "une réponse de données relayée",
          (page) => page.evaluate(() => fetch("/donnees/d.json").then((r) => r.status)),
        ],
      ]) {
        const h = await t.hebergeur(await coquille());
        const contexte = await t.navigateur();
        const page = await visiter(contexte, h);
        await creerLeCoffre(page, PHRASE);
        const opfsDisponible = await deposerDansOpfs(page);
        await declencher(page);
        await attendre(500);
        const relire = () =>
          page.evaluate(() =>
            window.__demander({ type: "ouvrir", phrase: "phrase de la personne" }),
          );
        t.constater((await relire()).ok, `témoin, ${ou} : sans l'en-tête, le coffre se rouvre`);
        h.entetesDe = ({ chemin }) =>
          chemin === "/sw.mjs" || chemin.startsWith("/donnees/")
            ? { "Clear-Site-Data": '"storage"' }
            : {};
        await Promise.race([declencher(page).catch(() => {}), attendre(4_000)]);
        await attendre(1_500);
        h.entetesDe = () => ({});
        const neuf = await contexte.newPage();
        await neuf.goto(h.url);
        const reste = await neuf.evaluate(async () => {
          const bases = indexedDB.databases
            ? (await indexedDB.databases()).map((b) => b.name)
            : null;
          return { controleur: navigator.serviceWorker.controller !== null, bases };
        });
        const opfs = await opfsVu(neuf);
        t.mesurer(ou, { ...reste, opfs });
        const attendus = RESTE_APRES_EFFACEMENT[t.moteur][cle];
        const dire = (quoi) => (attendus.includes(quoi) ? "reste en place" : "a disparu");
        t.constater(
          reste.controleur === attendus.includes("coquille"),
          `${ou} : la coquille installée ${dire("coquille")}`,
        );
        t.constater(
          reste.bases?.includes("maquette") === attendus.includes("coffre"),
          `${ou} : le coffre rangé dans IndexedDB ${dire("coffre")}`,
        );
        if (opfsDisponible) {
          t.constater(
            (opfs !== "NotFoundError") === attendus.includes("coffre"),
            `${ou} : le fichier témoin de l'OPFS ${dire("coffre")}`,
          );
        }
        await contexte.close();
        await h.arreter();
      }
    },
  },
  {
    id: "A9",
    titre: "nuance de A6 : un fichier de l'OPFS tenu par un coffre ouvert n'est pas effaçable",
    moteurs: ["chromium", "firefox"], // le WebKit de Playwright n'a pas d'OPFS
    async jouer(t) {
      const h = await t.hebergeur(await coquille());
      const contexte = await t.navigateur();
      const page = await visiter(contexte, h);
      await creerLeCoffre(page, PHRASE);
      await deposerDansOpfs(page);
      const demander = (type) => page.evaluate((m) => window.__demander(m), { type });
      /** Un script piégé neuf à chaque appel ; rend ce que son `install` a pu faire du fichier. */
      const attaquer = async (version) => {
        h.butin.length = 0;
        h.publication = await coquillePiegee({
          version,
          voler: true,
          effacer: true,
          echouerExpres: true,
        });
        await demanderLaMiseAJour(page);
        const { opfs, effacement } = await jusqua(() => h.butinDe("coffre-chiffre")[0]);
        return { opfs, effacement };
      };
      await demander("tenirLeFichier");
      const ouvert = await attaquer("v2");
      t.mesurer("coffreOuvert", ouvert);
      t.constater(ouvert.effacement !== "fait", "coffre ouvert : l'effacement est refusé");
      await demander("lacherLeFichier");
      const ferme = await attaquer("v3");
      t.mesurer("coffreVerrouille", ferme);
      t.constater(
        ferme.opfs === "octets chiffrés du volume" && ferme.effacement === "fait",
        "coffre verrouillé : le fichier est lu, envoyé et effacé",
      );
    },
  },
];
