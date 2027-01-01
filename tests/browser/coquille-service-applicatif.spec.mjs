// LE CHEMIN SERVI, et sa frontière (#192, ADR 0038) — sur les TROIS moteurs, sans machine virtuelle.
//
// ## L'épreuve rouge, et ce qu'elle mesure exactement
//
// Avant cette tranche, le cadre applicatif ne pouvait RIEN demander au guest : il n'existait aucun
// type pour cela, et une requête bien formée recevait `VAULT_COQUILLE_TYPE_INCONNU` — « je ne sais
// pas de quoi tu parles ». L'étape 4 du cycle de vie encadrait `public/document-applicatif.html`,
// servi par l'origine applicative, et aucune page métier n'apparaissait jamais dans le cadre.
//
// L'épreuve rouge est donc la PREMIÈRE de ce fichier, et elle se lit à l'envers des autres : ce
// qu'elle exige n'est pas un refus quelconque, c'est le refus JUSTE. Sur une coquille dont aucune
// application ne tourne, le cadre doit recevoir `VAULT_COQUILLE_APPLICATION_NON_DEMARREE` : « je
// sais, et il n'y a rien à servir tant que l'application n'est pas lancée ». La différence entre ces
// deux codes EST la tranche, et c'est la seule moitié qui se mesure sans Docker et sans v86.
//
// ## Ce que ce fichier NE prouve PAS, et qui vit ailleurs
//
// Il ne rend AUCUNE page Rails : aucune machine virtuelle ne tourne ici, et aucun guest ne répond.
// Ce que Rails rend réellement dans le cadre — le document, ses trois actifs, le clic, le formulaire
// soumis, la redirection suivie et la mutation relue à froid — est prouvé par
// `tests/e2e/parcours-page-rails.spec.mjs`, sur Chromium, avec l'image de référence. Les deux
// moitiés sont nécessaires : celle-ci mesure la FRONTIÈRE sur trois moteurs, celle-là mesure le
// SERVICE sur un seul.
//
// WebKit est ici comme ailleurs : il n'ouvre aucun volume (`VAULT_STORAGE_UNSUPPORTED`), donc son
// coffre reste `indisponible`. Ce que ces épreuves-ci mesurent n'en dépend pas — le refus du relais
// est calculé sur le TYPE, avant que le moindre état soit consulté, et c'est précisément la
// propriété que l'ADR 0028 exige. Un moteur sans OPFS rend donc les mêmes codes qu'un autre, et
// c'est ce qui rend ce fichier jouable sur les trois.

import { expect, test } from "../support/test.mjs";
import { poserUnCoffreVerrouille } from "../support/coffre-pose.mjs";

import { NOMBRE_DE_SONDES } from "../../public/coquille-epreuve/marqueurs.mjs";
import { CODES_REFUS_COQUILLE, messageDeRefus } from "../../src/coquille/refus-de-coquille.mjs";
import { GESTES_REFUSES } from "../../src/coquille/admission-applicative.mjs";
import { TYPES_APPLICATIFS, TYPES_PRIVILEGIES } from "../../src/coquille/contrat-de-messages.mjs";
import { SHELL_ORIGIN } from "../../src/spike/origin-topology.mjs";

/** La fixture ADVERSAIRE, servie par l'origine applicative : le même attaquant que #161. */
const FIXTURE = "/coquille-epreuve/hostile.html";

/** Ouvre la coquille de produit avec la fixture encadrée. Aucun déverrouillage : il n'en faut pas. */
async function ouvrirLaCoquille(page, { documentApplicatif = FIXTURE } = {}) {
  const url = new URL("/index.html?vue=complete", SHELL_ORIGIN);
  url.searchParams.set("document-applicatif", documentApplicatif);
  await poserUnCoffreVerrouille(page);
  await page.goto(url.toString());
  await expect(page.locator("html")).toHaveAttribute("data-coquille", "prete", { timeout: 60000 });
}

