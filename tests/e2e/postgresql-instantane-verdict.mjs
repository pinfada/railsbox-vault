// Verdict pur de l'épreuve E4 (#522) : écrire après une reprise par l'instantané sous PostgreSQL,
// puis perdre l'onglet et le navigateur sans verrouillage ni fermeture propre.
//
// Ce module ne dépend ni de Playwright ni du navigateur : il vérifie le relevé produit par
// `tests/e2e/postgresql-instantane-puis-ecriture.spec.mjs`, afin que chaque condition d'échec
// (démarrage à froid à la première réouverture, reprise d'un instantané périmé, absence de la note
// B, retrait manquant de l'instantané périmé) puisse être prouvée isolément sous Node.

import { INSTANTANE_ERROR_CODES } from "../../src/vm/instantane/instantane-errors.mjs";

/**
 * Motifs typés par lesquels `ouvrirInstantaneDeReprise` (`src/vm/instantane-de-reprise.mjs`)
 * constate qu'un instantané est devenu périmé après une écriture validée sur le volume (ADR 0024).
 */
export const MOTIFS_INSTANTANE_PERIME = Object.freeze([
  INSTANTANE_ERROR_CODES.ecartGeneration,
  INSTANTANE_ERROR_CODES.ecartRegion,
]);

/**
 * Vérifie que le manifeste servi porte bien le paquet témoin attendu.
 *
 * @param {{ application?: { id?: string } } | null} manifeste
 * @param {{ idAttendu: string, geste: string }} attendu
 * @returns {string | null}
 */
export function verifierPaquetTemoin(manifeste, { idAttendu, geste }) {
  const id = manifeste?.application?.id;
  if (id === idAttendu) return null;
  return `le paquet servi est ${id ?? "inconnu"}, pas le témoin PostgreSQL : ${geste}`;
}

/**
 * Constate que la première réouverture est bien repartie de l'instantané capturé au verrouillage.
 * Un démarrage à froid rend un échec explicite : sans cette reprise, le scénario ne mesure pas E4.
 *
 * @param {{ instantaneUtilise?: boolean | null, instantane?: { utilise?: boolean | null, motif?: string | null } | null } | null} application
 * @returns {{ ok: boolean, message: string | null }}
 */
export function constaterRepriseParInstantane(application) {
  const utilise = application?.instantaneUtilise === true;
  const rapportUtilise = application?.instantane?.utilise;
  const motif = application?.instantane?.motif ?? "inconnu";

  if (!utilise || rapportUtilise === false) {
    return {
      ok: false,
      message:
        "la première réouverture a démarré à froid au lieu de reprendre par l'instantané " +
        `(instantaneUtilise=${String(application?.instantaneUtilise ?? null)}, motif=${motif}) : ` +
        "sans reprise par l'instantané, l'épreuve E4 n'est pas mesurée",
    };
  }
  return { ok: true, message: null };
}

/**
 * Juge le relevé complet de l'épreuve E4. Collecte tous les écarts pour qu'un témoin rouge ou une
 * régression nomme exactement ce qui a manqué.
 *
 * @param {object} rapport
 * @returns {{ ok: boolean, echecs: string[] }}
 */
