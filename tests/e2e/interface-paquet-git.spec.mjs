import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { expect, test } from "@playwright/test";

for (const application of ["upkeep", "rails-vierge"]) {
  test(`fabrique la distribution ${application} depuis l'interface Git`, async ({ page }) => {
    test.skip(
      process.env.VAULT_TEST_IMPORT_EXPERIMENTAL !== "1",
      "Essai Docker expérimental non demandé.",
    );
    test.setTimeout(1_200_000);
    const depotRails = process.env.VAULT_TEST_RAILS_REPO;
    if (application === "rails-vierge" && (!depotRails || !existsSync(depotRails)))
      throw new Error("VAULT_TEST_RAILS_REPO doit désigner le dépôt Rails vierge de test.");
    const parent = resolve(tmpdir());
    const dossier = mkdtempSync(join(parent, "vault-import-git-test-"));
    expect(dirname(resolve(dossier))).toBe(parent);
    const configuration = join(dossier, "gitconfig-test");
    const url =
      application === "upkeep"
        ? "https://github.com/sansari/upkeep.git"
        : "https://vault-test.invalid/rails-new.git";
    if (application === "rails-vierge") {
      const resultat = spawnSync(
        "git",
        [
          "config",
          "--file",
          configuration,
          `url.${pathToFileURL(resolve(depotRails)).href}.insteadOf`,
          url,
        ],
        { encoding: "utf8" },
      );
      expect(resultat.status, resultat.stderr).toBe(0);
    }
    const serveur = spawn(process.execPath, ["tools/paquet/interface-locale.mjs"], {
      env: {
        ...process.env,
        VAULT_INTERFACE_SANS_NAVIGATEUR: "1",
        VAULT_BANC_IMPORT_MULTIBASES: "0",
        VAULT_BANC_DISTRIBUTION: "0",
        GIT_CONFIG_GLOBAL: configuration,
      },
    });
    let erreursServeur = "";
    serveur.stderr.setEncoding("utf8");
    serveur.stderr.on("data", (texte) => {
      erreursServeur = (erreursServeur + texte).slice(-8000);
    });
    const sortieServeur = once(serveur, "exit");
    try {
      const [ligne] = await once(serveur.stdout, "data");
      const origine = ligne.toString().match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
      expect(origine).toBeTruthy();
      await page.goto(origine);
      await page.getByLabel("Adresse du dépôt Git").fill(url);
      await page.getByRole("button", { name: "Vérifier et fabriquer" }).click();
      await Promise.race([
        expect(page.locator("#etat")).toContainText("Paquet et fichiers de lancement fabriqués", {
          timeout: 1_100_000,
        }),
        sortieServeur.then(([code, signal]) => {
          throw new Error(`Service de fabrication arrêté (${signal ?? code}) : ${erreursServeur}`);
        }),
      ]);
      await expect(page.locator("#etat")).toContainText(
        "mises à jour multi-bases ne sont pas encore prises en charge",
      );
      if (application === "upkeep") {
        await expect(page.locator("#avertissements")).toContainText(
          "app/views/dashboard/index.html.erb",
        );
        await expect(page.locator("#avertissements")).toContainText(
          "ressources chargées depuis une autre adresse",
        );
        await expect(page.locator("#avertissements")).not.toContainText("cataas.com");
      }
      const suivi = await page.evaluate(async () => {
        const { jeton } = await (await fetch("/session")).json();
        return (await fetch("/etat", { headers: { "X-Vault-Session": jeton } })).json();
      });
      const contrat = JSON.parse(
        await readFile(join(suivi.sortie, "paquet-multibases-experimental.json"), "utf8"),
      );
      expect(contrat.application.id).toBe(application === "upkeep" ? "upkeep" : "rails-new");
      expect(Object.keys(contrat.experimental.declaration.schemas).sort()).toEqual(
        application === "upkeep"
          ? ["cache", "primary", "queue"]
          : ["cable", "cache", "primary", "queue"],
      );
      expect(contrat.experimental.declaration.variables).toEqual(
        application === "upkeep" ? ["UPKEEP_PASSWORD"] : [],
      );
      expect(existsSync(join(suivi.sortie, "paquet.json"))).toBe(false);
      const distribution = JSON.parse(
        await readFile(join(suivi.sortie, "distribution", "artifacts", "application.json"), "utf8"),
      );
      expect(distribution.application.id).toBe(contrat.application.id);
      expect(distribution.application.schemas).toEqual(contrat.experimental.declaration.schemas);
      expect(
        existsSync(
          join(
            suivi.sortie,
            "distribution",
            "artifacts",
            "reference-image",
            distribution.rootfs.nom,
          ),
        ),
      ).toBe(true);
    } finally {
      if (serveur.exitCode === null && serveur.signalCode === null) serveur.kill();
      await sortieServeur;
      rmSync(dossier, { recursive: true, force: true });
    }
  });
}

