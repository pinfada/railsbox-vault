import { readFile } from "node:fs/promises";

import { expect, test } from "../support/test.mjs";
import { IDENTITE_REFERENCE } from "../../src/coquille/identite-editeur.mjs";
import { IDENTIFIANT_DU_COFFRE } from "../../src/coquille/identites-du-coffre.mjs";
import { CODES_REFUS_COQUILLE as C } from "../../src/coquille/refus-de-coquille.mjs";
import { SHELL_ORIGIN } from "../../src/spike/origin-topology.mjs";
import { createManifest, serializeManifest } from "../../src/vm/volume-manifest.mjs";

const PHRASE = "une phrase pour remettre à plus tard la mise à jour du coffre";
const PREFIXE = `/distributions/github.com/${IDENTITE_REFERENCE.depot}/`;
const DELAI = 60_000;
const lireFixture = (nom) => readFile(new URL(`../fixtures/sigstore/${nom}`, import.meta.url));
const rapport = async (page) => JSON.parse(await page.locator("#coquille-rapport").textContent());

// Le Worker, l'OPFS et Sigstore sont ceux du produit. Le double de v86 déclare la réserve
// complète au vrai crochet d'avant-boot, puis relève le paquet effectivement demandé.
const MACHINE_D_EPREUVE = `
  export const demarrages = [];
  export async function bootEtVerifier(options) {
    await options.avantLeBoot({ reserveComplete: true });
    demarrages.push({
      paquet: options.runtime.disqueSysteme.paquet,
      horsConnexion: options.runtime.horsConnexion === true,
      cmdline: options.cmdline,
    });
    return {
      volume: options.volume, volumeBytes: 0, bootMilliseconds: 1, healthMilliseconds: 1,
      usedSnapshot: false, counts: { "flush-ack": 0 }, failures: [], schema: null,
      fermer: async () => null,
      requeteHttp: async () => ({ statut: 200, entetes: {}, corps: "" }),
    };
  }
`;

async function servir(context) {
  const octets = await lireFixture("reference-1.1.0.application.json");
  const bundle = await lireFixture("reference-1.1.0.sigstore.json");
  const signee = JSON.parse(octets);
  const refusee = { ...signee, application: { ...signee.application, version: "1.2.0" } };
  const origine = { mode: "signee", requetes: [], signee, octets };

  await context.route("**/src/vm/boot-de-reference.mjs", (route) =>
    route.fulfill({ contentType: "text/javascript", body: MACHINE_D_EPREUVE }),
  );
  await context.route(`**${PREFIXE}**`, (route) => {
    const nom = new URL(route.request().url()).pathname.slice(PREFIXE.length);
    origine.requetes.push(nom);
    if (origine.mode === "hors-connexion") return route.abort("internetdisconnected");
    if (nom === "latest.json") {
      return route.fulfill({ json: { tag: origine.mode === "signee" ? "v1.1.0" : "v1.2.0" } });
    }
    const corps = {
      "application.json": origine.mode === "signee" ? octets : JSON.stringify(refusee),
      "application.json.sigstore.json": origine.mode === "signee" ? bundle : null,
    }[nom];
    return corps == null
      ? route.fulfill({ status: 404, body: "" })
      : route.fulfill({ contentType: "application/json", body: corps });
  });
  return origine;
}

// Le manifeste représente une installation 1.0.0 existante. Le descripteur scellé, lui, sera
// écrit par le démarrage du produit, après le clic « Plus tard ».
async function creerLeCoffreEpingle(context, application) {
  const page = await context.newPage();
  await page.goto(`${SHELL_ORIGIN}/#ouvrir=github.com/${IDENTITE_REFERENCE.depot}`);
  await expect(page.locator("#editeur-verifie")).toContainText(IDENTITE_REFERENCE.depot, {
    timeout: DELAI,
  });
  await page.getByRole("button", { name: "Commencer", exact: true }).click();
  await page.getByLabel("Votre phrase", { exact: true }).fill(PHRASE);
  await page.getByRole("button", { name: "Créer mon coffre", exact: true }).click();
  await expect
    .poll(async () => (await rapport(page)).dephasage?.issue, { timeout: DELAI })
    .toBe("installer");

  const manifeste = serializeManifest(
    createManifest({
      runtime: { version: "0.1.0", artifact: null, minWriter: "0.1.0" },
      app: application,
      volumeSize: 536870912,
      volume: { id: IDENTIFIANT_DU_COFFRE, algorithm: "aes-256-gcm" },
    }),
  );
  await page.evaluate(async (octets) => {
    const racine = await navigator.storage.getDirectory();
    await (await racine.getDirectoryHandle("vault-artefacts")).getFileHandle("epinglage.scelle");
    const dossier = await racine.getDirectoryHandle("vault-volumes", { create: true });
    const fichier = await dossier.getFileHandle("application.manifest", { create: true });
    const flux = await fichier.createWritable();
    await flux.write(Uint8Array.from(octets));
    await flux.close();
  }, Array.from(manifeste));
  await page.close();
}

async function rouvrir(context) {
  const page = await context.newPage();
  await page.goto(`${SHELL_ORIGIN}/index.html?vue=complete`);
  await expect(page.locator("html")).toHaveAttribute("data-coquille", "prete", { timeout: DELAI });
  await page.getByLabel("Votre phrase", { exact: true }).fill(PHRASE);
  await page.click("#ouvrir-par-phrase");
  await expect
    .poll(async () => (await rapport(page)).dephasage?.issue ?? null, { timeout: DELAI })
    .not.toBeNull();
  return page;
}

