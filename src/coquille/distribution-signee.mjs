// La DISTRIBUTION SIGNÉE, côté coquille (#347, ADR 0059 §§ 2, 3, 4, 7, 9) : de quatre vérifications
// indépendantes, une seule décision. Elles se jouent dans cet ordre, et la première qui refuse
// parle seule :
//
//  1. la CRYPTOGRAPHIE du bundle contre la racine embarquée (`verificateur-sigstore.mjs`) ;
//  2. le SUJET : l'énoncé signé nomme l'empreinte des octets REÇUS. Sans cette liaison, une
//     signature valide sur un autre fichier de l'éditeur ferait passer n'importe quel descripteur ;
//  3. l'IDENTITÉ de l'éditeur épinglé, par égalité stricte, et version du descripteur = étiquette
//     (`verifierIdentiteEditeur`) ;
//  4. le PLANCHER signé, monotone (`verifierPlancherSigne`) : rejeu d'une ancienne version refusé.
//
// L'identité vient du certificat VÉRIFIÉ, jamais du bundle brut ; la version et le plancher viennent
// des octets SIGNÉS (le descripteur lui-même), jamais d'un paramètre que l'appelant pourrait
// décorréler de ce que la signature couvre.
//
// Le module ne lève jamais et ne touche à rien : ni stockage, ni réseau, ni horloge. Persister le
// plancher et l'épinglage est l'affaire de `epinglage-editeur.mjs`.

import { verifierIdentiteEditeur, verifierPlancherSigne } from "./identite-editeur.mjs";
import { CODES_REFUS_COQUILLE as C } from "./refus-de-coquille.mjs";
import { verifierBundleSigstore } from "./verificateur-sigstore.mjs";

const ALGORITHMES_DE_SUJET = Object.freeze({ sha256: "SHA-256", sha512: "SHA-512" });

const refuser = (code, raison, supplement = {}) =>
  Object.freeze({ ok: false, code, raison, ...supplement });

const enHex = (tampon) =>
  Array.from(new Uint8Array(tampon), (octet) => octet.toString(16).padStart(2, "0")).join("");

/**
 * Vrai ssi l'un des sujets nomme ces octets : toutes les empreintes SHA-256/SHA-512 qu'il porte
 * doivent concorder (en minuscules), et il doit en porter au moins une. Une empreinte d'un autre
 * algorithme ne prouve rien ici et ne compte pas.
 */
export async function unSujetNommeCesOctets(sujets, octets) {
  const calculees = {};
  for (const [algo, nomWebCrypto] of Object.entries(ALGORITHMES_DE_SUJET)) {
    calculees[algo] = enHex(await globalThis.crypto.subtle.digest(nomWebCrypto, octets));
  }
  return sujets.some((sujet) => {
    const connues = Object.keys(ALGORITHMES_DE_SUJET).filter((algo) => algo in sujet.digest);
    return connues.length > 0 && connues.every((algo) => sujet.digest[algo] === calculees[algo]);
  });
}

/** Le descripteur signé : sa version d'application et son plancher éventuel, ou `null`. */
function lireLeDescripteur(octets) {
  try {
    const descripteur = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(octets));
    if (descripteur === null || typeof descripteur !== "object") return null;
    return { version: descripteur.application?.version, plancher: descripteur.plancher ?? null };
  } catch {
    return null;
  }
}

/**
 * Décide si une distribution est SIGNÉE par l'éditeur épinglé, sur l'étiquette demandée, au-dessus
 * du plancher déjà vu.
 *
 * @param {{ bundle: unknown, octets: Uint8Array, racine: object, epinglage: object, tag: string,
 *           plancherVu?: string | null }} entree `octets` : le descripteur tel que reçu.
 * @param {{ verifierBundle?: typeof verifierBundleSigstore }} [dependances] pour les épreuves.
 * @returns {Promise<{ ok: true, certificat: object, version: string, nouveauPlancher: string | null }
 *   | { ok: false, code: string, raison: string, nouveauPlancher?: string | null }>}
 */
export async function verifierDistributionSignee(
  { bundle, octets, racine, epinglage, tag, plancherVu = null },
  { verifierBundle = verifierBundleSigstore } = {},
) {
  const crypto = await verifierBundle({ bundle, racine });
  if (!crypto.ok) return refuser(crypto.code, crypto.raison);
  if (!(await unSujetNommeCesOctets(crypto.sujets, octets))) {
    return refuser(C.distributionNonSignee, "sujet-absent");
  }
  const descripteur = lireLeDescripteur(octets);
  const identite = verifierIdentiteEditeur({
    certificat: crypto.certificat,
    epinglage,
    tag,
    versionDescripteur: descripteur?.version,
  });
  // L'identité parle d'abord : un descripteur illisible ne masque pas un signataire inattendu. La
  // version, elle, est le dernier champ comparé : sans descripteur, son échec n'apprend rien de plus.
  const versionSansDescripteur = descripteur === null && identite.raison === "version-tag";
  if (!identite.ok && !versionSansDescripteur) return refuser(identite.code, identite.raison);
  if (descripteur === null) return refuser(C.distributionNonSignee, "descripteur-illisible");
  const plancher = verifierPlancherSigne({
    version: descripteur.version,
    plancherVu,
    plancherDescripteur: descripteur.plancher,
  });
  if (!plancher.ok) {
    return refuser(plancher.code, plancher.raison, { nouveauPlancher: plancher.nouveauPlancher });
  }
  return Object.freeze({
    ok: true,
    certificat: crypto.certificat,
    version: descripteur.version,
    nouveauPlancher: plancher.nouveauPlancher,
  });
}
