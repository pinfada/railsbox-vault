// Le RELAIS DE MÊME ORIGINE des distributions signées (#347, tranche 4 ; ADR 0059 § 8).
//
// La coquille sert `connect-src 'self'` (ADR 0013) et son Service Worker refuse toute autre origine
// (ADR 0048 § 4). Les distributions tierces passent donc par un chemin de MÊME ORIGINE :
//
//     /distributions/github.com/<owner>/<repo>/<fichier>
//       → relayé vers https://<owner>.github.io/<repo>/artifacts/<fichier>
//
// Ce module porte les règles pures du relais :
//  - revalidation fermée de `<owner>`, `<repo>` et `<fichier>` (sans `%`, `..`, sous-dossier ni query) ;
//  - dérivation unique de l'URL amont `https://<owner>.github.io/<repo>/artifacts/<fichier>` ;
//  - en-têtes imposés sur toute réponse (`Content-Security-Policy: default-src 'none'`, `Content-Type`
//    de données, `nosniff`, `same-origin`, `no-store, no-transform`, `no-referrer`) ;
//  - chargeur côté coquille (`recupererParRelais`) : même origine stricte, `redirect: "manual"`,
//    `credentials: "omit"`, refus de toute redirection, origine tierce ou type MIME exécutable.

import { PREFIXE_RELAIS_DISTRIBUTION, estUnDepotDeDistribution } from "./lien-distribution.mjs";

const FICHIERS_JSON = Object.freeze(
  new Set(["application.json", "application.json.sigstore.json", "latest.json"]),
);
const NOM_FICHIER_ADMIS = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const TYPES_EXECUTABLES = /(javascript|ecmascript|wasm|html|xml|css)/i;

