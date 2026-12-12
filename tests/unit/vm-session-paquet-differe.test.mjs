import assert from "node:assert/strict";
import { test } from "node:test";
import { createHash } from "node:crypto";
import { BlockJournal } from "../../src/vm/block-journal.mjs";
import { createReferenceGuestSession } from "../../src/vm/reference-guest-session.mjs";
import { creerMagasinDArtefacts, tranchesEtRacineSync } from "../../src/vm/magasin-d-artefacts.mjs";
import { primitivesEnMemoire } from "./magasin-en-memoire.mjs";

async function banc() {
  const octets = new Uint8Array(4096).fill(9);
  const sha = (v) => createHash("sha256").update(v).digest("hex");
  const morceau = {
    octets: octets.length,
    sha256: sha(octets),
    racine: tranchesEtRacineSync(octets, sha).racine,
  };
  const primitives = primitivesEnMemoire();
  const magasin = creerMagasinDArtefacts({ primitives });
  await magasin.admettre({ ...morceau, octets });
  const paquet = await magasin.ouvrirLecture(morceau);
  const gestes = [];
  let hda;
  class Ide {
    constructor(buffer) {
      this.buffer = buffer;
      this.is_atapi = false;
    }
    ata_command() {}
    create_identify_packet() {}
    push_irq() {}
  }
  const appAdapter = { flush: (ack) => ack() };
  function V86(options) {
    hda = options.hda;
    this.v86 = { cpu: { devices: { ide: { primary: { master: new Ide(appAdapter) } } } } };
    this.add_listener = () => {};
    this.serial0_send = () => {};
    this.run = () => gestes.push("run");
    this.stop = () => gestes.push("stop");
    this.save_state = async () => {
      gestes.push("capture");
      return Uint8Array.of(hda.get_state()[2].length).buffer;
    };
  }
  const session = createReferenceGuestSession({
    V86,
    appAdapter,
    journal: new BlockJournal(),
    cmdline: "root=/dev/sda1",
    artifacts: {
      wasm: new Uint8Array(),
      bios: new Uint8Array(),
      vgaBios: new Uint8Array(),
      kernel: new Uint8Array(),
      initrd: new Uint8Array(),
      disqueSysteme: new Uint8Array(8192),
      planDisqueSysteme: { octets: 12288, paquet: { debut: 8192, octets: 4096 } },
      paquet,
    },
  });
  await session.boot();
  return { session, hda, gestes, primitives };
}

test("la session draine HDA après stop et avant save_state, callback IDE compris", async () => {
  const { session, hda, gestes, primitives } = await banc();
  const lire = primitives.lire;
  let terminer;
  primitives.lire = (...args) =>
    new Promise((suite) => {
      terminer = () => suite(lire(...args));
    });
  try {
    hda.get(8192, 512, () => gestes.push("IDE prêt"));
    const capture = session.capturer();
    await new Promise((suite) => setImmediate(suite));
    assert.deepEqual(gestes, ["run", "stop"]);
    terminer();
    assert.deepEqual(await capture, Uint8Array.of(0));
    assert.deepEqual(session.mesuresDuPaquet(), {
      deltaOctets: 0,
      cacheOctets: 4096,
      lectureDifferee: true,
    });
    assert.deepEqual(gestes, ["run", "stop", "IDE prêt", "capture"]);
  } finally {
    session.stop();
  }
});

test("une altération tardive arrête la session et refuse capture et nouvelles requêtes", async () => {
  const { session, hda, gestes, primitives } = await banc();
  primitives.lire = async () => 0;
  try {
    hda.get(8192, 512, () => assert.fail("octets altérés remis au guest"));
    await assert.rejects(session.capturer(), /intégrité/);
    assert.ok(gestes.includes("stop"));
    assert.ok(!gestes.includes("capture"));
    await assert.rejects(session.request("GET", "/up", { timeoutMs: 1 }), /intégrité/);
  } finally {
    session.stop();
  }
});
