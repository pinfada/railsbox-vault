import { trameDesParametres } from "./parametres-applicatifs.mjs";

function refuser(c) {
  c.trame = null;
  c.etat = "refuse";
  c.rejeter(new Error("Transmission des paramètres refusée."));
}

function transmettre(c, trame) {
  if (c.etat !== "saisie" && c.etat !== "attente") return;
  c.etat = "transmission";
  c.trame = null;
  try {
    c.envoyer(trame);
  } catch {
    refuser(c);
  }
}

function demanderSaisie(c) {
  c.etat = "saisie";
  Promise.resolve()
    .then(() => c.obtenirValeurs([...c.autorises]))
    .then((saisie) => {
      if (c.etat === "saisie") transmettre(c, trameDesParametres(saisie, c.autorises));
    })
    .catch(() => {
      if (c.etat === "saisie") refuser(c);
    });
}

function lireLigne(c, texte) {
  if (c.etat === "attente" && texte === "@VLC1 EXISTANT") {
    c.trame = null;
    c.etat = "termine";
    c.resoudre("existant");
  } else if (c.etat === "attente" && texte === "@VLC1 PRET") {
    if (c.trame === null) demanderSaisie(c);
    else transmettre(c, c.trame);
  } else if (c.etat === "transmission" && texte === "@VLC1 OK") {
    c.etat = "termine";
    c.resoudre("enregistre");
  } else if (["attente", "saisie", "transmission"].includes(c.etat) && texte === "@VLC1 REFUS") {
    refuser(c);
  }
}

function trameInitiale(valeurs, autorises, obtenirValeurs) {
  if (valeurs !== undefined) return trameDesParametres(valeurs, autorises);
  if (typeof obtenirValeurs !== "function" || !Array.isArray(autorises))
    throw new TypeError("Saisie de paramètres indisponible.");
  trameDesParametres(Object.fromEntries(autorises.map((nom) => [nom, ""])), autorises);
  return null;
}

/** Canal d'amorçage : seul PRET autorise l'envoi, et les octets reçus après cet envoi sont masqués. */
export function creerCanalParametres({ valeurs, autorises, envoyer, obtenirValeurs }) {
  const c = {
    trame: trameInitiale(valeurs, autorises, obtenirValeurs),
    autorises,
    envoyer,
    obtenirValeurs,
    etat: "attente",
    ligne: "",
  };
  const resultat = new Promise((resolve, reject) => {
    c.resoudre = resolve;
    c.rejeter = reject;
  });
  resultat.catch(() => {});
  return {
    resultat,
    filtrer(fragment) {
      let public_ = "";
      for (const caractere of fragment) {
        if (!["saisie", "transmission", "refuse"].includes(c.etat)) public_ += caractere;
        if (c.etat === "termine" || c.etat === "refuse") continue;
        if (caractere === "\n") {
          lireLigne(c, c.ligne.replace(/\r$/, ""));
          c.ligne = "";
        } else {
          c.ligne += caractere;
          if (c.ligne.length > 20000) {
            c.ligne = "";
            if (c.etat === "saisie" || c.etat === "transmission") refuser(c);
          }
        }
      }
      return public_;
    },
    annuler() {
      if (["attente", "saisie", "transmission"].includes(c.etat)) refuser(c);
    },
  };
}
