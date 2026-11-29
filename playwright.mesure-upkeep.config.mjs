import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "tests/e2e",
  testMatch: "mesure-premier-demarrage-upkeep.spec.mjs",
  workers: 1,
  reporter: "list",
  use: { channel: process.env.VAULT_MESURE_CHANNEL || undefined },
  webServer: process.env.VAULT_MESURE_ORIGINE
    ? []
    : [
        {
          command:
            "node tools/serve.mjs --role shell --host 127.0.0.1 --port 4191 --app-origin http://localhost:4192",
          url: "http://127.0.0.1:4191/index.html",
          reuseExistingServer: false,
        },
        {
          command: "node tools/serve.mjs --role app --host localhost --port 4192",
          url: "http://localhost:4192/",
          reuseExistingServer: false,
        },
      ],
});
