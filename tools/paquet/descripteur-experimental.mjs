import {
  formeDuDescripteurExperimental,
  VERSION_DESCRIPTEUR_EXPERIMENTAL,
} from "../../src/coquille/descripteur-experimental.mjs";
import { validerPaquet } from "./contrat-du-paquet.mjs";
import {
  DESCRIPTEUR_VERSION_ATTENDUE,
  formeDuDescripteur,
} from "../../src/coquille/descripteur-applicatif.mjs";

/** Construit une déclaration publique d'essai ; aucune valeur de paramètre n'y entre. */
export function construireDescripteurExperimental(
  descripteur,
  { schemas, variables, empreinteInventaire, precedent = null },
) {
  const resultat = {
    ...descripteur,
    descripteurVersion: VERSION_DESCRIPTEUR_EXPERIMENTAL,
    application: { ...descripteur.application, schemas, variables, empreinteInventaire },
    ...(descripteur.precedent === undefined
      ? {}
      : {
          precedent: {
            ...descripteur.precedent,
            application: { ...descripteur.precedent.application, ...precedent },
          },
        }),
  };
  const forme = formeDuDescripteurExperimental(resultat);
  if (!forme.valide) throw new Error(`Descripteur expérimental refusé : ${forme.motif}.`);
  return resultat;
}

function baseDuPaquet(runtime, paquet) {
  const partie = (image) => ({
    nom: image.servi.name,
    octets: image.byteSize,
    sha256: image.sha256,
    ...(image.racine === undefined ? {} : { racine: image.racine }),
    compression: image.servi.compression,
    transfertOctets: image.servi.byteSize,
  });
  return {
    ...runtime,
    application: paquet.application,
    paquet: partie(paquet.image),
    graine: { ...partie(paquet.graine), disqueOctets: paquet.graine.disqueOctets },
  };
}

/** Assemble le contrat standard avec le même runtime isolé. */
export function descripteurDuPaquetStandard(runtime, paquet) {
  if (validerPaquet(paquet).length > 0 || paquet.experimental !== undefined)
    throw new Error("Contrat de paquet standard invalide.");
  if (runtime?.precedent !== undefined)
    throw new Error("Le runtime isolé ne doit pas contenir de paquet précédent.");
  const resultat = {
    ...baseDuPaquet(runtime, paquet),
    descripteurVersion: DESCRIPTEUR_VERSION_ATTENDUE,
  };
  const forme = formeDuDescripteur(resultat);
  if (!forme.valide) throw new Error(`Descripteur standard refusé : ${forme.motif}.`);
  return resultat;
}

/** Assemble un paquet expérimental avec un runtime fourni par le banc, sans le publier. */
export function descripteurDuPaquetExperimental(runtime, paquet) {
  if (validerPaquet(paquet).length > 0 || paquet.experimental?.version !== 1)
    throw new Error("Contrat de paquet expérimental invalide.");
  if (runtime?.precedent !== undefined)
    throw new Error("Les mises à jour multi-bases ne sont pas encore prises en charge.");
  const declaration = paquet.experimental.declaration;
  if (declaration?.schema !== paquet.application.schema)
    throw new Error("Schéma du paquet expérimental incohérent.");
  return construireDescripteurExperimental(baseDuPaquet(runtime, paquet), declaration);
}
