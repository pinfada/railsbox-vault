// Codec du pont série `@VLT1`, côté hôte.
//
// Le guest n'a pas de réseau émulé : une requête HTTP vers Rails traverse le
// port série sous forme de lignes ASCII. Ce module ne connaît ni v86 ni Node :
// il transforme des requêtes en lignes et des lignes en réponses, ce qui le rend
// vérifiable par `tests/unit/serial-protocol.test.mjs` sans démarrer de VM.
//
// Le protocole est décrit en tête de
// `tools/build-reference-image/guest/serial-bridge.py`, qui en est l'autre
// moitié. Son principe est repris de RailsBox Live (MIT, commit
// a36baf0bcbdec65ca3749ba1fb6d7b94e4abd594) et volontairement réduit : ni
// horloge, ni environnement, ni redémarrage.

import { PLAFOND_CORPS_DE_REPONSE_OCTETS } from "../coquille/relais-http.mjs";

export const MAGIC = "@VLT1";

/** Multiple de 4 : chaque tranche base64 reste décodable isolément. */
export const TAILLE_TRANCHE = 8000;

/** La charge DAT du pont, plus le préfixe, l'identifiant et le retour chariot. */
const MARGE_TRAME_SERIE = 64;
const PLAFOND_LIGNE_SERIE = TAILLE_TRANCHE + MARGE_TRAME_SERIE;

/**
 * Le pont lit au plus 100 lignes d'en-tête HTTP de 65 536 octets chacune, plus le statut.
 * Leur texte latin-1 peut doubler au réencodage UTF-8. La marge inclut les séparateurs ajoutés.
 */
const MARGE_ENTETES_HTTP_OCTETS = 13 * 1024 * 1024;
export const PLAFOND_TRAME_HTTP_OCTETS =
  PLAFOND_CORPS_DE_REPONSE_OCTETS + MARGE_ENTETES_HTTP_OCTETS;

export const CODE_HTTP_SERIE_INVALIDE = "VAULT_SERIE_HTTP_INVALIDE";

/**
 * @typedef {{ method: string, path: string, headers?: [string, string][], body?: Uint8Array | null }} Requete
 */

/**
 * Construit les lignes d'une requête, dans l'ordre d'émission.
 *
 * Les tranches de corps sont rendues séparément : l'appelant n'envoie la
 * suivante qu'après l'`ACK` de la précédente, ce qui borne les octets en vol et
 * évite le débordement du tampon d'entrée du tty du guest.
 *
 * @param {string} identifiant
 * @param {Requete} requete
 * @returns {{ ouverture: string, tranches: string[], cloture: string }}
 */
export function construireTramesRequete(identifiant, requete) {
  if (!/^[0-9a-zA-Z_-]+$/.test(identifiant)) {
    throw new TypeError(`identifiant de requête invalide : ${identifiant}`);
  }
  const corps = requete.body ?? new Uint8Array(0);
  const descripteur = {
    method: requete.method,
    path: requete.path,
    headers: requete.headers ?? [],
    bodyLength: corps.byteLength,
  };
  const encode = base64Depuis(new TextEncoder().encode(JSON.stringify(descripteur)));

  const tranches = [];
  for (let debut = 0; debut < corps.byteLength; debut += TAILLE_TRANCHE) {
    const morceau = corps.subarray(debut, Math.min(debut + TAILLE_TRANCHE, corps.byteLength));
    tranches.push(`${MAGIC} BOD ${identifiant} ${base64Depuis(morceau)}`);
  }

  return {
    ouverture: `${MAGIC} REQ ${identifiant} ${encode}`,
    tranches,
    cloture: `${MAGIC} FIN ${identifiant}`,
  };
}

/**
 * Découpe un flux d'octets série en lignes complètes.
 *
 * @param {(ligne: string) => void} surLigne
 * @param {(prefixe: string) => void} [surDebordement]
 */