test("une page rechargée reprend le suivi d'une fabrication en cours", async ({ page }) => {
  const serveur = spawn(process.execPath, ["tools/paquet/interface-locale.mjs"], {
    env: { ...process.env, VAULT_INTERFACE_SANS_NAVIGATEUR: "1" },
  });
  try {
    const [ligne] = await once(serveur.stdout, "data");
    const origine = ligne.toString().match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
    expect(origine).toBeTruthy();
    let termine = false;
    let panne = true;
    await page.route("**/etat", (route) => {
      if (panne) {
        panne = false;
        return route.abort();
      }
      return route.fulfill({
        json: {
          etat: termine ? "terminé" : "en cours",
          journal: "Construction du paquet",
          sortie: "C:/paquets/resultat",
        },
      });
    });
    await page.goto(origine);
    await expect(page.locator("#etat")).toContainText("Connexion à la fabrication interrompue");
    await expect(page.locator("#etat")).toContainText(
      "Vérifiez que la fenêtre de fabrication est toujours ouverte",
    );
    await expect(page.locator("#etat")).toContainText("relancez le lanceur");
    await expect(page.locator("#etat")).toHaveText("Fabrication en cours…");
    await expect(page.locator("#envoyer")).toBeDisabled();
    await page.reload();
    await expect(page.locator("#etat")).toHaveText("Fabrication en cours…");
    termine = true;
    await expect(page.locator("#etat")).toHaveText("Paquet fabriqué dans C:/paquets/resultat.");
    await expect(page.locator("#envoyer")).toBeEnabled();
  } finally {
    serveur.kill();
  }
});

test("une coupure au lancement explique la reprise puis rétablit le formulaire", async ({
  page,
}) => {
  const serveur = spawn(process.execPath, ["tools/paquet/interface-locale.mjs"], {
    env: { ...process.env, VAULT_INTERFACE_SANS_NAVIGATEUR: "1" },
  });
  try {
    const [ligne] = await once(serveur.stdout, "data");
    const origine = ligne.toString().match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
    expect(origine).toBeTruthy();
    await page.goto(origine);
    await expect(page.locator("#envoyer")).toBeEnabled();
    await page.route("**/fabriquer", (route) => route.abort());
    await page.getByLabel("Adresse du dépôt Git").fill("https://exemple.invalid/application.git");
    await page.getByRole("button", { name: "Vérifier et fabriquer" }).click();
    await expect(page.locator("#etat")).toContainText(
      "Vérifiez que la fenêtre de fabrication est toujours ouverte",
    );
    await expect(page.locator("#envoyer")).toBeDisabled();
    await expect(page.locator("#etat")).toHaveText("En attente d'une adresse.");
    await expect(page.locator("#envoyer")).toBeEnabled();
  } finally {
    serveur.kill();
  }
});

test("une réponse perdue après lancement retrouve le résultat sans relancer la fabrication", async ({
  page,
}) => {
  const serveur = spawn(process.execPath, ["tools/paquet/interface-locale.mjs"], {
    env: { ...process.env, VAULT_INTERFACE_SANS_NAVIGATEUR: "1" },
  });
  try {
    const [ligne] = await once(serveur.stdout, "data");
    const origine = ligne.toString().match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
    expect(origine).toBeTruthy();
    let lancements = 0;
    await page.route("**/fabriquer", async (route) => {
      lancements += 1;
      await route.fetch();
      await route.abort();
    });
    await page.goto(origine);
    await expect(page.locator("#envoyer")).toBeEnabled();
    await page.getByLabel("Adresse du dépôt Git").fill("file:///adresse-interdite");
    await page.getByRole("button", { name: "Vérifier et fabriquer" }).click();
    await expect(page.locator("#etat")).toContainText("Connexion à la fabrication interrompue");
    await expect(page.locator("#etat")).toContainText("La fabrication a échoué", {
      timeout: 15000,
    });
    await expect(page.locator("#etat")).toContainText("HTTPS ou SSH");
    expect(lancements).toBe(1);
  } finally {
    serveur.kill();
  }
});

