// Le SUBSTITUT SYNCHRONE de `node:crypto` du vérificateur Sigstore vendu (#347, ADR 0059 § 9).
//
// `@sigstore/core` (CommonJS) appelle `createPublicKey`, `createHash`, `verify` et
// `timingSafeEqual` de `node:crypto`, de façon SYNCHRONE. WebCrypto est asynchrone : il ne peut pas
// les remplacer sans réécrire la bibliothèque. Ce module est branché À LA CONSTRUCTION du bundle
// (`tools/vendre-sigstore/construire.mjs`, alias `crypto`) : il n'est jamais importé par la
// coquille elle-même, qui n'embarque que le bundle produit.
//
// ## Ce qu'il couvre, et ce qu'il refuse
//
// ECDSA P-256 et P-384 (signature DER), Ed25519, SHA-256/384/512 — ce que les chaînes Fulcio, les
// journaux Rekor et CT de Sigstore emploient. RSA n'est PAS couvert : une clé RSA se lit, mais toute
// vérification rend `false`. Une courbe ou un hash inconnu rend `false` aussi. Le verdict est
// FERMÉ : une entrée que ce module ne comprend pas ne vérifie jamais « vrai ».
//
// ## Ce que `@sigstore/core` 4.x exige en plus
//
// Il teste `key instanceof crypto.KeyObject`, lit `key.asymmetricKeyType` et appelle
// `key.export({ format: "der", type: "spki" })` pour ses contrôles stricts d'Ed25519 (point d'ordre
// faible, encodage non canonique). Le substitut expose donc une classe `KeyObject` minimale, dont
// l'état interne reste hors d'atteinte (`WeakMap`).
//
// ## Deux écarts de comportement voulus, pour rester fidèle à OpenSSL
//
//  - `lowS: false` : Go (Fulcio, Rekor) comme OpenSSL acceptent un S haut. La valeur par défaut de
//    `@noble/curves` (S bas exigé) refuserait des signatures légitimes ;
//  - sans algorithme, une clé EC vérifie en SHA-256 (le condensé par défaut d'OpenSSL pour EC). La
//    signature DSSE de l'énoncé in-toto s'appelle ainsi (`crypto.verify(preAE, key, signature)`).

import { ed25519 } from "@noble/curves/ed25519.js";
import { p256, p384 } from "@noble/curves/nist.js";
import { sha256, sha384, sha512 } from "@noble/hashes/sha2.js";
import { Buffer } from "buffer";

import { TAG_BIT_STRING, TAG_OID, TAG_SEQUENCE, lireOID, lireTLV } from "./der-sigstore.mjs";

const HACHAGES = Object.freeze({ sha256, sha384, sha512 });

const OID_EC = "1.2.840.10045.2.1";
const OID_ED25519 = "1.3.101.112";
const OID_RSA = "1.2.840.113549.1.1.1";
const COURBES = Object.freeze({
  "1.2.840.10045.3.1.7": p256,
  "1.3.132.0.34": p384,
});

function pemVersDer(pem) {
  const corps = pem
    .split("\n")
    .filter((ligne) => ligne.length > 0 && !ligne.startsWith("-----"))
    .join("")
    .trim();
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(corps)) throw new Error("PEM illisible : clé publique");
  return Uint8Array.from(atob(corps), (c) => c.charCodeAt(0));
}

/**
 * Lit un SubjectPublicKeyInfo (RFC 5280 § 4.1) : { type, courbe, point }. `type` vaut `ec`,
 * `ed25519` ou `rsa`. Toute autre structure lève.
 */
function lireSpki(spki) {
  const racine = lireTLV(spki, 0);
  if (racine.tag !== TAG_SEQUENCE || racine.fin !== spki.length) throw new Error("SPKI invalide");
  const algorithme = lireTLV(spki, racine.debutContenu);
  if (algorithme.tag !== TAG_SEQUENCE) throw new Error("SPKI invalide");
  const oid = lireTLV(spki, algorithme.debutContenu);
  if (oid.tag !== TAG_OID) throw new Error("SPKI invalide");
  const type = lireOID(spki, oid);
  const bits = lireTLV(spki, algorithme.fin);
  if (bits.tag !== TAG_BIT_STRING || bits.fin !== racine.fin || bits.fin - bits.debutContenu < 1) {
    throw new Error("SPKI invalide");
  }
  // Premier octet d'un BIT STRING : le nombre de bits inutilisés. Une clé publique est un nombre
  // entier d'octets : tout autre que 0 est un DER malformé.
  if (spki[bits.debutContenu] !== 0) throw new Error("SPKI invalide");
  const point = spki.subarray(bits.debutContenu + 1, bits.fin);
  if (type === OID_ED25519) return { type: "ed25519", courbe: null, point };
  if (type === OID_RSA) return { type: "rsa", courbe: null, point };
  if (type !== OID_EC) throw new Error("algorithme de clé publique non géré");
  const parametre = lireTLV(spki, oid.fin);
  if (parametre.tag !== TAG_OID) throw new Error("SPKI invalide");
  return { type: "ec", courbe: COURBES[lireOID(spki, parametre)] ?? null, point };
}