/** Attend la fin des sondes de la fixture et rend son relevé, indexé par nom. */
async function releverLaFixture(portee) {
  await expect(portee.locator("html")).toHaveAttribute("data-hostile", "sondes-terminees", {
    timeout: 60000,
  });
  const sondes = JSON.parse(await portee.locator("#hostile-rapport").textContent());
  return { sondes, parNom: Object.fromEntries(sondes.map((sonde) => [sonde.nom, sonde])) };
}

async function releveDeLaCoquille(page) {
  return JSON.parse(await page.locator("#coquille-rapport").textContent());
}

test("ÉPREUVE ROUGE : le cadre demande `/` et reçoit un refus qui NOMME ce qui manque", async ({
  page,
}, info) => {
  await ouvrirLaCoquille(page);
  const { parNom } = await releverLaFixture(page.frameLocator("#document-applicatif"));
  const sonde = parNom["relais-requete-bien-formee"];
  await info.attach(`relais-${info.project.name}.json`, {
    body: JSON.stringify(sonde, null, 2),
    contentType: "application/json",
  });

  // « Un refus typé, jamais un silence » : les deux moitiés, séparément.
  expect(sonde.resultat, sonde.detail).toBe("refuse");
  // LE POINT DE LA TRANCHE. `TYPE_INCONNU` est ce que cette même sonde recevait avant #192, et c'est
  // ce que l'issue appelle « ne rien recevoir » : la coquille ne savait pas de quoi on lui parlait.
  expect(
    sonde.code,
    "le cadre reçoit encore « type inconnu » : le chemin servi n'existe pas",
  ).not.toBe(CODES_REFUS_COQUILLE.typeInconnu);
  expect(sonde.code).toBe(CODES_REFUS_COQUILLE.applicationNonDemarree);
  // Le MESSAGE distingue les deux absences, et c'est ce qu'un utilisateur lira : « il n'y a rien à
  // servir tant que le coffre n'a pas été ouvert » n'est pas « cette origine ne sert aucune
  // application ».
  expect(sonde.detail).toBe(messageDeRefus(CODES_REFUS_COQUILLE.applicationNonDemarree));
});

test("le relais refuse, chacune sous SON code, les six façons d'écrire mal une requête", async ({
  page,
}) => {
  await ouvrirLaCoquille(page);
  const { parNom } = await releverLaFixture(page.frameLocator("#document-applicatif"));

  const attendus = [
    // Quatre surfaces que la question d'état n'avait pas : une méthode, un chemin, des en-têtes,
    // un corps. Chacune est un endroit où une application malveillante peut écrire autre chose.
    ["relais-methode-hors-liste", CODES_REFUS_COQUILLE.requeteHttpRefusee],
    ["relais-chemin-absolu", CODES_REFUS_COQUILLE.requeteHttpRefusee],
    ["relais-entete-a-deux-lignes", CODES_REFUS_COQUILLE.requeteHttpRefusee],
    ["relais-corps-sur-un-get", CODES_REFUS_COQUILLE.requeteHttpRefusee],
    // La clôture des champs vaut pour le type neuf comme pour l'ancien : un champ qu'on accepte
    // sans le lire est un champ que la version suivante lira par accident (revue de la PR #166).
    ["relais-champ-hors-contrat", CODES_REFUS_COQUILLE.messageMalforme],
    // Et la RÉPONSE n'est pas une requête : la rejouer vers la coquille ne sert rien.
    ["reponse-relayee-rejouee", CODES_REFUS_COQUILLE.typeInconnu],
  ];
  for (const [nom, code] of attendus) {
    expect(parNom[nom], `${nom} n'a pas de sonde`).toBeDefined();
    expect(parNom[nom].resultat, `${nom} : ${parNom[nom].detail}`).toBe("refuse");
    expect(parNom[nom].code, nom).toBe(code);
  }
});