export function creerAssembleurLignes(surLigne, surDebordement = () => {}) {
  let tampon = "";
  let jeter = false;
  return {
    ajouter(texte) {
      let debut = 0;
      while (debut < texte.length) {
        const coupure = texte.indexOf("\n", debut);
        const fin = coupure === -1 ? texte.length : coupure;
        if (!jeter) {
          if (tampon.length + fin - debut > PLAFOND_LIGNE_SERIE) {
            const prefixe = (tampon + texte.slice(debut, debut + MARGE_TRAME_SERIE)).slice(
              0,
              MARGE_TRAME_SERIE,
            );
            tampon = "";
            jeter = true;
            surDebordement(prefixe);
          } else {
            tampon += texte.slice(debut, fin);
          }
        }
        if (coupure === -1) return;

        const ligne = tampon.replace(/\r$/, "");
        tampon = "";
        jeter = false;
        debut = coupure + 1;
        if (ligne !== "") surLigne(ligne);
      }
    },
    reste: () => tampon,
  };
}

/**
 * @typedef {{ type: "journal", texte: string }
 *   | { type: "ack", id: string }
 *   | { type: "reponse", id: string, octets: Uint8Array }
 *   | { type: "erreur", id: string, code: number, libelle: string, refusDuPont?: boolean }
 *   | null} Evenement
 */

/**
 * @typedef {Map<string, { octets: Uint8Array, position: number }>} ReponsesEnCours
 */

// Les quatre verbes qui touchent à l'état d'assemblage portent chacun leur règle dans une fonction
// nommée. Le tri des verbes reste ainsi lisible d'un coup d'oeil dans `traiterLigne`, et la table
// d'assemblage voyage explicitement en paramètre plutôt que de se cacher dans une clôture : chaque
// règle se relit — et se relierait — sans dérouler tout le codec.

/**
 * Ouvre une réponse sur la taille BRUTE annoncée par le guest (`RSB`).
 *
 * Le tampon est alloué une seule fois, à la taille exacte : c'est ce qui permet à `accumulerTranche`
 * de décoder au vol et de refuser un débordement plutôt que de tronquer en silence.
 *
 * @param {ReponsesEnCours} enCours
 * @param {string} identifiant
 * @param {string} tailleAnnoncee
 * @param {number} plafond
 * @returns {Evenement}
 */
function ouvrirReponse(enCours, identifiant, tailleAnnoncee, plafond) {
  const taille = Number(tailleAnnoncee);
  if (!/^\d+$/.test(tailleAnnoncee)) {
    return trameInvalide(identifiant, "taille-annoncee-invalide");
  }
  if (enCours.has(identifiant)) {
    return trameInvalide(identifiant, "reponse-deja-ouverte");
  }
  if (taille > plafond) {
    return trameInvalide(identifiant, "reponse-trop-grande");
  }
  enCours.set(identifiant, { octets: new Uint8Array(taille), position: 0 });
  return null;
}

function trameInvalide(id, libelle) {
  return { type: "erreur", id, code: 56, libelle };
}

/**
 * Décode une tranche de réponse dans le tampon déjà ouvert (`DAT`).
 *
 * L'entrée est cherchée AVANT le décodage base64 : une tranche sans en-tête se nomme comme telle,
 * même si son contenu est par ailleurs illisible.
 *
 * @param {ReponsesEnCours} enCours
 * @param {string} identifiant
 * @param {string} tranche
 * @returns {Evenement}
 */
function accumulerTranche(enCours, identifiant, tranche) {
  const entree = enCours.get(identifiant);
  if (entree === undefined) {
    return trameInvalide(identifiant, "tranche-sans-entete");
  }
  if (
    tranche.length > TAILLE_TRANCHE ||
    tranche.length === 0 ||
    tranche.length % 4 !== 0 ||
    /\s/.test(tranche)
  ) {
    return trameInvalide(identifiant, "tranche-mal-encodee");
  }
  let morceau;
  try {
    morceau = octetsDepuisBase64(tranche);
  } catch {
    return trameInvalide(identifiant, "tranche-mal-encodee");
  }
  if (entree.position + morceau.byteLength > entree.octets.byteLength) {
    enCours.delete(identifiant);
    return trameInvalide(identifiant, "reponse-plus-longue-qu-annoncee");
  }
  entree.octets.set(morceau, entree.position);
  entree.position += morceau.byteLength;
  return null;
}

