import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "tests/e2e",
  testMatch: "interface-paquet-git.spec.mjs",
  workers: 1,
  reporter: "list",
});
