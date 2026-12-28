// Un téléchargement qui rejoue un échec PASSAGER, et seulement lui (#452).
//
// `npm run vm:fetch` prenait un seul 503 du CDN pour un verdict : le 27 et le 28/12/2026, trois lots
// de « Reprise MVP » et un job d'« Intégration VM » sont tombés sur « 503 Backend.max_conn reached »
// de raw.githubusercontent.com, avant toute épreuve, pendant que les autres jobs du même run
// recevaient le même fichier.
//
// Ce qui est rejoué : une réponse 5xx, un 429, une erreur de transport (`fetch` qui rejette). Ce qui
// ne l'est PAS : toute autre réponse en échec (404, 403…) — l'adresse est épinglée, une absence est
// un fait, pas un aléa. La vérification d'empreinte reste à l'appelant et n'est pas touchée : un
// octet faux n'est jamais « rejoué jusqu'à ce qu'il passe » ici.
//
// Module SANS effet au chargement : `tests/unit/telechargement-rejoue.test.mjs` l'exécute.

/** Tentatives, la première comprise. */
export const TENTATIVES_DE_TELECHARGEMENT = 4;
/** Attente avant la 2e, la 3e puis la 4e tentative : 14 s au plus, en tout. */
export const ATTENTES_MS = Object.freeze([2_000, 4_000, 8_000]);

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Une réponse HTTP en échec vaut-elle une nouvelle tentative ? */
export function estPassager(statut) {
  return statut === 429 || (statut >= 500 && statut <= 599);
}

/**
 * @param {string} url
 * @param {{ recuperer?: typeof fetch, attendre?: (ms: number) => Promise<void>,
 *   journal?: (ligne: string) => void, tentatives?: number, attentesMs?: readonly number[] }} [options]
 * @returns {Promise<Uint8Array>}
 */
export async function telecharger(
  url,
  {
    recuperer = fetch,
    attendre = pause,
    journal = () => {},
    tentatives = TENTATIVES_DE_TELECHARGEMENT,
    attentesMs = ATTENTES_MS,
  } = {},
) {
  for (let tentative = 1; ; tentative += 1) {
    let motif;
    try {
      const reponse = await recuperer(url, { redirect: "follow" });
      if (reponse.ok) return new Uint8Array(await reponse.arrayBuffer());
      motif = `${reponse.status} ${reponse.statusText}`.trim();
      if (!estPassager(reponse.status)) {
        throw Object.assign(new Error(`Téléchargement refusé (${motif}) : ${url}`), {
          definitif: true,
        });
      }
    } catch (erreur) {
      if (erreur.definitif) throw erreur;
      // Erreur de transport, ou corps interrompu en cours de lecture.
      motif ??= `transport : ${erreur.cause?.code ?? erreur.message}`;
    }
    if (tentative >= tentatives) {
      throw new Error(`Téléchargement refusé (${motif}) après ${tentatives} tentatives : ${url}`);
    }
    const attenteMs = attentesMs[Math.min(tentative - 1, attentesMs.length - 1)];
    journal(
      `  échec passager (${motif}), tentative ${tentative} sur ${tentatives} ; nouvelle tentative dans ${attenteMs / 1000} s`,
    );
    await attendre(attenteMs);
  }
}
