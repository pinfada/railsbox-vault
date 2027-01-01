/**
 * Notre dépôt d'essai, RÉELLEMENT signé, servi par un faux relais (#621). Les octets et leur provenance
 * sont décrits dans `tests/fixtures/sigstore/essai-distribution-0.1.1.md`. Aucune requête ne sort.
 */

import { readFile } from "node:fs/promises";

export const DEPOT = "pinfada/railsbox-vault-essai-distribution";
export const ID_DEPOT = "1495612764";
export const TAG = "v0.1.1";

const PREFIXE = `/distributions/github.com/${DEPOT}/`;
const lire = (chemin) => readFile(new URL(`../../${chemin}`, import.meta.url));
const fixture = (nom) => lire(`tests/fixtures/sigstore/essai-distribution-0.1.1.${nom}.json`);

/** Les trois adresses du projet, dans l'ordre où le coffre les lit. */
export const ADRESSES = Object.freeze(
  ["latest.json", "application.json", "application.json.sigstore.json"].map(
    (fichier) => PREFIXE + fichier,
  ),
);

export const RACINE = JSON.parse(await lire("vendor/sigstore/trusted_root.json"));

const CORPS = [
  JSON.stringify({ tag: TAG }),
  await fixture("application"),
  await fixture("sigstore"),
];

/** Le relais et le journal des adresses demandées. `pannes` : adresse → geste joué à la place. */
export function relaisDEssai(pannes = {}) {
  const demandees = [];
  const recuperer = async (adresse) => {
    demandees.push(adresse);
    if (pannes[adresse] !== undefined) return pannes[adresse]();
    const rang = ADRESSES.indexOf(adresse);
    return rang === -1
      ? new Response("", { status: 404 })
      : new Response(CORPS[rang], { headers: { "Content-Type": "application/json" } });
  };
  return { demandees, recuperer };
}