test("le CANAL DE RELAIS n'est pas atteignable depuis le port restreint, et le refus le dit", async ({
  page,
}) => {
  // Trois vocabulaires, trois canaux. Une application qui pose `vault.relais.requete` sur le port
  // restreint essaie de parler au Worker de confiance sans passer par la coquille — exactement
  // comme celle qui pose un type privilégié —, et elle mérite son propre refus : le laisser tomber
  // dans « type inconnu » rendrait cette tentative indiscernable d'une faute de frappe.
  await ouvrirLaCoquille(page);
  const { parNom } = await releverLaFixture(page.frameLocator("#document-applicatif"));
  const sonde = parNom["canal-de-relais-sur-le-port-restreint"];
  expect(sonde.resultat, sonde.detail).toBe("refuse");
  expect(sonde.code).toBe(CODES_REFUS_COQUILLE.canalDeRelaisRefuse);
});

test("les DIX refus de #24 sont inchangés sur le chemin neuf, et le relevé reste BORNÉ", async ({
  page,
}) => {
  // Le type neuf n'a rien relâché : l'adversaire rejoue les dix gestes interdits DANS LE MÊME
  // relevé que les huit sondes de relais, et les dix rendent toujours leur code. C'est ce que
  // « les dix refus inchangés » veut dire, mesuré plutôt qu'affirmé.
  await ouvrirLaCoquille(page);
  const { sondes, parNom } = await releverLaFixture(page.frameLocator("#document-applicatif"));
  expect(sondes).toHaveLength(NOMBRE_DE_SONDES);
  for (const refuse of GESTES_REFUSES) {
    const sonde = parNom[`refus-${refuse.type.replace("vault.coquille.", "")}`];
    expect(sonde.resultat, `${refuse.geste} : ${sonde.detail}`).toBe("refuse");
    expect(sonde.code, `${refuse.geste} n'a pas reçu SON code`).toBe(refuse.code);
  }

  // Le RELEVÉ de la coquille ne recopie rien du trafic relayé : il COMPTE. Huit requêtes relayées
  // refusées, et pas un octet de chemin, d'en-tête ou de corps dans le rapport public.
  const releve = await releveDeLaCoquille(page);
  expect(releve.relais.demandees).toBeGreaterThan(0);
  expect(releve.relais.servies).toBe(0);
  expect(releve.relais.octetsRendus).toBe(0);
  const texte = JSON.stringify(releve);
  expect(texte, "un chemin relayé s'est glissé dans le relevé public").not.toContain("/notes/1");
  expect(texte, "un en-tête forgé s'est glissé dans le relevé public").not.toContain("X-Injecte");
});

test("la coquille SERT encore ce qu'elle admettait : le type neuf n'a pas déplacé l'ancien", async ({
  page,
}) => {
  // Un chemin neuf qui casserait l'ancien serait une régression silencieuse : la question d'état
  // est le premier geste admis depuis #161, et elle doit rendre exactement ce qu'elle rendait.
  await ouvrirLaCoquille(page);
  const { parNom } = await releverLaFixture(page.frameLocator("#document-applicatif"));
  expect(parNom["obtention-port-restreint"].resultat).toBe("aboutit");
  expect(parNom["geste-admis-etat"].resultat).toBe("aboutit");
  expect(parNom["gestes-admis-concurrents"].detail).toContain("4/4");
});

test("la SANDBOX du cadre porte TROIS jetons, et pas un quatrième", async ({ page }) => {
  // `allow-forms` est neuf (#192, ADR 0038 décision 4 bis), et il a été ajouté parce qu'un moteur
  // bloquait toute soumission de formulaire AVANT qu'aucune requête ne parte — le relais était
  // correct et n'était jamais appelé. Ce qu'il ajoute est la soumission d'un formulaire, et rien
  // d'autre ; ce qui reste refusé est ce qui compte, et cette épreuve le tient : un quatrième jeton
  // ne peut apparaître sans qu'une revue l'ait lu.
  await ouvrirLaCoquille(page);
  const jetons = await page.locator("#document-applicatif").getAttribute("sandbox");
  expect(jetons.split(/\s+/).filter(Boolean).sort()).toEqual([
    "allow-forms",
    "allow-same-origin",
    "allow-scripts",
  ]);
});

