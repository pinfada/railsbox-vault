/** Relit `parcours.json` dans l'OPFS de l'origine de confiance, comme la page l'y écrit. */
export async function lireLaProgression(page) {
  return page.evaluate(async () => {
    const racine = await globalThis.navigator.storage.getDirectory();
    const fichier = await (await racine.getFileHandle("parcours.json")).getFile();
    return JSON.parse(await fichier.text());
  });
}
