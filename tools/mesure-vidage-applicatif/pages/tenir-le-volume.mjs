// La poignée EXCLUSIVE du volume, prise par le vrai module du produit, comme au déverrouillage (#603).
// Le produit la tient jusqu'à la fermeture du coffre : aucun autre onglet n'ouvre ce volume pendant ce
// temps, donc aucun n'y démarre l'application.
import { openOpfsSyncAccess } from "/src/vm/opfs-sync-access.mjs";

let poignee = null;

self.addEventListener("message", async ({ data }) => {
  if (data === "rendre") {
    poignee?.close();
    poignee = null;
    return self.postMessage("rendu");
  }
  try {
    poignee = await openOpfsSyncAccess("mesure603");
    self.postMessage("tenu");
  } catch (erreur) {
    self.postMessage(erreur?.code ?? erreur?.name ?? "refus");
  }
});
