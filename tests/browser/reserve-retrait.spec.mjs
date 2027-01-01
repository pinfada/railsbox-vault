// Le RETRAIT et la MIGRATION de la réserve (#299, ADR 0048 § 11) sur l'arbre PUBLIÉ, trois moteurs :
// script de retrait (onglets actifs, attente, réseau coupé), geste de la personne BORNÉ à la coquille
// (une inscription distincte et un cache d'un autre nom survivent), migration de préfixe et d'URL.
// Critères 7 et 12.

import { expect, test } from "@playwright/test";

import { fabriquerLeScriptDeRetrait } from "../../tools/publier-reserve.mjs";
import {
  Origine,
  attendreLaCoquille,
  avecUnAjout,
  etatDeLInscription,
  fabriquerGeneration,
  jusqua,
  lireLeReleve,
  majDepuisLaPage,
  ouvrirUnNavigateur,
  portDe,
  visiter,
} from "./support-reserve.mjs";

let origine;
let navigateur;
test.beforeEach(async ({ browserName }) => {
  origine = new Origine({ port: portDe(browserName, 3) });
  origine.publier(fabriquerGeneration({ sequence: 1 }));
  await origine.demarrer();
});
test.afterEach(async () => {
  await navigateur?.fermer();
  navigateur = null;
  await origine.arreter();
});

/** Une inscription DISTINCTE (autre portée) et un cache d'un AUTRE nom, que le retrait ne doit jamais toucher. */
async function poserLesTemoins(page) {
  origine.regler("/autre/sw.js", {
    corps: "self.addEventListener('fetch', () => {});\n",
    type: "text/javascript; charset=utf-8",
  });
  return page.evaluate(async () => {
    await navigator.serviceWorker.register("/autre/sw.js", { scope: "/autre/" });
    await (await caches.open("autre-cache")).put("/temoin", new Response("t"));
    const inscriptions = await navigator.serviceWorker.getRegistrations();
    return inscriptions.map((i) => new URL(i.scope).pathname).sort();
  });
}
const temoinsVivants = (page) =>
  page.evaluate(async () => ({
    inscriptions: (await navigator.serviceWorker.getRegistrations())
      .map((i) => new URL(i.scope).pathname)
      .sort(),
    caches: (await caches.keys()).filter((n) => !n.startsWith("reserve-")),
  }));

test("GESTE « Retirer la copie » : l'inscription de la coquille et les `reserve-*` partent ; une inscription distincte et un cache d'un autre nom SURVIVENT (critère 7)", async ({
  browserName,
}) => {
  navigateur = await ouvrirUnNavigateur(browserName);
  const page = await navigateur.page();
  await visiter(page, origine);
  expect(await poserLesTemoins(page)).toEqual(["/", "/autre/"]);
  const [issue, encore] = await page.evaluate(async () => {
    const { retirerLaCopie } = await import("/src/coquille/reserve-retrait.mjs");
    const premiere = await retirerLaCopie({ conteneur: navigator.serviceWorker, caches });
    // Un module peut arriver après le retrait dans l'onglet encore contrôlé (#458).
    // Forcer cette lecture avant le second geste, sans dépendre de la vitesse du chargement.
    if (navigator.serviceWorker.controller) await fetch("/index.html");
    // Idempotent : rejouable après une interruption, sans erreur ni effet de plus.
    return [premiere, await retirerLaCopie({ conteneur: navigator.serviceWorker, caches })];
  });
  expect(issue.desinscrite).toBe(true);
  expect(issue.caches).toHaveLength(1);
  expect(encore).toEqual({ desinscrite: false, caches: [], motif: "impossible" });
  const apres = await temoinsVivants(page);
  expect(apres.inscriptions, "l'inscription distincte survit").toContain("/autre/");
  expect(apres.inscriptions).not.toContain("/");
  expect(apres.caches, "le cache d'un autre nom survit").toEqual(["autre-cache"]);
});

