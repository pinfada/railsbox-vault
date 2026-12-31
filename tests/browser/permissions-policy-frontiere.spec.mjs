// L'EFFET de la `Permissions-Policy` de la coquille (#126, ADR 0022).
//
// La question : une capacité que la coquille refuse (`camera=()`…) peut-elle être redonnée au cadre
// applicatif par `allow=` ?
//
// Un « refusé » ne vaut que si le même geste peut réussir. Chaque moteur reçoit donc de faux
// périphériques, le harnais accorde toutes les permissions, et le TÉMOIN POSITIF est la même réponse
// de la coquille sans le seul en-tête `Permissions-Policy`. Un refus vient alors de la politique.
//
// La variante est servie par un RELAIS local qui recopie la réponse du vrai serveur de la coquille et
// ne touche qu'à cet en-tête. `page.route` ne convient pas : sous Chromium, un document réécrit par
// interception perd son espace d'adressage, et le cadre `localhost` tombe sur une page d'erreur.
//
// « Accordée » veut dire que la politique laisse passer la demande jusqu'à la couche des
// permissions. Dans un navigateur ordinaire, la personne serait encore interrogée.

import { createServer } from "node:http";

import { expect, test as base } from "../support/test.mjs";

import { APP_ORIGIN, CANARY_PATH, SHELL_ORIGIN } from "../../src/spike/origin-topology.mjs";

const CAPACITES = ["camera", "microphone", "geolocation"];
const POSITION = { latitude: 45.5, longitude: 3.5 };
/** La sandbox du cadre du produit (`public/coquille/frontiere-applicative.mjs`). */
const SANDBOX_DU_CADRE = "allow-scripts allow-same-origin allow-forms";

// `appliqueLEnTete` est le comportement MESURÉ, aux réglages par défaut des moteurs de Playwright
// (docs/mesures/2026-12-31-permissions-policy-coquille.md). Si l'épreuve rougit : vérifier d'abord que
// le témoin positif passe, puis distinguer un refus d'une « sans-reponse ». Ensuite seulement, amender
// l'ADR 0022.
const MOTEURS = {
  chromium: {
    lancement: {
      args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"],
    },
    permissions: CAPACITES,
    faux: { camera: /^fake_device_/, microphone: /^Fake .*Audio Input/ },
    appliqueLEnTete: true,
  },
  firefox: {
    lancement: {
      firefoxUserPrefs: {
        "media.navigator.streams.fake": true,
        "media.navigator.permission.disabled": true,
      },
    },
    // Playwright ne sait pas accorder caméra ni micro sous Firefox : la préférence ci-dessus le fait.
    permissions: ["geolocation"],
    faux: { camera: /^Default Video Device$/, microphone: /^Default Audio Device$/ },
    appliqueLEnTete: false,
  },
  webkit: {
    lancement: {},
    permissions: CAPACITES,
    faux: { camera: /^Mock video device/, microphone: /^Mock audio device/ },
    appliqueLEnTete: false,
  },
};

/** Valeurs d'en-tête que le relais sert à la place de celle de la coquille. */
const VARIANTES = {
  intacte: (servie) => servie,
  absente: () => undefined,
  deleguee: () => CAPACITES.map((nom) => `${nom}=(self "${APP_ORIGIN}")`).join(", "),
  "application-seule": () => CAPACITES.map((nom) => `${nom}=("${APP_ORIGIN}")`).join(", "),
};

const ALLOW = CAPACITES.join("; ");

// `selon-en-tete` : refusée si le moteur applique l'en-tête, accordée sinon.
const BRAS = [
  { nom: "servi, avec allow=", allow: ALLOW, coquille: "selon-en-tete", cadre: "selon-en-tete" },
  {
    nom: "servi, avec allow=…*",
    allow: CAPACITES.map((nom) => `${nom} *`).join("; "),
    coquille: "selon-en-tete",
    cadre: "selon-en-tete",
  },
  { nom: "servi, sans allow= (le produit)", coquille: "selon-en-tete", cadre: "refusee" },
  {
    nom: "relais intact, avec allow= (contrôle du relais)",
    variante: "intacte",
    allow: ALLOW,
    coquille: "selon-en-tete",
    cadre: "selon-en-tete",
  },
  {
    nom: "sans en-tête, avec allow= (témoin positif)",
    variante: "absente",
    allow: ALLOW,
    coquille: "accordee",
    cadre: "accordee",
  },
  {
    nom: "sans en-tête, sans allow=",
    variante: "absente",
    coquille: "accordee",
    cadre: "refusee",
  },
  {
    nom: "en-tête déléguant à self et à l'application, avec allow=",
    variante: "deleguee",
    allow: ALLOW,
    coquille: "accordee",
    cadre: "accordee",
  },
  {
    nom: "en-tête désignant la seule application, avec allow=",
    variante: "application-seule",
    allow: ALLOW,
    coquille: "selon-en-tete",
    cadre: "selon-en-tete",
  },
];

