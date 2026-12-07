// Le SUBSTITUT de `util.isDeepStrictEqual` du vérificateur Sigstore vendu (#347, ADR 0059 § 9).
//
// `@sigstore/verify` compare ses horodatages (objets `{ type, timestamp: Date }`) avec
// `isDeepStrictEqual` pour refuser les doublons. Ce module est branché À LA CONSTRUCTION du bundle
// (alias `util`) ; il couvre les valeurs que la bibliothèque compare — primitives, `Date`, octets,
// tableaux et objets simples — et rend `false` pour tout autre cas plutôt que de deviner.

/** Vrai ssi `a` et `b` sont profondément et strictement égaux (primitives, Date, octets, objets). */
export function isDeepStrictEqual(a, b) {
  if (Object.is(a, b)) return true;
  if (a === null || b === null || typeof a !== "object" || typeof b !== "object") return false;
  if (Object.getPrototypeOf(a) !== Object.getPrototypeOf(b)) return false;
  if (a instanceof Date) return Object.is(a.getTime(), b.getTime());
  if (a instanceof Uint8Array) {
    return a.length === b.length && a.every((octet, i) => octet === b[i]);
  }
  const clesA = Object.keys(a);
  const clesB = Object.keys(b);
  if (clesA.length !== clesB.length) return false;
  return clesA.every((cle) => Object.hasOwn(b, cle) && isDeepStrictEqual(a[cle], b[cle]));
}

export default Object.freeze({ isDeepStrictEqual });
