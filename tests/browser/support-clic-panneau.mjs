import { expect } from "../support/test.mjs";

export async function monterLeRetourDuParcours(retour, accueil, application) {
  // Monter le vrai parcours sur le document de la coquille, avec un coffre déjà ouvert et
  // la progression du second passage vers la restauration. Aucun démarrage de VM.
  await retour.route(`${new URL(accueil).origin}/main.mjs`, (route) =>
    route.fulfill({ contentType: "text/javascript", body: "" }),
  );
  await retour.goto(`${accueil}?etape=4`);
  await retour.evaluate(async (source) => {
    const { creerParcoursDeLaPage } = await import("/coquille/parcours-de-la-page.mjs");
    const { creerEtat } = await import("/src/coquille/phases-de-la-revocation.mjs");
    const { PROGRESSION_INITIALE, ecrireProgression } = await import("/src/coquille/parcours.mjs");
    const racine = await navigator.storage.getDirectory();
    const fichier = await racine.getFileHandle("parcours.json", { create: true });
    const flux = await fichier.createWritable();
    await flux.write(ecrireProgression({ ...PROGRESSION_INITIALE, etapeAtteinte: 7 }));
    await flux.close();
    const constat = { feuilleEprouvee: true };
    const coffre = creerEtat({
      phase: "P",
      indice: false,
      donnees: Object.freeze({
        lecture: 1,
        public: { moyens: ["phrase"], nombreDeCodes: 1 },
        constat,
      }),
    });
    const parcours = creerParcoursDeLaPage({
      document,
      location,
      history,
      navigateur: navigator,
      revocation: {
        abonner() {},
        appliquer({ type }) {
          if (type === "revenir-a-l-application") parcours.revenirALApplication();
        },
        definirLIndice() {},
        etat: () => coffre,
        lireLeConstat: () => constat,
        projection: () => ({ vue: { ecranImpose: null } }),
      },
    });
    const cadre = document.createElement("iframe");
    cadre.id = "document-applicatif";
    cadre.src = source;
    document.getElementById("cadre-applicatif").append(cadre);
  }, application);
  await expect(ecran(retour, "Travailler dans l'application")).toBeVisible();
  await retour.locator("#cycle-etat").evaluate((ligne) => {
    ligne.textContent = "cycle:application-demarree";
  });
  await expect(retour.locator("html")).toHaveAttribute("data-travail-pret", "true");
}

export const ecran = (page, name) => page.getByRole("heading", { name, exact: true, level: 2 });