test("l'arrêt du service indique comment reprendre sans relancer automatiquement", async ({
  page,
}) => {
  const serveur = spawn(process.execPath, ["tools/paquet/interface-locale.mjs"], {
    env: { ...process.env, VAULT_INTERFACE_SANS_NAVIGATEUR: "1" },
  });
  try {
    const [ligne] = await once(serveur.stdout, "data");
    const origine = ligne.toString().match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
    expect(origine).toBeTruthy();
    let premiere = true;
    await page.route("**/etat", (route) => {
      if (premiere) {
        premiere = false;
        return route.fulfill({ json: { etat: "en cours", journal: "" } });
      }
      return route.continue();
    });
    await page.goto(origine);
    await expect(page.locator("#etat")).toHaveText("Fabrication en cours…");
    const sortie = once(serveur, "exit");
    serveur.kill();
    await sortie;
    await expect(page.locator("#etat")).toContainText(
      "Si la connexion ne revient pas, relancez le lanceur",
    );
    await expect(page.locator("#etat")).toContainText("peut continuer en arrière-plan");
    await expect(page.locator("#envoyer")).toBeDisabled();
  } finally {
    if (serveur.exitCode === null && serveur.signalCode === null) serveur.kill();
  }
});

test("le résultat distingue la distribution standard de la distribution multi-bases", async ({
  page,
}) => {
  const serveur = spawn(process.execPath, ["tools/paquet/interface-locale.mjs"], {
    env: { ...process.env, VAULT_INTERFACE_SANS_NAVIGATEUR: "1" },
  });
  try {
    const [ligne] = await once(serveur.stdout, "data");
    const origine = ligne.toString().match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
    expect(origine).toBeTruthy();
    let multibases = false;
    await page.route("**/etat", (route) =>
      route.fulfill({
        json: {
          etat: "terminé",
          journal: "",
          distribution: true,
          cheminDistribution: "C:/paquets/distribution",
          multibases,
        },
      }),
    );
    await page.goto(origine);
    await expect(page.locator("#etat")).toContainText("C:/paquets/distribution");
    await expect(page.locator("#etat")).not.toContainText("multi-bases");
    multibases = true;
    await page.reload();
    await expect(page.locator("#etat")).toContainText(
      "mises à jour multi-bases ne sont pas encore prises en charge",
    );
  } finally {
    serveur.kill();
  }
});

test("l'interface explique une adresse non prise en charge", async ({ page }) => {
  const serveur = spawn(process.execPath, ["tools/paquet/interface-locale.mjs"], {
    env: { ...process.env, VAULT_INTERFACE_SANS_NAVIGATEUR: "1" },
  });
  try {
    const [ligne] = await once(serveur.stdout, "data");
    const origine = ligne.toString().match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
    expect(origine).toBeTruthy();
    await page.goto(origine);
    await page.getByLabel("Adresse du dépôt Git").fill("file:///tmp/exemple");
    await page.getByRole("button", { name: "Vérifier et fabriquer" }).click();
    await expect(page.locator("#etat")).toContainText("La fabrication a échoué");
    await expect(page.locator("#etat")).toContainText("HTTPS ou SSH");
    await expect(page.locator("#journal")).toContainText("HTTPS ou SSH");
    await page.reload();
    await expect(page.locator("#etat")).toContainText("La fabrication a échoué");
    await expect(page.locator("#etat")).toContainText("HTTPS ou SSH");
    await expect(page.locator("#journal")).toContainText("HTTPS ou SSH");
  } finally {
    serveur.kill();
  }
});