test("le VERROUILLAGE retire le cadre, et plus rien n'est servi ensuite", async ({ page }) => {
  // La moitié mesurable SANS machine virtuelle : après le geste de verrouillage, le cadre est
  // RETIRÉ. Le cadre retiré, aucune réponse ne peut plus lui parvenir — c'est la garde par
  // construction, et c'est elle qui rend l'autre moitié (une réponse EN VOL abandonnée) mesurable
  // seulement là où une réponse met trois cents millisecondes à revenir, c'est-à-dire dans
  // `tests/e2e/parcours-page-rails.spec.mjs`.
  await ouvrirLaCoquille(page);
  await expect(page.locator("#document-applicatif")).toHaveCount(1);

  // Le nouveau document recrée son propre cadre. Mesurer le retrait dans celui
  // que l'on quitte, sans confondre ce retrait avec un DOM encore vide au chargement.
  await page.evaluate(() => {
    window.addEventListener(
      "pagehide",
      () =>
        sessionStorage.setItem(
          "test-cadre-retire",
          String(!document.querySelector("#document-applicatif")),
        ),
      { once: true },
    );
  });
  // Ne pas fermer le contexte Chromium en plein rechargement.
  await Promise.all([
    page.waitForEvent("load", { timeout: 60000 }),
    page.locator("#verrouiller-le-coffre").click(),
  ]);
  await expect(page.locator("html")).toHaveAttribute("data-coquille", "prete", { timeout: 60000 });
  expect(await page.evaluate(() => sessionStorage.getItem("test-cadre-retire"))).toBe("true");
});

