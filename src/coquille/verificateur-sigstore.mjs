// Le VÉRIFICATEUR CRYPTOGRAPHIQUE Sigstore sans clé de la coquille (#347, ADR 0059 §§ 2, 7, 9).
//
// Il vérifie HORS CONNEXION, contre la racine de confiance EMBARQUÉE :
//  - la chaîne de certificats Fulcio jusqu'à une AC de la racine, et le SCT du certificat (journal
//    CT de la racine) ;
//  - l'entrée Rekor : la promesse d'inclusion (SET) et, quand le bundle la porte, la preuve
//    d'inclusion — l'horodatage pris en compte est celui de Rekor, jamais l'horloge de la machine ;
//  - la signature DSSE de l'énoncé in-toto par la clé du certificat.
//
// Il rend l'identité du signataire SOUS LA FORME que `verifierIdentiteEditeur` compare par égalité
// stricte, et les sujets de l'énoncé (nom, empreintes). Il ne compare RIEN à un épinglage : la
// liaison d'identité et celle du sujet appartiennent à `distribution-signee.mjs`.
//
// ## Ce qu'il ne fait PAS, exprès
//
//  - il n'emploie jamais `policy.subjectAlternativeName` de `@sigstore/verify` (expression régulière
//    non ancrée, ADR 0059 fait 6) : aucune politique n'est passée à la bibliothèque ;
//  - il n'accepte que le matériel de clé « certificat » : un bundle à clé publique (provenance npm
//    « publish ») n'a pas d'identité d'éditeur ;
//  - il n'accepte qu'une enveloppe DSSE in-toto : une signature de message n'a pas de sujet ;
//  - il ne lève jamais : toute erreur, y compris imprévue, est un refus typé.
//
// Le module vendu est chargé à la demande : la coquille n'en paie le poids qu'à la vérification.

import { RAISONS_DE_RACINE, raisonDeRacineDepassee } from "./racine-sigstore.mjs";
import { lireChaineUtf8 } from "./der-sigstore.mjs";
import { CODES_REFUS_COQUILLE as C } from "./refus-de-coquille.mjs";

const TYPE_ENVELOPPE = "application/vnd.in-toto+json";
const TYPE_ENONCE = "https://in-toto.io/Statement/v1";

/** Les extensions Fulcio que l'identité lit (https://github.com/sigstore/fulcio/blob/main/docs/oid-info.md). */
const OID = Object.freeze({
  buildSignerUri: "1.3.6.1.4.1.57264.1.9",
  runner: "1.3.6.1.4.1.57264.1.11",
  urlDepot: "1.3.6.1.4.1.57264.1.12",
  reference: "1.3.6.1.4.1.57264.1.14",
  idDepot: "1.3.6.1.4.1.57264.1.15",
  emetteur: "1.3.6.1.4.1.57264.1.8",
});

let moduleVendu = null;
const charger = () => (moduleVendu ??= import("../../vendor/sigstore/verificateur-sigstore.mjs"));

/** Vrai ssi `valeur` est un objet non nul (ni `null`, ni tableau, ni scalaire). */
const estUnObjet = (valeur) =>
  valeur !== null && typeof valeur === "object" && !Array.isArray(valeur);

const refuser = (code, raison) => Object.freeze({ ok: false, code, raison });

/** Le bundle en objet JSON, quelle que soit la forme reçue (objet, texte ou octets), ou `null`. */
function bundleEnObjet(bundle) {
  try {
    const brut =
      bundle instanceof Uint8Array
        ? new TextDecoder("utf-8", { fatal: true }).decode(bundle)
        : bundle;
    const objet = typeof brut === "string" ? JSON.parse(brut) : brut;
    return objet !== null && typeof objet === "object" && !Array.isArray(objet) ? objet : null;
  } catch {
    return null;
  }
}

/** La valeur d'une extension (une seule occurrence, DER UTF8String), ou `null`. */
function valeurDExtension(oids, identifiant) {
  const trouvees = oids.filter((o) => o.oid.id.join(".") === identifiant);
  return trouvees.length === 1 ? lireChaineUtf8(trouvees[0].value) : null;
}

/** L'identité vérifiée, sous la forme que `verifierIdentiteEditeur` attend. */
export function certificatDeLIdentite(identite) {
  const oids = identite.oids ?? [];
  return Object.freeze({
    emetteur: valeurDExtension(oids, OID.emetteur),
    runner: valeurDExtension(oids, OID.runner),
    urlDepot: valeurDExtension(oids, OID.urlDepot),
    idDepot: valeurDExtension(oids, OID.idDepot),
    reference: valeurDExtension(oids, OID.reference),
    san: identite.subjectAlternativeName ?? null,
    buildSignerUri: valeurDExtension(oids, OID.buildSignerUri),
  });
}

