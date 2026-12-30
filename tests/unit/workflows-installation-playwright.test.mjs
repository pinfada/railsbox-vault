import test from "node:test";
import assert from "node:assert/strict";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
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
    export PLAYWRIGHT_FICHIER_MIROIRS_APT="$1/miroirs-absents.txt"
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
function jouer(
  codes,
  {
    miroirs = null,
    refuserEcritureMiroirs = false,
    echecCopieSauvegarde = false,
    ecriturePartielleBascule = false,
    echecRestauration = false,
    ecriturePartielleRestauration = false,
    delaiTentative = null,
  } = {},
) {
  const dossier = mkdtempSync(join(tmpdir(), "playwright-script-"));
  const fichierMiroirs = join(dossier, "apt-mirrors.txt");
  const journalMiroirs = join(dossier, "miroirs-vus.txt");
  const journalEcritures = join(dossier, "ecritures-miroirs.txt");
  const env = {
    ...process.env,
    PLAYWRIGHT_FICHIER_MIROIRS_APT: fichierMiroirs,
    PLAYWRIGHT_JOURNAL_MIROIRS_TEST: journalMiroirs,
    PLAYWRIGHT_JOURNAL_ECRITURES_TEST: journalEcritures,
    PLAYWRIGHT_REFUSER_ECRITURE_TEST: refuserEcritureMiroirs ? "1" : "0",
    PLAYWRIGHT_ECHEC_COPIE_TEST: echecCopieSauvegarde ? "1" : "0",
    PLAYWRIGHT_PARTIEL_BASCULE_TEST: ecriturePartielleBascule ? "1" : "0",
    PLAYWRIGHT_ECHEC_RESTAURATION_TEST: echecRestauration ? "1" : "0",
    PLAYWRIGHT_PARTIEL_RESTAURATION_TEST: ecriturePartielleRestauration ? "1" : "0",
  };
  if (delaiTentative !== null) {
    env.PLAYWRIGHT_DELAI_TENTATIVE_S = String(delaiTentative);
  } else {
    delete env.PLAYWRIGHT_DELAI_TENTATIVE_S;
  }
  try {
    if (miroirs !== null) {
      writeFileSync(fichierMiroirs, miroirs, "utf8");
      if (process.platform === "linux") {
        chmodSync(fichierMiroirs, 0o640);
      }
    }
    const r = spawnSync("bash", ["-s", "--", ...codes.map(String)], {
      encoding: "utf8",
      timeout: 10000,
      env,
      input: `
    # Bash peut venir de WSL même si Node a été lancé depuis Windows.
    node() { exit 97; }
    codes=("$@")
    i=0
    ecritures_tentatives=0
    resultat() {
      local code=\${codes[i]:-99}
      i=$((i + 1))
      return "$code"
    }
    cp() {
      if [[ $PLAYWRIGHT_ECHEC_COPIE_TEST == 1 ]]; then
        return 7
      fi
      command cp "$@"
    }
    sudo() {
      if [[ "$1 $2" == "-n cp" ]]; then
        shift 2
        [[ $1 == "--" ]] && shift
        local src=$1 dst=$2
        [[ "$dst" == "$PLAYWRIGHT_FICHIER_MIROIRS_APT.playwright."* ]] || exit 88
        ecritures_tentatives=$((ecritures_tentatives + 1))
        if [[ $PLAYWRIGHT_REFUSER_ECRITURE_TEST == 1 ]]; then
          return 1
        fi
        if [[ $ecritures_tentatives == 1 && $PLAYWRIGHT_PARTIEL_BASCULE_TEST == 1 ]]; then
          printf 'partial' > "$dst"
          return 1
        fi
        if ((ecritures_tentatives >= 2)) && [[ $PLAYWRIGHT_PARTIEL_RESTAURATION_TEST == 1 ]]; then
          printf 'partial' > "$dst"
          return 1
        fi
        command cp -- "$src" "$dst"
        return $?
      fi
      if [[ "$1 $2" == "-n chmod" ]]; then
        shift 2
        command chmod "$@"
        return $?
      fi
      if [[ "$1 $2" == "-n cmp" ]]; then
        shift 2
        command cmp "$@"
        return $?
      fi
      if [[ "$1 $2" == "-n mv" ]]; then
        shift 2
        [[ "$1 $2" == "-f --" ]] || exit 87
        shift 2
        [[ "$1" == "$PLAYWRIGHT_FICHIER_MIROIRS_APT.playwright."* && "$2" == "$PLAYWRIGHT_FICHIER_MIROIRS_APT" ]] || exit 86
        if ((ecritures_tentatives >= 2)) && [[ $PLAYWRIGHT_ECHEC_RESTAURATION_TEST == 1 ]]; then
          return 1
        fi
        command mv -f -- "$1" "$2"
        echo "ecriture" >> "$PLAYWRIGHT_JOURNAL_ECRITURES_TEST"
        return 0
      fi
      if [[ "$1 $2" == "-n rm" ]]; then
        shift 2
        [[ "$1 $2" == "-f --" ]] || exit 85
        shift 2
        [[ "$1" == "$PLAYWRIGHT_FICHIER_MIROIRS_APT.playwright."* ]] || exit 84
        command rm -f -- "$1"
        return 0
      fi
      [[ "$1 $2" == "-n /usr/bin/timeout" ]] || exit 90
      shift 2
      if [[ $1 == --kill-after=5s ]]; then
        [[ "$*" == "--kill-after=5s 15s env DEBIAN_FRONTEND=noninteractive dpkg --configure -a" ]] || exit 91
        echo "appel reprise"
        return 0
      fi
      local attendu_delai="\${PLAYWRIGHT_DELAI_TENTATIVE_S:-150}s"
      [[ "$1 $2" == "--kill-after=10s $attendu_delai" ]] || exit 92
      shift 2
      [[ "$1" == "$(command -v node)" ]] || exit 93
      shift
      if [[ -r "$PLAYWRIGHT_FICHIER_MIROIRS_APT" ]]; then
        {
          echo "---"
          cat "$PLAYWRIGHT_FICHIER_MIROIRS_APT"
        } >> "$PLAYWRIGHT_JOURNAL_MIROIRS_TEST"
      fi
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
    const miroirsApres = miroirs !== null ? readFileSync(fichierMiroirs, "utf8") : null;
    const modeApres =
      miroirs !== null && process.platform === "linux"
        ? statSync(fichierMiroirs).mode & 0o777
        : null;
    const voisinsRestants = readdirSync(dossier).filter((n) =>
      n.startsWith("apt-mirrors.txt.playwright."),
    );
    let miroirsVus = [];
    try {
      miroirsVus = readFileSync(journalMiroirs, "utf8").split("---\n").slice(1);
    } catch {
      miroirsVus = [];
    }
    let ecrituresMiroirs = 0;
    try {
      ecrituresMiroirs = readFileSync(journalEcritures, "utf8")
        .trim()
        .split("\n")
        .filter(Boolean).length;
    } catch {
      ecrituresMiroirs = 0;
    }
    return {
      code: r.status,
      journal: r.stdout + r.stderr,
      appels,
      miroirsApres,
      modeApres,
      miroirsVus,
      ecrituresMiroirs,
      voisinsRestants,
    };
  } finally {
    rmSync(dossier, { recursive: true, force: true });
  }
}

const apt = "appel root node_modules/playwright/cli.js install-deps chromium firefox webkit";
const moteurs = "appel runner node_modules/playwright/cli.js install chromium firefox webkit";
const reprise = "appel reprise";

const MIROIRS_OFFICIELS_AZURE = [
  "http://azure.archive.ubuntu.com/ubuntu/\tpriority:1",
  "https://archive.ubuntu.com/ubuntu/\tpriority:2",
  "https://security.ubuntu.com/ubuntu/\tpriority:3",
  "",
].join("\n");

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

test("en cas nominal avec miroirs Ubuntu, le fichier de miroirs n'est pas modifié", () => {
  const r = jouer([0, 0], { miroirs: MIROIRS_OFFICIELS_AZURE });
  assert.equal(r.code, 0);
  assert.deepEqual(r.appels, [apt, moteurs]);
  assert.equal(r.ecrituresMiroirs, 0);
  assert.equal(r.miroirsApres, MIROIRS_OFFICIELS_AZURE);
  assert.equal(r.miroirsVus.length, 1);
  assert.match(r.miroirsVus[0], /^http:\/\/azure\.archive\.ubuntu\.com\/ubuntu\//);
  assert.doesNotMatch(r.journal, /::warning|::error|bascule/);
});

test("un échec APT fait du second essai un essai sur le miroir officiel suivant puis restaure le fichier", () => {
  const r = jouer([124, 0, 0], { miroirs: MIROIRS_OFFICIELS_AZURE });
  assert.equal(r.code, 0);
  assert.deepEqual(r.appels, [apt, reprise, apt, moteurs]);
  assert.equal(r.ecrituresMiroirs, 2);
  assert.equal(r.miroirsVus.length, 2);
  assert.match(r.miroirsVus[0], /^http:\/\/azure\.archive\.ubuntu\.com\/ubuntu\//);
  assert.doesNotMatch(r.miroirsVus[1], /azure\.archive\.ubuntu\.com/);
  assert.match(
    r.miroirsVus[1],
    /^https:\/\/archive\.ubuntu\.com\/ubuntu\/\tpriority:2\nhttps:\/\/security\.ubuntu\.com\/ubuntu\/\tpriority:3\n$/,
  );
  assert.equal(r.miroirsApres, MIROIRS_OFFICIELS_AZURE);
  if (process.platform === "linux") {
    assert.equal(r.modeApres, 0o640);
  }
  assert.match(
    r.journal,
    /bascule vers le miroir officiel suivant : https:\/\/archive\.ubuntu\.com\/ubuntu\//,
  );
});

test("deux échecs APT avec bascule conservent le diagnostic par phase, le code et restaurent les miroirs", () => {
  const r = jouer([124, 124], { miroirs: MIROIRS_OFFICIELS_AZURE });
  assert.equal(r.code, 124);
  assert.deepEqual(r.appels, [apt, reprise, apt]);
  assert.equal(r.ecrituresMiroirs, 2);
  assert.equal(r.miroirsVus.length, 2);
  assert.doesNotMatch(r.miroirsVus[1], /azure\.archive\.ubuntu\.com/);
  assert.equal(r.miroirsApres, MIROIRS_OFFICIELS_AZURE);
  if (process.platform === "linux") {
    assert.equal(r.modeApres, 0o640);
  }
  assert.match(r.journal, /::error.*Installation Playwright.*paquets Ubuntu.*2\/2.*150 s/);
});

test("un échec sur les navigateurs seuls ne bascule pas les miroirs APT", () => {
  const r = jouer([0, 1, 0], { miroirs: MIROIRS_OFFICIELS_AZURE });
  assert.equal(r.code, 0);
  assert.deepEqual(r.appels, [apt, moteurs, moteurs]);
  assert.equal(r.ecrituresMiroirs, 0);
  assert.equal(r.miroirsApres, MIROIRS_OFFICIELS_AZURE);
});

test("aucune bascule vers une source non officielle : seuls les miroirs *.ubuntu.com sont retenus", () => {
  const uniquementNonOfficiel = [
    "http://azure.archive.ubuntu.com/ubuntu/\tpriority:1",
    "https://miroir.exemple.test/ubuntu/\tpriority:2",
    "http://evil-ubuntu.com/ubuntu/\tpriority:3",
    "",
  ].join("\n");
  const r1 = jouer([124, 0, 0], { miroirs: uniquementNonOfficiel });
  assert.equal(r1.code, 0);
  assert.deepEqual(r1.appels, [apt, reprise, apt, moteurs]);
  assert.equal(r1.ecrituresMiroirs, 0);
  assert.equal(r1.miroirsApres, uniquementNonOfficiel);
  assert.equal(r1.miroirsVus[1], uniquementNonOfficiel);
  assert.match(r1.journal, /aucun autre miroir officiel Ubuntu/);

  const melange = [
    "http://azure.archive.ubuntu.com/ubuntu/\tpriority:1",
    "https://miroir.exemple.test/ubuntu/\tpriority:2",
    "https://archive.ubuntu.com/ubuntu/\tpriority:3",
    "",
  ].join("\n");
  const r2 = jouer([124, 0, 0], { miroirs: melange });
  assert.equal(r2.code, 0);
  assert.equal(r2.ecrituresMiroirs, 2);
  assert.equal(r2.miroirsVus[1], "https://archive.ubuntu.com/ubuntu/\tpriority:3\n");
  assert.doesNotMatch(r2.miroirsVus[1], /miroir\.exemple\.test/);
  assert.equal(r2.miroirsApres, melange);
});

test("un seul miroir ou un refus d'écriture laisse la seconde tentative se dérouler proprement", () => {
  const unique = "https://archive.ubuntu.com/ubuntu/\tpriority:1\n";
  const r1 = jouer([124, 0, 0], { miroirs: unique });
  assert.equal(r1.code, 0);
  assert.equal(r1.ecrituresMiroirs, 0);
  assert.match(r1.journal, /aucun autre miroir officiel Ubuntu/);

  const r2 = jouer([124, 0, 0], {
    miroirs: MIROIRS_OFFICIELS_AZURE,
    refuserEcritureMiroirs: true,
  });
  assert.equal(r2.code, 0);
  assert.equal(r2.ecrituresMiroirs, 0);
  assert.equal(r2.miroirsApres, MIROIRS_OFFICIELS_AZURE);
  assert.match(r2.journal, /::warning::Installation Playwright — impossible de basculer/);
});

test("le script ne désactive jamais la vérification de signature d'APT", () => {
  const script = readFileSync("tools/installer-playwright.sh", "utf8");
  assert.doesNotMatch(
    script,
    /allow-unauthenticated|AllowInsecureRepositories|AllowDowngradeToInsecureRepositories|trusted=yes/i,
  );
});

test(
  "cas lent simulé sous Linux : un premier miroir lent expire en 124, le second essai réussit sur archive.ubuntu.com",
  { skip: process.platform !== "linux" },
  (t) => {
    const dossier = mkdtempSync(join(tmpdir(), "playwright-lent-"));
    t.after(() => rmSync(dossier, { recursive: true, force: true }));
    const fichierMiroirs = join(dossier, "apt-mirrors.txt");
    writeFileSync(fichierMiroirs, MIROIRS_OFFICIELS_AZURE, "utf8");
    const r = spawnSync(
      "bash",
      [
        "-c",
        `
    export PLAYWRIGHT_FICHIER_MIROIRS_APT="$1"
    essais=0
    sudo() {
      if [[ "$1 $2" == "-n cp" ]]; then
        shift 2
        command cp "$@"
        return $?
      fi
      if [[ "$1 $2" == "-n chmod" ]]; then
        shift 2
        command chmod "$@"
        return $?
      fi
      if [[ "$1 $2" == "-n cmp" ]]; then
        shift 2
        command cmp "$@"
        return $?
      fi
      if [[ "$1 $2" == "-n mv" ]]; then
        shift 2
        command mv "$@"
        return $?
      fi
      if [[ "$1 $2" == "-n rm" ]]; then
        shift 2
        command rm "$@"
        return $?
      fi
      [[ "$1 $2" == "-n /usr/bin/timeout" ]] || exit 91
      if [[ $5 == env ]]; then
        return 0
      fi
      essais=$((essais + 1))
      local premier
      read -r premier _ < "$PLAYWRIGHT_FICHIER_MIROIRS_APT"
      echo "essai=$essais miroir=$premier"
      if [[ $premier == http://azure.archive.ubuntu.com/ubuntu/ ]]; then
        command timeout --kill-after=1s 2s bash -c 'sleep 20'
        return $?
      fi
      [[ $premier == https://archive.ubuntu.com/ubuntu/ ]] || exit 92
      return 0
    }
    sleep() { :; }
    timeout() {
      [[ $essais == 2 ]] || exit 95
      echo "navigateurs=$*"
      return 0
    }
    source tools/installer-playwright.sh chromium firefox webkit
  `,
        "bash",
        fichierMiroirs,
      ],
      { encoding: "utf8", timeout: 10000 },
    );
    assert.equal(r.status, 0, r.stderr + r.stdout);
    assert.match(r.stdout, /essai=1 miroir=http:\/\/azure\.archive\.ubuntu\.com\/ubuntu\//);
    assert.match(r.stdout, /::warning.*paquets Ubuntu.*1\/2.*code 124/);
    assert.match(
      r.stdout,
      /bascule vers le miroir officiel suivant : https:\/\/archive\.ubuntu\.com\/ubuntu\//,
    );
    assert.match(r.stdout, /essai=2 miroir=https:\/\/archive\.ubuntu\.com\/ubuntu\//);
    assert.match(r.stdout, /navigateurs=.*chromium firefox webkit/);
    assert.match(r.stdout, /Installation Playwright terminée/);
    assert.doesNotMatch(r.stdout, /::error/);
    assert.equal(readFileSync(fichierMiroirs, "utf8"), MIROIRS_OFFICIELS_AZURE);
  },
);

test("une copie de sauvegarde en échec laisse le fichier de miroirs intact et poursuit sans bascule", () => {
  const r = jouer([124, 0, 0], {
    miroirs: MIROIRS_OFFICIELS_AZURE,
    echecCopieSauvegarde: true,
  });
  assert.equal(r.code, 0, r.journal);
  assert.equal(r.ecrituresMiroirs, 0);
  assert.equal(r.miroirsApres, MIROIRS_OFFICIELS_AZURE);
  assert.equal(r.miroirsVus[1], MIROIRS_OFFICIELS_AZURE);
  assert.deepEqual(r.voisinsRestants, []);
  assert.match(r.journal, /::warning::Installation Playwright — impossible de sauvegarder/);
});

test("une écriture partielle lors de la bascule ne tronque pas le fichier de miroirs et nettoie le voisin", () => {
  const r = jouer([124, 0, 0], {
    miroirs: MIROIRS_OFFICIELS_AZURE,
    ecriturePartielleBascule: true,
  });
  assert.equal(r.code, 0, r.journal);
  assert.equal(r.ecrituresMiroirs, 0);
  assert.equal(r.miroirsApres, MIROIRS_OFFICIELS_AZURE);
  assert.equal(r.miroirsVus[1], MIROIRS_OFFICIELS_AZURE);
  assert.deepEqual(r.voisinsRestants, []);
  assert.match(r.journal, /::warning::Installation Playwright — impossible de basculer/);
});

test("un échec de restauration journalise l'erreur, garde la sauvegarde et conserve le code de sortie", (t) => {
  const sauvegardes = [];
  t.after(() => {
    for (const chemin of sauvegardes) rmSync(chemin, { force: true });
  });

  for (const [codes, codeAttendu, opts] of [
    [[124, 0, 0], 0, { echecRestauration: true }],
    [[124, 42], 42, { echecRestauration: true }],
    [[124, 124], 124, { ecriturePartielleRestauration: true }],
  ]) {
    const r = jouer(codes, { miroirs: MIROIRS_OFFICIELS_AZURE, ...opts });
    assert.equal(r.code, codeAttendu, r.journal);
    assert.deepEqual(r.voisinsRestants, []);
    const m = /échec de la restauration .* sauvegarde conservée dans (\S+)/.exec(r.journal);
    assert.ok(m, `avertissement de restauration manquant :\n${r.journal}`);
    const cheminSauvegarde = m[1].replace(/\.$/, "");
    sauvegardes.push(cheminSauvegarde);
    assert.equal(readFileSync(cheminSauvegarde, "utf8"), MIROIRS_OFFICIELS_AZURE);
    assert.equal(
      r.miroirsApres,
      "https://archive.ubuntu.com/ubuntu/\tpriority:2\nhttps://security.ubuntu.com/ubuntu/\tpriority:3\n",
    );
  }
});

test(
  "une interruption SIGTERM après bascule ou pendant la préparation restaure et nettoie le fichier de miroirs",
  { skip: process.platform !== "linux" },
  (t) => {
    // Cas A : SIGTERM reçu pendant le second essai (après la bascule).
    const dossierA = mkdtempSync(join(tmpdir(), "playwright-sigterm-apres-"));
    t.after(() => rmSync(dossierA, { recursive: true, force: true }));
    const fichierA = join(dossierA, "apt-mirrors.txt");
    writeFileSync(fichierA, MIROIRS_OFFICIELS_AZURE, "utf8");
    const rA = spawnSync(
      "bash",
      [
        "-c",
        `
    export PLAYWRIGHT_FICHIER_MIROIRS_APT="$1"
    essais=0
    sudo() {
      case "$1 $2" in
        "-n cp"|"-n chmod"|"-n cmp"|"-n mv"|"-n rm") shift 1; command "$1" "\${@:2}"; return $? ;;
      esac
      if [[ $5 == env ]]; then return 0; fi
      essais=$((essais + 1))
      if ((essais == 1)); then return 124; fi
      kill -TERM "$$"
      sleep 5
    }
    sleep() { :; }
    timeout() { return 0; }
    source tools/installer-playwright.sh chromium
  `,
        "bash",
        fichierA,
      ],
      { encoding: "utf8", timeout: 10000 },
    );
    assert.ok(rA.signal === "SIGTERM" || rA.status !== 0, rA.stderr + rA.stdout);
    assert.equal(readFileSync(fichierA, "utf8"), MIROIRS_OFFICIELS_AZURE);
    assert.deepEqual(
      readdirSync(dossierA).filter((n) => n.startsWith("apt-mirrors.txt.playwright.")),
      [],
    );

    // Cas B : SIGTERM reçu entre la copie du fichier voisin et le mv.
    const dossierB = mkdtempSync(join(tmpdir(), "playwright-sigterm-pendant-"));
    t.after(() => rmSync(dossierB, { recursive: true, force: true }));
    const fichierB = join(dossierB, "apt-mirrors.txt");
    writeFileSync(fichierB, MIROIRS_OFFICIELS_AZURE, "utf8");
    const rB = spawnSync(
      "bash",
      [
        "-c",
        `
    export PLAYWRIGHT_FICHIER_MIROIRS_APT="$1"
    sudo() {
      case "$1 $2" in
        "-n cp") shift 1; command cp "\${@:2}"; return $? ;;
        "-n chmod") kill -TERM "$$"; sleep 5 ;;
        "-n cmp"|"-n mv"|"-n rm") shift 1; command "$1" "\${@:2}"; return $? ;;
      esac
      if [[ $5 == env ]]; then return 0; fi
      return 124
    }
    sleep() { :; }
    timeout() { return 0; }
    source tools/installer-playwright.sh chromium
  `,
        "bash",
        fichierB,
      ],
      { encoding: "utf8", timeout: 10000 },
    );
    assert.ok(rB.signal === "SIGTERM" || rB.status !== 0, rB.stderr + rB.stdout);
    assert.equal(readFileSync(fichierB, "utf8"), MIROIRS_OFFICIELS_AZURE);
    assert.deepEqual(
      readdirSync(dossierB).filter((n) => n.startsWith("apt-mirrors.txt.playwright.")),
      [],
    );
  },
);

test("le délai par tentative reste strictement borné à 150 s maximum", () => {
  for (const invalide of [0, 151, "abc"]) {
    const r = jouer([0, 0], { delaiTentative: invalide });
    assert.notEqual(r.code, 0, `aurait dû refuser ${invalide}`);
    assert.deepEqual(r.appels, []);
  }
  const rCourt = jouer([0, 0], { delaiTentative: 10 });
  assert.equal(rCourt.code, 0, rCourt.journal);
  assert.match(rCourt.journal, /limite de 10 s/);
});

test(
  "le fichier de miroirs basculé reste lisible par apt-get avec mirror+file:",
  { skip: process.platform !== "linux" },
  (t) => {
    const verifApt = spawnSync("apt-get", ["--version"], { encoding: "utf8" });
    if (verifApt.status !== 0) return;
    const dossier = mkdtempSync(join(tmpdir(), "playwright-apt-"));
    t.after(() => rmSync(dossier, { recursive: true, force: true }));
    const fichierMiroirs = join(dossier, "apt-mirrors.txt");
    const sourcesList = join(dossier, "sources.list");
    const parts = join(dossier, "parts");
    const lists = join(dossier, "lists");
    mkdirSync(parts, { recursive: true });
    mkdirSync(join(lists, "partial"), { recursive: true });
    writeFileSync(
      fichierMiroirs,
      [
        "https://archive.ubuntu.com/ubuntu/\tpriority:2",
        "https://security.ubuntu.com/ubuntu/\tpriority:3",
        "",
      ].join("\n"),
      "utf8",
    );
    writeFileSync(sourcesList, `deb mirror+file:${fichierMiroirs} resolute main\n`, "utf8");
    const r = spawnSync(
      "apt-get",
      [
        "update",
        "--print-uris",
        "-o",
        `Dir::Etc::sourcelist=${sourcesList}`,
        "-o",
        `Dir::Etc::sourceparts=${parts}`,
        "-o",
        `Dir::State::lists=${lists}`,
      ],
      { encoding: "utf8", timeout: 10000 },
    );
    assert.equal(r.status, 0, r.stderr + r.stdout);
    assert.match(r.stdout, new RegExp(`mirror\\+file:${fichierMiroirs}/dists/resolute/InRelease`));
  },
);
