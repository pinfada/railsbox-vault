// Ce module autonome est incorporé à la Pages Function du relais de distributions (ADR 0059 § 8).
// Il ne suit aucune redirection, ne transmet ni cookie ni en-tête client, revalide strictement
// `<owner>`, `<repo>` et `<fichier>` selon la grammaire fermée du § 6, et impose `Content-Type` et
// `Content-Security-Policy: default-src 'none'`.

const PREFIXE_RELAIS = "/distributions/github.com/";
const FICHIERS_JSON = new Set([
  "application.json",
  "application.json.sigstore.json",
  "latest.json",
]);
const MOTIF_OWNER = /^[A-Za-z0-9-]{1,39}$/;
const MOTIF_REPO = /^[A-Za-z0-9._-]{1,100}$/;
const MOTIF_FICHIER = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

function contientCaractereInterdit(texte) {
  if (/[\s\\]/.test(texte)) return true;
  for (let i = 0; i < texte.length; i += 1) {
    const code = texte.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

function enTetesRelais(contentType = "application/octet-stream") {
  return new Headers({
    "Content-Type": contentType,
    "Content-Security-Policy": "default-src 'none'",
    "X-Content-Type-Options": "nosniff",
    "Cross-Origin-Resource-Policy": "same-origin",
    "Cache-Control": "no-store, no-transform",
    "Referrer-Policy": "no-referrer",
  });
}

function cibleDuRelais(urlBrute) {
  let url;
  try {
    url = new URL(urlBrute);
  } catch {
    return null;
  }
  if (url.search !== "" || url.hash !== "") return null;
  const chemin = url.pathname;
  if (chemin.includes("%") || contientCaractereInterdit(chemin)) return null;
  if (!chemin.startsWith(PREFIXE_RELAIS)) return null;
  const morceaux = chemin.slice(PREFIXE_RELAIS.length).split("/");
  if (morceaux.length !== 3) return null;
  const [owner, repo, fichier] = morceaux;
  if (!MOTIF_OWNER.test(owner) || owner.startsWith("-") || owner.endsWith("-")) return null;
  if (!MOTIF_REPO.test(repo) || repo === "." || repo === "..") return null;
  const estJson = FICHIERS_JSON.has(fichier);
  if (!estJson && (!MOTIF_FICHIER.test(fichier) || fichier.includes(".."))) return null;
  const hote = `${owner.toLowerCase()}.github.io`;
  const amont = new URL(`https://${hote}/${repo}/artifacts/${fichier}`);
  if (amont.origin !== `https://${hote}` || amont.pathname !== `/${repo}/artifacts/${fichier}`) {
    return null;
  }
  return {
    urlAmont: amont.href,
    contentType: estJson ? "application/json; charset=utf-8" : "application/octet-stream",
  };
}

export function routeDesDistributions({ recuperer = globalThis.fetch } = {}) {
  return async ({ request }) => {
    const headers = enTetesRelais();
    if (request.method !== "GET" && request.method !== "HEAD") {
      headers.set("Allow", "GET, HEAD");
      return new Response(null, { status: 405, headers });
    }
    const cible = cibleDuRelais(request.url);
    if (cible === null) return new Response(null, { status: 400, headers });
    let amont;
    try {
      amont = await recuperer(cible.urlAmont, {
        method: request.method,
        headers: new Headers(),
        redirect: "manual",
      });
    } catch {
      return new Response(null, { status: 502, headers });
    }
    if (amont.status === 404) {
      await amont.body?.cancel?.().catch(() => {});
      return new Response(null, { status: 404, headers });
    }
    if (amont.type === "opaqueredirect" || amont.status !== 200) {
      await amont.body?.cancel?.().catch(() => {});
      return new Response(null, { status: 502, headers });
    }
    const reponseHeaders = enTetesRelais(cible.contentType);
    return new Response(request.method === "HEAD" ? null : amont.body, {
      status: 200,
      headers: reponseHeaders,
      encodeBody: "manual",
    });
  };
}
