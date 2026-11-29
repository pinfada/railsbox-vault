import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fichiersAvecRessourcesDistantes } from "../../tools/paquet/ressources-distantes.mjs";

test("signale les ressources externes littérales sans divulguer leurs URL", () => {
  const source = mkdtempSync(join(tmpdir(), "vault-ressources-"));
  try {
    const exemples = {
      "app/views/dashboard.html.erb": '<img src="https://exemple.invalid/cat?t=<%= Time.now %>">',
      "app/views/helper.html.erb": '<%= image_tag "//exemple.invalid/photo?secret=valeur" %>',
      "app/assets/stylesheets/app.css":
        '.fond { background: url("https://exemple.invalid/image"); }',
      "config/importmap.rb": 'pin "module", to: "https://exemple.invalid/module.js"',
      "app/javascript/controller.js": 'import module from "https://exemple.invalid/module.js"',
      "app/views/liens.html.erb":
        '<a href="https://exemple.invalid">Voir</a><img src="/local.png">',
      "test/fixtures/page.html": '<img src="https://exemple.invalid/test">',
    };
    for (const [fichier, contenu] of Object.entries(exemples)) {
      const chemin = join(source, fichier);
      mkdirSync(dirname(chemin), { recursive: true });
      writeFileSync(chemin, contenu);
    }
    const trouves = fichiersAvecRessourcesDistantes({ source, fichiers: Object.keys(exemples) });
    assert.deepEqual(trouves, [
      "app/assets/stylesheets/app.css",
      "app/javascript/controller.js",
      "app/views/dashboard.html.erb",
      "app/views/helper.html.erb",
      "config/importmap.rb",
    ]);
    assert.equal(JSON.stringify(trouves).includes("secret=valeur"), false);
  } finally {
    rmSync(source, { recursive: true, force: true });
  }
});