test("SCRIPT DE RETRAIT par l'origine : session et onglet neuf autorisés pendant l’attente, puis fermeture de tous les clients → retrait effectif (critère 7, #347)", async ({
  browserName,
}) => {
  navigateur = await ouvrirUnNavigateur(browserName);
  const page = await navigateur.page();
  const avant = await visiter(page, origine);
  await poserLesTemoins(page);
  origine.publier(fabriquerGeneration({ sequence: 1, retrait: true }));
  await majDepuisLaPage(page);
  expect(
    await jusqua(async () => (await etatDeLInscription(page)).attente === "installed", {
      delaiMs: 20_000,
    }),
  ).toBe(true);
  // L'onglet en session continue sans mélange (R1).
  const enSession = await lireLeReleve(page);
  expect(enSession.rapport.canalPrivilegie).toBe(avant.rapport.canalPrivilegie);
  expect((await etatDeLInscription(page)).changements).toBe(0);
  // L'annonce de retrait ne bloque pas un nouvel onglet tant que le script est en attente.
  const neuf = await navigateur.page();
  await neuf.goto(`${origine.origine}/index.html`);
  const accueil = await attendreLaCoquille(neuf);
  expect(accueil.coquille).toBe("prete");
  expect(accueil.bandeau).toBe("revocation-connue");
  expect(accueil.rapport.reserve.refus).toBeNull();
  expect(accueil.rapport.reserve.revocation).toBeNull();
  expect(accueil.workers).toBeGreaterThanOrEqual(1);
  // Tous les clients disparaissent : le retrait s'applique.
  await page.close();
  await neuf.close();
  let sonde = null;
  const retire = await jusqua(
    async () => {
      await sonde?.close();
      sonde = await navigateur.page();
      await sonde.goto(`${origine.origine}/autre/vide`).catch(() => {});
      return sonde.evaluate(async () => {
        const cachesDeReserve = (await caches.keys()).filter((n) => n.startsWith("reserve-"));
        const inscriptions = await navigator.serviceWorker.getRegistrations();
        return (
          cachesDeReserve.length === 0 &&
          !inscriptions.some((i) => new URL(i.scope).pathname === "/")
        );
      });
    },
    { delaiMs: 40_000, pasMs: 500 },
  );
  expect(retire, "les caches de réserve et leur inscription sont supprimés").toBe(true);
  const temoins = await temoinsVivants(sonde);
  expect(temoins.caches, "un cache d'un autre nom survit").toEqual(["autre-cache"]);
  expect(temoins.inscriptions, "l'inscription distincte survit").toContain("/autre/");
});

test("RETRAIT INTERROMPU entre la suppression des caches et la désinscription : l'état final est SÛR, le geste suivant termine le retrait (critère 7, ADR 0048 § 11)", async ({
  browserName,
}) => {
  navigateur = await ouvrirUnNavigateur(browserName);
  const page = await navigateur.page();
  await visiter(page, origine);
  await poserLesTemoins(page);
  // Un script de retrait COUPÉ : il vide les caches, puis échoue au lieu de se désinscrire.
  origine.publier(
    fabriquerGeneration({
      sequence: 1,
      retrait: true,
      transformerLeScript: (texte) =>
        texte.replace("await self.registration.unregister();", 'throw new Error("coupure");'),
    }),
  );
  await majDepuisLaPage(page);
  expect(
    await jusqua(async () => (await etatDeLInscription(page)).attente === "installed", {
      delaiMs: 20_000,
    }),
  ).toBe(true);
  await page.close();
  // Tous les clients ont disparu : le retrait s'applique, et il est coupé à mi-chemin.
  let sonde = null;
  const coupe = await jusqua(
    async () => {
      await sonde?.close();
      sonde = await navigateur.page();
      await sonde.goto(`${origine.origine}/autre/vide`).catch(() => {});
      return (
        (
          await sonde.evaluate(async () =>
            (await caches.keys()).filter((n) => n.startsWith("reserve-")),
          )
        ).length === 0
      );
    },
    { delaiMs: 40_000, pasMs: 500 },
  );
  expect(coupe, "les caches `reserve-*` sont partis").toBe(true);
  // ÉTAT SÛR : aucun cache servable ; l'autre cache et l'autre inscription sont intacts.
  const temoins = await temoinsVivants(sonde);
  expect(temoins.caches).toEqual(["autre-cache"]);
  expect(temoins.inscriptions).toContain("/autre/");
  await sonde.close();
  // La page ne démarre pas sur ce reste : elle refuse (PERIMEE/retrait) ou n'a plus de SW sain — jamais un Worker.
  const neuve = await navigateur.page();
  await neuve.goto(`${origine.origine}/index.html`).catch(() => {});
  await jusqua(
    async () => (await lireLeReleve(neuve).catch(() => ({}))).coquille === "reserve-refusee",
    { delaiMs: 40_000 },
  );
  const apres = await lireLeReleve(neuve);
  expect(apres.coquille).toBe("reserve-refusee");
  expect(apres.workers, "aucun Worker").toBe(0);
  expect(apres.rapport.canalPrivilegie).toBe("absent");
  // LE GESTE SUIVANT termine le retrait : idempotent, les témoins survivent.
  const geste = await neuve.evaluate(async () => {
    const { retirerLaCopie } = await import("/src/coquille/reserve-retrait.mjs");
    return retirerLaCopie({ conteneur: navigator.serviceWorker, caches });
  });
  expect(geste.caches, "plus aucun cache à retirer").toEqual([]);
  const final = await temoinsVivants(neuve);
  expect(final.inscriptions, "l'inscription de la coquille est partie").not.toContain("/");
  expect(final.inscriptions).toContain("/autre/");
  expect(final.caches).toEqual(["autre-cache"]);
  // L'éditeur republie une version saine : la coquille repart de zéro.
  origine.publier(fabriquerGeneration({ sequence: 2 }));
  await neuve.close();
  let depart = null;
  const repart = await jusqua(
    async () => {
      await depart?.close();
      depart = await navigateur.page();
      await depart.goto(`${origine.origine}/index.html`).catch(() => {});
      const releve = await attendreLaCoquille(depart).catch(() => null);
      return releve?.coquille === "prete";
    },
    { delaiMs: 60_000, pasMs: 700 },
  );
  expect(repart, "après le retrait et une version saine, la coquille démarre").toBe(true);
});

