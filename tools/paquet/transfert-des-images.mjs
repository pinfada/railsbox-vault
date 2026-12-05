/** Transmet l'archive et exige le succès des deux processus, pas seulement du destinataire. */
export async function transfererArchive(exportation, fabrication) {
  const attendre = (processus) =>
    new Promise((resoudre) => {
      processus.once("error", (erreur) => resoudre({ erreur }));
      processus.once("close", (code) => resoudre({ code }));
    });
  const exportTermine = attendre(exportation);
  const fabricationTerminee = attendre(fabrication);
  let erreurFlux = null;
  exportation.stdout.on("error", (erreur) => {
    erreurFlux ??= erreur;
    fabrication.kill();
  });
  fabrication.stdin.on("error", (erreur) => {
    erreurFlux ??= erreur;
    exportation.kill();
  });
  // Sur Windows la fermeture du lecteur n'émet pas toujours une erreur sur stdin : sans ce
  // signal, un exporteur qui continue d'écrire peut rester bloqué même si Docker a déjà échoué.
  fabrication.once("exit", (code, signal) => {
    if ((code !== 0 || signal !== null) && exportation.exitCode === null) exportation.kill();
  });
  exportation.stdout.pipe(fabrication.stdin);
  const [exporte, fabrique] = await Promise.all([exportTermine, fabricationTerminee]);
  if (
    exporte.erreur ||
    exporte.code !== 0 ||
    fabrique.erreur ||
    fabrique.code !== 0 ||
    erreurFlux
  ) {
    throw new Error(
      `Transfert du paquet échoué (export : ${exporte.erreur?.message ?? exporte.code}, fabrication : ${fabrique.erreur?.message ?? fabrique.code}${erreurFlux ? `, flux : ${erreurFlux.message}` : ""}).`,
    );
  }
}
