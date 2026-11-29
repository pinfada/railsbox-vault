import { createHash } from "node:crypto";

/** Télécharge un micrologiciel épinglé ; une panne réseau ne laisse pas la fabrication attendre. */
export async function telechargerMicrologiciel(
  attendu,
  { recuperer = fetch, delaiMs = 30000 } = {},
) {
  if (!Number.isInteger(delaiMs) || delaiMs < 1) throw new Error("Délai réseau invalide.");
  const controleur = new AbortController();
  const minuterie = setTimeout(() => controleur.abort(), delaiMs);
  let contenu;
  let statutRefuse = null;
  try {
    const reponse = await recuperer(attendu.url, { signal: controleur.signal });
    if (!reponse.ok) {
      statutRefuse = reponse.status;
      throw new Error(`HTTP ${reponse.status}`);
    }
    contenu = Buffer.from(await reponse.arrayBuffer());
  } catch (erreur) {
    const raison = controleur.signal.aborted
      ? "délai dépassé"
      : statutRefuse === null
        ? "réseau indisponible"
        : `serveur indisponible : HTTP ${statutRefuse}`;
    throw new Error(
      `Impossible de récupérer le micrologiciel (${raison}). Vérifiez votre connexion et réessayez.`,
      {
        cause: erreur,
      },
    );
  } finally {
    clearTimeout(minuterie);
  }
  if (
    contenu.byteLength !== attendu.byteSize ||
    createHash("sha256").update(contenu).digest("hex") !== attendu.sha256
  )
    throw new Error("Le micrologiciel téléchargé ne correspond pas à son empreinte attendue.");
  return contenu;
}
