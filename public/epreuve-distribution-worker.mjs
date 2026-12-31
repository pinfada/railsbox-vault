// Worker de l'ÉPREUVE de la distribution signée (#347, tranche 3) : il charge le vérificateur de produit
// et la racine embarquée DANS un Worker de module, comme le fera le Worker de confiance, et rend le
// verdict. Il n'est PAS publié (`tools/publier-arborescences.mjs`) : rien du produit ne l'importe, et
// `tests/browser/distribution-signee.spec.mjs` est son seul appelant.

import { chargerLaRacine } from "/src/coquille/distribution-du-demarrage.mjs";
import { verifierDistributionSignee } from "/src/coquille/distribution-signee.mjs";
import { IDENTITE_REFERENCE } from "/src/coquille/identite-editeur.mjs";

self.onmessage = async ({ data }) => {
  try {
    const r = await verifierDistributionSignee({
      bundle: data.bundle,
      octets: Uint8Array.from(atob(data.tgz), (c) => c.charCodeAt(0)),
      racine: await chargerLaRacine(),
      epinglage: IDENTITE_REFERENCE,
      tag: "v7.7.3",
    });
    self.postMessage({
      code: r.code,
      raison: r.raison,
      sansBufferGlobal: typeof self.Buffer === "undefined",
    });
  } catch (erreur) {
    self.postMessage({ erreur: String(erreur?.stack ?? erreur) });
  }
};