test("RÉSEAU COUPÉ : le script de retrait n'est jamais vu, l'ancienne version est servie et dit « non vérifiable » (limite écrite, R2)", async ({
  browserName,
}) => {
  navigateur = await ouvrirUnNavigateur(browserName);
  const page = await navigateur.page();
  await visiter(page, origine);
  origine.publier(fabriquerGeneration({ sequence: 1, retrait: true }));
  await origine.arreter();
  const hors = await navigateur.page();
  await hors.goto(`${origine.origine}/index.html`).catch(() => {});
  const releve = await attendreLaCoquille(hors);
  expect(releve.rapport.reserve.refus, "l'ancienne version est servie").toBeNull();
  expect(releve.rapport.reserve.fraicheur).toBe("version-courante-non-verifiable");
  await origine.demarrer();
});

test("MIGRATION DE PRÉFIXE : les anciens préfixes NOMMÉS sont supprimés à l'activation, un autre cache jamais (critère 12)", async ({
  browserName,
}) => {
  navigateur = await ouvrirUnNavigateur(browserName);
  const page = await navigateur.page();
  await visiter(page, origine);
  await page.evaluate(async () => {
    for (const nom of ["coquille-v1-abc", "coquille-v2-abc", "autre-cache"])
      await (await caches.open(nom)).put("/x", new Response("x"));
  });
  origine.publier(
    fabriquerGeneration({
      sequence: 2,
      prefixesAnciens: ["coquille-v1-"],
      surcharges: {
        "/coquille/promesse-de-l-entree.mjs": avecUnAjout(
          "/coquille/promesse-de-l-entree.mjs",
          "\n// p\n",
        ),
      },
    }),
  );
  await majDepuisLaPage(page);
  expect(
    await jusqua(async () => (await etatDeLInscription(page)).attente === "installed", {
      delaiMs: 20_000,
    }),
  ).toBe(true);
  await page.close();
  let sonde = null;
  const fait = await jusqua(
    async () => {
      await sonde?.close();
      sonde = await navigateur.page();
      await sonde.goto(`${origine.origine}/index.html`).catch(() => {});
      await attendreLaCoquille(sonde);
      return !(await sonde.evaluate(async () => (await caches.keys()).includes("coquille-v1-abc")));
    },
    { delaiMs: 40_000, pasMs: 500 },
  );
  expect(fait).toBe(true);
  const restants = (await sonde.evaluate(() => caches.keys())).sort();
  expect(restants).toContain("coquille-v2-abc");
  expect(restants).toContain("autre-cache");
  expect(restants.filter((n) => n.startsWith("reserve-"))).toHaveLength(1);
});