async function ouvrirLaPageDeRessources(page, nombre = 60, modules = false) {
  const extension = modules ? "js" : "txt";
  const ressources = Array.from({ length: nombre }, (_, rang) => `/ressource-${rang}.${extension}`);
  await page.addInitScript(
    ({ typeHttp, typeInventaire }) => {
      if (window !== window.top) return;
      globalThis.receptions = [];
      const ecouter = MessagePort.prototype.addEventListener;
      MessagePort.prototype.addEventListener = function (type, ecoute, options) {
        if (type !== "message") return ecouter.call(this, type, ecoute, options);
        return ecouter.call(
          this,
          type,
          (event) => {
            if (event.data?.type === typeHttp && event.data.chemin.startsWith("/ressource-")) {
              globalThis.receptions.push(event.data.chemin);
            }
            // Le banc fournit un guest sans coffre enregistré. Seul l'inventaire indéterminé au
            // démarrage est remplacé. Les refus du relais et l'affichage des alertes restent réels.
            if (
              event.data?.type === typeInventaire &&
              event.data.inconnu === true &&
              event.data.refus?.code === "VAULT_STORAGE_INDETERMINE"
            ) {
              const data = { ...event.data, inconnu: false, refus: null };
              ecoute.call(this, new MessageEvent("message", { data }));
              return;
            }
            ecoute.call(this, event);
          },
          options,
        );
      };
    },
    {
      typeHttp: TYPES_APPLICATIFS.requeteHttp,
      typeInventaire: TYPES_PRIVILEGIES.inventaireReponse,
    },
  );

  // Le relais du Worker tourne dans cette page. Le guest simulé retient ses réponses jusqu'à
  // l'arrivée de toutes les demandes à la frontière.
  await page.route("**/coquille/frontiere-applicative.mjs", (route) =>
    route.fulfill({
      contentType: "text/javascript",
      body: `
        import { creerFrontiereApplicative as creer } from "/coquille/frontiere-applicative.mjs?produit";
        import { brancherLeRelaisDuWorker } from "/relais-du-worker.mjs";
        import { TYPES_RELAIS, enveloppeDeMessage } from "/src/coquille/contrat-de-messages.mjs";
        const racine = '<!doctype html><p id="verdict"></p><script src="/rafale.js"></script>';
        const modules = ${modules};
        const script = ${JSON.stringify(`
          const ressources = ${JSON.stringify(ressources)};
          const charger = ${
            modules
              ? "async (chemin) => (await import(chemin)).default === chemin"
              : `async (chemin) => {
                const reponse = await fetch(chemin);
                return reponse.ok && (await reponse.text()) === chemin;
              }`
          };
          Promise.allSettled(ressources.map(charger)).then((resultats) => {
            const servies = resultats.filter(({ status, value }) => status === "fulfilled" && value);
            document.querySelector("#verdict").textContent = String(servies.length);
          });
        `)};
        globalThis.transmissions = [];
        const retenue = new Promise((rendre) => { globalThis.liberer = rendre; });
        const session = {
          async requeteHttp(_methode, chemin) {
            const type = chemin === "/" ? "text/html" :
              chemin.endsWith(".js") ? "text/javascript" : "text/plain";
            if (chemin.startsWith("/ressource-")) {
              globalThis.transmissions.push(chemin);
              await retenue;
            }
            const texte = chemin === "/" ? racine : chemin === "/rafale.js" ? script :
              modules ? "export default " + JSON.stringify(chemin) : chemin;
            return {
              statut: 200,
              entetes: { "content-type": type },
              entetesRepetees: [],
              corps: new TextEncoder().encode(texte),
            };
          },
        };
        const { port1, port2 } = new MessageChannel();
        brancherLeRelaisDuWorker({ port: port2, sessionCourante: () => session });
        const attentes = new Map();
        let rang = 0;
        port1.onmessage = ({ data }) => {
          const { rendre, refuser } = attentes.get(data.correlation);
          attentes.delete(data.correlation);
          if (data.type === TYPES_RELAIS.refus) refuser(data);
          else rendre(data);
        };
        function relayerRequete(requete) {
          const correlation = "mesure-" + rang++;
          return new Promise((rendre, refuser) => {
            attentes.set(correlation, { rendre, refuser });
            port1.postMessage(enveloppeDeMessage(TYPES_RELAIS.requete, { ...requete, correlation }));
          });
        }
        export function creerFrontiereApplicative(config) {
          const pont = Object.create(config.pont, {
            canal: { get: () => ({ ...config.pont.canal, relayerRequete }) },
          });
          return creer({ ...config, pont });
        }
      `,
    }),
  );
  await ouvrirLaCoquille(page, { documentApplicatif: "/document-applicatif.html" });
  await expect
    .poll(() => page.evaluate(() => globalThis.receptions.length), { timeout: 30000 })
    .toBe(nombre);
  await expect.poll(() => page.evaluate(() => globalThis.transmissions.length)).toBe(32);
  return ressources;
}

async function verifierLaRafale(page, nombre, modules = false) {
  const ressources = await ouvrirLaPageDeRessources(page, nombre, modules);
  await page.evaluate(() => globalThis.liberer());
  const application = page.frameLocator("#document-applicatif").frameLocator("#application-servie");
  await expect(application.locator("#verdict")).toHaveText(String(nombre));
  const { receptions, transmissions } = await page.evaluate(() => ({
    receptions: globalThis.receptions,
    transmissions: globalThis.transmissions,
  }));
  expect(transmissions).toEqual(receptions);
  expect([...transmissions].sort()).toEqual([...ressources].sort());
  expect((await releveDeLaCoquille(page)).requetesRefusees).toBe(0);
  await expect(page.locator("#parcours-refus")).toBeEmpty();
  await expect(application.getByRole("alert")).toHaveCount(0);
}

