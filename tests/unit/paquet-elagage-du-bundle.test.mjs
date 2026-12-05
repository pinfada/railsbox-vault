// Le PAQUET ne porte pas ce que le guest n'exécute jamais (#361).
//
// L'expérience C-K P1 a mesuré le paquet d'upkeep : 48 Mio en gzip, dont les archives `.gem`, les
// doublons des extensions natives, leurs sources C et les gemmes des groupes `development` et
// `test`. Ces épreuves tiennent la fabrication à l'élagage, et l'élagage à sa preuve : Ruby doit
// encore résoudre chaque extension dont une copie a été retirée.
//
// Elles lisent le Dockerfile et le script, comme `paquet-application-exterieure.test.mjs` : ce qui
// est réellement retiré d'un paquet fabriqué se relit dans l'image, par `tests/vm/paquet-exclusions`.

import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

import { RACINE_DEPOT } from "../../tools/paquet/fabriquer-paquet.mjs";
import { cheminExclu } from "../../tools/paquet/exclusions-de-la-source.mjs";

const DOCKERFILE = readFileSync(
  join(RACINE_DEPOT, "tools", "build-reference-image", "guest.Dockerfile"),
  "utf8",
);
const CHEMIN_DU_SCRIPT = join(
  RACINE_DEPOT,
  "tools",
  "build-reference-image",
  "guest",
  "elaguer-le-bundle.rb",
);
// Lu sans exiger qu'il existe : son absence rougit chaque épreuve qui le lit, et non le fichier
// entier — le compte rendu dit alors quelle garde manque.
const SCRIPT = existsSync(CHEMIN_DU_SCRIPT) ? readFileSync(CHEMIN_DU_SCRIPT, "utf8") : "";

/** L'étage `disque-app`, et lui seul : l'étage `assets` a son propre `BUNDLE_WITHOUT`. */
const DISQUE_APP = DOCKERFILE.slice(DOCKERFILE.indexOf("FROM outils AS disque-app"));

/** La position d'un motif dans l'étage, ou un échec qui dit lequel manque. */
function position(motif) {
  const indice = DISQUE_APP.indexOf(motif);
  assert.ok(indice >= 0, `« ${motif} » manque à l'étage disque-app`);
  return indice;
}

// --- Les groupes development et test ------------------------------------------------------------

test("Bundler exclut development et test du paquet, AVANT l'installation", () => {
  const exclusion = position("linux32 bundle config set --local without development:test");
  assert.ok(exclusion < position("linux32 bundle install"), "l'exclusion précède l'installation");
});

test("seuls les noms de groupes STANDARD sont exclus : un groupe de déploiement ne se devine pas", () => {
  const valeurs = [...DISQUE_APP.matchAll(/without\s+(\S+);/g)].map((trouve) => trouve[1]);
  assert.deepEqual(valeurs, ["development:test"]);
  assert.match(SCRIPT, /^GROUPES_EXCLUS = %i\[development test\]\.freeze$/m);
});

test("l'exclusion VOYAGE avec le paquet (`.bundle/config`), et la source ne peut pas la remplacer", () => {
  // `--local` l'écrit dans /app/.bundle/config, que le guest relit au `bundle exec puma` : sans
  // elle, Bundler y chercherait les gemmes absentes. Le `.bundle` de la source n'entre jamais.
  assert.ok(cheminExclu(".bundle/config"), "le .bundle de la source est exclu");
  assert.ok(position("--local without") < position("COPY --from=application . ./"));
});

// --- L'élagage, et sa preuve ---------------------------------------------------------------------

test("le bundle est nettoyé puis ÉLAGUÉ dans la couche des gemmes, avant la copie du code", () => {
  const copieDuScript = position("COPY tools/build-reference-image/guest/elaguer-le-bundle.rb");
  const nettoyage = position("linux32 bundle clean --force");
  const elagage = position('linux32 ruby /opt/vault/elaguer-le-bundle.rb elaguer "$BUNDLE_PATH"');
  const preuve = position(
    'linux32 bundle exec ruby /opt/vault/elaguer-le-bundle.rb verifier "$BUNDLE_PATH"',
  );
  assert.ok(copieDuScript < position("linux32 bundle install"), "le script est là avant");
  assert.ok(nettoyage < elagage, "bundle clean, puis l'élagage");
  assert.ok(elagage < preuve, "l'élagage, puis sa preuve sous Bundler");
  assert.ok(preuve < position("COPY --from=application . ./"), "dans la couche des gemmes");
  assert.ok(preuve < position("bin/rails db:prepare"), "avant tout chargement de Rails");
});

test("les archives `cache/*.gem` sont retirées, et leur retour REFUSE la fabrication", () => {
  assert.match(SCRIPT, /Dir\.glob\(File\.join\(base, "cache", "\*\.gem"\)\)\.each/);
  assert.match(SCRIPT, /refuser\("archives \.gem restées dans le paquet/);
});

test("une copie `.so` de `lib/` n'est retirée que si elle est IDENTIQUE à celle d'`extensions/`", () => {
  assert.match(SCRIPT, /File\.file\?\(copie\) && FileUtils\.compare_file\(construite, copie\)/);
  // Une extension jamais construite ne laisse pas retirer sa seule copie.
  assert.match(SCRIPT, /File\.file\?\(File\.join\(repertoire, "gem\.build_complete"\)\)/);
});

test("chaque extension élaguée se RÉSOUT encore, et vers sa copie d'`extensions/`", () => {
  assert.match(SCRIPT, /\$LOAD_PATH\.resolve_feature_path\(nom\)/);
  assert.ok(
    SCRIPT.includes("if trouve.nil? || File.realpath(trouve) != File.realpath(attendu)"),
    "une résolution absente, ou vers un autre fichier, refuse",
  );
  assert.match(
    SCRIPT,
    /refuser\("le mode « verifier » se joue sous `bundle exec`"\) unless defined\?\(Bundler\)/,
  );
});

test("les sources `ext/` partent, sauf quand la gemme y charge du code (`require_paths`)", () => {
  assert.match(SCRIPT, /next unless File\.directory\?\(sources\) && !ext_charge_du_code\?\(spec\)/);
  assert.match(SCRIPT, /chemin == "ext" \|\| chemin\.start_with\?\("ext\/"\)/);
});

test("une gemme des groupes exclus présente dans le paquet REFUSE la fabrication", () => {
  assert.match(SCRIPT, /\(dependance\.groups - GROUPES_EXCLUS\)\.empty\?/);
  assert.match(SCRIPT, /refuser\("gemmes des groupes development\/test installées/);
  assert.match(SCRIPT, /refuser\("Bundler n'exclut pas les groupes/);
});
