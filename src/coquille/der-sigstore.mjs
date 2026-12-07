// Lecture DER minimale, partagée par le substitut de `node:crypto` (bundle vendu) et par le
// vérificateur Sigstore (#347, ADR 0059 § 9). Elle ne sait lire que ce que ces deux-là demandent :
// un TLV, un OID, une chaîne UTF8. Toute structure hors de ce cadre LÈVE : rien n'est deviné.

export const TAG_BIT_STRING = 0x03;
export const TAG_OCTET_STRING = 0x04;
export const TAG_OID = 0x06;
export const TAG_UTF8_STRING = 0x0c;
export const TAG_SEQUENCE = 0x30;

/** Lit un TLV DER à `debut` : { tag, debutContenu, fin }. Lève si la longueur dépasse `octets`. */
export function lireTLV(octets, debut) {
  if (debut + 2 > octets.length) throw new Error("DER tronqué");
  const tag = octets[debut];
  let longueur = octets[debut + 1];
  let debutContenu = debut + 2;
  if (longueur & 0x80) {
    const nombre = longueur & 0x7f;
    // `0x80` seul (longueur indéfinie) et plus de 4 octets de longueur n'ont rien à faire dans DER.
    if (nombre === 0 || nombre > 4 || debutContenu + nombre > octets.length) {
      throw new Error("longueur DER invalide");
    }
    longueur = 0;
    for (let i = 0; i < nombre; i += 1) longueur = longueur * 256 + octets[debutContenu + i];
    debutContenu += nombre;
  }
  const fin = debutContenu + longueur;
  if (fin > octets.length) throw new Error("DER tronqué");
  return { tag, debutContenu, fin };
}

/** Les TLV enfants d'un TLV constructif (SEQUENCE…), dans l'ordre. */
export function enfants(octets, parent) {
  const liste = [];
  for (let curseur = parent.debutContenu; curseur < parent.fin;) {
    const tlv = lireTLV(octets, curseur);
    liste.push(tlv);
    curseur = tlv.fin;
  }
  return liste;
}

/** L'OID, en notation pointée, d'un TLV de tag OID. */
export function lireOID(octets, tlv) {
  const contenu = octets.subarray(tlv.debutContenu, tlv.fin);
  if (contenu.length === 0) throw new Error("OID vide");
  const arcs = [Math.floor(contenu[0] / 40), contenu[0] % 40];
  let valeur = 0;
  for (let i = 1; i < contenu.length; i += 1) {
    valeur = valeur * 128 + (contenu[i] & 0x7f);
    if (!(contenu[i] & 0x80)) {
      arcs.push(valeur);
      valeur = 0;
    }
  }
  return arcs.join(".");
}

/**
 * La chaîne d'une valeur d'extension Fulcio ≥ 1.8, encodée en DER UTF8String (tag 0x0c). Rend
 * `null` pour tout autre encodage, ou si la chaîne ne remplit pas exactement la valeur.
 */
export function lireChaineUtf8(octets) {
  try {
    const tlv = lireTLV(octets, 0);
    if (tlv.tag !== TAG_UTF8_STRING || tlv.fin !== octets.length) return null;
    return new TextDecoder("utf-8", { fatal: true }).decode(
      octets.subarray(tlv.debutContenu, tlv.fin),
    );
  } catch {
    return null;
  }
}
