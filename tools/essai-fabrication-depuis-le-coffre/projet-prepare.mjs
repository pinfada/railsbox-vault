// Essai #597 : les règles neuves d'un projet préparé d'avance (ADR 0067). Maquette éprouvée à côté du
// code du produit, sans le changer. La signature elle-même reste jugée par le produit.

import { comparerVersions } from "../../src/coquille/dephasage.mjs";
import { identifiantDeLaSource } from "./designation.mjs";

const refuser = (raison) => Object.freeze({ ok: false, raison });

/**
 * La liste, écrite dans la coquille. Une entrée nomme le projet ET le dépôt qui l'a préparé, chacun
 * avec son numéro. Les numéros d'ici sont fictifs.
 */
export const LISTE_D_ESSAI = Object.freeze([
  Object.freeze({
    depot: "compte/projet",
    idDepot: "101",
    preparation: "atelier/coffre-projet",
    idPreparation: "901",
  }),
  Object.freeze({
    depot: "compte/autre",
    idDepot: "202",
    preparation: "atelier/coffre-autre",
    idPreparation: "902",
  }),
]);

/** GitHub ne distingue pas les majuscules d'un nom ; la liste garde l'écriture exacte. */
export function trouverDansLaListe(depot, liste) {
  return liste.find((entree) => entree.depot.toLowerCase() === depot.toLowerCase()) ?? null;
}

/**
 * La liste décide, jamais une panne. Un projet de la liste n'est lu qu'à UNE adresse : si elle ne
 * répond pas, rien d'autre n'est essayé. `lire(preparation)` rend un descripteur ou lève.
 */
export async function lireLeProjet({ depot, liste, lire }) {
  const entree = trouverDansLaListe(depot, liste);
  if (entree === null) return refuser("pas-encore-propose");
  try {
    return Object.freeze({ ok: true, entree, descripteur: await lire(entree.preparation) });
  } catch {
    return refuser("momentanement-injoignable");
  }
}

/** Les octets signés parlent-ils du projet demandé ? Nom, numéro et identité, par égalité stricte. */
export function verifierLeProjet({ entree, descripteur }) {
  if (descripteur?.source?.depot !== entree.depot) return refuser("autre-nom");
  if (descripteur.source.idDepot !== entree.idDepot) return refuser("autre-depot");
  if (descripteur.application?.id !== identifiantDeLaSource(entree.idDepot)) {
    return refuser("autre-application");
  }
  return Object.freeze({ ok: true, raison: null });
}

/**
 * Ce que l'étape qui signe écrit elle-même. De la fabrication (`recu`), elle ne reprend que
 * l'application et son instantané. Le système, le noyau et la ligne de commande viennent d'une image
 * fabriquée sans code tiers (`base`) ; le plancher, du dépôt de préparation.
 */
export function refaireLeDescripteur({
  recu,
  base,
  source,
  schema,
  version,
  versionPubliee = null,
  plancher = null,
}) {
  if (versionPubliee !== null && comparerVersions(version, versionPubliee) <= 0) {
    return refuser("version-deja-publiee");
  }
  if (plancher !== null && comparerVersions(plancher, version) > 0) {
    return refuser("plancher-au-dessus-de-la-version");
  }
  const { liaison } = recu.instantane;
  if (liaison.rootfs !== base.rootfs.sha256 || liaison.cmdline !== base.boot.cmdline) {
    return refuser("instantane-d-un-autre-systeme");
  }
  const { descripteurVersion, runtime, rootfs, boot, prefixeDesArtefacts } = base;
  return Object.freeze({
    ok: true,
    descripteur: {
      descripteurVersion,
      application: { id: identifiantDeLaSource(source.idDepot), version, schema },
      source: { depot: source.depot, idDepot: source.idDepot, commit: source.commit },
      runtime,
      rootfs,
      paquet: recu.paquet,
      graine: recu.graine,
      boot,
      prefixeDesArtefacts,
      instantane: recu.instantane,
      ...(plancher === null ? {} : { plancher }),
    },
  });
}