function contientCaractereInterdit(texte) {
  if (/[\s\\]/.test(texte)) return true;
  for (let i = 0; i < texte.length; i += 1) {
    const code = texte.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

const refus = (raison) => Object.freeze({ ok: false, raison });

/** Vrai ssi `fichier` est un nom de fichier plat admis par le relais (sans `..`, `/` ni `%`). */
export function estUnFichierDuRelais(fichier) {
  if (typeof fichier !== "string") return false;
  if (FICHIERS_JSON.has(fichier)) return true;
  return NOM_FICHIER_ADMIS.test(fichier) && !fichier.includes("..");
}

/**
 * Résout et valide un chemin du relais `/distributions/github.com/<owner>/<repo>/<fichier>`.
 * Rend `{ ok: true, owner, repo, depot, fichier, urlAmont, contentType }` ou `{ ok: false, raison }`.
 *
 * @param {unknown} chemin
 */
export function resoudreCibleDuRelais(chemin) {
  if (typeof chemin !== "string") return refus("chemin-invalide");
  if (chemin.includes("%") || chemin.includes("?") || chemin.includes("#")) {
    return refus("caracteres-interdits");
  }
  if (contientCaractereInterdit(chemin)) return refus("caracteres-interdits");
  if (!chemin.startsWith(PREFIXE_RELAIS_DISTRIBUTION)) return refus("prefixe-invalide");
  const reste = chemin.slice(PREFIXE_RELAIS_DISTRIBUTION.length);
  const morceaux = reste.split("/");
  if (morceaux.length !== 3) return refus("profondeur-invalide");
  const [owner, repo, fichier] = morceaux;
  const depot = `${owner}/${repo}`;
  if (!estUnDepotDeDistribution(depot)) return refus("depot-invalide");
  if (!estUnFichierDuRelais(fichier)) return refus("fichier-invalide");
  const hote = `${owner.toLowerCase()}.github.io`;
  const urlAmont = `https://${hote}/${repo}/artifacts/${fichier}`;
  const verifiee = new URL(urlAmont);
  if (
    verifiee.origin !== `https://${hote}` ||
    verifiee.pathname !== `/${repo}/artifacts/${fichier}`
  ) {
    return refus("cible-invalide");
  }
  const contentType = FICHIERS_JSON.has(fichier)
    ? "application/json; charset=utf-8"
    : "application/octet-stream";
  return Object.freeze({
    ok: true,
    owner,
    repo,
    depot,
    fichier,
    urlAmont: verifiee.href,
    contentType,
  });
}

/** Les en-têtes de sécurité imposés par le relais (ADR 0059 § 8). */
export function enTetesDeReponseDuRelais(contentType = "application/octet-stream") {
  return Object.freeze({
    "Content-Type": contentType,
    "Content-Security-Policy": "default-src 'none'",
    "X-Content-Type-Options": "nosniff",
    "Cross-Origin-Resource-Policy": "same-origin",
    "Cache-Control": "no-store, no-transform",
    "Referrer-Policy": "no-referrer",
  });
}

function estRedirection(reponse) {
  return reponse.type === "opaqueredirect" || (reponse.status >= 300 && reponse.status < 400);
}

function origineDeLaReponseEtrangere(reponse, origineAttendue) {
  if (typeof origineAttendue !== "string" || origineAttendue === "") return false;
  if (typeof reponse.url !== "string" || reponse.url === "") return false;
  try {
    return new URL(reponse.url).origin !== origineAttendue;
  } catch {
    return true;
  }
}

/** Borne les octets décodés par fetch, même sans Content-Length ou avec compression. */
async function lireOctetsBornes(reponse, tailleMax) {
  if (Number(reponse.headers?.get?.("Content-Length")) > tailleMax) return null;
  if (reponse.body === null) return new Uint8Array(0);
  const lecteur = reponse.body.getReader();
  const octets = new Uint8Array(tailleMax);
  let taille = 0;
  try {
    for (;;) {
      const { done, value } = await lecteur.read();
      if (done) return octets.slice(0, taille);
      if (taille + value.byteLength > tailleMax) {
        // Ne pas attendre la libération du flux pour publier le refus.
        void lecteur.cancel().catch(() => {});
        return null;
      }
      octets.set(value, taille);
      taille += value.byteLength;
    }
  } finally {
    lecteur.releaseLock();
  }
}

/**
 * Charge une ressource depuis le relais de même origine côté coquille, avec refus strict :
 *  - chemin hors grammaire du relais → refus sans `fetch` ;
 *  - `redirect: "manual"`, `credentials: "omit"`, `cache: "no-store"` ;
 *  - redirection (`opaqueredirect` ou 3xx) → refus ;
 *  - réponse provenant d'une autre origine (`reponse.url`) → refus ;
 *  - type MIME exécutable (script, wasm, html, xml, css) → refus.
 *
 * Avec `tailleMax`, le corps est lu sous le même délai et rendu sous forme d'octets.
 *
 * @param {{ chemin: string, origine?: string | null, recuperer?: typeof fetch,
 *           delaiMs?: number, tailleMax?: number }} entrees
 */
export async function recupererParRelais({
  chemin,
  origine = globalThis.location?.origin ?? null,
  recuperer = globalThis.fetch,
  delaiMs = 15_000,
  tailleMax,
}) {
  if (!resoudreCibleDuRelais(chemin).ok) return refus("chemin-refuse");
  const controleur = new AbortController();
  const minuterie = setTimeout(() => controleur.abort(), delaiMs);
  let termine = false;
  try {
    const reponse = await recuperer(chemin, {
      cache: "no-store",
      credentials: "omit",
      redirect: "manual",
      signal: controleur.signal,
    });
    if (estRedirection(reponse)) return refus("redirection");
    if (origineDeLaReponseEtrangere(reponse, origine)) return refus("origine-tierce");
    const type = reponse.headers?.get?.("Content-Type") ?? "";
    if (TYPES_EXECUTABLES.test(type)) return refus("type-executable");
    if (tailleMax === undefined || !reponse.ok) {
      termine = tailleMax === undefined;
      return Object.freeze({ ok: true, reponse });
    }
    const octets = await lireOctetsBornes(reponse, tailleMax);
    if (octets === null) return refus("taille-depassee");
    termine = true;
    return Object.freeze({ ok: true, reponse, octets });
  } catch (erreur) {
    if (controleur.signal.aborted) return refus("delai-depasse");
    return Object.freeze({ ok: false, raison: "reseau", erreur });
  } finally {
    clearTimeout(minuterie);
    if (!termine) controleur.abort();
  }
}
