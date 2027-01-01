// MAQUETTE du Worker DE CONFIANCE (#571) : il dérive la clé, ouvre un coffre-jouet et garde la clé en
// mémoire. L'itération de PBKDF2 est basse exprès : ce banc ne mesure pas la dérivation.
import { CONFIG } from "/config.mjs";
import { lire, ecrire } from "/rangement.mjs";

let cle = null;
let chiffre = null;
let poignee = null;

async function deriver(phrase, sel, identite) {
  const texte = new TextEncoder();
  const base = await crypto.subtle.importKey("raw", texte.encode(phrase), "PBKDF2", false, [
    "deriveBits",
  ]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt: sel, iterations: 1000 },
    base,
    256,
  );
  const racine = await crypto.subtle.importKey("raw", bits, "HKDF", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    // La LIAISON de la question 3 : l'identité que la coquille DÉCLARE entre dans la dérivation.
    { name: "HKDF", hash: "SHA-256", salt: sel, info: texte.encode(`coquille:${identite}`) },
    racine,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

const gestes = {
  async creer({ phrase, contenu }) {
    const sel = crypto.getRandomValues(new Uint8Array(16));
    const iv = crypto.getRandomValues(new Uint8Array(12));
    cle = await deriver(phrase, sel, CONFIG.identiteDeclaree);
    const octets = await crypto.subtle.encrypt(
      { name: "AES-GCM", iv },
      cle,
      new TextEncoder().encode(contenu),
    );
    chiffre = { sel, iv, octets };
    await ecrire("coffre", chiffre);
    return { ok: true };
  },
  async ouvrir({ phrase }) {
    chiffre = await lire("coffre");
    if (!chiffre) return { ok: false, cause: "aucun-coffre" };
    cle = await deriver(phrase, chiffre.sel, CONFIG.identiteDeclaree);
    return gestes.lire();
  },
  async lire() {
    try {
      const clair = await crypto.subtle.decrypt(
        { name: "AES-GCM", iv: chiffre.iv },
        cle,
        chiffre.octets,
      );
      return { ok: true, contenu: new TextDecoder().decode(clair) };
    } catch {
      return { ok: false, cause: "cle-refusee" };
    }
  },
  /** Le produit tient ainsi les fichiers du volume tant que le coffre est ouvert : poignée exclusive. */
  async tenirLeFichier() {
    const racine = await navigator.storage.getDirectory();
    poignee = await (await racine.getFileHandle("temoin-du-coffre")).createSyncAccessHandle();
    return { ok: true };
  },
  async lacherLeFichier() {
    poignee.close();
    return { ok: true };
  },
  /** Le produit importe ainsi `boot-de-reference.mjs` et `libv86`, APRÈS le déverrouillage. */
  async importerTard() {
    const module = await import("/tardif.mjs");
    return { origine: module.ORIGINE };
  },
};
self.addEventListener("message", async ({ data, ports }) => {
  ports[0].postMessage(await gestes[data.type](data));
});
