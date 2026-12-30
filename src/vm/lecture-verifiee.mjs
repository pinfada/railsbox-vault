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
  let indexPrecedent = -1;
  const tranchesVues = new Set();
  const bilan = {
    accesTranches: 0,
    lecturesOpfs: 0,
    octetsOpfs: 0,
    lectureOpfsMs: 0,
    verificationsSha256: 0,
    verificationSha256Ms: 0,
    relectures: 0,
    relecturesEvitablesAvecDeuxTranches: 0,
  };
  return {
    async charger(index) {
      bilan.accesTranches += 1;
      if (indexCache === index) return cache;
      // Simule deux tranches LRU avec leurs seuls index, sans conserver d'octets de plus.
      if (index === indexPrecedent) bilan.relecturesEvitablesAvecDeuxTranches += 1;
      if (tranchesVues.has(index)) bilan.relectures += 1;
      indexPrecedent = indexCache;
      indexCache = -1;
      cache ??= new Uint8Array(Math.min(trancheOctets, octets));
      const debut = index * trancheOctets;
      const vue = cache.subarray(0, Math.min(trancheOctets, octets - debut));
      const debutLecture = performance.now();
      const recus = await primitives.lire(sha256, debut, vue);
      bilan.lectureOpfsMs += performance.now() - debutLecture;
      bilan.lecturesOpfs += 1;
      bilan.octetsOpfs += recus;
      if (recus !== vue.length) {
        throw new Error(`Lecture de tranche ${index} refusée : intégrité du paquet`);
      }
      const debutVerification = performance.now();
      const obtenue = await hacher(vue);
      bilan.verificationSha256Ms += performance.now() - debutVerification;
      bilan.verificationsSha256 += 1;
      if (obtenue !== tranches[index]) {
        throw new Error(`Lecture de tranche ${index} refusée : intégrité du paquet`);
      }
      indexCache = index;
      tranchesVues.add(index);
      return cache;
    },
    cacheOctets: () => cache?.byteLength ?? 0,
    profil: () => ({ ...bilan }),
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
    profil: () => cacheVerifie.profil(),
  });
}
