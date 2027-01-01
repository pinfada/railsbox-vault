// Le banc mélange du code Node qui pilote les navigateurs et des pages servies à ces navigateurs.
import globals from "globals";

import racine from "../../eslint.config.mjs";

export default [
  ...racine,
  {
    files: ["*.mjs"],
    languageOptions: { globals: { ...globals.node, ...globals.browser } },
  },
  {
    files: ["pages/*.mjs"],
    languageOptions: { globals: globals.browser },
  },
  {
    files: ["pages/worker-partage.js"],
    languageOptions: { sourceType: "script", globals: globals.sharedWorker },
  },
];
