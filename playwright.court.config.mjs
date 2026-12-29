import { defineConfig } from "@playwright/test";
import configuration, { CHROMIUM_COMPLET } from "./playwright.e2e.config.mjs";

export default defineConfig({
  ...configuration,
  testMatch: "**/durabilite-du-commit.spec.mjs",
  projects: [{ name: "mvp-court", use: CHROMIUM_COMPLET }],
  outputDir: "reports/traces-court",
  reporter: [["list"], ["./tools/strategie/mesures.mjs"]],
});
