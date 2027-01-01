import { appendFileSync } from "node:fs";

const controles = {
  qualite: ["check-navigateur", "check-parcours", "couverture", "courses", "audits"],
  mutations: ["mutations-lot"],
};
const [nom] = process.argv.slice(2);
const travaux = controles[nom];
if (!Array.isArray(travaux)) throw new Error("Contrôle CI inconnu : " + nom);

const resultats = JSON.parse(process.env.VAULT_RESULTATS_CI);
const texteSeul = resultats.plan?.outputs?.texte_seul;
const planValide = resultats.plan?.result === "success" && ["true", "false"].includes(texteSeul);
const texte = planValide && texteSeul === "true";
const attendus = {
  plan: "success",
  texte: texte ? "success" : "skipped",
  ...Object.fromEntries(travaux.map((travail) => [travail, texte ? "skipped" : "success"])),
};
const lignes = [
  "### Verdict des travaux CI",
  "",
  planValide
    ? texte
      ? "Texte seul."
      : "Suite complète."
    : "Décision du plan absente ou invalide.",
  "",
];
let valide = planValide;
for (const [travail, attendu] of Object.entries(attendus)) {
  const resultat = resultats[travail]?.result || "absent";
  lignes.push(`- \`${travail}\` : ${resultat} (attendu : ${attendu}).`);
  if (resultat !== attendu) valide = false;
}
const recapitulatif = lignes.join("\n") + "\n";
if (process.env.GITHUB_STEP_SUMMARY) {
  appendFileSync(process.env.GITHUB_STEP_SUMMARY, recapitulatif);
}
if (valide) console.log(recapitulatif);
else {
  console.error(recapitulatif);
  process.exitCode = 1;
}
