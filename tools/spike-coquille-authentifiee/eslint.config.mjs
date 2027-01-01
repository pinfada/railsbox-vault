// Contextes du banc : la maquette et le piège sont servis au navigateur ; les épreuves sont du code Node
// dont les rappels de `page.evaluate` s'exécutent dans la page. La configuration du dépôt est étendue.
import globals from "globals";

import racine from "../../eslint.config.mjs";

export default [
  ...racine,
  {
    files: ["epreuves/**/*.mjs", "banc.mjs", "rejouer.mjs"],
    languageOptions: { globals: { ...globals.node, ...globals.browser } },
  },
  {
    files: ["maquette/**/*.mjs", "piege/**/*.mjs"],
    languageOptions: { globals: { ...globals.browser, ...globals.worker } },
  },
  {
    files: ["maquette/sw.js", "piege/sw.js"],
    languageOptions: { sourceType: "script", globals: { ...globals.serviceworker } },
  },
];