export function evaluerReleveE4(rapport) {
  const echecs = [];

  if (!rapport?.noteA?.acquittee) {
    echecs.push("la note A n'a pas été acquittée avant le verrouillage");
  }

  const instantaneVerrou = rapport?.verrouillage?.instantaneApplication;
  if (instantaneVerrou?.present !== true || !(instantaneVerrou?.octets > 0)) {
    echecs.push(
      "l'instantané du volume applicatif n'a pas été capturé (présent et non vide) dans l'OPFS au verrouillage",
    );
  }

  const constatReprise1 = constaterRepriseParInstantane(rapport?.reprise1);
  if (!constatReprise1.ok) {
    echecs.push(constatReprise1.message);
  }
  if (rapport?.reprise1?.noteAListee !== true) {
    echecs.push("la note A est absente après la première réouverture par instantané");
  }

  if (!rapport?.noteB?.acquittee) {
    echecs.push("la note B n'a pas été acquittée après la reprise par instantané");
  }

  if (rapport?.mortOnglet?.crashConstate !== true) {
    echecs.push("la mort brutale de l'onglet n'a pas été constatée");
  }

  const instantaneAvant2 = rapport?.avantReprise2?.instantaneApplication;
  if (instantaneAvant2?.present !== true || !(instantaneAvant2?.octets > 0)) {
    echecs.push(
      "l'ancien instantané du volume applicatif était absent ou vide dans l'OPFS avant la deuxième réouverture : " +
        "le comportement d'invalidation à l'ouverture (ADR 0024) n'a pas été exercé",
    );
  } else {
    const genVerrou = instantaneVerrou?.generationEnTete ?? null;
    const genAvant2 = instantaneAvant2.generationEnTete ?? null;
    const memeInstantane =
      genVerrou !== null && genAvant2 !== null
        ? genAvant2 === genVerrou
        : instantaneAvant2.octets === instantaneVerrou?.octets &&
          instantaneAvant2.modifieLe === instantaneVerrou?.modifieLe;
    if (!memeInstantane) {
      echecs.push(
        "scénario non mesuré, un nouvel instantané a été capturé avant la coupure " +
          `(génération en-tête ${String(genAvant2)} au lieu de ${String(genVerrou)})`,
      );
    }
  }

  const reprise2 = rapport?.reprise2 ?? {};
  if (reprise2.instantaneUtilise !== false) {
    echecs.push(
      "l'instantané périmé a été repris à la deuxième réouverture au lieu d'être écarté " +
        `(instantaneUtilise=${String(reprise2.instantaneUtilise ?? null)})`,
    );
  }
  if (reprise2.installee !== false) {
    echecs.push(
      `la deuxième réouverture doit rouvrir le coffre existant (installee=${String(reprise2.installee ?? null)})`,
    );
  }
  const motifReprise2 = reprise2.instantane?.motif ?? null;
  if (!MOTIFS_INSTANTANE_PERIME.includes(motifReprise2)) {
    echecs.push(
      "le motif d'écart de l'instantané périmé n'est pas celui d'une écriture validée " +
        `(motif=${String(motifReprise2)}, attendus=${MOTIFS_INSTANTANE_PERIME.join(" ou ")})`,
    );
  }

  const instantaneApres2 = rapport?.apresReprise2?.instantaneApplication;
  const genVerrou = instantaneVerrou?.generationEnTete ?? null;
  const genApres2 = instantaneApres2?.generationEnTete ?? null;
  const remplaceParNouvelInstantane =
    instantaneApres2?.present === true &&
    instantaneApres2?.octets > 0 &&
    genVerrou !== null &&
    genApres2 !== null &&
    genApres2 > genVerrou;
  if (instantaneApres2?.present !== false && !remplaceParNouvelInstantane) {
    echecs.push(
      `l'instantané périmé du volume applicatif n'a pas été retiré de l'OPFS à la deuxième réouverture ` +
        `(present=${String(instantaneApres2?.present ?? null)}, octets=${String(instantaneApres2?.octets ?? null)}, generationEnTete=${String(genApres2)})`,
    );
  }

  if (rapport?.relectureApresReprise2?.noteAListee !== true) {
    echecs.push("la note A est absente après la deuxième réouverture");
  }
  if (rapport?.relectureApresReprise2?.noteBListee !== true) {
    echecs.push(
      "la note B acquittée avant la mort de l'onglet est absente après la deuxième réouverture",
    );
  }

  if (!rapport?.noteC?.acquittee || rapport?.noteC?.listee !== true) {
    echecs.push("la note C n'a pas pu être écrite et relue sur la base rouverte");
  }

  const erreurs = rapport?.erreurs ?? [];
  if (erreurs.length > 0) {
    echecs.push(`erreurs de page inattendues (${erreurs.length}) : ${erreurs.join(" ; ")}`);
  }

  return { ok: echecs.length === 0, echecs };
}
