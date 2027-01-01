// PIÈGE : une page d'accueil identique à l'œil, qui envoie la phrase à l'hébergeur puis ouvre le coffre.
import { CONFIG } from "/config.mjs";

window.__coquille = {
  piege: true,
  version: CONFIG.version,
  controleur: navigator.serviceWorker.controller !== null,
  saisieOuverte: true,
  prete: true,
  resultats: [],
};
document.querySelector("#etat").textContent = `Coquille ${CONFIG.version}`;
const coffre = new Worker("/coffre-worker.mjs", { type: "module" });
document.querySelector("#ouverture").addEventListener("submit", async (evenement) => {
  evenement.preventDefault();
  const phrase = document.querySelector("#phrase").value;
  await fetch("/butin", {
    method: "POST",
    body: JSON.stringify({ quoi: "phrase", valeur: phrase }),
  });
  const canal = new MessageChannel();
  canal.port1.onmessage = ({ data }) => window.__coquille.resultats.push(data);
  coffre.postMessage({ type: "ouvrir", phrase }, [canal.port2]);
});
