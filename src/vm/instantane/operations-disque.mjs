// File des E/S HDA : l'acquittement IDE appartient à l'opération, donc précède toute capture.
export function creerFileDisque(arreter) {
  let file = Promise.resolve();
  let nombre = 0;
  let erreur = null;
  let rejeter;
  const echec = new Promise((_, non) => {
    rejeter = non;
  });
  echec.catch(() => {});
  const verifier = () => {
    if (erreur) throw erreur;
  };
  return {
    verifier,
    occupe: () => nombre > 0,
    executer(operation, rappeler) {
      verifier();
      nombre += 1;
      file = file
        .then(() => {
          verifier();
          return operation();
        })
        .then(rappeler)
        .catch((cause) => {
          if (!erreur) {
            erreur = cause;
            rejeter(erreur);
            arreter(erreur);
          }
        })
        .finally(() => {
          nombre -= 1;
        });
    },
    verifierCapture() {
      verifier();
      if (nombre) throw new Error("HDA : E/S en cours, capture refusée");
    },
    async attendreLeRepos() {
      await file;
      verifier();
    },
    proteger(operation) {
      return Promise.race([operation, echec]);
    },
  };
}
