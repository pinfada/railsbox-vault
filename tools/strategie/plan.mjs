import { TEXTES_CI } from "./textes-ci.mjs";

// Ces correspondances accélèrent le premier diagnostic. Les contrôles protégés restent indépendants.
const domaines = [
  [
    /passkey|webauthn|deverrouillage|derivation/,
    "vm-derivation-webauthn-prf coquille-deverrouillage",
    "coquille-deverrouillage",
  ],
  [
    /reserve|service-worker|cache-/,
    "reserve-retrait reserve-sw-service reserve-sw-messages-et-retrait",
    "reserve-retrait reserve-refus",
  ],
  [
    /(?:^|[-/])verrouillage|service-applicatif|relais-http|cadre/,
    "coquille-verrouillage coquille-relais-http",
    "coquille-service-applicatif",
  ],
  [
    /stockage-applicatif|vidage|cycle-de-la-page/,
    "coquille-vidage-avant-naissance coquille-page-de-vidage",
    "coquille-stockage-applicatif",
  ],
  [
    /opfs|stockage|volume|chiffre|enveloppe|generation|barriere/,
    "vm-opfs-backend vm-volume-v4-vecteurs",
    "opfs-volume-v5 opfs-block-backend",
    true,
  ],
  [
    /sauvegarde|archive|restaur|portabilite/,
    "coquille-sauvegarde-et-porte vm-archive-recuperation",
    "coquille-portabilite",
    true,
  ],
  [
    /runtime|boot|durabilite|clic-rails|mise-a-jour|paquet|^apps\/|build-reference-image|^vendor\/v86/,
    "coquille-cycle-de-vie",
    "coquille-service-applicatif",
    true,
  ],
  [
    /parcours|apparence|\.css$|\.html$|textes-/,
    "coquille-parcours",
    "coquille-parcours",
    false,
    true,
  ],
];
const liste = (s) => s.split(" ").filter(Boolean);
export function planifier(fichiers, absents = []) {
  const unitaires = new Set(),
    navigateur = new Set(),
    inconnus = [];
  const texteSeul =
    fichiers.length > 0 && absents.length === 0 && fichiers.every((f) => TEXTES_CI.includes(f));
  if (texteSeul) {
    unitaires.add("strategie-tests");
    unitaires.add("workflows-selection-texte");
  }
  let court = false,
    apparence = false,
    risque = false;
  for (const fichier of fichiers) {
    // La sélection Reprise MVP conserve sa règle documentaire, indépendamment de la voie CI.
    if (/^(docs\/.*|[^/]+)\.md$/.test(fichier)) continue;
    if (fichier.startsWith("tools/strategie/")) {
      unitaires.add("strategie-tests");
      unitaires.add("workflows-selection-texte");
      if (fichier === "tools/strategie/mesures.mjs") risque = true;
      if (fichier === "tools/strategie/image.mjs") {
        unitaires.add("reemployer-image-publiee");
        risque = true;
      }
      continue;
    }
    if (fichier === "tools/installer-playwright.sh")
      unitaires.add("workflows-installation-playwright");
    if (fichier.startsWith(".github/workflows/")) {
      for (const nom of [
        "workflows-actions-epinglees",
        "workflows-controles-requis",
        "workflows-installation-playwright",
        "workflows-scission-des-jobs",
        "workflows-selection-texte",
        "workflows-sans-interpolation",
        "workflows-image-sur-ubuntu-24-04",
      ])
        unitaires.add(nom);
    }
    if (fichier === "playwright.apparence.config.mjs") apparence = true;
    if (/^tests\/apparence\/[a-z0-9-]+\.spec\.mjs$/.test(fichier)) {
      apparence = true;
      unitaires.add("coquille-parcours");
      continue;
    }
    const essai = /^tests\/(unit|browser)\/([a-z0-9-]+)\.(test|spec)\.mjs$/.exec(fichier);
    if (essai) (essai[1] === "unit" ? unitaires : navigateur).add(essai[2]);
    const regles = /^(?:src|public|tests|tools|apps|vendor)\//.test(fichier)
      ? domaines.filter(([motif]) => motif.test(fichier))
      : [];
    for (const [, unites, specs, mvp, vue] of regles) {
      for (const nom of liste(unites)) unitaires.add(nom);
      for (const nom of liste(specs)) navigateur.add(nom);
      if (mvp) court = true;
      if (vue) apparence = true;
    }
    if (!regles.length && !essai) inconnus.push(fichier);
    // Les anciennes surfaces de la recette conservent leur qualification, y compris
    // lorsqu'une règle plus précise donne un premier retour ciblé.
    if (
      /^(?:src\/coquille|public\/coquille|public\/cadre|tools\/paquet)\/|^public\/(?:index\.html|main\.mjs|document-applicatif\.|service-worker-du-cadre|relais-du-worker)/.test(
        fichier,
      )
    )
      risque = true;
    if (
      /^(?:src\/vm|tests\/e2e|tests\/fixtures\/(?:application-rails-new|parametres-applicatifs)|tools\/build-reference-image|apps|vendor|public\/vm)\/|(?:runtime|enveloppe|derivation|frontiere|relais|archive|cle-|chiffre|opfs)/.test(
        fichier,
      )
    )
      risque = true;
  }
  for (const chemin of absents) if (!inconnus.includes(chemin)) inconnus.push(chemin);
  const inconnu = !fichiers.length || inconnus.length > 0;
  if (inconnu || risque) court = true;
  if (inconnu || !unitaires.size) unitaires.add("strategie-tests");
  if (inconnu) navigateur.add("coquille-service-applicatif");
  return {
    fichiers,
    texteSeul,
    inconnus,
    inconnu,
    risque: risque || court,
    court,
    apparence,
    unitaires: [...unitaires],
    navigateur: [...navigateur],
  };
}
export function qualification(plan, { action, recette, draft }) {
  if (["workflow_dispatch", "schedule", "push"].includes(action) || recette) return true;
  return plan.inconnu || (plan.risque && !draft);
}
export function ordonner(noms, echecs) {
  const rouges = new Set(echecs);
  return [...noms].sort((a, b) => Number(rouges.has(b)) - Number(rouges.has(a)));
}
