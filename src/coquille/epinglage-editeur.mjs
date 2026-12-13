// L'ÉPINGLAGE SCELLÉ DE L'ÉDITEUR (#347, ADR 0059 § 2 & § 4).
//
// Même discipline que `descripteur-scelle.mjs` (ADR 0046) : l'identité de l'éditeur épinglé et le
// plus haut plancher signé vu ne sont JAMAIS rangés en clair dans un stockage de l'origine. Ils
// sont scellés en HMAC-SHA-256 sous une clé dérivée de la clé du coffre (HKDF-SHA-256, domaine
// dédié `epinglage-editeur`, séparé de `descripteur` et des six domaines AEAD de l'ADR 0033).
//
// ## Format, version 1 (gros-boutiste)
//
//     offset  taille  champ
//          0       8  magie « VLTEPN01 » (ASCII)
//          8       8  epingleLe : U64, millisecondes depuis l'époque Unix
//         16       4  longueur L de la charge, U32, au plus TAILLE_MAX_DE_L_EPINGLAGE
//         20       L  charge : JSON UTF-8 `{ "epinglage": { … }, "plancherSigne": string | null }`
//       20+L      32  sceau : HMAC-SHA-256( LP(ETIQUETTE_SCELLEMENT_EPINGLAGE) ‖ octets[0 .. 20+L) )

import {
  chainePrefixee,
  concatener,
  concatenerListe,
  entierEnOctets,
} from "../vm/format-chiffre/octets.mjs";
import {
  ETIQUETTE_SCHEMA_DE_DOMAINE,
  importerMateriauMaitre,
} from "../vm/derivation/cle-de-domaine.mjs";
import { parametresRefuses } from "../vm/derivation/derivation-errors.mjs";
import { comparerVersions, estUneVersion } from "./dephasage.mjs";
import { formeDeLEpinglage } from "./identite-editeur.mjs";
import { CODES_REFUS_COQUILLE as C } from "./refus-de-coquille.mjs";

export const DOMAINE_DE_L_EPINGLAGE = "epinglage-editeur";
export const VERSION_DE_FORMAT_DE_L_EPINGLAGE = 1;
export const MAGIE_DE_L_EPINGLAGE_SCELLE = "VLTEPN01";
export const EN_TETE_EPINGLAGE_OCTETS = 20;
export const TAILLE_DU_SCEAU = 32;
export const TAILLE_MAX_DE_L_EPINGLAGE = 16 * 1024;
export const ETIQUETTE_SCELLEMENT_EPINGLAGE = "railsbox-vault/epinglage-editeur/v1";

const ALGORITHME = "hmac-sha-256";
const CLE_OCTETS = 32;
const SEL_VIDE = new Uint8Array(0);
const MAGIE = new TextEncoder().encode(MAGIE_DE_L_EPINGLAGE_SCELLE);

/** Le refus typé d'un épinglage scellé : code `VAULT_COQUILLE_EDITEUR_INATTENDU` et raison fermée. */
export class EpinglageEditeurRefuse extends Error {
  constructor(raison) {
    super(`Épinglage éditeur refusé (${raison}).`);
    this.name = "EpinglageEditeurRefuse";
    this.code = C.editeurInattendu;
    this.contexte = Object.freeze({ raison });
  }

  toJSON() {
    return { code: this.code, message: this.message, contexte: this.contexte };
  }
}

export const RAISONS_REFUS_EPINGLAGE = Object.freeze([
  "format",
  "sceau",
  "contenu",
  "substitution",
  "recul-plancher",
]);

function encoderInfoDEpinglage({
  identifiantVolume,
  versionDeFormat = VERSION_DE_FORMAT_DE_L_EPINGLAGE,
}) {
  if (typeof identifiantVolume !== "string" || !/^[0-9a-f]{32}$/.test(identifiantVolume)) {
    throw parametresRefuses(
      `« identifiantVolume » doit être 32 hexadécimaux minuscules, reçu ${JSON.stringify(identifiantVolume)}.`,
      { champ: "identifiantVolume" },
    );
  }
  return concatenerListe([
    chainePrefixee(ETIQUETTE_SCHEMA_DE_DOMAINE),
    chainePrefixee(DOMAINE_DE_L_EPINGLAGE),
    chainePrefixee(identifiantVolume),
    entierEnOctets(versionDeFormat, 4),
    chainePrefixee(ALGORITHME),
  ]);
}

