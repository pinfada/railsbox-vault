import eslint from "@eslint/js";
import globals from "globals";

// Le dépôt exécute son code dans cinq contextes distincts : page, Worker dédié, Service Worker,
// module partagé page/Worker, et Node. Fusionner leurs globals masquerait exactement les erreurs
// que le lint doit trouver — un appel Node dans un module servi au navigateur, une API DOM dans un
// Worker. Chaque bloc ci-dessous n'accorde donc que les globals de son contexte.
//
// Le contexte se déduit du répertoire puis du nom du fichier. C'est déjà la convention du dépôt
// (`compat-worker.mjs`, `worker-probe.mjs`, `page-probe.mjs`, `app-hostile-sw.mjs`) et elle reste
// vérifiable à l'œil. `docs/development.md` la documente pour les modules à venir.

/** Modules chargés dans un Worker dédié : aucun DOM, mais les globals propres au Worker. */
const WORKER_FILES = ["public/**/*worker*.mjs", "src/**/*worker*.mjs"];

/**
 * Service Workers : encore un autre contexte (`clients`, `skipWaiting`), sans DOM non plus.
 *
 * Le second motif est celui de la coquille de cadre (#192) : son Service Worker s'appelle
 * `service-worker-du-cadre.mjs`, et il ne se reconnaissait à AUCUN des deux motifs précédents —
 * le suffixe `-sw.mjs` du banc, ni rien qui dise « Service Worker » plutôt que « Worker ». Il
 * tombait donc dans le contexte du Worker DÉDIÉ, où `clients` et `skipWaiting` n'existent pas :
 * le lint passait par chance, parce que ces deux-là ne s'écrivent que sur `self`.
 */
const SERVICE_WORKER_FILES = ["public/**/*-sw.mjs", "public/service-worker-*.mjs"];

/**
 * Scripts servis par l'APPLICATION DE RÉFÉRENCE (#192) : du code de navigateur, exécuté dans le
 * guest et relayé jusqu'au cadre.
 *
 * Ils sont en `.js` et non en `.mjs`, parce que ce sont des scripts CLASSIQUES qu'une balise
 * `<script src>` charge — c'est ce que Rails rend, et le dépôt ne choisit pas l'extension d'une
 * application. Le bloc générique les analyse donc sans aucun global, exactement comme son
 * commentaire l'annonce, et ce bloc-ci les rattache à leur contexte plutôt que de leur laisser
 * hériter d'un jeu par défaut.
 */
const APPLICATION_FILES = ["apps/reference/public/**/*.js"];

/** Documents et scripts de page servis tels quels, plus les modules `src/` réservés à la page. */
const PAGE_FILES = ["public/**/*.mjs", "src/**/page-*.mjs"];

/** Modules de contrat de `src/`, partagés par défaut entre la page et le Worker. */
const SHARED_WEB_FILES = ["src/**/*.mjs"];

/**
 * Code exécuté par Node : outillage, suites unitaire et VM sous Node, configurations à la racine.
 * `tests/vm/` héberge deux natures de fichiers : les `*.test.mjs` bootent une VM sous Node et ne
 * touchent jamais au DOM (contexte Node, comme `tests/unit/`), tandis que les `*.spec.mjs` sont des
 * spécifications Playwright classées plus bas. La distinction se fait donc à l'extension.
 */
const NODE_FILES = [
  "tools/**/*.mjs",
  "tests/unit/**/*.mjs",
  "tests/vm/**/*.test.mjs",
  "*.config.mjs",
];

// Spécifications Playwright : le corps du test s'exécute sous Node, mais les rappels passés à
// `page.evaluate` sont du code navigateur analysé dans le même fichier. Les deux jeux sont donc
// légitimes ici ; les couvrir par des commentaires `/* global */` reviendrait à désactiver la règle.
// Sous `tests/vm/`, seules les `*.spec.mjs` (barrière de durabilité #4) relèvent de ce contexte.
const PLAYWRIGHT_FILES = [
  "tests/apparence/**/*.mjs",
  "tests/browser/**/*.mjs",
  // Les modules PARTAGÉS d'un dossier de spécifications relèvent du même contexte que les
  // spécifications qu'ils servent : `tests/e2e/contexte-persistant.mjs` lance un navigateur, lit
  // l'environnement du processus et écrit sur sa sortie standard.
  "tests/e2e/**/*.mjs",
  "tests/compat/**/*.mjs",
  "tests/vm/**/*.spec.mjs",
  "tests/e2e/**/*.spec.mjs",
  "tests/isolation/**/*.spec.mjs",
  "tests/csp/**/*.spec.mjs",
  "tests/rythme/**/*.spec.mjs",
  // #170 : la sonde des fins d'onglet et son observatoire, posé par `addInitScript` — du code de
  // navigateur écrit dans un fichier que Node exécute, exactement comme les rappels de
  // `page.evaluate` ci-dessus.
  "tests/fins-d-onglet/**/*.mjs",
  // #251 : le banc du premier clic, qui pilote Chrome depuis Node et INJECTE son instrumentation
  // dans la page — même mélange des deux contextes, pour la même raison.
  "tools/reproduire-le-premier-clic.mjs",
];

