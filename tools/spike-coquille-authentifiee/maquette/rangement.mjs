// Le rangement du coffre-jouet : IndexedDB, que les trois moteurs offrent (le WebKit de Playwright n'a pas d'OPFS).
function ouvrir() {
  return new Promise((resoudre, rejeter) => {
    const demande = indexedDB.open("maquette", 1);
    demande.onupgradeneeded = () => demande.result.createObjectStore("rangement");
    demande.onsuccess = () => resoudre(demande.result);
    demande.onerror = () => rejeter(demande.error);
  });
}
async function jouer(mode, geste) {
  const base = await ouvrir();
  try {
    return await new Promise((resoudre, rejeter) => {
      const demande = geste(base.transaction("rangement", mode).objectStore("rangement"));
      demande.onsuccess = () => resoudre(demande.result);
      demande.onerror = () => rejeter(demande.error);
    });
  } finally {
    base.close();
  }
}
export const lire = (cle) => jouer("readonly", (magasin) => magasin.get(cle));
export const ecrire = (cle, valeur) => jouer("readwrite", (magasin) => magasin.put(valeur, cle));