test("MIGRATION D'URL : à l'ancienne URL, un script de migration (le retrait) ; la page publiée enregistre la NOUVELLE URL après le retrait (critère 12)", async ({
  browserName,
}) => {
  navigateur = await ouvrirUnNavigateur(browserName);
  const page = await navigateur.page();
  await visiter(page, origine);
  expect((await etatDeLInscription(page)).script).toMatch(/\/sw-coquille\.mjs$/);
  // v2 : la page publiée vise une autre URL ; l'ancienne URL sert le script de migration.
  const nouvelle = "/sw-coquille-2.mjs";
  const identite = (await import("node:fs")).readFileSync(
    new URL("../../src/coquille/reserve-identite.mjs", import.meta.url),
    "utf8",
  );
  const generation = fabriquerGeneration({
    sequence: 2,
    surcharges: {
      "/src/coquille/reserve-identite.mjs": identite.replace('"/sw-coquille.mjs"', `"${nouvelle}"`),
    },
  });
  origine.publier(generation);
  origine.scripts.set("/sw-coquille.mjs", Buffer.from(fabriquerLeScriptDeRetrait()));
  origine.scripts.set(nouvelle, Buffer.from(generation.script));
  await majDepuisLaPage(page);
  expect(
    await jusqua(async () => (await etatDeLInscription(page)).attente === "installed", {
      delaiMs: 20_000,
    }),
  ).toBe(true);
  await page.close();
  let neuve = null;
  const migree = await jusqua(
    async () => {
      await neuve?.close();
      neuve = await navigateur.page();
      await neuve.goto(`${origine.origine}/index.html`).catch(() => {});
      await attendreLaCoquille(neuve).catch(() => {});
      const etat = await etatDeLInscription(neuve).catch(() => ({}));
      return (
        typeof etat.script === "string" &&
        etat.script.endsWith(nouvelle) &&
        etat.actif === "activated"
      );
    },
    { delaiMs: 60_000, pasMs: 700 },
  );
  expect(migree, "après le retrait, la page enregistre la nouvelle URL").toBe(true);
  const releve = await lireLeReleve(neuve);
  expect(releve.rapport.reserve.sequence).toBe(2);
});

/** Appuie sur le VRAI bouton, attend l'issue du geste (rechargement ou message), et rend ce que la page montre. */
async function appuyerSurRetirer(page) {
  await page.evaluate(() => {
    window.__avantLeGeste = true;
  });
  await page.locator("#retirer-la-copie").click();
  await jusqua(
    () =>
      page
        .evaluate(
          () =>
            window.__avantLeGeste !== true ||
            (document.querySelector("#reserve-retrait")?.textContent ?? "") !== "",
        )
        .catch(() => false),
    { delaiMs: 15_000 },
  );
}
const aRecharge = (page) => page.evaluate(() => window.__avantLeGeste !== true);
const messageDuRetrait = (page) => page.locator("#reserve-retrait").textContent();
/** La page rendue par une adresse, même quand le Service Worker refuse : son texte, et l'état de la coquille. */
async function constater(page) {
  const releve = await attendreLaCoquille(page, { delaiMs: 20_000 }).catch(() => null);
  return {
    coquille: releve?.coquille ?? null,
    refus: /refus de la coquille : \w+/.exec(
      await page.evaluate(() => document.body.innerText),
    )?.[0],
  };
}