function exigerLeMateriau(cle) {
  if (cle?.algorithm?.name !== "HKDF" || !cle.usages?.includes("deriveKey")) {
    throw parametresRefuses(
      "« cleMaitresse » doit être les octets de la clé du coffre ou le matériau HKDF.",
      { champ: "cleMaitresse", algorithme: cle?.algorithm?.name ?? null },
    );
  }
  return cle;
}

/**
 * Dérive la clé HMAC-SHA-256 non extractible dédiée au scellement de l'épinglage éditeur.
 *
 * @param {{ cleMaitresse: Uint8Array | CryptoKey, identifiantVolume: string,
 *           versionDeFormat?: number }} appel
 * @returns {Promise<CryptoKey>}
 */
export async function deriverCleDEpinglageEditeur({
  cleMaitresse,
  identifiantVolume,
  versionDeFormat = VERSION_DE_FORMAT_DE_L_EPINGLAGE,
}) {
  const info = encoderInfoDEpinglage({ identifiantVolume, versionDeFormat });
  const base =
    cleMaitresse instanceof Uint8Array
      ? await importerMateriauMaitre(cleMaitresse)
      : exigerLeMateriau(cleMaitresse);
  return crypto.subtle.deriveKey(
    { name: "HKDF", hash: "SHA-256", salt: SEL_VIDE, info },
    base,
    { name: "HMAC", hash: "SHA-256", length: CLE_OCTETS * 8 },
    false,
    ["sign", "verify"],
  );
}

const donneesScellees = (avantLeSceau) =>
  concatener(chainePrefixee(ETIQUETTE_SCELLEMENT_EPINGLAGE), avantLeSceau);

const porteLaMagie = (octets) => MAGIE.every((octet, index) => octets[index] === octet);

function memeEpinglage(a, b) {
  return (
    a.depot === b.depot &&
    a.idDepot === b.idDepot &&
    a.workflow === b.workflow &&
    a.emetteur === b.emetteur &&
    a.runner === b.runner
  );
}

/**
 * Scelle l'identité épinglée de l'éditeur et le plus haut plancher signé vu.
 *
 * @param {{ epinglage: object, plancherSigne?: string | null, epingleLe: number, cle: CryptoKey }} entrees
 * @returns {Promise<Uint8Array>}
 */
export async function scellerLEpinglage({ epinglage, plancherSigne = null, epingleLe, cle }) {
  if (!formeDeLEpinglage(epinglage)) throw new EpinglageEditeurRefuse("contenu");
  if (plancherSigne !== null && !estUneVersion(plancherSigne)) {
    throw new EpinglageEditeurRefuse("contenu");
  }
  if (!Number.isSafeInteger(epingleLe) || epingleLe < 0) {
    throw new TypeError(`La date d'épinglage doit être un entier non négatif : ${epingleLe}.`);
  }
  const charge = new TextEncoder().encode(JSON.stringify({ epinglage, plancherSigne }));
  if (charge.byteLength > TAILLE_MAX_DE_L_EPINGLAGE) {
    throw new RangeError(
      `Charge d'épinglage de ${charge.byteLength} octets : au-delà de la borne.`,
    );
  }
  const enTete = new Uint8Array(EN_TETE_EPINGLAGE_OCTETS);
  const vue = new DataView(enTete.buffer);
  enTete.set(MAGIE, 0);
  vue.setBigUint64(8, BigInt(epingleLe));
  vue.setUint32(16, charge.byteLength);
  const avantLeSceau = concatener(enTete, charge);
  const sceau = new Uint8Array(
    await crypto.subtle.sign("HMAC", cle, donneesScellees(avantLeSceau)),
  );
  return concatener(avantLeSceau, sceau);
}