/**
 * Clôt une réponse et la rend, ou dit pourquoi elle ne tient pas (`END`).
 *
 * L'entrée est retirée AVANT tout contrôle : une réponse close est close, y compris quand elle est
 * tronquée. La laisser en place ferait accepter des tranches après sa fin.
 *
 * @param {ReponsesEnCours} enCours
 * @param {string} identifiant
 * @returns {Evenement}
 */
function cloturerReponse(enCours, identifiant) {
  const entree = enCours.get(identifiant);
  enCours.delete(identifiant);
  if (entree === undefined) {
    return trameInvalide(identifiant, "fin-sans-entete");
  }
  if (entree.position !== entree.octets.byteLength) {
    return trameInvalide(identifiant, "reponse-tronquee");
  }
  return { type: "reponse", id: identifiant, octets: entree.octets };
}

const REFUS_DU_PONT = new Map([
  ["7", { code: 7, libelle: "application-injoignable" }],
  ["28", { code: 28, libelle: "delai-depasse" }],
  ["75", { code: 75, libelle: "requete-avant-reensemencement" }],
]);

/**
 * Traduit un refus du pont (`ERR`) et abandonne l'assemblage en cours.
 *
 * @param {ReponsesEnCours} enCours
 * @param {string} identifiant
 * @param {string[]} reste
 * @returns {Evenement}
 */
function signalerErreurGuest(enCours, identifiant, reste) {
  enCours.delete(identifiant);
  const [code, detail = ""] = reste;
  const motif = REFUS_DU_PONT.get(code) ?? {
    code: 56,
    libelle: motifDuRefusHttp(code, detail),
  };
  return { type: "erreur", id: identifiant, ...motif, refusDuPont: true };
}

function motifDuRefusHttp(code, detail) {
  if (code === "56" && /^corps-incomplet-\d+-sur-\d+$/.test(detail)) return "corps-incomplet";
  if (code === "56" && detail.startsWith("echec-")) return "echec-http";
  return "refus-du-pont";
}

/**
 * Réassemble les réponses du guest.
 *
 * Un `RSB` annonce la taille BRUTE de la réponse : le tampon est alloué une
 * seule fois, à la taille exacte, et chaque tranche y est décodée au vol. Une
 * tranche qui déborderait de la taille annoncée est une erreur, pas une
 * troncature silencieuse.
 *
 * Le client fournit le plafond de la demande en vol. Le harnais bas niveau fournit ses réponses
 * ligne par ligne sans enregistrer la demande dans le codec, avec un plafond de trame commun.
 *
 * @param {(id: string) => number | undefined} [plafondPour]
 */
export function creerAssembleurReponses(plafondPour = () => PLAFOND_TRAME_HTTP_OCTETS) {
  /** @type {ReponsesEnCours} */
  const enCours = new Map();

  return {
    abandonner: (id) => enCours.delete(id),
    octetsEnAttente() {
      let taille = 0;
      for (const { octets } of enCours.values()) taille += octets.byteLength;
      return taille;
    },
    /** @returns {Evenement} */
    traiterLigne(ligne) {
      if (!ligne.startsWith(`${MAGIC} `)) return { type: "journal", texte: ligne };

      const [, verbe, identifiant, ...reste] = ligne.split(" ");
      if (verbe === "LOG") return { type: "journal", texte: [identifiant, ...reste].join(" ") };
      if (!["ACK", "RSB", "DAT", "END", "ERR"].includes(verbe)) {
        return { type: "journal", texte: ligne };
      }
      const plafond = plafondPour(identifiant);
      if (plafond === undefined) return null;
      switch (verbe) {
        case "ACK":
          return reste.length === 0
            ? { type: "ack", id: identifiant }
            : trameInvalide(identifiant, "ack-invalide");
        case "RSB":
          return ouvrirReponse(enCours, identifiant, reste.join(" "), plafond);
        case "DAT":
          return accumulerTranche(enCours, identifiant, reste.join(" "));
        case "END":
          return reste.length === 0
            ? cloturerReponse(enCours, identifiant)
            : trameInvalide(identifiant, "fin-invalide");
        case "ERR":
          return signalerErreurGuest(enCours, identifiant, reste);
      }
    },
  };
}

