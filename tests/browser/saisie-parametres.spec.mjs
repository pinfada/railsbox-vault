import { expect, test } from "@playwright/test";

const NOM = "CERTIFICAT_TRANSPORT";
const LIBELLE = "Certificat du service";
const PEM = "-----BEGIN CERTIFICATE-----\ncontenu\n-----END CERTIFICATE-----\n";

async function afficherSaisie(page, delaiMs) {
  await page.goto("/index.html", { waitUntil: "domcontentloaded" });
  await page.evaluate(
    async ({ nom, libelle, delaiMs }) => {
      const { creerSaisieParametres } = await import("/coquille/saisie-parametres.mjs");
      const reponses = [];
      window.reponsesParametres = reponses;
      const saisie = creerSaisieParametres({
        document,
        envoyer: (reponse) => reponses.push(reponse),
        delaiMs,
      });
      saisie.demander({ id: "demande", declarations: [{ nom, libelle, mode: "fourni" }] });
      window.formulaireParametres = document.querySelector(
        "dialog[aria-labelledby=titre-parametres-applicatifs] form",
      );
    },
    { nom: NOM, libelle: LIBELLE, delaiMs },
  );
  return page.getByRole("dialog", { name: "Configurer l’application" });
}

test("le champ facultatif borne les octets UTF-8 et préserve le PEM multiligne", async ({
  page,
}) => {
  const dialogue = await afficherSaisie(page, 120_000);
  const champ = dialogue.getByLabel(LIBELLE);
  await expect(champ).toHaveAttribute("maxlength", "4096");
  await champ.fill("é".repeat(2049));
  await dialogue.getByRole("button", { name: "Continuer" }).click();
  await expect(dialogue.getByRole("alert")).toHaveText(
    "Cette valeur dépasse la limite de 4 096 octets.",
  );
  expect(await page.evaluate(() => window.reponsesParametres)).toEqual([]);
  await champ.fill(PEM);
  await dialogue.getByRole("button", { name: "Continuer" }).click();
  expect(await page.evaluate(() => window.reponsesParametres)).toEqual([
    { id: "demande", valeurs: { [NOM]: PEM } },
  ]);
});

test("un formulaire expiré efface le champ et refuse une soumission tardive", async ({ page }) => {
  await page.clock.install();
  const dialogue = await afficherSaisie(page, 5_000);
  await dialogue.getByLabel(LIBELLE).fill(PEM);
  await page.clock.runFor(5_001);
  await expect(dialogue).toHaveCount(0);
  const rendu = await page.evaluate(() => {
    const formulaire = window.formulaireParametres;
    formulaire.dispatchEvent(new SubmitEvent("submit", { cancelable: true }));
    return {
      champ: formulaire.querySelector("textarea").value,
      reponses: window.reponsesParametres,
    };
  });
  expect(rendu).toEqual({ champ: "", reponses: [{ id: "demande", annule: true }] });
});
