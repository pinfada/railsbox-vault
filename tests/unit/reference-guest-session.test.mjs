import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";

import { BlockJournal } from "../../src/vm/block-journal.mjs";
import {
  PLAFOND_SERIE_DU_GUEST,
  createReferenceGuestSession,
  serieDeDiagnostic,
} from "../../src/vm/reference-guest-session.mjs";

// La session de guest de référence exige que V86, les tampons et l'adaptateur soient INJECTÉS. Ces
// gardes protègent l'invariant central du module : il ne fabrique jamais lui-même une capacité
// absente et refuse tôt une configuration incomplète, plutôt que d'échouer obscurément au boot.

const baseOptions = () => ({
  V86: function V86Fictif() {},
  artifacts: { wasm: new Uint8Array(0) },
  appAdapter: { byteLength: 0 },
  journal: new BlockJournal(),
  cmdline: "root=/dev/sda rw console=ttyS0",
});

test("une classe V86 absente est refusée explicitement", () => {
  assert.throws(
    () => createReferenceGuestSession({ ...baseOptions(), V86: undefined }),
    /classe V86/,
  );
});

test("un adaptateur applicatif absent est refusé explicitement", () => {
  assert.throws(
    () => createReferenceGuestSession({ ...baseOptions(), appAdapter: null }),
    /adaptateur applicatif/,
  );
});

test("une ligne de commande vide est refusée explicitement", () => {
  assert.throws(
    () => createReferenceGuestSession({ ...baseOptions(), cmdline: "" }),
    /ligne de commande/,
  );
});

/** Émulateur muet : il se construit, n'expose jamais de contrôleur IDE et n'émet rien. */
function V86Muet() {
  this.add_listener = () => {};
  this.v86 = { cpu: { devices: {} } };
  this.run = () => {};
  this.stop = () => {};
}

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

test("le délai de garde du boot expire même quand les minuteries sont affamées", async () => {
  // Cas mesuré sous WebKit (#74, revue de la PR #86) : sous une boucle serrée de messages de canal,
  // aucune minuterie de ce Worker ne s'exécute. Le `setInterval` sur lequel reposait l'attente ne
  // tournerait donc pas pendant la plage qu'elle borne, et un boot qui n'aboutit pas resterait
  // suspendu sans jamais rendre de `BootTimeout` — un silence, exactement ce que #52 combat.
  //
  // L'épreuve n'est pas creuse : la cadence injectée REMPLACE la minuterie interne. Tant que
  // l'épreuve ne bat pas, rien ne doit trancher — c'est ce que la première assertion vérifie.
  let battre = null;
  const session = createReferenceGuestSession({
    ...baseOptions(),
    V86: V86Muet,
    artifacts: {
      wasm: new Uint8Array(0),
      bios: new Uint8Array(0),
      vgaBios: new Uint8Array(0),
      kernel: new Uint8Array(0),
      initrd: new Uint8Array(0),
      rootfs: new Uint8Array(0),
    },
    cadence: (rappel) => {
      battre = rappel;
      return () => {
        battre = null;
      };
    },
  });

  const echec = session.boot({ ideTimeoutMs: 5 }).then(
    () => null,
    (erreur) => erreur,
  );
  await pause(80);
  assert.equal(
    await Promise.race([echec.then(() => "reglee"), pause(20).then(() => "pendante")]),
    "pendante",
    "sans battement, aucune minuterie ne doit trancher : la cadence est la seule source",
  );

  battre();
  const erreur = await echec;
  assert.equal(erreur?.name, "BootTimeout");
  assert.match(erreur.message, /contrôleur IDE/);
});

test("une configuration complète construit la session sans démarrer de VM", () => {
  const session = createReferenceGuestSession(baseOptions());
  assert.equal(typeof session.boot, "function");
  assert.equal(typeof session.awaitHealth, "function");
  assert.equal(typeof session.request, "function");
  assert.equal(typeof session.stop, "function");
  // Aucune VM n'a démarré : le transcript est vide et `stop` reste sans effet.
  assert.equal(session.transcript(), "");
  session.stop();
});

test("les paramètres exigent que le backend fourni soit branché sur le disque IDE secondaire", async () => {
  const vide = new Uint8Array(0);
  const session = createReferenceGuestSession({
    ...baseOptions(),
    V86: function V86AutreDisque() {
      this.add_listener = () => {};
      this.v86 = { cpu: { devices: { ide: { primary: { master: {}, slave: { buffer: {} } } } } } };
      this.run = () => assert.fail("démarrage sans le backend de données");
    },
    artifacts: { wasm: vide, bios: vide, vgaBios: vide, kernel: vide, initrd: vide, rootfs: vide },
    parametres: { declarations: [{ nom: "CLE_LOCALE", mode: "genere" }] },
  });
  await assert.rejects(session.boot(), /dissocié du backend chiffré/);
});

