// Ce module est incorporé à la Pages Function avec le catalogue exact de la publication.
export function routeDesArtefactsR2(objets) {
  return async ({ request, env, next }) => {
    const chemin = new URL(request.url).pathname;
    if (!Object.hasOwn(objets, chemin)) return next();
    const { cle, octets, enTetes } = objets[chemin];
    const headers = new Headers(enTetes);
    // Le format gzip appartient au fichier. Le navigateur doit livrer les octets compressés à Vault.
    headers.set("Content-Type", "application/octet-stream");
    headers.delete("Content-Encoding");
    headers.set("Cache-Control", "no-store, no-transform");
    if (request.method !== "GET" && request.method !== "HEAD") {
      headers.set("Allow", "GET, HEAD");
      return new Response(null, { status: 405, headers });
    }
    const lecture = request.method === "HEAD" ? "head" : "get";
    let objet;
    try {
      objet = await env.VAULT_ARTEFACTS[lecture](cle);
    } catch {
      return new Response(null, { status: 503, headers });
    }
    if (!objet) return new Response(null, { status: 404, headers });
    if (objet.size !== octets) {
      await objet.body?.cancel().catch(() => {});
      return new Response(null, { status: 502, headers });
    }
    headers.set("Content-Length", String(octets));
    return new Response(lecture === "head" ? null : objet.body, { headers, encodeBody: "manual" });
  };
}