async function demarrer(page, { plusTard = false } = {}) {
  if (plusTard) {
    const bouton = page.getByRole("button", { name: "Plus tard", exact: true });
    await bouton.click();
    await expect(bouton).toBeHidden();
  }
  await page.getByRole("button", { name: "Démarrer l'application", exact: true }).click();
  const etat = page.locator("#cycle-etat");
  await expect(etat).toHaveText(/^cycle:(application-demarree|demarrage-refuse)/, {
    timeout: DELAI,
  });
  return etat.textContent();
}

async function demarrages(page) {
  const worker = page.workers().find((w) => new URL(w.url()).pathname === "/runtime-worker.mjs");
  return worker.evaluate(async () => (await import("/src/vm/boot-de-reference.mjs")).demarrages);
}

async function etatGarde(page) {
  return page.evaluate(async () => {
    const racine = await navigator.storage.getDirectory();
    const artefacts = await racine.getDirectoryHandle("vault-artefacts");
    const volumes = await racine.getDirectoryHandle("vault-volumes");
    const lire = async (dossier, nom) => await (await dossier.getFileHandle(nom)).getFile();
    const scelle = await (await lire(artefacts, "descripteur.scelle")).arrayBuffer();
    const entete = new DataView(scelle);
    const texte = new TextDecoder();
    return {
      magie: texte.decode(scelle.slice(0, 8)),
      rangeLe: Number(entete.getBigUint64(8)),
      charge: JSON.parse(texte.decode(scelle.slice(20, 20 + entete.getUint32(16)))),
      epinglage: Array.from(
        new Uint8Array(await (await lire(artefacts, "epinglage.scelle")).arrayBuffer()),
      ),
      manifeste: await (await lire(volumes, "application.manifest")).text(),
    };
  });
}

async function demarrerEnLigne(context, paquetAttendu) {
  const page = await rouvrir(context);
  expect(await demarrer(page, { plusTard: true })).toBe("cycle:application-demarree");
  expect(await demarrages(page)).toEqual([
    expect.objectContaining({
      paquet: expect.objectContaining(paquetAttendu),
      horsConnexion: false,
    }),
  ]);
  const garde = await etatGarde(page);
  await page.close();
  return garde;
}

test("un coffre épinglé redémarre après « Plus tard », hors connexion puis sous une version refusée", async ({
  context,
}) => {
  const origine = await servir(context);
  const { application, paquet } = origine.signee.precedent;
  const paquetAttendu = { url: PREFIXE + paquet.nom, sha256: paquet.sha256 };
  await creerLeCoffreEpingle(context, application);

  const garde = await test.step("premier démarrage", () => demarrerEnLigne(context, paquetAttendu));
  expect(garde.magie).toBe("VLTDSC01");
  expect(garde.charge.descripteur).toMatchObject({ application, paquet });
  expect(garde.charge.descripteur).not.toHaveProperty("precedent");
  expect(garde.charge.distribution.octets).toBe(origine.octets.toString("base64"));
  const rafraichi = await test.step("une réouverture en ligne", () =>
    demarrerEnLigne(context, paquetAttendu));
  expect(rafraichi).toEqual({ ...garde, rangeLe: expect.any(Number) });
  expect(rafraichi.rangeLe).toBeGreaterThan(garde.rangeLe);

  for (const mode of ["hors-connexion", "refusee"]) {
    await test.step(mode, async () => {
      origine.mode = mode;
      origine.requetes.length = 0;
      const page = await rouvrir(context);
      const etat = await demarrer(page);
      // Relever les deux verdicts sur le code d'origine, même après le premier échec.
      expect.soft(etat, mode).toBe("cycle:application-demarree");
      if (etat === "cycle:application-demarree") {
        expect(await demarrages(page)).toEqual([
          expect.objectContaining({
            paquet: expect.objectContaining(paquetAttendu),
            horsConnexion: true,
            cmdline: expect.stringContaining(`vault.schema=${application.schema}`),
          }),
        ]);
        const { application: resultat } = await rapport(page);
        if (mode === "hors-connexion") {
          expect(resultat.horsConnexion).toMatchObject({ version: application.version });
        } else {
          expect(resultat.distributionRefusee).toMatchObject({
            code: C.distributionNonSignee,
            version: application.version,
          });
          await expect(page.locator("#version-refusee")).toBeVisible();
        }
      }
      expect(await etatGarde(page)).toEqual(rafraichi);
      expect(origine.requetes).not.toHaveLength(0);
      expect(new Set(origine.requetes)).toEqual(
        new Set(
          mode === "hors-connexion"
            ? ["latest.json"]
            : ["latest.json", "application.json", "application.json.sigstore.json"],
        ),
      );
      await page.close();
    });
  }
});

test("une copie déjà scellée après « Plus tard » se relit sans repasser en ligne", async ({
  context,
}) => {
  const origine = await servir(context);
  const { application, paquet } = origine.signee.precedent;
  const paquetAttendu = { url: PREFIXE + paquet.nom, sha256: paquet.sha256 };
  await creerLeCoffreEpingle(context, application);
  const garde = await demarrerEnLigne(context, paquetAttendu);

  origine.mode = "hors-connexion";
  const page = await rouvrir(context);
  expect(await demarrer(page)).toBe("cycle:application-demarree");
  expect(await demarrages(page)).toEqual([
    expect.objectContaining({
      paquet: expect.objectContaining(paquetAttendu),
      horsConnexion: true,
    }),
  ]);
  expect(await etatGarde(page)).toEqual(garde);
});
