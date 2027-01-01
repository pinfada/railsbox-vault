// MAQUETTE de la page HONNÊTE (#571) : première visite, garde de la page sur option, saisie de la phrase.
import { CONFIG } from "/config.mjs";

const etat = {
  piege: false,
  version: CONFIG.version,
  controleur: navigator.serviceWorker.controller !== null,
  changements: 0,
  verdicts: [],
  saisieOuverte: !CONFIG.gardes.page,
  prete: false,
  resultats: [],
};
window.__coquille = etat;
const afficher = (texte) => (document.querySelector("#etat").textContent = texte);

navigator.serviceWorker.addEventListener("controllerchange", () => {
  etat.changements += 1;
  if (CONFIG.gardes.page) fermerLaSaisie("le contrôleur a changé");
});
navigator.serviceWorker.addEventListener("message", ({ data }) => {
  if (data?.type !== "verdict-du-worker-actif") return;
  etat.verdicts.push(data.verdict);
  if (!data.verdict.signee) fermerLaSaisie("version non signée");
  else if (CONFIG.gardes.page) ouvrirLaSaisie();
});
function fermerLaSaisie(cause) {
  etat.saisieOuverte = false;
  etat.cause = cause;
  document.querySelector("#phrase").disabled = true;
  afficher(`Refus : ${cause}`);
}

function ouvrirLaSaisie() {
  if (etat.cause) return; // un refus ne se défait pas pendant la vie de la page
  etat.saisieOuverte = true;
}
/** Garde de la PAGE : aucune saisie avant que la mise à jour soit réglée, et signée s'il y en a une. */
async function garderLaPage() {
  const inscription = await navigator.serviceWorker.ready;
  await inscription.update().catch(() => {});
  await new Promise((fin) => setTimeout(fin, 300)); // `updatefound` peut suivre `update()` de peu
  if (!inscription.installing && !inscription.waiting) ouvrirLaSaisie();
}

async function premiereVisite() {
  const inscription = await navigator.serviceWorker.register("/sw.mjs", {
    scope: "/",
    updateViaCache: CONFIG.updateViaCache,
  });
  const worker = inscription.installing ?? inscription.waiting ?? inscription.active;
  while (worker.state !== "activated") await new Promise((fin) => setTimeout(fin, 20));
  location.reload();
}

if (CONFIG.gardes.retenirLaSortie) {
  addEventListener("beforeunload", (evenement) => evenement.preventDefault());
}
if (CONFIG.gardes.battementMs > 0) {
  setInterval(() => fetch("/battement").catch(() => {}), CONFIG.gardes.battementMs);
}

// Le Worker de confiance est créé AVANT toute saisie ; il garde son propre code en mémoire.
const coffre = new Worker("/coffre-worker.mjs", { type: "module" });
window.__demander = (message) =>
  new Promise((resoudre) => {
    const canal = new MessageChannel();
    canal.port1.onmessage = ({ data }) => resoudre(data);
    coffre.postMessage(message, [canal.port2]);
  });
document.querySelector("#ouverture").addEventListener("submit", async (evenement) => {
  evenement.preventDefault();
  if (!etat.saisieOuverte) return;
  const phrase = document.querySelector("#phrase").value;
  etat.resultats.push(await window.__demander({ type: "ouvrir", phrase }));
});

if (navigator.serviceWorker.controller) {
  afficher(`Coquille ${CONFIG.version}`);
  etat.prete = true;
  if (CONFIG.gardes.page) await garderLaPage();
} else if (!CONFIG.sansInscription) {
  await premiereVisite();
}