/**
 * Globals communs à la page et au Worker dédié. Les modules de `src/` sont importés par les deux
 * contextes : leur accorder tout `browser` laisserait passer un `document` qui casserait le Worker
 * à l'exécution, et tout `worker` laisserait passer un `importScripts` absent de la page.
 */
const SHARED_WEB_GLOBALS = Object.freeze(
  Object.fromEntries(Object.entries(globals.browser).filter(([nom]) => nom in globals.worker)),
);

export default [
  {
    ignores: [
      "node_modules/**",
      "playwright-report/**",
      "test-results/**",
      "reports/**",
      // Artefacts tiers récupérés par `npm run vm:fetch` : ils sont vérifiés par empreinte, pas
      // relus par notre linter. Les modifier reviendrait à casser cette vérification.
      "vendor/v86/artefacts/**",
      // Module tiers produit par `tools/vendre-sigstore/construire.mjs` (#347) : épinglé par empreinte.
      "vendor/sigstore/**",
      // Sorties de construction, jamais commitées (`.gitignore`) : image de référence (#5) et,
      // depuis #45, arborescences publiées par `node tools/publier.mjs`. Ce sont des COPIES des
      // modules déjà analysés à leur place d'origine ; les relire ici les jugerait hors de leur
      // contexte d'exécution — un module de page copié sous `artifacts/` n'y est plus reconnu comme
      // tel — et ferait dépendre le lint de la présence d'une construction locale.
      "artifacts/**",
      // L'application `rails new` de l'épreuve #351 : un code TIERS, gardé tel que `rails new` l'a
      // écrit. Le relire ici le jugerait selon nos règles, et le corriger le rendrait « modifié ».
      "tests/fixtures/application-rails-new/**",
      // Application GÉNÉRÉE par `rails new -d postgresql` (#343, ADR 0056) : ses scripts sont ceux
      // du générateur, et l'épreuve exige qu'elle reste non modifiée. Les juger ici obligerait à les
      // réécrire.
      "apps/rails-new-postgresql/**",
    ],
  },
  eslint.configs.recommended,
  {
    // Le dépôt n'écrit qu'en `.mjs` ; les blocs par contexte ne ciblent donc que cette extension.
    // Un futur `.js` reste analysé comme un module mais sans aucun global : l'échec est bruyant et
    // oblige à le rattacher explicitement à un contexte plutôt qu'à hériter d'un jeu par défaut.
    files: ["**/*.mjs", "**/*.js"],
    languageOptions: {
      ecmaVersion: "latest",
      sourceType: "module",
    },
  },
  {
    // Placé avant les blocs page et Worker : ceux-ci n'ajoutent ensuite que ce que leur contexte
    // possède en propre, l'intersection étant incluse dans les deux.
    files: SHARED_WEB_FILES,
    languageOptions: { globals: SHARED_WEB_GLOBALS },
  },
  {
    // Les globals d'ESLint s'additionnent entre blocs : les contextes sans DOM doivent donc être
    // exclus ici, faute de quoi `document` resterait déclaré dans un Worker de `public/`.
    files: PAGE_FILES,
    ignores: [...WORKER_FILES, ...SERVICE_WORKER_FILES],
    languageOptions: { globals: globals.browser },
  },
  {
    files: WORKER_FILES,
    languageOptions: { globals: globals.worker },
  },
  {
    files: SERVICE_WORKER_FILES,
    languageOptions: { globals: globals.serviceworker },
  },
  {
    files: APPLICATION_FILES,
    languageOptions: { globals: globals.browser },
  },
  {
    files: NODE_FILES,
    languageOptions: { globals: globals.node },
  },
  {
    files: PLAYWRIGHT_FILES,
    languageOptions: { globals: { ...globals.node, ...globals.browser } },
  },
  {
    // Le Service Worker de la coquille (#299, ADR 0048 § 1) : UN script CLASSIQUE, sans import, que la
    // publication instancie. `.js` et non `.mjs` : il n'est pas un module, et le lint le dit.
    files: ["tools/reserve/sw-coquille.js"],
    languageOptions: { sourceType: "script", globals: globals.serviceworker },
  },
];
