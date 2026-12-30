// #238 : OPFS réel dans le Worker ; lecture croisée, éviction et altération après ouverture.
import { expect, test } from "../support/test.mjs";
import { SHELL_ORIGIN } from "../../src/spike/origin-topology.mjs";

const SOURCE = `
import { creerMagasinDArtefacts, hacherParWebCrypto, empreintesDeTranches, racineDesTranches, TRANCHE_OCTETS } from '/src/vm/magasin-d-artefacts.mjs';
import { creerLectureVerifiee } from '/src/vm/lecture-verifiee.mjs';
import { primitivesOpfs } from '/src/vm/magasin-opfs.mjs';

async function comparerCaches(options) {
  async function mesurer(cacheUneTranche) {
    const lecteur = creerLectureVerifiee({ ...options, cacheUneTranche });
    const debut = performance.now();
    for (let rang = 0; rang < 24; rang += 1) {
      await lecteur.lire((rang % 2) * TRANCHE_OCTETS, 4096);
    }
    return { ms: performance.now() - debut, ...lecteur.profil() };
  }
  // Les deux caches partagent le fichier OPFS. Leur ordre alterne après échauffement.
  await mesurer(true);
  await mesurer(false);
  const essais = [];
  for (let rang = 0; rang < 3; rang += 1) {
    const commencerAvecUne = rang % 2 === 0;
    const premier = await mesurer(commencerAvecUne);
    const second = await mesurer(!commencerAvecUne);
    essais.push(commencerAvecUne ? { une: premier, deux: second } : { une: second, deux: premier });
  }
  return essais;
}

onmessage = async ({ data: mesurer }) => {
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
    const tranches = await empreintesDeTranches(octets);
    const morceau = {octets:octets.length,sha256:await hacherParWebCrypto(octets),racine:await racineDesTranches(tranches)};
    await magasin.admettre({...morceau,octets});
    const lecteur = await magasin.ouvrirLecture(morceau);
    const avant = lectures.length;
    const plage = await lecteur.lire(TRANCHE_OCTETS - 2048,4096);
    const valide = plage.every(o => o === 41);
    const cache = lecteur.cacheOctets();
    const trancheRetenue = (await lecteur.lire(0,1))[0];
    await lecteur.lire(TRANCHE_OCTETS,1);
    await lecteur.lire(2 * TRANCHE_OCTETS,1);
    const tailleApresEviction = lecteur.cacheOctets();
    await p.ecrire(morceau.sha256,0,Uint8Array.of(42));
    let refus = '';
    try { await lecteur.lire(0,512); } catch (e) { refus = e.message; }
    rapport = {avant,valide,lectures:lectures.slice(),cache,trancheRetenue,tailleApresEviction,refus};
    if (mesurer) {
      await p.ecrire(morceau.sha256,0,Uint8Array.of(41));
      rapport.essais = await comparerCaches({
        morceau, tranches, trancheOctets:TRANCHE_OCTETS, delaiMs:20000,
        primitives:p, hacher:hacherParWebCrypto
      });
    }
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
  const mesurer = process.env.GITHUB_ACTIONS === "true";
  const rapport = await page.evaluate(
    (mesurer) =>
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
        worker.postMessage(mesurer);
      }),
    mesurer,
  );
  expect(rapport.erreur).toBeUndefined();
  expect(rapport.avant).toBe(0);
  expect(rapport.valide).toBe(true);
  expect(rapport.trancheRetenue).toBe(41);
  expect(rapport.lectures).toEqual([8388608, 8388608, 512, 8388608]);
  expect(rapport.cache).toBe(16777216);
  expect(rapport.tailleApresEviction).toBe(16777216);
  expect(rapport.refus).toContain("intégrité");
  if (mesurer) {
    expect(rapport.essais).toHaveLength(3);
    for (const { une, deux } of rapport.essais) {
      expect([une.lecturesOpfs, une.verificationsSha256]).toEqual([24, 24]);
      expect([deux.lecturesOpfs, deux.verificationsSha256]).toEqual([2, 2]);
    }
    console.info("Profil OPFS #238 (même exécutant)", JSON.stringify(rapport.essais));
  }
});