test("une incompatibilité des assets est expliquée dès le résultat", async ({ page }) => {
  const parent = resolve(tmpdir());
  const depot = mkdtempSync(join(parent, "vault-test-assets-git-"));
  expect(dirname(resolve(depot))).toBe(parent);
  let serveur;
  try {
    const git = (...args) => {
      const resultat = spawnSync("git", args, { cwd: depot, encoding: "utf8" });
      expect(resultat.status, resultat.stderr).toBe(0);
    };
    git("init", "--quiet");
    writeFileSync(join(depot, "Gemfile.lock"), "GEM\n  specs:\n    jsbundling-rails (1.3.0)\n");
    git("add", "Gemfile.lock");
    git(
      "-c",
      "user.name=Test",
      "-c",
      "user.email=test@example.invalid",
      "commit",
      "--quiet",
      "-m",
      "test",
    );
    const configuration = join(depot, "gitconfig-test");
    const url = "https://vault-assets.invalid/app.git";
    git("config", "--file", configuration, `url.${pathToFileURL(depot).href}.insteadOf`, url);
    serveur = spawn(process.execPath, ["tools/paquet/interface-locale.mjs"], {
      env: {
        ...process.env,
        GIT_CONFIG_GLOBAL: configuration,
        VAULT_INTERFACE_SANS_NAVIGATEUR: "1",
      },
    });
    const [ligne] = await once(serveur.stdout, "data");
    const origine = ligne.toString().match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
    expect(origine).toBeTruthy();
    await page.goto(origine);
    await page.getByLabel("Adresse du dépôt Git").fill(url);
    await page.getByRole("button", { name: "Vérifier et fabriquer" }).click();
    await expect(page.locator("#etat")).toContainText("La fabrication a échoué");
    await expect(page.locator("#etat")).toContainText("jsbundling-rails");
    await expect(page.locator("#etat")).toContainText("Node");
  } finally {
    if (serveur) {
      serveur.kill();
      await once(serveur, "exit");
    }
    rmSync(depot, { recursive: true, force: true });
  }
});

test("Docker arrêté est expliqué dans l'interface avant toute construction", async ({ page }) => {
  const url = process.env.VAULT_TEST_DOCKER_DEPOT;
  test.skip(!url, "Fournir VAULT_TEST_DOCKER_DEPOT pour le dépôt de test.");
  const env = {
    ...process.env,
    VAULT_INTERFACE_SANS_NAVIGATEUR: "1",
    DOCKER_HOST: "tcp://127.0.0.1:1",
  };
  delete env.DOCKER_CONTEXT;
  const serveur = spawn(process.execPath, ["tools/paquet/interface-locale.mjs"], { env });
  try {
    const [ligne] = await once(serveur.stdout, "data");
    const origine = ligne.toString().match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
    expect(origine).toBeTruthy();
    await page.goto(origine);
    await page.getByLabel("Adresse du dépôt Git").fill(url);
    await page.getByRole("button", { name: "Vérifier et fabriquer" }).click();
    await expect(page.locator("#etat")).toContainText("Le moteur Docker ne répond pas");
    await expect(page.locator("#etat")).toContainText("Démarrez Docker Desktop");
    if (process.env.VAULT_TEST_RESSOURCES_DISTANTES === "1") {
      await expect(page.locator("#avertissements")).toContainText(
        "app/views/dashboard/index.html.erb",
      );
      await expect(page.locator("#avertissements")).toContainText(
        "ressources chargées depuis une autre adresse",
      );
      await expect(page.locator("#avertissements")).not.toContainText("cataas.com");
    }
  } finally {
    serveur.kill();
  }
});

test("deux fabrications simultanées conservent chacune leur propre application", async () => {
  test.skip(
    process.env.VAULT_TEST_CONCURRENCE !== "1",
    "Activer VAULT_TEST_CONCURRENCE pour les deux fabrications Docker.",
  );
  test.setTimeout(1_200_000);
  const enfants = [];
  const ouvrir = async () => {
    const env = { ...process.env, VAULT_INTERFACE_SANS_NAVIGATEUR: "1" };
    delete env.VAULT_PAQUET_SORTIE;
    const serveur = spawn(process.execPath, ["tools/paquet/interface-locale.mjs"], { env });
    enfants.push(serveur);
    const [ligne] = await once(serveur.stdout, "data");
    const origine = ligne.toString().match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
    expect(origine).toBeTruthy();
    const { jeton } = await (await fetch(`${origine}/session`)).json();
    return { origine, entetes: { "X-Vault-Session": jeton } };
  };
  try {
    const services = await Promise.all([ouvrir(), ouvrir()]);
    const sources = [
      "https://github.com/sansari/upkeep.git",
      "https://vault-test.invalid/rails-vierge.git",
    ];
    const lancements = await Promise.all(
      services.map(({ origine, entetes }, index) =>
        fetch(`${origine}/fabriquer`, {
          method: "POST",
          headers: { ...entetes, Origin: origine, "Content-Type": "application/json" },
          body: JSON.stringify({ url: sources[index] }),
        }),
      ),
    );
    expect(lancements.map((reponse) => reponse.status)).toEqual([202, 202]);
    let simultane = false;
    let suivis;
    for (;;) {
      suivis = await Promise.all(
        services.map(async ({ origine, entetes }) =>
          (await fetch(`${origine}/etat`, { headers: entetes })).json(),
        ),
      );
      if (suivis.every((suivi) => suivi.etat === "en cours")) simultane = true;
      if (suivis.every((suivi) => suivi.etat !== "en cours")) break;
      await new Promise((resoudre) => setTimeout(resoudre, 2000));
    }
    expect(simultane).toBe(true);
    expect(suivis[0].sortie).not.toBe(suivis[1].sortie);
    for (const [index, suivi] of suivis.entries()) {
      expect(suivi.etat, suivi.journal).toBe("terminé");
      const paquet = JSON.parse(await readFile(join(suivi.sortie, "paquet.json"), "utf8"));
      expect(paquet.application.id).toBe(["upkeep", "rails-vierge"][index]);
      const resultat = spawnSync(
        "docker",
        [
          "run",
          "--rm",
          "--network",
          "none",
          "-v",
          `${suivi.sortie}:/paquet:ro`,
          "node:22",
          "debugfs",
          "-R",
          "cat /config/application.rb",
          `/paquet/${paquet.image.name}`,
        ],
        { encoding: "utf8" },
      );
      expect(resultat.status, resultat.stderr).toBe(0);
      expect(resultat.stdout).toContain(["module Upkeep", "module VaultPreuveRailsVierge"][index]);
    }
  } finally {
    for (const enfant of enfants) enfant.kill();
  }
});

