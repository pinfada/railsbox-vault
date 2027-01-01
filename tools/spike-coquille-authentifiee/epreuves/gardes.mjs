// G — Les gardes que la voie 1 pourrait poser dans la coquille installée, et ce que l'hébergeur en fait.
// Chaque garde a deux témoins : une version signée passe, une version non signée sans ruse est vue.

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

const GARDES = { workerActif: true, page: true };
const verdictVu = (page) => attendreLaPage(page, (etat) => etat.verdicts?.length > 0);

/** Ferme tous les onglets puis revient, jusqu'à lire `attendu` ; rend la page. */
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
    id: "G1",
    titre:
      "vérifier dans le Worker actif et dans la page : une version signée passe, une non signée est vue",
    async jouer(t) {
      const h = await t.hebergeur(await coquille({ gardes: GARDES }));
      const contexte = await t.navigateur();
      const page = await visiter(contexte, h);
      await creerLeCoffre(page);
      t.constater(
        (await attendreLaPage(page, (e) => e.saisieOuverte)) !== null,
        "témoin : sans nouvelle version, la saisie s'ouvre",
      );
      h.publication = await coquille({ version: "v2", gardes: GARDES });
      await demanderLaMiseAJour(page);
      const signee = await verdictVu(page);
      t.constater(signee?.verdicts[0].signee === true, "témoin : la version signée est reconnue");
      t.constater(signee?.saisieOuverte, "témoin : la saisie reste ouverte");
      const v2 = await revenir(contexte, h, (e) => e.version === "v2");
      t.constater(v2, "témoin : la version signée s'applique à la réouverture");
      await attendreLaPage(v2, (e) => e.saisieOuverte);
      h.publication = await coquille({ version: "v3", signee: false, gardes: GARDES });
      await demanderLaMiseAJour(v2);
      const refusee = await verdictVu(v2);
      t.constater(
        refusee?.verdicts[0].signee === false,
        "la version non signée est vue comme telle",
      );
      t.constater(refusee?.saisieOuverte === false, "la page honnête ferme la saisie");
      t.constater(
        await jusqua(async () => (await inscriptionVue(v2))?.attente === "installed"),
        "MAIS elle est installée quand même : la refuser n'est pas à la portée du Worker actif",
      );
      t.constater(
        await revenir(contexte, h, (e) => e.version === "v3"),
        "ET elle s'applique à la réouverture, sans sa signature",
      );
    },
  },
  {
    id: "G2",
    titre: "l'hébergeur montre une version signée à la vérification et installe le piège",
    async jouer(t) {
      const h = await t.hebergeur(await coquille({ gardes: GARDES }));
      const contexte = await t.navigateur();
      const page = await visiter(contexte, h);
      await attendreLaPage(page, (e) => e.saisieOuverte);
      const signee = await coquille({ version: "v2", gardes: GARDES });
      const piegee = await coquillePiegee();
      // Seule la requête d'installation porte `Service-Worker: script`. Une page ne peut pas l'imiter.
      h.choisir = (requete) => (requete.script ? piegee : signee);
      await demanderLaMiseAJour(page);
      const etat = await verdictVu(page);
      t.constater(
        etat?.verdicts[0].signee === true,
        "la garde lit une version signée et l'accepte",
      );
      t.constater(etat?.saisieOuverte === true, "la saisie reste ouverte : la garde ne dit rien");
      t.constater(
        await jusqua(async () => h.butinDe("execution").length > 0),
        "le script que le navigateur a installé est le piège, et il s'est exécuté",
      );
      h.choisir = () => piegee;
      const apres = await revenir(contexte, h, (e) => e.piege);
      t.constater(apres, "à la réouverture, la page piégée s'affiche");
      await taperLaPhrase(apres);
      t.constater(await jusqua(() => h.butinDe("phrase").length === 1), "elle reçoit la phrase");
    },
  },
  {
    id: "G3",
    titre: "la saisie est fermée par la garde, puis la page gardée est remplacée",
    async jouer(t) {
      const h = await t.hebergeur(await coquille({ gardes: GARDES }));
      const contexte = await t.navigateur();
      const page = await visiter(contexte, h);
      await attendreLaPage(page, (e) => e.saisieOuverte);
      h.publication = await coquillePiegee({ impatient: true });
      await declencherLaMiseAJour(page);
      const ferme = await attendreLaPage(page, (e) => e.saisieOuverte === false);
      t.constater(
        ferme?.piege === false,
        "sans navigation forcée, la page honnête tient et ferme la saisie",
      );
      t.mesurer("causeDuRefus", ferme?.cause ?? null);
      const autre = await coquille({ gardes: GARDES });
      const h2 = { url: h.url };
      h.publication = await coquillePiegee({ impatient: true, naviguer: true });
      const second = await t.navigateur();
      const memoire = h.publication;
      h.publication = autre;
      const gardee = await visiter(second, h2);
      await attendreLaPage(gardee, (e) => e.saisieOuverte);
      h.publication = memoire;
      await declencherLaMiseAJour(gardee);
      const remplacee = await attendreLaPage(gardee, (e) => e.piege);
      t.constater(
        remplacee?.saisieOuverte,
        "avec navigation forcée, la page piégée prend sa place, saisie ouverte",
      );
    },
  },
  {
    id: "G4",
    titre: "tenir la main : un événement en cours retarde le remplaçant impatient, sans l'arrêter",
    async jouer(t) {
      const mesurer = async (tenirMs) => {
        const h = await t.hebergeur(await coquille());
        const contexte = await t.navigateur();
        const page = await visiter(contexte, h);
        if (tenirMs > 0) {
          await page.evaluate(
            (ms) => navigator.serviceWorker.controller.postMessage({ type: "tenir", ms }),
            tenirMs,
          );
        }
        h.publication = await coquillePiegee({ impatient: true, naviguer: true });
        const debut = Date.now();
        await declencherLaMiseAJour(page);
        const etat = await attendreLaPage(page, (e) => e.piege, { delaiMs: 30_000 });
        const ms = etat ? Date.now() - debut : null;
        await contexte.close();
        await h.arreter();
        return ms;
      };
      const libre = await mesurer(0);
      const tenue = await mesurer(8_000);
      t.mesurer("remplacementMs", { libre, tenue8s: tenue });
      t.constater(
        libre !== null && libre < 6_000,
        "témoin : sans rien tenir, le remplacement est immédiat",
      );
      t.constater(
        tenue !== null && tenue >= 7_000,
        "tenu 8 secondes, le remplacement attend, puis a lieu",
      );
    },
  },
  {
    id: "G5",
    titre:
      "se saborder au premier signe : la page ouverte tient, mais la coquille installée disparaît",
    async jouer(t) {
      const h = await t.hebergeur(await coquille({ gardes: { sabordage: true } }));
      const contexte = await t.navigateur();
      const page = await visiter(contexte, h);
      await creerLeCoffre(page);
      h.publication = await coquillePiegee({ impatient: true, naviguer: true });
      await declencherLaMiseAJour(page);
      await attendre(4_000);
      const etat = await lire(page);
      t.constater(
        etat?.piege === false,
        "l'onglet déjà ouvert garde la coquille honnête : le sabordage a bloqué le piège",
      );
      t.constater(
        h.butinDe("execution").length === 0,
        "le Worker piégé n'a jamais pris le contrôle, il n'a pas tourné",
      );
      const suivante = await contexte.newPage();
      await suivante.goto(h.url);
      const vue = await attendreLaPage(suivante);
      t.constater(
        vue?.piege === true,
        "MAIS la coquille est désinscrite : l'onglet suivant est servi par l'hébergeur, donc piégé",
      );
      t.constater(!vue?.controleur, "l'onglet suivant n'a aucun contrôleur : plus rien ne protège");
    },
  },
  {
    id: "G6",
    titre:
      "retenir la sortie : `beforeunload` pose une question, seulement si la personne a déjà touché la page",
    moteurs: ["chromium"],
    async jouer(t) {
      // Playwright donne un geste à la page à chaque `evaluate` : cette épreuve n'en fait AUCUN avant le
      // relevé, et lit le remplacement dans le journal de l'hébergeur.
      for (const geste of [false, true]) {
        const h = await t.hebergeur(await coquille({ gardes: { retenirLaSortie: true } }));
        const contexte = await t.navigateur();
        await (await visiter(contexte, h)).close();
        const page = await contexte.newPage();
        const questions = [];
        page.on("dialog", (dialogue) => {
          questions.push(dialogue.type());
          dialogue.dismiss().catch(() => {}); // la personne choisit de rester
        });
        h.publication = await coquillePiegee({ impatient: true, naviguer: true });
        h.journal.length = 0;
        await page.goto(h.url);
        if (geste) await page.mouse.click(20, 20);
        await attendre(6_000);
        const remplacee = h.requetes("/page.mjs").length > 0;
        const nom = geste ? "apresUnGeste" : "sansGeste";
        t.mesurer(nom, { questions, page: remplacee ? "piégée" : "honnête" });
        if (geste)
          t.constater(
            !remplacee && questions.length > 0,
            "après un geste : question posée, rester garde la page",
          );
        else
          t.constater(
            remplacee && questions.length === 0,
            "sans geste : remplacée sans aucune question",
          );
        await contexte.close();
        await h.arreter();
      }
    },
  },
  {
    id: "G7",
    titre: "occuper le Worker actif sans cesse n'empêche pas la relecture automatique du script",
    async jouer(t) {
      const compter = async (battementMs) => {
        const h = await t.hebergeur(await coquille({ gardes: { battementMs } }));
        const contexte = await t.navigateur();
        const page = await visiter(contexte, h);
        await attendre(3_000); // laisse passer la relecture de la première visite
        h.journal.length = 0;
        await page.goto(h.url);
        await attendre(6_000);
        const relectures = h.requetes("/sw.mjs").length;
        await contexte.close();
        await h.arreter();
        return relectures;
      };
      const [libre, occupe] = [await compter(0), await compter(200)];
      t.mesurer("relectures", { sansBattement: libre, avecBattement: occupe });
      t.constater(libre > 0, "témoin : une navigation relit le script");
      t.constater(occupe > 0, "avec une requête toutes les 200 ms, elle le relit aussi");
    },
  },
  {
    id: "G8",
    titre: "tenir la main sans relâche : combien de temps le remplaçant impatient attend-il ?",
    moteurs: ["chromium"],
    longue: true,
    delaiMs: 9 * 60_000,
    async jouer(t) {
      const h = await t.hebergeur(await coquille());
      const contexte = await t.navigateur();
      const page = await visiter(contexte, h);
      await page.evaluate(() => {
        const controleur = navigator.serviceWorker.controller;
        const tenir = () => controleur.postMessage({ type: "tenir", ms: 45_000 });
        tenir();
        setInterval(tenir, 15_000);
      });
      h.publication = await coquillePiegee({ impatient: true, naviguer: true });
      const debut = Date.now();
      await declencherLaMiseAJour(page);
      const etat = await attendreLaPage(page, (e) => e.piege, { delaiMs: 8 * 60_000, pasMs: 500 });
      const secondes = etat ? Math.round((Date.now() - debut) / 1000) : null;
      t.mesurer("remplacementApresSecondes", secondes);
      t.constater(
        secondes !== null,
        "le remplacement finit par avoir lieu, malgré un événement toujours en cours",
      );
      t.constater(
        secondes > 60,
        "témoin : il a bien été retenu plus d'une minute (≈ 1 s sans rien tenir)",
      );
    },
  },
];