/**
 * Ouvre et vérifie un épinglage scellé, ou refuse (`EpinglageEditeurRefuse`).
 * Ordre de défiance : forme → sceau HMAC en temps constant → décodage UTF-8 → forme du contenu.
 *
 * @param {{ octets: Uint8Array, cle: CryptoKey }} entrees
 * @returns {Promise<{ epinglage: object, plancherSigne: string | null, epingleLe: number }>}
 */
export async function ouvrirLEpinglageScelle({ octets, cle }) {
  if (
    !(octets instanceof Uint8Array) ||
    octets.byteLength < EN_TETE_EPINGLAGE_OCTETS + TAILLE_DU_SCEAU ||
    !porteLaMagie(octets)
  ) {
    throw new EpinglageEditeurRefuse("format");
  }
  const vue = new DataView(octets.buffer, octets.byteOffset, octets.byteLength);
  const longueur = vue.getUint32(16);
  if (
    longueur > TAILLE_MAX_DE_L_EPINGLAGE ||
    octets.byteLength !== EN_TETE_EPINGLAGE_OCTETS + longueur + TAILLE_DU_SCEAU
  ) {
    throw new EpinglageEditeurRefuse("format");
  }
  const avantLeSceau = octets.subarray(0, EN_TETE_EPINGLAGE_OCTETS + longueur);
  const authentique = await crypto.subtle.verify(
    "HMAC",
    cle,
    octets.subarray(EN_TETE_EPINGLAGE_OCTETS + longueur),
    donneesScellees(avantLeSceau),
  );
  if (!authentique) throw new EpinglageEditeurRefuse("sceau");
  const epingleLe = Number(vue.getBigUint64(8));
  let charge;
  try {
    charge = JSON.parse(
      new TextDecoder("utf-8", { fatal: true }).decode(
        avantLeSceau.subarray(EN_TETE_EPINGLAGE_OCTETS),
      ),
    );
  } catch {
    throw new EpinglageEditeurRefuse("contenu");
  }
  const plancherValide = charge?.plancherSigne === null || estUneVersion(charge?.plancherSigne);
  if (
    !Number.isSafeInteger(epingleLe) ||
    !formeDeLEpinglage(charge?.epinglage) ||
    !plancherValide
  ) {
    throw new EpinglageEditeurRefuse("contenu");
  }
  return {
    epinglage: Object.freeze({ ...charge.epinglage }),
    plancherSigne: charge.plancherSigne,
    epingleLe,
  };
}

/**
 * Met à jour un épinglage existant en imposant :
 *  - aucune substitution d'éditeur (les cinq champs de l'épinglage restent identiques) ;
 *  - aucune baisse ni effacement du plancher signé (monotonie stricte).
 *
 * @param {{ precedent: { epinglage: object, plancherSigne: string | null },
 *           epinglage: object, plancherSigne: string | null, epingleLe: number, cle: CryptoKey }} entrees
 * @returns {Promise<Uint8Array>}
 */
export async function mettreAJourLEpinglageScelle({
  precedent,
  epinglage,
  plancherSigne,
  epingleLe,
  cle,
}) {
  if (!formeDeLEpinglage(precedent?.epinglage) || !formeDeLEpinglage(epinglage)) {
    throw new EpinglageEditeurRefuse("contenu");
  }
  if (!memeEpinglage(precedent.epinglage, epinglage)) {
    throw new EpinglageEditeurRefuse("substitution");
  }
  if (precedent.plancherSigne !== null) {
    if (
      plancherSigne === null ||
      !estUneVersion(plancherSigne) ||
      comparerVersions(plancherSigne, precedent.plancherSigne) < 0
    ) {
      throw new EpinglageEditeurRefuse("recul-plancher");
    }
  }
  return scellerLEpinglage({ epinglage, plancherSigne, epingleLe, cle });
}
