// Répartition stable par fichier : chaque scénario garde sa configuration et sa priorité.
export function repartir(selection) {
  const nombre = Math.max(1, Math.min(3, Math.ceil(selection.length / 4)));
  return Array.from({ length: nombre }, (_, i) => selection.filter((_, n) => n % nombre === i));
}