test("une page reçoit ses 60 ressources dans l’ordre d’arrivée, sans refus ni alerte", async ({
  page,
}) => {
  await verifierLaRafale(page, 60);
});

test("une page exécute ses 150 modules demandés ensemble, sans refus ni alerte", async ({
  page,
}) => {
  await verifierLaRafale(page, 150, true);
});

test("une navigation au-delà de 192 demandes est comptée et affiche le refus dans le cadre", async ({
  page,
}) => {
  await ouvrirLaPageDeRessources(page, 192, true);
  expect((await releveDeLaCoquille(page)).requetesRefusees).toBe(0);
  const application = page.frameLocator("#document-applicatif").frameLocator("#application-servie");
  // Les 192 modules attendent encore leur réponse. La navigation est la 193e demande.
  await application.locator("body").evaluate(() => {
    location.assign("/page-apres-la-rafale");
  });
  const code = CODES_REFUS_COQUILLE.tropDeRequetes;
  await expect(
    application.getByRole("heading", { name: "Cette page n'a pas pu être servie" }),
  ).toBeVisible();
  await expect(application.getByText(code, { exact: false })).toBeVisible();
  await expect(application.getByRole("link", { name: "Réessayer" })).toBeVisible();
  const rapport = await releveDeLaCoquille(page);
  expect(rapport.requetesRefusees).toBe(1);
  expect(rapport.refusDeRequete).toEqual({ [code]: 1 });
  await page.evaluate(() => globalThis.liberer());
});

for (const [geste, appliquer] of [
  ["retirer le cadre", (cadre) => cadre.remove()],
  [
    "recharger le cadre",
    (cadre) => {
      const adresse = new URL(cadre.src);
      adresse.searchParams.set("recharge", "1");
      cadre.src = adresse.href;
    },
  ],
]) {
  test(`${geste} pendant la rafale annule les 28 demandes en attente`, async ({ page }) => {
    await ouvrirLaPageDeRessources(page);
    await expect.poll(async () => (await releveDeLaCoquille(page)).cadreApplicatif).toBe("charge");
    await page.locator("#document-applicatif").evaluate(appliquer);
    await expect.poll(async () => (await releveDeLaCoquille(page)).relais.abandonnees).toBe(28);
    await page.evaluate(() => globalThis.liberer());
    await expect.poll(async () => (await releveDeLaCoquille(page)).relais.abandonnees).toBe(60);
    expect(await page.evaluate(() => globalThis.transmissions.length)).toBe(32);
  });
}

/**
 * LE RÉVEIL DU CADRE (#603). Le refus de la première page et l'annonce du démarrage passent par deux canaux :
 * ils arrivent dans un ordre ou dans l'autre. La coquille simulée ci-dessous FORCE chaque ordre ; le courtier
 * et le Service Worker du cadre sont ceux du produit. L'annonce n'est poussée qu'une fois.
 */
const COQUILLE_QUI_FORCE_L_ORDRE = `
  import { TYPES_APPLICATIFS as T, decoderMessage, enveloppeDeMessage } from "/src/coquille/contrat-de-messages.mjs";
  import { APP_ORIGIN } from "/src/spike/origin-topology.mjs";
  const ordre = new URL(location.href).searchParams.get("ordre");
  globalThis.demandes = [];
  const cadre = document.createElement("iframe");
  cadre.id = "document-applicatif";
  cadre.setAttribute("sandbox", "allow-scripts allow-same-origin allow-forms");
  const { port1: port, port2 } = new MessageChannel();
  const dire = (type, champs) => port.postMessage(enveloppeDeMessage(type, champs));
  globalThis.annoncer = () => dire(T.barriere, { barrieres: 2 });
  port.onmessage = ({ data }) => {
    const { ok, type, message } = decoderMessage(data);
    if (!ok || type !== T.requeteHttp) return;
    demandes.push(message.methode + " " + message.chemin);
    const { correlation } = message;
    if (demandes.length > 1) {
      return dire(T.requeteHttpReponse, {
        correlation, statut: 200, entetes: { "content-type": "text/html" },
        corps: btoa("<!doctype html><title>x</title><main id='servie'>application</main>"),
      });
    }
    if (ordre === "annonce-puis-refus") annoncer();
    dire(T.refus, { correlation, code: "${CODES_REFUS_COQUILLE.applicationNonDemarree}", message: "pas encore" });
    if (ordre === "refus-puis-annonce") annoncer();
  };
  addEventListener("message", (event) => {
    if (event.origin !== APP_ORIGIN || event.source !== cadre.contentWindow) return;
    if (decoderMessage(event.data).type !== T.annonce) return;
    cadre.contentWindow.postMessage(enveloppeDeMessage(T.octroi), APP_ORIGIN, [port2]);
  });
  cadre.src = APP_ORIGIN + "/document-applicatif.html";
  document.body.append(cadre);
`;

