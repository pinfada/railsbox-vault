import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { spawnSync } from "node:child_process";

test("les neuf installations Playwright ont une borne propre et gardent leurs moteurs", () => {
  const trois = "chromium firefox webkit";
  const attendus = {
    "ci.yml": [trois, trois, trois],
    "publication.yml": [trois],
    "reprise.yml": [trois, "chromium", "chromium"],
    "vm.yml": ["chromium", "firefox webkit"],
  };
  const trouves = {};
  for (const nom of readdirSync(".github/workflows").filter((n) => /\.ya?ml$/.test(n))) {
    const texte = readFileSync(".github/workflows/" + nom, "utf8").replaceAll("\r", "");
    assert.doesNotMatch(texte, /\bnpx playwright install\b/, nom);
    for (const etape of texte.split(/^ {6}- /m).slice(1)) {
      if (!etape.includes("tools/installer-playwright.sh")) continue;
      assert.match(etape, /^name: Installation .*Playwright/);
      assert.match(etape, /^ {8}timeout-minutes: 6$/m);
      assert.doesNotMatch(etape, /continue-on-error/);
      const ligne = /^ {8}run: bash tools\/installer-playwright\.sh ([a-z ]+)$/m.exec(etape);
      assert.ok(ligne, nom);
      (trouves[nom] ??= []).push(ligne[1]);
    }
  }
  assert.deepEqual(trouves, attendus);
});

// Doubler uniquement les commandes externes. Le shell joue le script livré aux runners.
function jouer(codes) {
  const r = spawnSync(
    "bash",
    [
      "-c",
      `
    codes=("$@")
    i=0
    timeout() {
      echo "appel $*"
      local code=\${codes[i]:-99}
      i=$((i + 1))
      return "$code"
    }
    sleep() { :; }
    source tools/installer-playwright.sh chromium firefox webkit
  `,
      "bash",
      ...codes.map(String),
    ],
    { encoding: "utf8", timeout: 10000 },
  );
  if (r.error) throw r.error;
  const appels = r.stdout.split(/\r?\n/).filter((l) => l.startsWith("appel "));
  assert.deepEqual(
    appels,
    codes.map(
      () =>
        "appel --kill-after=10s 150s npx playwright install --with-deps chromium firefox webkit",
    ),
  );
  return { code: r.status, journal: r.stdout + r.stderr };
}

test("un succès immédiat ne lance qu'une installation", () => {
  const r = jouer([0]);
  assert.equal(r.code, 0);
  assert.doesNotMatch(r.journal, /::warning|::error/);
});
test("un délai dépassé ou une erreur transitoire rejoue seulement l'installation", () => {
  for (const code of [124, 137, 1]) {
    const r = jouer([code, 0]);
    assert.equal(r.code, 0);
    assert.match(r.journal, /::warning.*Installation Playwright/);
    assert.doesNotMatch(r.journal, /::error/);
  }
});
test("deux échecs nomment l'installation et conservent le dernier code", () => {
  for (const code of [124, 137, 42]) {
    const r = jouer([1, code]);
    assert.equal(r.code, code);
    assert.match(r.journal, /::error.*Installation Playwright.*2\/2/);
    if (code === 124) assert.match(r.journal, /150 s/);
  }
});
