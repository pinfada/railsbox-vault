import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { telechargerMicrologiciel } from "../../tools/paquet/micrologiciel.mjs";

const contenu = Buffer.from("micrologiciel de test");
const attendu = {
  url: "https://exemple.invalid/micrologiciel",
  byteSize: contenu.length,
  sha256: createHash("sha256").update(contenu).digest("hex"),
};

test("vérifie les octets téléchargés et refuse un contenu altéré", async () => {
  const recuperer = async () => new Response(contenu);
  assert.deepEqual(await telechargerMicrologiciel(attendu, { recuperer }), contenu);
  await assert.rejects(
    telechargerMicrologiciel({ ...attendu, sha256: "0".repeat(64) }, { recuperer }),
    /empreinte attendue/,
  );
  await assert.rejects(
    telechargerMicrologiciel(attendu, { recuperer: async () => new Response("", { status: 503 }) }),
    /serveur indisponible : HTTP 503/,
  );
});

test("interrompt un téléchargement bloqué et indique comment réessayer", async () => {
  const recuperer = (_url, { signal }) =>
    new Promise((_resolve, reject) => {
      signal.addEventListener("abort", () => reject(new Error("interrompu")), { once: true });
    });
  await assert.rejects(
    telechargerMicrologiciel(attendu, { recuperer, delaiMs: 10 }),
    /délai dépassé.*connexion.*réessayez/,
  );
  const corpsBloque = async (_url, { signal }) => ({
    ok: true,
    arrayBuffer: () =>
      new Promise((_resolve, reject) => {
        signal.addEventListener("abort", () => reject(new Error("interrompu")), { once: true });
      }),
  });
  await assert.rejects(
    telechargerMicrologiciel(attendu, { recuperer: corpsBloque, delaiMs: 10 }),
    /délai dépassé/,
  );
});