const MAX_LIGNES_ENTETES_HTTP = 100;

/**
 * Sépare une réponse HTTP brute en statut, en-têtes et corps.
 *
 * Deux vues des en-têtes sont rendues, et la seconde n'est pas un confort :
 *
 *  - `entetes` est la TABLE, un nom vers une valeur. Elle est commode et elle PERD ce qui se
 *    répète : deux `Set-Cookie` s'y écrasent l'un l'autre, et le premier disparaît sans un mot ;
 *  - `entetesRepetees` est la LISTE, dans l'ordre d'arrivée, avec ses doublons. C'est elle que lit
 *    tout ce qui a besoin d'un en-tête RÉPÉTABLE — le bocal de cookies du relais (#192) en premier.
 *
 * La table n'a pas changé de forme : ce qui la lisait continue de la lire. Ce qui est neuf est
 * qu'une information qu'elle écrasait n'est plus perdue AVANT que quiconque puisse la demander.
 *
 * @param {Uint8Array} octets
 * @returns {{ statut: number, message: string, entetes: Record<string, string>,
 *             entetesRepetees: [string, string][], corps: Uint8Array }}
 */
export function decouperReponseHttp(octets) {
  const separation = indexDeSeparation(octets);
  if (separation === -1) {
    throw Object.assign(new Error("réponse HTTP sans séparation en-tête/corps"), {
      code: CODE_HTTP_SERIE_INVALIDE,
    });
  }

  const tete = new TextDecoder("utf-8").decode(octets.subarray(0, separation));
  const [ligneStatut, ...lignesEntetes] = tete.split("\r\n", MAX_LIGNES_ENTETES_HTTP + 2);
  if (lignesEntetes.length > MAX_LIGNES_ENTETES_HTTP) {
    throw Object.assign(new Error("La réponse HTTP contient trop de lignes d'en-tête."), {
      code: CODE_HTTP_SERIE_INVALIDE,
    });
  }
  const correspondance = ligneStatut.match(/^HTTP\/\d(?:\.\d)?\s+(\d{3})\s*(.*)$/);
  if (correspondance === null) {
    throw Object.assign(new Error("ligne de statut HTTP illisible"), {
      code: CODE_HTTP_SERIE_INVALIDE,
    });
  }

  /** @type {Record<string, string>} */
  const entetes = {};
  /** @type {[string, string][]} */
  const entetesRepetees = [];
  for (const ligne of lignesEntetes) {
    const position = ligne.indexOf(":");
    if (position === -1) continue;
    const nom = ligne.slice(0, position).trim().toLowerCase();
    const valeur = ligne.slice(position + 1).trim();
    entetes[nom] = valeur;
    entetesRepetees.push([nom, valeur]);
  }

  return {
    statut: Number.parseInt(correspondance[1], 10),
    message: correspondance[2],
    entetes,
    entetesRepetees,
    corps: octets.subarray(separation + 4),
  };
}

/**
 * @param {Uint8Array} octets
 * @returns {number}
 */
function indexDeSeparation(octets) {
  for (let index = 0; index + 3 < octets.byteLength; index += 1) {
    if (
      octets[index] === 13 &&
      octets[index + 1] === 10 &&
      octets[index + 2] === 13 &&
      octets[index + 3] === 10
    ) {
      return index;
    }
  }
  return -1;
}

/**
 * @param {Uint8Array} octets
 * @returns {string}
 */
export function base64Depuis(octets) {
  let binaire = "";
  for (const octet of octets) binaire += String.fromCharCode(octet);
  return btoa(binaire);
}

/**
 * @param {string} texte
 * @returns {Uint8Array}
 */
export function octetsDepuisBase64(texte) {
  const binaire = atob(texte);
  const octets = new Uint8Array(binaire.length);
  for (let index = 0; index < binaire.length; index += 1) octets[index] = binaire.charCodeAt(index);
  return octets;
}