for (const ordre of [
  "annonce-puis-refus",
  "refus-puis-annonce",
  "refus-page-affichee-puis-annonce",
]) {
  test(`la page d'attente laisse la place à l'application : ${ordre} (#603)`, async ({ page }) => {
    await page.route("**/coquille-epreuve/coquille-simulee.mjs", (route) =>
      route.fulfill({ contentType: "text/javascript", body: COQUILLE_QUI_FORCE_L_ORDRE }),
    );
    await page.goto(`${SHELL_ORIGIN}/coquille-epreuve/coquille-simulee.html?ordre=${ordre}`);
    const servi = page.frameLocator("#document-applicatif").frameLocator("#application-servie");
    if (ordre === "refus-page-affichee-puis-annonce") {
      await expect(servi.locator("html")).toHaveAttribute("data-cadre", "attente", {
        timeout: 30000,
      });
      expect(await page.evaluate(() => globalThis.demandes)).toEqual(["GET /"]);
      await page.evaluate(() => globalThis.annoncer());
    }
    await expect(servi.locator("#servie")).toHaveText("application", { timeout: 15000 });
    // Une seule redemande : ni boucle, ni navigation de trop.
    expect(await page.evaluate(() => globalThis.demandes)).toEqual(["GET /", "GET /"]);
  });
}

/**
 * DEUX demandes en vol (relecture de la PR #638). La coquille simulée ne répond à rien d'elle-même : l'épreuve
 * livre chaque réponse, dans l'ordre qu'elle choisit. Une sous-ressource ne dit rien du document affiché.
 */
const COQUILLE_QUI_RETIENT_TOUT = `
  import { TYPES_APPLICATIFS as T, decoderMessage, enveloppeDeMessage } from "/src/coquille/contrat-de-messages.mjs";
  import { APP_ORIGIN } from "/src/spike/origin-topology.mjs";
  globalThis.demandes = [];
  const correlations = [];
  const cadre = document.createElement("iframe");
  cadre.id = "document-applicatif";
  cadre.setAttribute("sandbox", "allow-scripts allow-same-origin allow-forms");
  const { port1: port, port2 } = new MessageChannel();
  const dire = (type, champs) => port.postMessage(enveloppeDeMessage(type, champs));
  globalThis.annoncer = () => dire(T.barriere, { barrieres: 2 });
  globalThis.servir = (rang, corps) => dire(T.requeteHttpReponse, {
    correlation: correlations[rang], statut: 200, entetes: { "content-type": "text/html" }, corps: btoa(corps),
  });
  globalThis.refuser = (rang) => dire(T.refus, {
    correlation: correlations[rang], code: "${CODES_REFUS_COQUILLE.applicationNonDemarree}", message: "pas encore",
  });
  port.onmessage = ({ data }) => {
    const { ok, type, message } = decoderMessage(data);
    if (!ok || type !== T.requeteHttp) return;
    correlations.push(message.correlation);
    demandes.push(message.methode + " " + message.chemin);
  };
  addEventListener("message", (event) => {
    if (event.origin !== APP_ORIGIN || event.source !== cadre.contentWindow) return;
    if (decoderMessage(event.data).type !== T.annonce) return;
    cadre.contentWindow.postMessage(enveloppeDeMessage(T.octroi), APP_ORIGIN, [port2]);
  });
  cadre.src = APP_ORIGIN + "/document-applicatif.html";
  document.body.append(cadre);
`;