test("un boot de paramètres refuse un backend en mémoire avant le démarrage", () => {
  const url = new URL("../../src/vm/boot-de-reference.mjs", import.meta.url).href;
  // Ce module installe la boucle v86 au chargement. L'épreuve l'isole dans son propre processus.
  const essai = spawnSync(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `
    import assert from "node:assert/strict";
    import { bootEtVerifier } from ${JSON.stringify(url)};
    let ferme = false;
    await assert.rejects(bootEtVerifier({
      volume: "test",
      manifest: { app: { id: "app" }, runtime: { version: "1.0.0" } },
      runtimeBundle: {},
      parametres: { declarations: [{ nom: "CLE_LOCALE", mode: "genere" }] },
      ouvrirLeVolumeDuGuest: async () => ({ close: async () => { ferme = true; } }),
    }), /exigent un volume OPFS chiffré/);
    assert.equal(ferme, true);
    process.exit(0);
  `,
    ],
    { encoding: "utf8", timeout: 5000 },
  );
  assert.equal(essai.status, 0, essai.stderr ?? essai.error?.message);
});

async function demarrerSurSerie(t, { repondre, onSerial, onJournal }) {
  let ecouter;
  const ecrire = (texte) => {
    for (const octet of Buffer.from(texte)) ecouter(octet);
  };
  const vide = new Uint8Array(0);
  const session = createReferenceGuestSession({
    ...baseOptions(),
    V86: function V86SurSerie() {
      this.add_listener = (_nom, rappel) => {
        ecouter = rappel;
      };
      this.v86 = { cpu: { devices: { ide: { primary: { master: {}, slave: {} } } } } };
      this.run = () => {};
      this.stop = () => {};
      this.serial0_send = (ligne) => {
        const [, verbe, id] = ligne.trimEnd().split(" ");
        if (verbe === "FIN") repondre(id, ecrire);
      };
    },
    artifacts: { wasm: vide, bios: vide, vgaBios: vide, kernel: vide, initrd: vide, rootfs: vide },
    onSerial,
    onJournal,
  });
  t.after(() => session.stop());
  await session.boot();
  return { session, ecrire };
}

test("le journal de démarrage reste borné avant la première réponse et le délai garde son diagnostic", async (t) => {
  const { session, ecrire } = await demarrerSurSerie(t, {
    repondre: (id, emettre) => emettre(`@VLT1 ERR ${id} 7 application-injoignable\n`),
  });
  const sortie =
    "DEBUT DU NOYAU\n" + "ligne de démarrage\n".repeat(30_000) + "DERNIER SIGNE DE VIE\n";
  ecrire(sortie);
  const tailleEnCours = session.transcript().length;
  await assert.rejects(
    session.awaitHealth({ totalTimeoutMs: 0, intervalMs: 0, probeTimeoutMs: 20 }),
    (erreur) => {
      assert.equal(erreur.name, "BootTimeout");
      assert.match(erreur.message, /application-injoignable/);
      assert.match(erreur.causeEnClair, /rien n'écoutait sur son port/);
      assert.match(erreur.transcript, /^DEBUT DU NOYAU/);
      assert.match(erreur.transcript, /[1-9]\d* caractères omis/);
      assert.match(erreur.transcript, /DERNIER SIGNE DE VIE/);
      const sortieComplete = sortie + "@VLT1 ERR r1 7 application-injoignable\n";
      assert.ok(
        erreur.transcript === serieDeDiagnostic(sortieComplete),
        "L'extrait et le compte des omissions doivent être exacts.",
      );
      return true;
    },
  );
  assert.ok(tailleEnCours <= PLAFOND_SERIE_DU_GUEST + 160, tailleEnCours);
});

test("la première réponse détache les observateurs de boot et le pont sert encore la page", async (t) => {
  const journaux = [];
  let caracteres = 0;
  const brut = "HTTP/1.1 200 OK\r\n\r\n{}";
  const { session, ecrire } = await demarrerSurSerie(t, {
    onJournal: (ligne) => journaux.push(ligne),
    onSerial: (fragment) => {
      caracteres += fragment.length;
    },
    repondre: (id, emettre) =>
      emettre(`@VLT1 RSB ${id} ${brut.length}\n@VLT1 DAT ${id} ${btoa(brut)}\n@VLT1 END ${id}\n`),
  });
  ecrire("démarrage\n");
  await session.awaitHealth({ totalTimeoutMs: 0, intervalMs: 0, probeTimeoutMs: 20 });
  const avant = { transcript: session.transcript(), caracteres, journaux: [...journaux] };
  ecrire("journal après la santé\n");
  const page = await session.request("GET", "/", { timeoutMs: 20 });
  assert.equal(page.statut, 200);
  assert.ok(avant.caracteres > 0);
  assert.deepEqual({ transcript: session.transcript(), caracteres, journaux }, avant);
});
