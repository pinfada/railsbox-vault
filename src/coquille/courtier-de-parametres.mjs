import { declarationParametresValide, preparerParametres } from "../vm/parametres-applicatifs.mjs";

/** Une seule saisie privée à la fois ; une réponse périmée ne dénoue pas le démarrage suivant. */
export function creerCourtierDeParametres({
  notifier,
  identifiant = () => crypto.randomUUID(),
  delaiMs = 170000,
}) {
  if (
    typeof notifier !== "function" ||
    typeof identifiant !== "function" ||
    !Number.isSafeInteger(delaiMs) ||
    delaiMs < 1
  )
    throw new TypeError("Courtier invalide.");
  let attente = null;
  const identifiantsUtilises = new Set();
  function clore(erreur, valeurs) {
    if (attente === null) return;
    const courante = attente;
    attente = null;
    clearTimeout(courante.minuterie);
    if (erreur) courante.rejeter(new Error("Saisie des paramètres interrompue."));
    else courante.resoudre(valeurs);
  }
  return {
    demander(declarations) {
      if (attente !== null) throw new Error("Une saisie est déjà en cours.");
      if (
        !declarationParametresValide(declarations) ||
        declarations.some(({ mode }) => mode !== "fourni")
      )
        throw new TypeError("Déclaration de paramètres invalide.");
      const id = identifiant();
      if (
        typeof id !== "string" ||
        !/^[A-Za-z0-9_-]{1,64}$/.test(id) ||
        identifiantsUtilises.has(id) ||
        identifiantsUtilises.size >= 4096
      )
        throw new Error("Identifiant invalide.");
      identifiantsUtilises.add(id);
      const copie = declarations.map((declaration) => ({ ...declaration }));
      return new Promise((resoudre, rejeter) => {
        const minuterie = setTimeout(() => clore(true), delaiMs);
        attente = { id, declarations: copie, resoudre, rejeter, minuterie };
        try {
          notifier({ id, declarations: copie.map((declaration) => ({ ...declaration })) });
        } catch {
          clore(true);
        }
      });
    },
    recevoir(id, valeurs) {
      if (attente === null || id !== attente.id) return false;
      try {
        const resultat = preparerParametres(attente.declarations, {}, valeurs);
        clore(false, resultat.valeurs);
        return true;
      } catch {
        clore(true);
        return false;
      }
    },
    annuler(id = null) {
      if (id === null || id === attente?.id) clore(true);
    },
  };
}
