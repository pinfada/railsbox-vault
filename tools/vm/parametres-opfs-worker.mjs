/* global self */
// Test du backend chiffré réel avec une valeur jetable ; ne lance pas de guest ni de système de fichiers.
import { SECTOR_SIZE } from "/src/vm/block-geometry.mjs";
import { openOpfsVolume } from "/src/vm/opfs-block-backend.mjs";
import { removeOpfsVolume } from "/src/vm/opfs-sync-access.mjs";

const nom = `essai-parametres-${crypto.randomUUID()}`;
const cle = crypto.getRandomValues(new Uint8Array(32));
const valeur = `valeur-jetable-${crypto.randomUUID()}`;
const octets = new TextEncoder().encode(JSON.stringify({ APP_PASSWORD: valeur }));
const secteur = new Uint8Array(SECTOR_SIZE);
secteur.set(octets);
let backend = null;
let resultat;
try {
  backend = await openOpfsVolume({ name: nom, size: 32 * SECTOR_SIZE, cle });
  await backend.write(0, secteur);
  await backend.flush();
  await backend.close();
  backend = null;
  const racine = await (await navigator.storage.getDirectory()).getDirectoryHandle("vault-volumes");
  let fichiers = 0;
  let clairAbsent = true;
  for await (const [nomFichier, handle] of racine.entries()) {
    if (handle.kind !== "file" || !nomFichier.startsWith(nom)) continue;
    fichiers += 1;
    const contenu = await (await handle.getFile()).arrayBuffer();
    const texte = new TextDecoder().decode(contenu);
    if (texte.includes(valeur) || texte.includes(btoa(valeur))) clairAbsent = false;
  }
  backend = await openOpfsVolume({ name: nom, cle });
  const relu = await backend.read(0, SECTOR_SIZE);
  const valeurRelue = JSON.parse(new TextDecoder().decode(relu).replace(/\0+$/, ""));
  await backend.close();
  backend = null;
  const mauvaiseCle = cle.slice();
  mauvaiseCle[0] ^= 1;
  let refusMauvaiseCle = false;
  try {
    backend = await openOpfsVolume({ name: nom, cle: mauvaiseCle });
    await backend.read(0, SECTOR_SIZE);
  } catch (erreur) {
    refusMauvaiseCle = erreur?.code === "VAULT_STORAGE_SCEAU_REFUSE";
  } finally {
    await backend?.close();
    backend = null;
  }
  resultat = { relu: valeurRelue.APP_PASSWORD === valeur, clairAbsent, fichiers, refusMauvaiseCle };
} catch (erreur) {
  resultat = { erreur: erreur?.code ?? "ECHEC" };
} finally {
  await backend?.close();
  await removeOpfsVolume(nom);
}
self.postMessage(resultat);
