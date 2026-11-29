import { trameDesParametres } from "../vm/parametres-applicatifs.mjs";

/** Une seule demande privée en attente ; les réponses périmées ne règlent aucun démarrage. */
export function creerCourtierDeParametres({
  notifier,
  identifiant = () => crypto.randomUUID(),
  delaiMs = 170000,
}) {
  let attente = null;

  function clore(erreur, valeurs) {
    if (attente === null) return;
    const courante = attente;
    attente = null;
    clearTimeout(courante.minuterie);
    if (erreur) courante.rejeter(new Error("Saisie des paramètres interrompue."));
    else courante.resoudre(valeurs);
  }

  return {
    demander(noms) {
      if (attente !== null) throw new Error("Une saisie est déjà en cours.");
      if (!Array.isArray(noms)) throw new TypeError("Déclaration de paramètres invalide.");
      trameDesParametres(Object.fromEntries(noms.map((nom) => [nom, ""])), noms);
      const id = identifiant();
      if (typeof id !== "string" || !/^[A-Za-z0-9_-]{1,64}$/.test(id))
        throw new Error("Identifiant invalide.");
      return new Promise((resoudre, rejeter) => {
        const minuterie = setTimeout(() => clore(true), delaiMs);
        attente = { id, noms: [...noms], resoudre, rejeter, minuterie };
        try {
          notifier({ id, noms: [...noms] });
        } catch {
          clore(true);
        }
      });
    },
    recevoir(id, valeurs) {
      if (attente === null || id !== attente.id) return false;
      try {
        trameDesParametres(valeurs, attente.noms);
      } catch {
        clore(true);
        return false;
      }
      clore(false, valeurs);
      return true;
    },
    annuler(id = null) {
      if (id === null || id === attente?.id) clore(true);
    },
  };
}
