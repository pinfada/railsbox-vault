// Le BOOT du paquet choisi, dans le Worker de confiance : scindé d'`application-de-reference.mjs`
// quand #349 (ADR 0058) y a ajouté la reprise par instantané DISTRIBUÉ et son repli à froid (seuil
// d'alerte de 700 lignes, `taille-des-fichiers`). Le volume, son manifeste attendu et son ouvreur
// sous l'enveloppe sont INJECTÉS par l'appelant, qui les tient.

import { adressesDuRuntime } from "./adresses-du-runtime.mjs";
import {
  applicationEnEchec,
  echecDUnArtefactDuDemarrage,
  echecDuPremierBoot,
} from "./installation-interrompue.mjs";
import { avantLeBootDuPaquet, codeDuRefusDuGuest } from "./mise-a-jour-applicative.mjs";
import {
  rangementAvantLIntention,
  refusDeDemarrage,
  refusDeLArtefactAbsent,
} from "./preparation-du-demarrage.mjs";
import {
  demarrerAvecRepli,
  distributionPourCeDemarrage,
} from "../vm/instantane-distribue/reprise-distribuee.mjs";

/**
 * BOOTE le paquet choisi, et traduit le REFUS du guest (#236 T2) en réponse typée plutôt qu'en
 * exception : un guest qui refuse de lancer Rails n'est pas une panne, c'est une décision dite.
 */
export async function booterLePaquet({
  nom,
  manifeste,
  ouvrirLeVolumeDuGuest,
  descripteur,
  prepare,
  cleDeVolume,
  reprendreParInstantane,
  horsConnexion = null,
  distributionSignee = null,
  installee = false,
  obtenirValeurs,
}) {
  // Importé ICI : il POSE la boucle d'ordonnancement de v86 (ADR 0013), que le Worker ne porte pas.
  const { bootEtVerifier } = await import("../vm/boot-de-reference.mjs");
  const runtime = await adressesDuRuntime(descripteur, { horsConnexion });
  // Le PREMIER démarrage d'un coffre dont la distribution sert un instantané (#349, ADR 0058) : tout
  // échec de la reprise distribuée reboote À FROID, jamais un coffre à moitié restauré.
  const distribution = distributionPourCeDemarrage({
    descripteur,
    cmdline: prepare.cmdline,
    manifesteV86: runtime.manifesteV86,
    installee,
  });
  const options = optionsDuBoot({
    nom,
    manifeste,
    ouvrirLeVolumeDuGuest,
    descripteur,
    prepare,
    cleDeVolume,
    reprendreParInstantane,
    horsConnexion,
    distributionSignee,
    runtime,
    obtenirValeurs,
  });
  const booter = (distribue) =>
    bootEtVerifier({ ...options, instantaneDistribue: distribue ? distribution : null });
  try {
    return await demarrerAvecRepli(booter);
  } catch (erreur) {
    return traduireLEchecDuBoot(erreur, prepare, nom);
  }
}

/** Les options de `bootEtVerifier` pour ce paquet : les mêmes pour la reprise distribuée et son repli. */
export function optionsDuBoot({
  nom,
  manifeste,
  ouvrirLeVolumeDuGuest,
  descripteur,
  prepare,
  cleDeVolume,
  reprendreParInstantane,
  horsConnexion,
  distributionSignee,
  runtime,
  magasin,
  obtenirValeurs,
}) {
  const parametres =
    descripteur.descripteurVersion === 4
      ? { declarations: descripteur.parametres, obtenirValeurs }
      : null;
  return {
    phase: "coquille",
    volume: nom,
    cmdline: prepare.cmdline,
    memoryBytes: descripteur.boot.memoireOctets,
    runtime,
    manifest: manifeste,
    // Aucune ATTENTE d'invariant : la coquille publie le VERDICT de Rails, `tests/e2e/` l'asserte.
    expected: {},
    bootTimeoutMs: prepare.delaiMs,
    parametres,
    // Les paramètres sont rechargés depuis le volume à chaque ouverture v4.
    reprendreParInstantane: parametres === null && reprendreParInstantane,
    // ARME la capture, à la FERMETURE seulement (ADR 0024, décision 6).
    capturerInstantane: parametres === null,
    garderLaSessionOuverte: true,
    ouvrirLeVolumeDuGuest,
    avantLeBoot: avantLeBootDuPaquet({
      nom,
      prepare,
      avantLIntention: rangementAvantLIntention({
        horsConnexion,
        cleDeVolume,
        descripteur,
        runtime,
        distributionSignee,
        ...(magasin === undefined ? {} : { magasin }),
      }),
    }),
  };
}

/** Ce qu'un boot ÉCHOUÉ devient : une réponse typée, ou l'erreur d'origine, relevée telle quelle. */
async function traduireLEchecDuBoot(erreur, prepare, nom) {
  const code = codeDuRefusDuGuest(erreur) ?? refusDeLArtefactAbsent(erreur);
  if (code !== null) return refusDeDemarrage(code, prepare);
  // La machine a démarré, l'APPLICATION n'a pas répondu : sa cause en clair est dite (#351), et ce
  // n'est pas une installation inachevée — le versement a abouti, le guest a battu.
  const enEchec = applicationEnEchec(erreur);
  if (enEchec !== null) return enEchec;
  // Un artefact du boot non acquis sur un volume jamais démarré : installation INACHEVÉE (#250).
  const inachevee = await echecDuPremierBoot(erreur, { nom });
  if (inachevee !== null) return inachevee;
  // Le même échec sur un volume QUI A SERVI : c'est l'adresse qui n'a pas fourni l'application,
  // et il n'y a rien à reprendre — les données sont là, et rien ne les a touchées (#255).
  const refuse = await echecDUnArtefactDuDemarrage(erreur, { nom });
  if (refuse !== null) return refuse;
  throw erreur;
}