test("LE VRAI BOUTON après un retrait publié puis une version saine : la coquille démarre toujours, dans l'onglet et dans un onglet neuf (#561)", async ({
  browserName,
}) => {
  navigateur = await ouvrirUnNavigateur(browserName);
  const page = await navigateur.page();
  await visiter(page, origine);
  origine.publier(fabriquerGeneration({ sequence: 1, retrait: true }));
  await majDepuisLaPage(page);
  expect(
    await jusqua(async () => (await etatDeLInscription(page)).attente === "installed", {
      delaiMs: 20_000,
    }),
  ).toBe(true);
  // Le dernier client disparaît : le script de retrait s'active, se désinscrit. Aucun autre Service Worker
  // ne doit vivre dans ce navigateur, même sur une autre origine : il masquerait le défaut de WebKit (#558).
  await page.close();
  await new Promise((resoudre) => setTimeout(resoudre, 700));
  origine.publier(fabriquerGeneration({ sequence: 2 }));
  const touchee = await navigateur.page();
  expect((await visiter(touchee, origine)).coquille).toBe("prete");
  const vue = await touchee.evaluate(async () => ({
    controlee: navigator.serviceWorker.controller !== null,
    inscription: (await navigator.serviceWorker.getRegistration("/")) !== undefined,
  }));
  expect(vue.controlee).toBe(true);
  // Le défaut du moteur, mesuré et non supposé. S'il disparaît un jour, l'épreuve le dit au lieu de passer à vide.
  expect(vue.inscription, "WebKit cache l'inscription à la page (#558)").toBe(
    browserName !== "webkit",
  );
  await appuyerSurRetirer(touchee);
  expect(await aRecharge(touchee), "le geste a retiré la copie, puis rechargé").toBe(true);
  expect(await constater(touchee), "l'onglet du geste").toEqual({ coquille: "prete" });
  const neuve = await navigateur.page();
  await neuve.goto(`${origine.origine}/index.html`).catch(() => {});
  expect(await constater(neuve), "un onglet neuf").toEqual({ coquille: "prete" });
});

