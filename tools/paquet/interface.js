/* global document, fetch, setTimeout */
const formulaire = document.querySelector("#formulaire");
const bouton = document.querySelector("#envoyer");
const etat = document.querySelector("#etat");
const journal = document.querySelector("#journal");
const points = document.querySelector("#points-a-verifier");
const avertissements = document.querySelector("#avertissements");
let options;

function signalerDeconnexion() {
  bouton.disabled = true;
  options = undefined;
  etat.textContent =
    "Connexion à la fabrication interrompue. Vérifiez que la fenêtre de fabrication est toujours ouverte. Si la connexion ne revient pas, relancez le lanceur. Une fabrication déjà lancée peut continuer en arrière-plan. Reconnexion en cours…";
  setTimeout(actualiser, 2000);
}

async function actualiser() {
  try {
    if (!options) {
      const session = await fetch("/session");
      if (!session.ok) throw new Error("Session indisponible");
      const { jeton } = await session.json();
      options = { headers: { "X-Vault-Session": jeton } };
    }
    const reponse = await fetch("/etat", options);
    if (!reponse.ok) throw new Error("Suivi indisponible");
    const travail = await reponse.json();
    journal.textContent = travail.journal;
    avertissements.textContent = (travail.avertissements ?? []).join("\n\n");
    points.hidden = !travail.avertissements?.length;
    etat.textContent =
      travail.etat === "terminé"
        ? travail.modeBanc
          ? `Fabrication expérimentale dans ${travail.sortie}. Ce paquet ne peut pas encore être installé par le parcours normal.`
          : travail.distribution
            ? `Paquet et fichiers de lancement fabriqués dans ${travail.cheminDistribution}.${travail.multibases ? " Pour une nouvelle installation avec cette version de RailsBox Vault ; les mises à jour multi-bases ne sont pas encore prises en charge." : ""}`
            : `Paquet fabriqué dans ${travail.sortie}.`
        : travail.etat === "échec"
          ? `La fabrication a échoué. ${travail.erreur ?? "Consultez les détails ci-dessous pour comprendre le blocage."}`
          : travail.etat === "en cours"
            ? "Fabrication en cours…"
            : "En attente d'une adresse.";
    bouton.disabled = travail.etat === "en cours";
    if (bouton.disabled) setTimeout(actualiser, 1000);
  } catch {
    signalerDeconnexion();
  }
}

formulaire.addEventListener("submit", async (evenement) => {
  evenement.preventDefault();
  bouton.disabled = true;
  etat.textContent = "Démarrage…";
  try {
    const reponse = await fetch("/fabriquer", {
      method: "POST",
      headers: { ...options.headers, "Content-Type": "application/json" },
      body: JSON.stringify({ url: document.querySelector("#url").value }),
    });
    if (!reponse.ok) throw new Error((await reponse.json()).erreur);
    await actualiser();
  } catch (erreur) {
    if (erreur instanceof TypeError) {
      signalerDeconnexion();
      return;
    }
    etat.textContent = erreur.message;
    bouton.disabled = false;
  }
});

// Une page rechargée reprend le suivi du processus existant, sans relancer la construction.
await actualiser();