/** L'état interne d'une clé : jamais exposé par la classe. */
const INTERNE = new WeakMap();

/** Le `KeyObject` minimal que `@sigstore/core` teste, interroge et exporte. */
export class KeyObject {
  constructor(interne) {
    INTERNE.set(this, interne);
    Object.freeze(this);
  }

  get type() {
    return "public";
  }

  get asymmetricKeyType() {
    return INTERNE.get(this).type;
  }

  /** Seul `{ format: "der", type: "spki" }` existe : c'est ce que la bibliothèque demande. */
  export(options) {
    const { spki } = INTERNE.get(this);
    if (options?.format !== "der" || options?.type !== "spki" || spki === null) {
      throw new Error("export non géré");
    }
    return Buffer.from(spki);
  }
}

/**
 * `crypto.createPublicKey` : accepte un PEM, un SPKI DER (octets ou base64) ou
 * `{ key, format: "der", type }`. Le `type` PKCS#1 d'une clé RSA est admis sans être lu : RSA ne
 * vérifie jamais.
 */
export function createPublicKey(entree) {
  let der;
  if (typeof entree === "string") {
    der = entree.startsWith("-----")
      ? pemVersDer(entree)
      : Uint8Array.from(Buffer.from(entree, "base64"));
  } else if (entree instanceof Uint8Array) {
    der = entree;
  } else if (entree !== null && typeof entree === "object" && entree.key instanceof Uint8Array) {
    if (entree.type === "pkcs1") {
      return new KeyObject({ type: "rsa", courbe: null, point: null, spki: null });
    }
    der = entree.key;
  } else {
    throw new TypeError("clé publique illisible");
  }
  try {
    return new KeyObject({ ...lireSpki(der), spki: Uint8Array.from(der) });
  } catch (cause) {
    throw new Error(`clé publique illisible : ${cause.message}`, { cause });
  }
}

/** Le hachage d'une signature DER, ou `null` si l'algorithme n'est pas géré. */
function hachage(algorithme) {
  if (algorithme === undefined || algorithme === null) return null;
  return Object.hasOwn(HACHAGES, algorithme) ? HACHAGES[algorithme] : undefined;
}

/**
 * `crypto.verify(algorithme, donnees, cle, signature)`. Ne lève JAMAIS : toute entrée que le
 * substitut ne comprend pas rend `false`.
 */
export function verify(algorithme, donnees, cle, signature) {
  try {
    // Une valeur qui n'est pas un `KeyObject` n'a pas d'état interne : l'accès lève, le `catch` rend
    // `false`. Aucune garde de plus : elle serait équivalente (aucune épreuve ne pourrait la distinguer).
    const interne = INTERNE.get(cle);
    const hache = hachage(algorithme);
    if (interne.type === "ed25519") {
      // Ed25519 signe le message entier : un algorithme nommé n'a pas de sens ici.
      if (hache !== null) return false;
      return ed25519.verify(signature, donnees, interne.point, { zip215: false });
    }
    if (interne.type !== "ec" || interne.courbe === null || hache === undefined) return false;
    const condense = (hache ?? sha256)(donnees);
    return interne.courbe.verify(signature, condense, interne.point, {
      prehash: false,
      lowS: false,
      format: "der",
    });
  } catch {
    return false;
  }
}

/** `crypto.createHash(algorithme)` : `update` puis `digest`, SHA-2 seulement. */
export function createHash(algorithme) {
  if (typeof algorithme !== "string" || !Object.hasOwn(HACHAGES, algorithme)) {
    throw new Error(`algorithme de hachage non géré : ${String(algorithme)}`);
  }
  const instance = HACHAGES[algorithme].create();
  const hachoir = {
    update(donnees) {
      instance.update(typeof donnees === "string" ? new TextEncoder().encode(donnees) : donnees);
      return hachoir;
    },
    digest() {
      return Buffer.from(instance.digest());
    },
  };
  return hachoir;
}

/** `crypto.timingSafeEqual` : lève sur des longueurs différentes, comme Node. */
export function timingSafeEqual(a, b) {
  if (a.length !== b.length) throw new RangeError("longueurs différentes");
  let difference = 0;
  for (let i = 0; i < a.length; i += 1) difference |= a[i] ^ b[i];
  return difference === 0;
}

export default Object.freeze({ KeyObject, createHash, createPublicKey, timingSafeEqual, verify });