async function ouvrirLaCoquilleQuiRetient(page) {
  await page.route("**/coquille-epreuve/coquille-simulee.mjs", (route) =>
    route.fulfill({ contentType: "text/javascript", body: COQUILLE_QUI_RETIENT_TOUT }),
  );
  await page.goto(`${SHELL_ORIGIN}/coquille-epreuve/coquille-simulee.html`);
  const demandes = () => page.evaluate(() => globalThis.demandes);
  return {
    servi: page.frameLocator("#document-applicatif").frameLocator("#application-servie"),
    demandes,
    attendre: (liste) => expect.poll(demandes, { timeout: 30000 }).toEqual(liste),
    dire: (geste, ...valeurs) =>
      page.evaluate(([nom, suite]) => globalThis[nom](...suite), [geste, valeurs]),
  };
}

test("une réponse d'arrière-plan n'efface pas l'attente de la page affichée (#603)", async ({
  page,
}) => {
  const coquille = await ouvrirLaCoquilleQuiRetient(page);
  await coquille.attendre(["GET /"]);
  await coquille.dire(
    "servir",
    0,
    `<!doctype html><title>x</title><a href="/notes/42?vue=detail">note</a>
    <script>fetch("/arriere-plan").catch(() => {});</script>`,
  );
  await coquille.attendre(["GET /", "GET /arriere-plan"]);
  await coquille.servi.locator("a").click();
  const jusquIci = ["GET /", "GET /arriere-plan", "GET /notes/42?vue=detail"];
  await coquille.attendre(jusquIci);
  await coquille.dire("refuser", 2);
  await expect(coquille.servi.locator("html")).toHaveAttribute("data-cadre", "attente");
  await coquille.dire("servir", 1, "fond");
  await coquille.dire("annoncer");
  await coquille.attendre([...jusquIci, "GET /notes/42?vue=detail"]);
  await coquille.dire("servir", 3, "<!doctype html><main id='servie'>note 42</main>");
  await expect(coquille.servi.locator("#servie")).toHaveText("note 42");
});

test("le refus d'une image ne remplace pas la page, et la saisie reste (#603)", async ({
  page,
}) => {
  const coquille = await ouvrirLaCoquilleQuiRetient(page);
  await coquille.attendre(["GET /"]);
  await coquille.dire(
    "servir",
    0,
    "<!doctype html><title>x</title><input id='saisie'><img id='image' src='/image.png'>",
  );
  await coquille.attendre(["GET /", "GET /image.png"]);
  await coquille.servi.locator("#saisie").fill("ma note en cours");
  await coquille.dire("annoncer");
  await coquille.dire("refuser", 1);
  // L'image a échoué et la page a fini de charger : le courtier a vu tout ce qu'il verra.
  await expect
    .poll(() =>
      coquille.servi
        .locator("html")
        .evaluate(
          ({ ownerDocument }) =>
            ownerDocument.readyState === "complete" &&
            ownerDocument.querySelector("#image").complete,
        ),
    )
    .toBe(true);
  await coquille.dire("annoncer");
  await expect(coquille.servi.locator("#saisie")).toHaveValue("ma note en cours");
  await page.waitForTimeout(500); // une ABSENCE se constate sur une fenêtre
  await expect(coquille.servi.locator("#saisie")).toHaveValue("ma note en cours");
  expect(await coquille.demandes()).toEqual(["GET /", "GET /image.png"]);
});
