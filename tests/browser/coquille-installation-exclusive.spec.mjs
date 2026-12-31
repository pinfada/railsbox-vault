// #408 : le vrai FileSystemSyncAccessHandle reste détenu, y compris face à un autre Worker.
import { createHash } from "node:crypto";
import { expect, test } from "../support/test.mjs";
import { SHELL_ORIGIN } from "../../src/spike/origin-topology.mjs";

const EMPREINTE_GRAINE = createHash("sha256").update(new Uint8Array(8192).fill(91)).digest("hex");

const SOURCE = `
import { installerSiNecessaire } from '/src/coquille/application-de-reference.mjs';
import { daterCreationContinue } from '/src/vm/opfs-creation-continue.mjs';
import { openOpfsVolume } from '/src/vm/opfs-block-backend.mjs';
import { openOpfsSyncAccess } from '/src/vm/opfs-sync-access.mjs';
import { writeVolumeManifest } from '/src/vm/opfs-volume-open.mjs';
import { verserFluxDansVolume } from '/src/vm/versement-de-disque.mjs';
const graine = new Uint8Array(8192).fill(91);
const sha = ${JSON.stringify(EMPREINTE_GRAINE)};
const descripteur = {
  runtime: {version:'0.1.0'}, application:{id:'exclusive',version:'1.0.0',schema:'1'},
  prefixeDesArtefacts:'/', graine:{nom:'graine',octets:8192,disqueOctets:8192,sha256:sha}
};
let continuer;
const pause = async phase => {
  postMessage({phase});
  await new Promise(resolve => { continuer = resolve; });
};
onmessage = async ({data}) => {
  if (data === 'continuer') return continuer();
  if (data === 'sonder') {
    try {
      const handle = await openOpfsSyncAccess('application');
      handle.close(); postMessage({sonde:'libre'});
    } catch (e) { postMessage({sonde:e.code ?? e.name}); }
    return;
  }
  try {
    const resultat = await installerSiNecessaire({
      descripteur, cleDeVolume:async()=>new Uint8Array(32).fill(17),
      libererLaPlace:async()=>{},
      ouvrir:async options => {
        const backend = await openOpfsVolume(options);
        backend.empreinteDuFichier = () => { throw Error('relecture complète'); };
        return backend;
      },
      verser:async (backend,url,options) => {
        const rendu = await verserFluxDansVolume(backend,url,{
          ...options,recuperer:async()=>new Response(graine)
        });
        await pause('versement'); return rendu;
      },
      dater:async options => { await daterCreationContinue(options); await pause('datation'); },
      inscrire:async (...args) => { await writeVolumeManifest(...args); await pause('manifeste'); }
    });
    postMessage({resultat});
  } catch (e) { postMessage({erreur:e.code ?? e.message, interrompue:e.installationInterrompue}); }
};
`;

async function ouvrirLeBanc(page) {
  await page.route("**/installation-exclusive-worker.mjs", (route) =>
    route.fulfill({ contentType: "text/javascript", body: SOURCE }),
  );
  await page.goto(SHELL_ORIGIN);
  await page.evaluate(() => {
    window.releves = [];
    window.creerSonde = () => {
      const worker = new Worker("/installation-exclusive-worker.mjs", { type: "module" });
      worker.onmessage = ({ data }) => window.releves.push(data);
      return worker;
    };
    window.installateur = window.creerSonde();
    window.installateur.postMessage("installer");
  });
}

async function attendre(page, phase) {
  await expect.poll(() => page.evaluate(() => window.releves)).toContainEqual({ phase });
}

async function sonder(page, attendu) {
  await page.evaluate(() => {
    window.sonde = window.creerSonde();
    window.sonde.postMessage("sonder");
  });
  await expect.poll(() => page.evaluate(() => window.releves)).toContainEqual({ sonde: attendu });
  await page.evaluate(() => {
    window.sonde.terminate();
    window.releves = window.releves.filter((r) => !r.sonde);
  });
}

test("#408 : exclusivité conservée au versement, à la racine et au manifeste", async ({
  page,
  browserName,
}) => {
  test.skip(browserName !== "chromium", "contrat OPFS réel : campagne Chromium de #408");
  await ouvrirLeBanc(page);
  for (const phase of ["versement", "datation", "manifeste"]) {
    await attendre(page, phase);
    await sonder(page, "VAULT_STORAGE_BUSY");
    await page.evaluate(() => window.installateur.postMessage("continuer"));
  }
  await expect
    .poll(() => page.evaluate(() => window.releves.some((r) => r.resultat?.installee)))
    .toBe(true);
  await sonder(page, "libre");
  await page.evaluate(() => window.installateur.terminate());
});

for (const coupure of ["versement", "datation"]) {
  test(`#408 : Worker tué après ${coupure}, installation refusée à la réouverture`, async ({
    page,
    browserName,
  }) => {
    test.skip(browserName !== "chromium", "contrat OPFS réel : campagne Chromium de #408");
    await ouvrirLeBanc(page);
    await attendre(page, "versement");
    if (coupure === "datation") {
      await page.evaluate(() => window.installateur.postMessage("continuer"));
      await attendre(page, "datation");
    }
    await page.evaluate(() => window.installateur.terminate());
    await sonder(page, "libre");
    await page.evaluate(() => {
      window.installateur = window.creerSonde();
      window.installateur.postMessage("installer");
    });
    await expect
      .poll(() => page.evaluate(() => window.releves))
      .toContainEqual({
        erreur: "VAULT_COQUILLE_VOLUME_APPLICATIF_SANS_MANIFESTE",
        interrompue: true,
      });
    await page.evaluate(() => window.installateur.terminate());
  });
}
