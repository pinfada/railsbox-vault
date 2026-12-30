// Les CROCHETS après la restauration d'un instantané distribué (#349, ADR 0058, décision 3).
//
// Une mémoire distribuée est la MÊME pour tous les coffres : générateur du noyau, générateurs de
// Ruby et d'OpenSSL dans Puma, horloge, `secret_key_base` de la fabrication. Ces crochets la rendent
// unique, dans cet ordre, et l'ordre est la correction :
//
//  1. `horloge`  — l'heure de l'hôte : tout ce qui suit est daté juste ;
//  2. `entropie` — 64 octets de `crypto.getRandomValues`, crédités puis RNDRESEEDCRNG : le CRNG du
//     noyau repart d'un état que personne d'autre ne tient ;
//  3. `secret`   — un `secret_key_base` tiré DANS le guest, APRÈS le réensemencement (sinon il
//     sortirait du générateur cloné), repris par Rails dans Puma avec ses dérivés, et Ruby comme
//     OpenSSL réensemencés — les fils de Puma compris (propagation du DRBG primaire) ;
//  4. `liberer`  — la barrière du guest tombe ; puis, seulement, celle de l'hôte.
//
// Chaque réponse est CONTRÔLÉE. Un crochet refusé, muet ou qui rend autre chose que ce qu'il doit
// lève une erreur marquée `repliAFroid` : la barrière reste posée, la session est fermée, et la
// coquille démarre à froid. Il n'y a pas de coffre « à moitié réensemencé ».

const OCTETS_D_ENTROPIE = 64;
const CONDENSAT = /^[0-9a-f]{16}$/;
const DELAI_DU_SECRET_MS = 90_000;
const DELAI_D_UN_CROCHET_MS = 30_000;

/** L'échec d'un crochet : le boot à froid est la seule suite. */
export function echecDuCrochet(op, cause) {
  return Object.assign(
    new Error(`crochet « ${op} » en échec après restauration : ${cause?.message ?? cause}`),
    { repliAFroid: true, crochet: op, cause },
  );
}

function enBase64(octets) {
  let binaire = "";
  for (const octet of octets) binaire += String.fromCharCode(octet);
  return btoa(binaire);
}

async function jouer(session, op, args, exiger, delaiMs = DELAI_D_UN_CROCHET_MS) {
  let reponse;
  try {
    reponse = await session.controle(op, args, { timeoutMs: delaiMs });
  } catch (erreur) {
    throw echecDuCrochet(op, erreur);
  }
  const motif = exiger(reponse);
  if (motif !== null) throw echecDuCrochet(op, motif);
  return reponse;
}

/**
 * JOUE les crochets, puis lève la barrière. Rend un compte rendu À PLAT : des condensats et des
 * échantillons d'aléa, jamais une clé.
 *
 * @param {{ controle: Function, libererLesRequetes: () => void }} session
 * @param {{ aleatoire?: (n: number) => Uint8Array, maintenant?: () => number }} [sources]
 */
export async function jouerLesCrochets(
  session,
  {
    aleatoire = (n) => globalThis.crypto.getRandomValues(new Uint8Array(n)),
    maintenant = Date.now,
    apresReensemencement = async () => {},
  } = {},
) {
  const debut = performance.now();
  await jouer(session, "horloge", { epochMs: Math.trunc(maintenant()) }, () => null);
  const octets = aleatoire(OCTETS_D_ENTROPIE);
  const entropie = await jouer(session, "entropie", { octets: enBase64(octets) }, (r) =>
    r?.credites === OCTETS_D_ENTROPIE * 8 ? null : `${r?.credites} bits crédités`,
  );
  octets.fill(0);
  const secret = await jouer(
    session,
    "secret",
    {},
    (r) => (CONDENSAT.test(String(r?.secret)) ? null : "aucun secret neuf rendu"),
    DELAI_DU_SECRET_MS,
  );
  await apresReensemencement();
  await jouer(session, "liberer", {}, (r) =>
    r?.retenues === false ? null : "la barrière du guest tient",
  );
  session.libererLesRequetes();
  return {
    crochetsMs: Number((performance.now() - debut).toFixed(1)),
    secret: secret.secret,
    cleCookie: secret.ruby?.cle_cookie ?? null,
    aleaNoyau: entropie.urandom ?? null,
    aleaOpenssl: secret.ruby?.openssl ?? null,
    aleaSecureRandom: secret.ruby?.securerandom ?? null,
  };
}
