// POURQUOI une vérification a échoué : la racine de confiance est-elle en retard ? (#347, ADR 0059
// § 7). Ce module est PUR : aucune horloge, aucun réseau. Il lit la racine (`trusted_root.json`) et
// le bundle, tous deux en JSON, et dit si la racine EMBARQUÉE ne connaît pas ce que le bundle
// suppose : l'AC Fulcio, le journal Rekor ou le journal CT, à l'instant que Rekor a signé.
//
// ## Pourquoi après l'échec, et pas avant
//
// La bibliothèque ne distingue pas « signature fausse » de « racine trop ancienne » : une AC absente
// de la racine, une AC close et une chaîne rompue rendent la même erreur. Ce module classe donc
// l'échec APRÈS coup. Une vérification qui réussit n'a besoin d'aucun de ces contrôles : la
// bibliothèque a déjà tenu la racine pour suffisante. Et il ne ferme jamais « vrai » : il ne sert
// qu'à choisir entre deux refus.
//
// ## Ce que le bundle dit de l'instant
//
// L'horodatage pris en compte est celui de l'entrée Rekor (`integratedTime`, signé par le SET) : un
// bundle sans entrée datée n'a pas d'instant, donc pas de reproche à faire à la racine.

import { TAG_OCTET_STRING, TAG_OID, enfants, lireOID, lireTLV } from "./der-sigstore.mjs";

export const RAISONS_DE_RACINE = Object.freeze({
  racineIllisible: "racine-illisible",
  autorite: "autorite-de-certification-inconnue",
  journalDeTransparence: "journal-de-transparence-inconnu",
  journalCT: "journal-ct-inconnu",
});

const OID_SCT_LISTE = "1.3.6.1.4.1.11129.2.4.2";
const TAG_EXTENSIONS = 0xa3;
const TAILLE_ID_JOURNAL = 32;

/** Vrai ssi `instant` (millisecondes) tombe dans `validFor` ({ start, end? }) d'une racine. */
function estValide(validFor, instant) {
  const debut = Date.parse(validFor?.start);
  if (!Number.isFinite(debut) || instant < debut) return false;
  if (validFor.end === undefined) return true;
  const fin = Date.parse(validFor.end);
  return Number.isFinite(fin) && instant <= fin;
}

/** Les instants (ms) des entrées Rekor datées d'un bundle JSON. */
export function instantsDeRekor(bundle) {
  const entrees = bundle?.verificationMaterial?.tlogEntries;
  if (!Array.isArray(entrees)) return [];
  return entrees
    .map((entree) => Number(entree?.integratedTime) * 1000)
    .filter((instant) => Number.isSafeInteger(instant) && instant > 0);
}

/** Le certificat feuille (DER, octets) d'un bundle JSON, ou `null`. */
export function certificatDuBundle(bundle) {
  const materiel = bundle?.verificationMaterial;
  const base64 =
    materiel?.certificate?.rawBytes ?? materiel?.x509CertificateChain?.certificates?.[0]?.rawBytes;
  if (typeof base64 !== "string") return null;
  try {
    return Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
  } catch {
    return null;
  }
}

/** Les identifiants (base64) des journaux CT qui ont signé un SCT du certificat. */
export function journauxCTDuCertificat(der) {
  try {
    const certificat = lireTLV(der, 0);
    const [tbs] = enfants(der, certificat);
    const extensions = enfants(der, tbs).find((tlv) => tlv.tag === TAG_EXTENSIONS);
    if (extensions === undefined) return [];
    const liste = enfants(der, enfants(der, extensions)[0]).find((ext) => {
      const [oid] = enfants(der, ext);
      return oid.tag === TAG_OID && lireOID(der, oid) === OID_SCT_LISTE;
    });
    if (liste === undefined) return [];
    const valeur = enfants(der, liste).at(-1);
    return idsDeJournauxDuSCT(der.subarray(valeur.debutContenu, valeur.fin));
  } catch {
    return [];
  }
}

/** Les ids de journal de la liste de SCT TLS (RFC 6962 § 3.3) enveloppée dans un OCTET STRING. */
export function idsDeJournauxDuSCT(octets) {
  const interne = lireTLV(octets, 0);
  if (interne.tag !== TAG_OCTET_STRING) return [];
  const liste = octets.subarray(interne.debutContenu, interne.fin);
  const ids = [];
  let curseur = 2; // longueur totale de la liste, sur 2 octets
  while (curseur + 2 <= liste.length) {
    const taille = (liste[curseur] << 8) | liste[curseur + 1];
    const debut = curseur + 2;
    if (taille < 1 + TAILLE_ID_JOURNAL || debut + taille > liste.length) break;
    // version (1 octet), puis l'identifiant du journal (32 octets)
    ids.push(
      btoa(String.fromCharCode(...liste.subarray(debut + 1, debut + 1 + TAILLE_ID_JOURNAL))),
    );
    curseur = debut + taille;
  }
  return ids;
}

/** Un journal de la racine connaît-il `id` à `instant` ? */
function journalConnu(journaux, id, instant) {
  return (
    Array.isArray(journaux) &&
    journaux.some((j) => j?.logId?.keyId === id && estValide(j?.publicKey?.validFor, instant))
  );
}

/**
 * Pourquoi la racine EMBARQUÉE ne suffit pas pour ce bundle, ou `null` si elle ne peut pas être
 * mise en cause. Le premier manque trouvé est rendu, dans l'ordre : AC, Rekor, CT.
 *
 * @param {{ racine: object, bundle: object }} entree
 * @returns {string | null} une valeur de `RAISONS_DE_RACINE`, ou `null`
 */
export function raisonDeRacineDepassee({ racine, bundle }) {
  const instants = instantsDeRekor(bundle);
  if (instants.length === 0 || racine === null || typeof racine !== "object") return null;
  const instant = Math.min(...instants);
  const autorites = racine.certificateAuthorities;
  if (!Array.isArray(autorites) || !autorites.some((ac) => estValide(ac?.validFor, instant))) {
    return RAISONS_DE_RACINE.autorite;
  }
  const entrees = bundle.verificationMaterial.tlogEntries;
  const idsRekor = entrees.map((entree) => entree?.logId?.keyId);
  if (!idsRekor.some((id) => journalConnu(racine.tlogs, id, instant))) {
    return RAISONS_DE_RACINE.journalDeTransparence;
  }
  const der = certificatDuBundle(bundle);
  const idsCT = der === null ? [] : journauxCTDuCertificat(der);
  if (idsCT.length > 0 && !idsCT.some((id) => journalConnu(racine.ctlogs, id, instant))) {
    return RAISONS_DE_RACINE.journalCT;
  }
  return null;
}