/** Les sujets { nom, digest } de l'énoncé signé, ou `null` si l'énoncé n'est pas un in-toto v1. */
export function sujetsDeLEnonce(payload) {
  try {
    const enonce = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(payload));
    if (
      enonce?._type !== TYPE_ENONCE ||
      !Array.isArray(enonce.subject) ||
      enonce.subject.length === 0
    ) {
      return null;
    }
    return enonce.subject.map((s) =>
      Object.freeze({ nom: s?.name ?? null, digest: Object.freeze({ ...s?.digest }) }),
    );
  } catch {
    return null;
  }
}

/** La forme attendue du bundle JSON : certificat Fulcio et enveloppe DSSE in-toto. */
export function raisonDeForme(brut) {
  const materiel = brut.verificationMaterial;
  // `null` vaut « absent » en JSON protobuf : on exige des OBJETS, jamais « autre chose que undefined ».
  if (!estUnObjet(materiel?.certificate) && !estUnObjet(materiel?.x509CertificateChain)) {
    return "materiel-de-cle-attendu-certificat";
  }
  if (brut.dsseEnvelope?.payloadType !== TYPE_ENVELOPPE) return "enveloppe-in-toto-attendue";
  // La bibliothèque se contente de la promesse (SET) OU de la preuve d'inclusion. Ce produit exige
  // LES DEUX : le SET date la signature (ADR 0059 § 7), la preuve la range dans le journal.
  const entrees = materiel.tlogEntries;
  const completes =
    Array.isArray(entrees) &&
    entrees.length > 0 &&
    entrees.every((e) => estUnObjet(e?.inclusionPromise) && estUnObjet(e?.inclusionProof));
  return completes ? null : "preuve-de-journal-incomplete";
}

/** Vrai ssi la racine a la forme d'un `trusted_root.json` : trois listes, même vides. */
const racineBienFormee = (racine) =>
  racine !== null &&
  typeof racine === "object" &&
  ["certificateAuthorities", "tlogs", "ctlogs"].every((liste) => Array.isArray(racine[liste]));

/** Verdict d'un échec de la bibliothèque : racine en retard, ou signature invalide. */
function refusDeVerification(racine, brut) {
  const raison = raisonDeRacineDepassee({ racine, bundle: brut });
  return raison === null
    ? refuser(C.distributionNonSignee, "signature-invalide")
    : refuser(C.racineDeConfianceDepassee, raison);
}

/**
 * Vérifie cryptographiquement un bundle Sigstore sans clé contre la racine embarquée.
 *
 * @param {{ bundle: unknown, racine: unknown }} entree `bundle` : objet, texte JSON ou octets ;
 *   `racine` : le `trusted_root.json` (objet).
 * @param {{ vendu?: object }} [dependances] pour les épreuves : le module vendu à employer.
 * @returns {Promise<{ ok: true, certificat: object, sujets: object[] }
 *   | { ok: false, code: string, raison: string }>}
 */
export async function verifierBundleSigstore({ bundle, racine }, { vendu: injecte } = {}) {
  const brut = bundleEnObjet(bundle);
  if (brut === null) return refuser(C.distributionNonSignee, "bundle-illisible");
  const vendu = injecte ?? (await charger());
  let entite;
  try {
    entite = vendu.bundleFromJSON(structuredClone(brut));
  } catch {
    return refuser(C.distributionNonSignee, "bundle-illisible");
  }
  const forme = raisonDeForme(brut);
  if (forme !== null) return refuser(C.distributionNonSignee, forme);
  let matiere;
  try {
    if (!racineBienFormee(racine)) throw new TypeError("racine mal formée");
    matiere = vendu.toTrustMaterial(vendu.TrustedRoot.fromJSON(racine));
  } catch {
    return refuser(C.racineDeConfianceDepassee, RAISONS_DE_RACINE.racineIllisible);
  }
  let signataire;
  try {
    const verificateur = new vendu.Verifier(matiere, {
      ctlogThreshold: 1,
      tlogThreshold: 1,
      timestampThreshold: 1,
    });
    signataire = verificateur.verify(vendu.toSignedEntity(entite));
  } catch {
    return refusDeVerification(racine, brut);
  }
  const sujets = sujetsDeLEnonce(entite.content.dsseEnvelope.payload);
  if (sujets === null) return refuser(C.distributionNonSignee, "enonce-illisible");
  return Object.freeze({
    ok: true,
    certificat: certificatDeLIdentite(signataire.identity ?? {}),
    sujets,
  });
}
