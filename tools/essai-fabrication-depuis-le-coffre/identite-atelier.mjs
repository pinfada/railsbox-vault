// Essai #597 : la règle d'identité que le coffre devrait appliquer si un atelier fabrique à la place
// de l'auteur (ADR 0067, décision 3). Maquette éprouvée à côté du code du produit, sans le changer.

import {
  EMETTEUR_GITHUB_ACTIONS,
  RUNNER_GITHUB_HEBERGE,
} from "../../src/coquille/identite-editeur.mjs";
import { identifiantDeLaSource } from "./designation.mjs";

/** Valeurs d'essai : le dépôt de l'atelier n'existe pas. Le produit porterait ces constantes. */
export const ATELIER_D_ESSAI = Object.freeze({
  depot: "pinfada/atelier-d-essai",
  idDepot: "999999999",
  workflow: ".github/workflows/fabriquer.yml",
  reference: "refs/heads/main",
});

const refuser = (raison) => Object.freeze({ ok: false, raison });

/**
 * Deux questions séparées, toujours par égalité stricte :
 *  1. le certificat est-il celui de NOTRE atelier ?
 *  2. les octets signés parlent-ils du dépôt que CE coffre a épinglé, par son numéro ?
 * La seconde est indispensable : le certificat est le même pour toutes les applications.
 */
export function verifierIdentiteAtelier({
  certificat,
  descripteur,
  source,
  atelier = ATELIER_D_ESSAI,
}) {
  const url = `https://github.com/${atelier.depot}`;
  const signataire = `${url}/${atelier.workflow}@${atelier.reference}`;
  const attendus = {
    emetteur: EMETTEUR_GITHUB_ACTIONS,
    runner: RUNNER_GITHUB_HEBERGE,
    urlDepot: url,
    idDepot: atelier.idDepot,
    reference: atelier.reference,
    san: signataire,
    buildSignerUri: signataire,
  };
  for (const [champ, valeur] of Object.entries(attendus)) {
    if (certificat?.[champ] !== valeur) return refuser(`atelier-${champ}`);
  }
  if (descripteur?.source?.idDepot !== source.idDepot) return refuser("source-autre-depot");
  if (descripteur.application?.id !== identifiantDeLaSource(source.idDepot)) {
    return refuser("source-autre-application");
  }
  return Object.freeze({ ok: true, raison: null });
}
