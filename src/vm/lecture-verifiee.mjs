// Lecture différée d'un artefact dont la LISTE a été authentifiée contre le descripteur (#238).
// Une seule tranche privée réutilisée ; les plages rendues sont des copies, jamais le cache.
const LECTURES = new WeakSet();
export const estLectureVerifiee = (valeur) => LECTURES.has(valeur);

export async function avecEcheance(operation, delaiMs) {
  let minuterie;
  try {
    return await Promise.race([
      operation,
      new Promise((_, rejeter) => {
        minuterie = setTimeout(() => rejeter(new Error("Lecture OPFS hors délai")), delaiMs);
      }),
    ]);
  } finally {
    clearTimeout(minuterie);
  }
}

function verifierPlage(debut, longueur, total, maximum) {
  if (
    !Number.isSafeInteger(debut) ||
    !Number.isSafeInteger(longueur) ||
    debut < 0 ||
    longueur < 0 ||
    longueur > maximum ||
    debut + longueur > total
  ) {
    throw new RangeError("Lecture refusée : plage invalide ou trop grande");
  }
}

function creerCache({ primitives, hacher, morceau: { sha256, octets }, tranches, trancheOctets }) {
  let cache = null;
  let indexCache = -1;
  return {
    async charger(index) {
      if (indexCache === index) return cache;
      indexCache = -1;
      cache ??= new Uint8Array(Math.min(trancheOctets, octets));
      const debut = index * trancheOctets;
      const vue = cache.subarray(0, Math.min(trancheOctets, octets - debut));
      if (
        (await primitives.lire(sha256, debut, vue)) !== vue.length ||
        (await hacher(vue)) !== tranches[index]
      ) {
        throw new Error(`Lecture de tranche ${index} refusée : intégrité du paquet`);
      }
      indexCache = index;
      return cache;
    },
    cacheOctets: () => cache?.byteLength ?? 0,
  };
}

async function lirePlage(cacheVerifie, trancheOctets, debut, longueur) {
  const sortie = new Uint8Array(longueur);
  let copie = 0;
  while (copie < longueur) {
    const position = debut + copie;
    const index = Math.floor(position / trancheOctets);
    const cache = await cacheVerifie.charger(index);
    const offset = position % trancheOctets;
    const fin = Math.min(cache.length, offset + longueur - copie);
    sortie.set(cache.subarray(offset, fin), copie);
    copie += fin - offset;
  }
  return sortie;
}

function authentifier(lecture) {
  LECTURES.add(lecture);
  return Object.freeze(lecture);
}

export function creerLectureVerifiee(options) {
  const {
    morceau: { sha256, octets },
    trancheOctets,
    delaiMs,
  } = options;
  const cacheVerifie = creerCache(options);
  let erreur = null;
  let file = Promise.resolve();

  return authentifier({
    byteLength: octets,
    sha256,
    async lire(debut, longueur) {
      verifierPlage(debut, longueur, octets, trancheOctets);
      const resultat = file.then(() => {
        if (erreur) throw erreur;
        return avecEcheance(lirePlage(cacheVerifie, trancheOctets, debut, longueur), delaiMs);
      });
      file = resultat.then(
        () => {},
        (cause) => {
          erreur ??= cause;
        },
      );
      return resultat;
    },
    cacheOctets: () => cacheVerifie.cacheOctets(),
  });
}