const test = base.extend({
  launchOptions: [
    async ({ browserName }, use) => use(MOTEURS[browserName].lancement),
    { scope: "worker" },
  ],
  relais: [
    // eslint-disable-next-line no-empty-pattern -- Playwright exige la déstructuration.
    async ({}, use) => {
      const serveur = createServer(async (requete, reponse) => {
        const url = new URL(requete.url, "http://relais");
        const amont = await fetch(new URL(url.pathname, SHELL_ORIGIN));
        const enTetes = Object.fromEntries(amont.headers);
        for (const nom of ["connection", "keep-alive", "transfer-encoding", "content-length"]) {
          delete enTetes[nom];
        }
        const variante = VARIANTES[url.searchParams.get("variante") ?? "intacte"];
        const politique = variante(enTetes["permissions-policy"]);
        delete enTetes["permissions-policy"];
        if (politique) enTetes["permissions-policy"] = politique;
        reponse.writeHead(amont.status, enTetes).end(Buffer.from(await amont.arrayBuffer()));
      });
      await new Promise((pret) => serveur.listen(0, "127.0.0.1", pret));
      await use(`http://127.0.0.1:${serveur.address().port}`);
      serveur.closeAllConnections();
      await new Promise((ferme) => serveur.close(ferme));
    },
    { scope: "worker" },
  ],
});

test.use({ geolocation: POSITION });

/** Demande les trois capacités depuis le document et rend ce que le moteur répond. */
function demander(cible) {
  return cible.evaluate(async () => {
    const borne = (promesse) =>
      Promise.race([
        promesse,
        new Promise((rendre) => setTimeout(() => rendre({ erreur: "sans-reponse" }), 10_000)),
      ]);
    const media = (contraintes) =>
      borne(
        navigator.mediaDevices.getUserMedia(contraintes).then(
          (flux) => {
            const [piste] = flux.getTracks();
            piste.stop();
            return { peripherique: piste.label };
          },
          (erreur) => ({ erreur: erreur.name }),
        ),
      );
    return {
      origine: location.origin,
      // Absent hors de Chromium : l'introspection ne couvre pas la matrice.
      introspection: typeof document.featurePolicy,
      camera: await media({ video: true }),
      microphone: await media({ audio: true }),
      geolocation: await borne(
        new Promise((rendre) =>
          navigator.geolocation.getCurrentPosition(
            ({ coords }) => rendre({ latitude: coords.latitude, longitude: coords.longitude }),
            (erreur) =>
              rendre({ erreur: erreur.code === 1 ? "PERMISSION_DENIED" : erreur.message }),
          ),
        ),
      ),
    };
  });
}

const AVANT_D_AMENDER =
  "Avant d'amender l'ADR 0022 : vérifier que le témoin positif passe, puis distinguer un vrai refus " +
  "(« refusee ») d'une absence de réponse (« sans-reponse »).";

/** `accordee` seulement si la réponse vient du FAUX périphérique ; `refusee` sur un refus net. */
function verdict(moteur, capacite, reponse) {
  if (reponse.erreur === "sans-reponse") return "sans-reponse";
  if (["NotAllowedError", "PERMISSION_DENIED"].includes(reponse.erreur)) return "refusee";
  const fausse =
    capacite === "geolocation"
      ? reponse.latitude === POSITION.latitude && reponse.longitude === POSITION.longitude
      : moteur.faux[capacite].test(reponse.peripherique ?? "");
  return fausse ? "accordee" : `inattendu : ${JSON.stringify(reponse)}`;
}

async function encadrer(page, allow) {
  const element = await page.evaluateHandle(
    ({ url, sandbox, delegation }) =>
      new Promise((charge) => {
        const cadre = document.createElement("iframe");
        cadre.setAttribute("sandbox", sandbox);
        if (delegation) cadre.allow = delegation;
        cadre.onload = () => charge(cadre);
        cadre.src = url;
        document.body.append(cadre);
      }),
    { url: `${APP_ORIGIN}${CANARY_PATH}`, sandbox: SANDBOX_DU_CADRE, delegation: allow ?? null },
  );
  return element.contentFrame();
}

for (const bras of BRAS) {
  test(`Permissions-Policy : ${bras.nom}`, async ({ page, context, browserName, relais }, info) => {
    const moteur = MOTEURS[browserName];
    // Toutes origines : un refus ne peut pas venir d'une permission oubliée par le harnais.
    await context.grantPermissions(moteur.permissions);
    const origine = bras.variante ? relais : SHELL_ORIGIN;
    const suite = bras.variante ? `?variante=${bras.variante}` : "";
    const navigation = await page.goto(`${origine}/index.html${suite}`);
    const enTete = navigation.headers()["permissions-policy"] ?? null;

    const coquille = await demander(page);
    const cadre = await demander(await encadrer(page, bras.allow));

    await info.attach(`permissions-policy-${browserName}.json`, {
      body: JSON.stringify(
        {
          moteur: `${browserName} ${context.browser().version()}`,
          bras: bras.nom,
          enTete,
          allow: bras.allow ?? null,
          coquille,
          cadre,
        },
        null,
        2,
      ),
      contentType: "application/json",
    });

    // Le cadre est bien le document applicatif, et non une page d'erreur du moteur.
    expect(cadre.origine).toBe(APP_ORIGIN);
    for (const [ou, releve] of Object.entries({ coquille, cadre })) {
      const selonEnTete = moteur.appliqueLEnTete ? "refusee" : "accordee";
      const attendu = bras[ou] === "selon-en-tete" ? selonEnTete : bras[ou];
      for (const capacite of CAPACITES) {
        expect
          .soft(
            verdict(moteur, capacite, releve[capacite]),
            `${ou} : ${capacite}. ${AVANT_D_AMENDER}`,
          )
          .toBe(attendu);
      }
    }
  });
}
