import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";

test("les dix installations Playwright ont une borne propre et gardent leurs moteurs", () => {
  const trois = "chromium firefox webkit";
  const attendus = {
    "ci.yml": [trois, trois, trois],
    "mesure-premier-demarrage.yml": ["chromium"],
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

test(
  "sous Linux la tentative suivante retrouve le verrou libéré par le processus enfant",
  { skip: process.platform !== "linux" },
  (t) => {
    const dossier = mkdtempSync(join(tmpdir(), "playwright-verrou-"));
    t.after(() => rmSync(dossier, { recursive: true, force: true }));
    // Remplacer sudo et le téléchargement. Le vrai GNU timeout doit interrompre
    // le groupe qui détient le verrou, y compris le fils de l'installateur.
    const r = spawnSync(
      "bash",
      [
        "-c",
        `
    export verrou="$1/verrou"
    essais=0
    sudo() {
      [[ "$1 $2" == "-n /usr/bin/timeout" ]] || exit 91
      if [[ $5 == env ]]; then
        flock -n "$verrou" true || exit 92
        return 0
      fi
      essais=$((essais+1))
      if ((essais == 1)); then
        command timeout --kill-after=1s 2s bash -c '
          exec 9>"$verrou"
          flock -n 9 || exit 93
          echo verrouille
          sleep 20 &
          wait
        '
      else
        flock -n "$verrou" true || exit 94
      fi
    }
    sleep() { :; }
    timeout() { [[ $essais == 2 ]] || exit 95; }
    source tools/installer-playwright.sh chromium
  `,
        "bash",
        dossier,
      ],
      { encoding: "utf8", timeout: 10000 },
    );
    assert.equal(r.status, 0, r.stderr + r.stdout);
    assert.match(r.stdout, /verrouille/);
    assert.match(r.stdout, /code 124/);
  },
);

// Doubler les commandes externes sans lancer APT ni télécharger les moteurs.
function jouer(codes) {
  const r = spawnSync("bash", ["-s", "--", ...codes.map(String)], {
    encoding: "utf8",
    timeout: 10000,
    input: `
    # Bash peut venir de WSL même si Node a été lancé depuis Windows.
    node() { exit 97; }
    codes=("$@")
    i=0
    resultat() {
      local code=\${codes[i]:-99}
      i=$((i + 1))
      return "$code"
    }
    sudo() {
      [[ "$1 $2" == "-n /usr/bin/timeout" ]] || exit 90
      shift 2
      if [[ $1 == --kill-after=5s ]]; then
        [[ "$*" == "--kill-after=5s 15s env DEBIAN_FRONTEND=noninteractive dpkg --configure -a" ]] || exit 91
        echo "appel reprise"
        return 0
      fi
      [[ "$1 $2" == "--kill-after=10s 150s" ]] || exit 92
      shift 2
      [[ "$1" == "$(command -v node)" ]] || exit 93
      shift
      echo "appel root $*"
      resultat
    }
    timeout() {
      [[ "$1" == "--kill-after=10s" && "$2" =~ ^[0-9]+s$ ]] || exit 94
      shift 2
      [[ "$1" == "$(command -v node)" ]] || exit 95
      shift
      echo "appel runner $*"
      resultat
    }
    sleep() { :; }
    source tools/installer-playwright.sh chromium firefox webkit
  `,
  });
  if (r.error) throw r.error;
  const appels = r.stdout.split(/\r?\n/).filter((l) => l.startsWith("appel "));
  return { code: r.status, journal: r.stdout + r.stderr, appels };
}

const apt = "appel root node_modules/playwright/cli.js install-deps chromium firefox webkit";
const moteurs = "appel runner node_modules/playwright/cli.js install chromium firefox webkit";
const reprise = "appel reprise";

test("un succès installe les paquets puis les moteurs sous le compte des tests", () => {
  const r = jouer([0, 0]);
  assert.deepEqual(r.appels, [apt, moteurs]);
  assert.equal(r.code, 0);
  assert.doesNotMatch(r.journal, /::warning|::error/);
});
test("un délai dépassé ou une erreur transitoire rejoue seulement l'installation nécessaire", () => {
  for (const code of [124, 137, 1]) {
    const r = jouer([code, 0, 0]);
    assert.deepEqual(r.appels, [apt, reprise, apt, moteurs]);
    assert.equal(r.code, 0);
    assert.match(r.journal, /::warning.*Installation Playwright/);
    assert.doesNotMatch(r.journal, /::error/);
  }
  const r = jouer([0, 1, 0]);
  assert.deepEqual(r.appels, [apt, moteurs, moteurs]);
  assert.equal(r.code, 0);
});
test("deux échecs nomment la phase et conservent le dernier code", () => {
  for (const code of [124, 137, 42]) {
    const r = jouer([1, code]);
    assert.deepEqual(r.appels, [apt, reprise, apt]);
    assert.equal(r.code, code);
    assert.match(r.journal, /::error.*Installation Playwright.*paquets Ubuntu.*2\/2/);
    if (code === 124) assert.match(r.journal, /::error.*150 s/);
  }
  const r = jouer([0, 1, 42]);
  assert.equal(r.code, 42);
  assert.match(r.journal, /::error.*navigateurs.*2\/2/);
});
