import { trameAncreMigrations } from "./ancre-migrations.mjs";

/** La VM ne reçoit l'ancre qu'après avoir annoncé son récepteur sur la série. */
export function creerCanalAncreMigrations({ ancre, envoyer, surAccord = () => {} }) {
  if (typeof envoyer !== "function") throw new TypeError("Envoi de l'ancre indisponible.");
  if (typeof surAccord !== "function") throw new TypeError("Accord de l'ancre indisponible.");
  const trame = trameAncreMigrations(ancre);
  let etat = "attente";
  let ligne = "";
  let resoudre, rejeter;
  const resultat = new Promise((resolve, reject) => {
    resoudre = resolve;
    rejeter = reject;
  });
  resultat.catch(() => {});
  function refuser() {
    if (etat === "termine" || etat === "refuse") return;
    etat = "refuse";
    rejeter(new Error("Transmission de l'ancre refusée."));
  }
  function traiter(texte) {
    if (!texte.startsWith("@VLA1 ")) return;
    if (texte === "@VLA1 PRET" && etat === "attente") {
      etat = "transmission";
      try {
        envoyer(trame);
      } catch {
        refuser();
      }
    } else if (texte === "@VLA1 OK" && etat === "transmission") {
      try {
        surAccord();
      } catch {
        refuser();
        return;
      }
      etat = "termine";
      resoudre();
    } else if (etat !== "termine") refuser();
  }
  return {
    resultat,
    ingerer(fragment) {
      for (const caractere of fragment) {
        if (caractere === "\n") {
          traiter(ligne.replace(/\r$/, ""));
          ligne = "";
        } else {
          ligne += caractere;
          if (ligne.length > 20000) {
            ligne = "";
            refuser();
          }
        }
      }
    },
    annuler: refuser,
  };
}
