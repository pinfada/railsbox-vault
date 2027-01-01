// Le POULS d'une page de la coquille pendant le blocage de Firefox (#603).
//
// Playwright cesse parfois de répondre quand Firefox se fige : il ne peut pas dire qui est mort. Chaque
// page envoie donc son état au serveur du banc, qui note l'heure, et reçoit ses ordres en réponse.
const qui = new URLSearchParams(location.search).get("qui");
const depart = performance.now();
const maintenant = () => Math.round(performance.now() - depart);

const etat = { qui, n: 0, images: 0, cadre: 0, armements: 0, etapes: {} };
let element = null;
let minuterie = null;

function compterLesImages() {
  etat.images += 1;
  requestAnimationFrame(compterLesImages);
}

addEventListener("message", ({ data }) => {
  if (data?.gel === undefined) return;
  if (data.gel === "battement") etat.cadre += 1;
  else etat.etapes[data.gel] = { ms: maintenant(), ...data };
  if (data.gel === "relu") clearTimeout(minuterie);
});

let gardien = null;

/** Prend le volume comme le fait un déverrouillage : « tenu », ou le code du refus. */
export function prendreLeVolume() {
  gardien ??= new Worker("/mesure/tenir-le-volume.mjs", { type: "module" });
  return new Promise((rendre) => {
    gardien.addEventListener("message", ({ data }) => rendre(data), { once: true });
    gardien.postMessage("prendre");
  });
}

const ORDRES = {
  async prendre() {
    etat.volume = null;
    etat.volume = await prendreLeVolume();
  },
  rendre: () => gardien?.postMessage("rendre"),
  /** Charge la page de vidage sans vider encore : aucun courtier ne tient de port à cet instant. */
  armer({ origine }) {
    element?.remove();
    etat.armements += 1;
    etat.etapes = {};
    element = document.createElement("iframe");
    element.setAttribute("sandbox", "allow-scripts allow-same-origin allow-forms");
    element.src = `${origine}/cadre/vider-sur-ordre.html`;
    document.body.append(element);
  },
  /** Vide, et pose la BORNE du côté de la coquille : à l'échéance, elle affiche un refus. */
  vider({ voie, delaiMs }) {
    etat.videA = maintenant();
    minuterie = setTimeout(() => {
      element.remove();
      const refus = document.createElement("button");
      refus.textContent = "Le stockage n'a pas été vidé. Réessayer";
      refus.addEventListener("click", () => {
        etat.clicRecuA = maintenant();
      });
      document.body.append(refus);
      etat.refusA = maintenant();
    }, delaiMs);
    element.contentWindow.postMessage({ voie }, "*");
  },
  /** Le cadre dit ce qu'il voit du stockage : partage-t-il celui où l'autre onglet écrit ? */
  inventorier: () => element.contentWindow.postMessage({ voie: "inventaire" }, "*"),
  recharger: () => location.reload(),
  /** Quitte la page : tout ce qu'elle encadre disparaît avec elle. */
  quitter: () => location.replace("/mesure/temoin.html?qui=parti"),
};

async function battre() {
  etat.n += 1;
  etat.ms = maintenant();
  const reponse = await fetch(`/mesure/pouls?etat=${encodeURIComponent(JSON.stringify(etat))}`);
  const ordre = await reponse.json();
  if (ordre) ORDRES[ordre.geste](ordre);
}

if (qui) {
  compterLesImages();
  setInterval(() => void battre().catch(() => {}), 200);
}