test("une URL suffit à fabriquer un paquet depuis l'interface", async ({ page }) => {
  const url = process.env.VAULT_TEST_DEPOT;
  test.skip(!url, "Fournir VAULT_TEST_DEPOT pour la construction réelle.");
  test.setTimeout(1_200_000);
  const fichiersServis = ["artifacts/application.json", "artifacts/reference-image/paquet.json"];
  const avant = await Promise.all(
    fichiersServis.map((fichier) => readFile(fichier).catch(() => null)),
  );
  const serveur = spawn(process.execPath, ["tools/paquet/interface-locale.mjs"], {
    env: { ...process.env, VAULT_INTERFACE_SANS_NAVIGATEUR: "1" },
  });
  try {
    const [ligne] = await once(serveur.stdout, "data");
    const origine = ligne.toString().match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
    expect(origine).toBeTruthy();
    await page.goto(origine);
    await page.getByLabel("Adresse du dépôt Git").fill(url);
    await page.getByRole("button", { name: "Vérifier et fabriquer" }).click();
    await expect(page.locator("#etat")).toHaveText(
      /Paquet et fichiers de lancement fabriqués|La fabrication a échoué/,
      {
        timeout: 1_200_000,
      },
    );
    expect(
      await page.locator("#etat").textContent(),
      await page.locator("#journal").textContent(),
    ).toContain("Paquet et fichiers de lancement fabriqués");
    const suivi = await page.evaluate(async () => {
      const { jeton } = await (await fetch("/session")).json();
      return (await fetch("/etat", { headers: { "X-Vault-Session": jeton } })).json();
    });
    const sortie = suivi.sortie;
    expect(sortie).toBeTruthy();
    await expect(page.locator("#etat")).toContainText(sortie);
    if (!process.env.VAULT_PAQUET_SORTIE) {
      expect(dirname(sortie)).toBe(resolve("artifacts/paquets"));
      const apres = await Promise.all(
        fichiersServis.map((fichier) => readFile(fichier).catch(() => null)),
      );
      expect(apres).toEqual(avant);
    }
    const paquet = JSON.parse(await readFile(join(sortie, "paquet.json"), "utf8"));
    const distribution = JSON.parse(
      await readFile(join(sortie, "distribution", "artifacts", "application.json"), "utf8"),
    );
    expect(distribution.descripteurVersion).toBe(3);
    expect(distribution.application).toEqual(paquet.application);
    expect(suivi.multibases).toBe(false);
    await expect(page.locator("#etat")).not.toContainText("multi-bases");
    expect(paquet.application.id).toBe(process.env.VAULT_TEST_ID ?? "rails-vierge");
    expect(paquet.application.version).toMatch(/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/);
    expect(paquet.application.schema).toMatch(/^\d+$/);
    if (process.env.VAULT_TEST_AVERTISSEMENT) {
      await expect(page.locator("#points-a-verifier")).toBeVisible();
      await expect(page.locator("#avertissements")).toContainText(
        process.env.VAULT_TEST_AVERTISSEMENT,
      );
    }
  } finally {
    serveur.kill();
  }
});
