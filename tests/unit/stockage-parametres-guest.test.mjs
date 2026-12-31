import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import test from "node:test";

test(
  "le stockage guest refuse la corruption et conserve les valeurs sur disque",
  {
    skip: process.platform !== "linux" && "le guest est Linux",
  },
  () => {
    const dossier = fileURLToPath(new URL("../guest/", import.meta.url));
    const resultat = spawnSync(
      "python3",
      ["-m", "unittest", "discover", "-s", dossier, "-p", "*_test.py"],
      {
        encoding: "utf8",
        timeout: 30000,
        env: { ...process.env, PYTHONDONTWRITEBYTECODE: "1" },
      },
    );
    assert.equal(resultat.status, 0, resultat.stderr || resultat.error?.message);
  },
);