test("LE VRAI BOUTON avec un AUTRE ONGLET ouvert : rien n'est retiré, la page le dit, les deux onglets redémarrent ; seul, il retire (#561)", async ({
  browserName,
}) => {
  navigateur = await ouvrirUnNavigateur(browserName);
  const page = await navigateur.page();
  await visiter(page, origine);
  const autre = await navigateur.page();
  await visiter(autre, origine);
  const avant = (await etatDeLInscription(page)).caches;
  await appuyerSurRetirer(page);
  expect(await aRecharge(page)).toBe(false);
  expect(await messageDuRetrait(page)).toMatch(/^D'autres fenêtres du coffre sont ouvertes\./);
  expect((await etatDeLInscription(page)).caches, "rien n'est vidé").toEqual(avant);
  for (const onglet of [page, autre]) {
    await onglet.reload();
    expect(await constater(onglet)).toEqual({ coquille: "prete" });
  }
  await autre.close();
  // Le navigateur oublie la fenêtre fermée un instant après sa fermeture : la personne appuie de nouveau.
  expect(
    await jusqua(
      async () => {
        await appuyerSurRetirer(page);
        return aRecharge(page);
      },
      { delaiMs: 20_000, pasMs: 500 },
    ),
    "seul, l'onglet retire la copie",
  ).toBe(true);
  expect(await constater(page)).toEqual({ coquille: "prete" });
});

test("LE VRAI BOUTON quand le navigateur refuse de désinscrire (`false`, erreur) : rien n'est vidé, la page le dit, la coquille redémarre même hors connexion (#561)", async ({
  browserName,
}) => {
  navigateur = await ouvrirUnNavigateur(browserName);
  const page = await navigateur.page();
  await visiter(page, origine);
  const avant = (await etatDeLInscription(page)).caches;
  for (const issue of ["false", "erreur"]) {
    await page.evaluate((voulue) => {
      ServiceWorkerRegistration.prototype.unregister = async () => {
        if (voulue === "erreur") throw new Error("refus du moteur");
        return false;
      };
    }, issue);
    await appuyerSurRetirer(page);
    expect(await aRecharge(page), issue).toBe(false);
    expect(await messageDuRetrait(page), issue).toMatch(/n'a pas pu être retirée\. Rien n'a été/);
    expect((await etatDeLInscription(page)).caches, issue).toEqual(avant);
  }
  await origine.arreter();
  const hors = await navigateur.page();
  await hors.goto(`${origine.origine}/index.html`).catch(() => {});
  expect(await constater(hors)).toEqual({ coquille: "prete" });
  await origine.demarrer();
});

test("SECOND APPUI pendant le rechargement qui suit un retrait réussi : aucun échec n'est annoncé à tort (#561)", async ({
  browserName,
}) => {
  navigateur = await ouvrirUnNavigateur(browserName);
  const page = await navigateur.page();
  await visiter(page, origine);
  // Le rechargement est RETENU, comme sur un réseau lent : l'ancienne page reste affichée. Cinq secondes, car
  // l'inscription est partie et le second geste ne renonce qu'après sa borne de trois secondes (`ready`).
  let retenu = false;
  await page.route("**/index.html", async (route) => {
    if (!retenu) {
      retenu = true;
      await new Promise((resoudre) => setTimeout(resoudre, 5_000));
    }
    await route.continue();
  });
  // Les appuis et le relevé vivent DANS la page : Playwright suspend `evaluate` pendant un rechargement.
  await page.evaluate(() => {
    window.__avantLeGeste = true;
    sessionStorage.setItem("annonces", "[]");
    sessionStorage.setItem("appuis", "0");
    setInterval(() => {
      const texte = document.querySelector("#reserve-retrait").textContent;
      const annonces = JSON.parse(sessionStorage.getItem("annonces"));
      if (texte !== "") sessionStorage.setItem("annonces", JSON.stringify([...annonces, texte]));
      document.querySelector("#retirer-la-copie").click();
      sessionStorage.setItem("appuis", String(Number(sessionStorage.getItem("appuis")) + 1));
    }, 50);
  });
  expect(await jusqua(() => aRecharge(page).catch(() => false))).toBe(true);
  expect(await constater(page)).toEqual({ coquille: "prete" });
  expect(retenu, "témoin : le rechargement a bien été retenu").toBe(true);
  const [annonces, appuis] = await page.evaluate(() =>
    ["annonces", "appuis"].map((cle) => JSON.parse(sessionStorage.getItem(cle))),
  );
  expect(appuis, "témoin : des appuis ont eu lieu pendant l'attente").toBeGreaterThan(5);
  expect(annonces, "le retrait a réussi : rien à annoncer").toEqual([]);
});

test("COUPURE entre la désinscription et le vidage : le cache orphelin n'est pas servi, l'ouverture suivante réinstalle et démarre (#561)", async ({
  browserName,
}) => {
  navigateur = await ouvrirUnNavigateur(browserName);
  const page = await navigateur.page();
  await visiter(page, origine);
  const avant = (await etatDeLInscription(page)).caches;
  // Le vidage ne commence jamais : l'onglet est fermé à ce moment-là, comme un navigateur qui s'arrête.
  await page.evaluate(() => {
    CacheStorage.prototype.delete = () => {
      window.__vidageDemande = true;
      return new Promise(() => {});
    };
  });
  await page.locator("#retirer-la-copie").click();
  expect(await jusqua(() => page.evaluate(() => window.__vidageDemande === true))).toBe(true);
  const coupe = await etatDeLInscription(page);
  expect(coupe.script, "déjà désinscrite").toBeNull();
  expect(coupe.caches, "pas encore vidée").toEqual(avant);
  await page.close();
  const neuve = await navigateur.page();
  await neuve.goto(`${origine.origine}/index.html`).catch(() => {});
  expect(await constater(neuve)).toEqual({ coquille: "prete" });
});

test("SCRIPT DE RETRAIT EN ATTENTE, puis le vrai bouton : l'ancienne version et ses caches partent, rien ne la ressert (#561)", async ({
  browserName,
}) => {
  navigateur = await ouvrirUnNavigateur(browserName);
  const page = await navigateur.page();
  await visiter(page, origine);
  origine.publier(fabriquerGeneration({ sequence: 1, retrait: true }));
  await majDepuisLaPage(page);
  expect(
    await jusqua(async () => (await etatDeLInscription(page)).attente === "installed", {
      delaiMs: 20_000,
    }),
  ).toBe(true);
  // Le geste seul est observé : la page qui suit obéit à l'origine, qui publie encore son script de retrait.
  await page.route("**/index.html", (route) =>
    route.fulfill({ body: "suite", contentType: "text/html" }),
  );
  await appuyerSurRetirer(page);
  expect(await aRecharge(page)).toBe(true);
  await page.goto(`${origine.origine}/autre/vide`).catch(() => {});
  expect(
    await jusqua(() =>
      page.evaluate(
        async () =>
          (await caches.keys()).every((nom) => !nom.startsWith("reserve-")) &&
          (await navigator.serviceWorker.getRegistrations()).length === 0,
      ),
    ),
  ).toBe(true);
});
