// #238 : OPFS réel dans le Worker ; lecture croisée, éviction et altération après ouverture.
import { expect, test } from "../support/test.mjs";
import { SHELL_ORIGIN } from "../../src/spike/origin-topology.mjs";

const SOURCE = `
import { creerMagasinDArtefacts, hacherParWebCrypto, empreintesDeTranches, racineDesTranches, TRANCHE_OCTETS } from '/src/vm/magasin-d-artefacts.mjs';
import { primitivesOpfs } from '/src/vm/magasin-opfs.mjs';
onmessage = async () => {
  const racine = await navigator.storage.getDirectory();
  const dossier = await racine.getDirectoryHandle('epreuve-paquet-differe', {create:true});
  let rapport;
  try {
    const p = primitivesOpfs(async () => dossier);
    const lectures = [];
    const lire = p.lire;
    p.lire = async (nom, position, cible) => { if (!nom.endsWith('.tranches')) lectures.push(cible.length); return lire(nom,position,cible); };
    const magasin = creerMagasinDArtefacts({primitives:p});
    const octets = new Uint8Array(TRANCHE_OCTETS * 2 + 512).fill(41);
    const morceau = {octets:octets.length,sha256:await hacherParWebCrypto(octets),racine:await racineDesTranches(await empreintesDeTranches(octets))};
    await magasin.admettre({...morceau,octets});
    const lecteur = await magasin.ouvrirLecture(morceau);
    const avant = lectures.length;
    const plage = await lecteur.lire(TRANCHE_OCTETS - 2048,4096);
    const valide = plage.every(o => o === 41);
    await p.ecrire(morceau.sha256,0,Uint8Array.of(42));
    let refus = '';
    try { await lecteur.lire(0,512); } catch (e) { refus = e.message; }
    rapport = {avant,valide,lectures,cache:lecteur.cacheOctets(),refus};
  } catch (e) { rapport = {erreur:e.message}; }
  finally { await racine.removeEntry('epreuve-paquet-differe',{recursive:true}); }
  postMessage(rapport);

};
`;

test("#238 : tranches OPFS authentifiées avant remise, cache borné et corruption refusée", async ({
  page,
  browserName,
}) => {
  test.skip(browserName !== "chromium", "contrat OPFS réel : campagne Chromium de #238");
  await page.route("**/paquet-differe-worker.mjs", (route) =>
    route.fulfill({ contentType: "text/javascript", body: SOURCE }),
  );
  await page.goto(SHELL_ORIGIN);
  const rapport = await page.evaluate(
    () =>
      new Promise((resolve, reject) => {
        const worker = new Worker("/paquet-differe-worker.mjs", { type: "module" });
        worker.onmessage = ({ data }) => {
          worker.terminate();
          resolve(data);
        };
        worker.onerror = (e) => {
          worker.terminate();
          reject(new Error(e.message));
        };
        worker.postMessage("lire");
      }),
  );
  expect(rapport.erreur).toBeUndefined();
  expect(rapport.avant).toBe(0);
  expect(rapport.valide).toBe(true);
  expect(rapport.lectures).toEqual([8388608, 8388608, 8388608]);
  expect(rapport.cache).toBe(8388608);
  expect(rapport.refus).toContain("intégrité");
});
