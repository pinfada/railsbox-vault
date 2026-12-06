import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import test from "node:test";
import { transfererArchive } from "../../tools/paquet/transfert-des-images.mjs";

function processus(source, codeDestinataire = 0) {
  const exportation = spawn(process.execPath, ["-e", source], {
    stdio: ["ignore", "pipe", "ignore"],
  });
  const fabrication = spawn(
    process.execPath,
    [
      "-e",
      `process.stdin.resume(); process.stdin.on('end', () => process.exit(${codeDestinataire}));`,
    ],
    { stdio: ["pipe", "ignore", "ignore"] },
  );
  return [exportation, fabrication];
}

test("le transfert exige le succès de l'export et de la fabrication", async () => {
  await transfererArchive(...processus("process.stdout.write('archive')"));
  await assert.rejects(
    transfererArchive(...processus("process.stdout.write('partiel'); process.exitCode = 4")),
    /export : 4/,
  );
  await assert.rejects(
    transfererArchive(...processus("process.stdout.write('archive')", 5)),
    /fabrication : 5/,
  );
});

test("un destinataire arrêté ne laisse pas l'export bloqué", { timeout: 5000 }, async () => {
  const exportation = spawn(
    process.execPath,
    ["-e", "setInterval(() => process.stdout.write(Buffer.alloc(65536)), 1)"],
    { stdio: ["ignore", "pipe", "ignore"] },
  );
  const fabrication = spawn(process.execPath, ["-e", "process.exit(7)"], {
    stdio: ["pipe", "ignore", "ignore"],
  });
  await assert.rejects(transfererArchive(exportation, fabrication), /Transfert du paquet échoué/);
});

test(
  "l'échec du destinataire arrête aussi un exporteur silencieux",
  { timeout: 5000 },
  async () => {
    const exportation = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], {
      stdio: ["ignore", "pipe", "ignore"],
    });
    const fabrication = spawn(process.execPath, ["-e", "process.exit(7)"], {
      stdio: ["pipe", "ignore", "ignore"],
    });
    await assert.rejects(transfererArchive(exportation, fabrication), /fabrication : 7/);
    assert.notEqual(exportation.signalCode, null);
  },
);
