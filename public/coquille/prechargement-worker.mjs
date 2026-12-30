// Le Worker du TÉLÉCHARGEMENT ANTICIPÉ (#348) : il range au magasin les artefacts du premier démarrage
// pendant les étapes 1 à 3 du parcours, puis il meurt.
//
// Un Worker À PART, et non le Worker de confiance : il ne détient rien — ni port privilégié, ni clé,
// ni handle de volume — et il hache et décompresse plus de 200 Mio sans prendre le fil de la page
// ni celui qui sert les gestes du coffre. Il ne reçoit que le lien public et vérifie lui-même le
// descripteur signé. Il poste un bilan fait de mots (aucun octet, aucune adresse).
//
// Hors connexion, sans descripteur, sans stockage ou sans place, il ne demande rien au réseau ; l'étape
// 4 fait alors ce qu'elle faisait avant lui.

import { lireLeDescripteur } from "/src/coquille/descripteur-applicatif.mjs";
import { adressesDuRuntime } from "/src/coquille/adresses-du-runtime.mjs";
import { lireLaDistributionPourCreation } from "/src/coquille/creation-epinglage.mjs";
import { resoudreFragment } from "/src/coquille/lien-distribution.mjs";
import { TYPE_DU_BILAN } from "/src/coquille/telechargement-anticipe.mjs";
import { prechargerLeRuntime } from "/src/vm/prechargement-des-artefacts.mjs";

async function telechargerParAvance(fragment) {
  if (navigator.onLine === false) return { issue: "hors-connexion" };
  const { mode } = resoudreFragment(fragment);
  if (typeof fragment !== "string" || mode === "refus") return { issue: "sans-descripteur" };
  if (mode === "distribution") {
    const { creation, lu } = await lireLaDistributionPourCreation({ fragment });
    if (!creation.ok) return { issue: "distribution-refusee" };
    const runtime = await adressesDuRuntime(lu.descripteur);
    return prechargerLeRuntime(runtime, {
      instantane: runtime.instantane,
      volumeOctets: lu.descripteur.graine.disqueOctets,
    });
  }
  const lu = await lireLeDescripteur({ fragment });
  if (!lu.present) return { issue: "sans-descripteur" };
  const runtime = await adressesDuRuntime(lu.descripteur);
  return prechargerLeRuntime(runtime, { instantane: runtime.instantane });
}

self.addEventListener(
  "message",
  async ({ data }) => {
    const bilan = await telechargerParAvance(data).catch(() => ({ issue: "echec" }));
    self.postMessage({ type: TYPE_DU_BILAN, bilan });
    self.close();
  },
  { once: true },
);
