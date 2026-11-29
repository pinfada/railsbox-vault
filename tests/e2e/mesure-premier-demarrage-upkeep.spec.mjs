// Mesure de la coquille réelle, sur le profil persistant fourni par contexte-persistant.
import { readFileSync, writeFileSync } from "node:fs";
import { cpus, totalmem } from "node:os";
import { expect, test } from "./contexte-persistant.mjs";

test("mesure le premier démarrage Upkeep dans la coquille réelle", async ({ context }) => {
  test.setTimeout(1_200_000);
  const origine = process.env.VAULT_MESURE_ORIGINE ?? "http://127.0.0.1:4191";
  const reponseDescripteur = await fetch(`${origine}/artifacts/application.json`);
  expect(reponseDescripteur.ok).toBe(true);
  const descripteur = await reponseDescripteur.json();
  expect(descripteur.application.id).toBe("upkeep");
  const page = await context.newPage();
  const debitMbps = Number(process.env.VAULT_MESURE_DEBIT_MBPS ?? 0);
  if (!Number.isFinite(debitMbps) || debitMbps < 0) throw new Error("Débit de mesure invalide.");
  if (debitMbps > 0) {
    const cdp = await context.newCDPSession(page);
    await cdp.send("Network.enable");
    await cdp.send("Network.emulateNetworkConditions", {
      offline: false,
      latency: 40,
      downloadThroughput: (debitMbps * 1_000_000) / 8,
      uploadThroughput: (debitMbps * 1_000_000) / 8,
    });
  }
  const jalons = process.env.VAULT_MESURE_JALONS === "1";
  const parcours = process.env.VAULT_MESURE_PARCOURS === "1";
  const cheminGuest = process.env.VAULT_MESURE_GUEST_JSON;
  if (cheminGuest && !jalons) throw new Error("La mesure du guest exige VAULT_MESURE_JALONS=1.");
  let preparationDuCoffreMs = null;
  let descriptionGuest = null;
  const instrumentations = new Set();
  if (cheminGuest) {
    const image = JSON.parse(readFileSync(cheminGuest, "utf8"));
    descriptionGuest = { sha256: image.sha256, racine: image.racine, octets: image.octets };
    const nom = process.env.VAULT_MESURE_GUEST_NOM;
    if (!nom || !/^[a-z0-9-]+\.ext4\.gz$/.test(nom))
      throw new Error("Nom d'image instrumentée invalide.");
    await context.route("**/artifacts/application.json", (route) =>
      route.fulfill({
        json: {
          ...descripteur,
          rootfs: {
            ...descripteur.rootfs,
            nom,
            sha256: image.sha256,
            racine: image.racine,
            octets: image.octets,
            transfertOctets: image.transfertOctets,
          },
        },
      }),
    );
  }
  if (parcours) {
    await page.addInitScript(() => {
      globalThis.phasesMesure = [];
      document.addEventListener("DOMContentLoaded", () => {
        const etat = document.querySelector("#parcours-attente");
        const observer = new MutationObserver(() => {
          const texte = etat?.textContent ?? "";
          const phase = texte.includes("préparation de l'application")
            ? "préparation"
            : texte.includes("démarrage de l'application")
              ? "démarrage"
              : null;
          if (phase && globalThis.phasesMesure.at(-1)?.phase !== phase) {
            globalThis.phasesMesure.push({ phase, ms: performance.now() });
          }
        });
        if (etat) observer.observe(etat, { childList: true, characterData: true, subtree: true });
      });
    });
  }
  if (jalons) {
    await page.addInitScript(() => {
      globalThis.jalonsMesure = [];
      const canal = new BroadcastChannel("vault-mesure-demarrage");
      canal.onmessage = ({ data }) => globalThis.jalonsMesure.push(data);
    });
    await context.route("**/src/coquille/application-de-reference.mjs", async (route) => {
      const reponse = await route.fetch();
      let source = await reponse.text();
      const marques = [
        ["const installation = await installerOuTraduireLeRefus", "installation-debut"],
        ["if (installation.demarree === false) return installation;", "installation-fin"],
        ["const backend = await ouvrirLeVolumeNeuf", "ouverture-debut"],
        ["const verse = await verserLaGraine(backend, descripteur, verser);", "versement-debut"],
        ["// Un versement qui ne rend qu'un COMPTE", "versement-fin"],
      ];
      for (const [aiguille, nom] of marques) {
        if (source.split(aiguille).length !== 2) throw new Error(`Jalon absent ou ambigu : ${nom}`);
        source = source.replace(
          aiguille,
          `new BroadcastChannel("vault-mesure-demarrage").postMessage({nom:${JSON.stringify(nom)},ms:performance.now()});\n  ${aiguille}`,
        );
      }
      instrumentations.add("installation");
      await route.fulfill({ response: reponse, body: source });
    });
    await context.route("**/src/vm/boot-de-reference.mjs", async (route) => {
      const reponse = await route.fetch();
      const source = await reponse.text();
      const aiguille = "onJournal: (ligne) => {";
      if (source.split(aiguille).length !== 2) throw new Error("Jalon du journal absent ou ambigu");
      const instrumentation = `${aiguille}
        if (/^(?:Puma starting|\\* +PID:|\\* Listening on|Use Ctrl-C|\\[postgresql\\] pret|\\[vault\\] secret_key_base tire)/.test(ligne)) {
          new BroadcastChannel("vault-mesure-demarrage").postMessage({nom:"journal", ligne, ms:performance.now()});
        }`;
      instrumentations.add("journal");
      let instrumente = source.replace(aiguille, instrumentation);
      if (cheminGuest) {
        const serie = "onSerial: (fragment) => {";
        if (instrumente.split(serie).length !== 2) throw new Error("Jalon série absent ou ambigu");
        instrumente = instrumente.replace(
          serie,
          `${serie}
          globalThis.seriePourMesure = (globalThis.seriePourMesure ?? "") + fragment;
          const lignes = globalThis.seriePourMesure.split("\\n");
          globalThis.seriePourMesure = lignes.pop();
          for (const ligne of lignes) {
            const match = ligne.match(/\\[mesure\\] (secret-debut|secret-fin|postgresql-debut|postgresql-fin|schema-debut|schema-fin)/);
            if (match) new BroadcastChannel("vault-mesure-demarrage").postMessage({nom: match[1], ms: performance.now()});
          }`,
        );
        instrumentations.add("serie");
      }
      await route.fulfill({ response: reponse, body: instrumente });
    });
  }
  await page.goto(`${origine}/index.html${parcours ? "" : "?vue=complete"}`, { waitUntil: "load" });
  await expect(page.locator("html")).toHaveAttribute("data-coquille", "prete", { timeout: 60000 });
  let calibration = null;
  if (debitMbps > 0) {
    calibration = await page.evaluate(async (url) => {
      const debut = performance.now();
      const reponse = await fetch(url, { cache: "no-store" });
      if (!reponse.ok) throw new Error(`Calibration impossible : HTTP ${reponse.status}`);
      const octets = (await reponse.arrayBuffer()).byteLength;
      return { octets, dureeMs: performance.now() - debut };
    }, `/artifacts/reference-image/${descripteur.graine.nom}`);
    const debitObserve = (calibration.octets * 8) / (calibration.dureeMs * 1000);
    calibration.debitMbps = debitObserve;
    expect(debitObserve, "la limitation doit être effective sur le navigateur").toBeLessThan(
      debitMbps * 1.5,
    );
  }
  if (parcours) {
    const debutPreparation = performance.now();
    const bouton = (nom) => page.getByRole("button", { name: nom, exact: true });
    await bouton("Commencer").click();
    await page
      .getByLabel("Votre phrase", { exact: true })
      .fill("une phrase de mesure temporaire assez longue pour le coffre");
    await bouton("Créer mon coffre").click();
    await expect(
      page.getByRole("heading", { name: "Recevoir votre code de récupération", exact: true }),
    ).toBeVisible({ timeout: 120000 });
    await bouton("Afficher mon code de récupération").click();
    const motif = /^[0-9A-HJKMNP-TV-Z]{4}(-[0-9A-HJKMNP-TV-Z]{4}){6}$/;
    const code = (await page.getByText(motif).textContent()).trim();
    await bouton("J'ai recopié mon code").click();
    await expect(
      page.getByRole("heading", { name: "Vérifier votre code de récupération", exact: true }),
    ).toBeVisible();
    await Promise.all([page.waitForEvent("load"), bouton("Verrouiller mon coffre").click()]);
    const champ = page.getByLabel("Code de récupération", { exact: true });
    await expect(champ).toBeVisible({ timeout: 120000 });
    await champ.fill(code);
    await champ.press("Enter");
    await expect(
      page.getByRole("heading", { name: "Travailler dans l'application", exact: true }),
    ).toBeVisible({ timeout: 120000 });
    preparationDuCoffreMs = performance.now() - debutPreparation;
  } else {
    await page.fill(
      "#saisie-phrase",
      "une phrase de mesure temporaire assez longue pour le coffre",
    );
    await page.click("#ouvrir-par-phrase");
    await expect
      .poll(async () => JSON.parse(await page.locator("#coquille-rapport").textContent()).etat, {
        timeout: 120000,
      })
      .toBe("ouvert");
  }
  const debut = performance.now();
  await page.click("#demarrer-application");
  await expect(page.locator("#cycle-etat")).toHaveText(
    /^cycle:(application-demarree|demarrage-refuse)/,
    { timeout: 900000 },
  );
  const dureeMs = performance.now() - debut;
  const application = JSON.parse(await page.locator("#coquille-rapport").textContent()).application;
  expect(application.demarree, JSON.stringify(application)).toBe(true);
  if (process.env.VAULT_VERIFIER_INTERFACE === "1") {
    const cadre = page.frameLocator("#document-applicatif");
    const applicationServie = cadre.locator("#application-servie-emplacement iframe");
    await expect(applicationServie).toBeVisible({ timeout: 120000 });
    const upkeep = cadre.frameLocator("#application-servie-emplacement iframe");
    await expect(upkeep.getByRole("link", { name: "Areas", exact: true })).toBeVisible({
      timeout: 120000,
    });
    await upkeep.locator("body").evaluate(() => {
      window.temoinSessionVault = "session-active";
    });
    await expect(cadre.getByLabel("D\u00e9tails du relais applicatif")).toBeVisible();
    const position = await cadre.locator("#details-du-courtier").evaluate((element) => ({
      details: element.getBoundingClientRect().top,
      application: document.querySelector("#application-servie-emplacement").getBoundingClientRect()
        .bottom,
    }));
    expect(position.details).toBeLessThan(position.application);
    await expect(page.locator("#gestes-du-panneau #sauvegarder-le-coffre")).toBeHidden();
    await expect(page.locator("#menu-du-coffre .action-du-coffre")).toBeVisible();
    await expect(page.locator("#gestes-de-la-barre #parcours-continuer")).toHaveCount(0);
    await page.locator("#cadre-applicatif").evaluate((element) => {
      window.cadreAvantOuverture = element;
    });
    await page.locator("#menu-du-coffre > summary").click();
    await expect(page.locator("#gestes-du-panneau #sauvegarder-le-coffre")).toBeVisible();
    await expect(page.locator("#gestes-du-panneau #parcours-continuer")).toBeVisible();
    await page.locator("#menu-du-coffre > summary").click();
    expect(
      await page
        .locator("#cadre-applicatif")
        .evaluate((element) => element === window.cadreAvantOuverture),
    ).toBe(true);
    expect(await upkeep.locator("body").evaluate(() => window.temoinSessionVault)).toBe(
      "session-active",
    );
    await upkeep.getByRole("link", { name: "Areas", exact: true }).click();
    await expect(upkeep.getByRole("heading", { name: "Areas", exact: true })).toBeVisible({
      timeout: 30000,
    });
    console.log(
      "Contenu de la page Areas :",
      (await upkeep.locator("body").innerText()).slice(0, 1000),
    );
    console.log(
      "Cadre applicatif :",
      JSON.stringify(
        await applicationServie.evaluate((element) => ({
          largeur: element.getBoundingClientRect().width,
          hauteur: element.getBoundingClientRect().height,
          affichage: getComputedStyle(element).display,
          visibilite: getComputedStyle(element).visibility,
          opacite: getComputedStyle(element).opacity,
        })),
      ),
    );
    await page.waitForTimeout(3000);
    await page.screenshot({ path: "artifacts/interface-upkeep-areas.png" });
    await upkeep.locator("body").screenshot({ path: "artifacts/interface-upkeep-interieur.png" });
    const cuisine = upkeep.getByRole("link", { name: /Kitchen/ });
    if (await cuisine.count()) {
      await cuisine.click();
      await expect(upkeep.getByRole("heading", { name: /Kitchen/ })).toBeVisible();
    }
    await upkeep.getByRole("link", { name: "Supplies", exact: true }).click();
    await expect(upkeep.getByRole("heading", { name: "Supplies", exact: true })).toBeVisible({
      timeout: 30000,
    });
    await page.waitForTimeout(3000);
    await page.screenshot({ path: "artifacts/interface-upkeep-apres.png" });
    await cadre.getByLabel("D\u00e9tails du relais applicatif").click();
    await expect(cadre.locator("#document-applicatif-demander")).toBeVisible();
  }
  const resultat = {
    date: new Date().toISOString(),
    application: descripteur.application,
    environnement: {
      navigateur: await page.evaluate(() => navigator.userAgent),
      plateforme: `${process.platform} ${process.arch}`,
      cpu: cpus()[0]?.model,
      memoireOctets: totalmem(),
      profilPersistant: true,
    },
    dureeMs,
    preparationDuCoffreMs,
    reseau: debitMbps > 0 ? { debitConfigureMbps: debitMbps, latenceMs: 40, calibration } : null,
    rootfsInstrumente: descriptionGuest,
    boot: application,
    jalons: jalons ? await page.evaluate(() => globalThis.jalonsMesure) : null,
    phases: parcours ? await page.evaluate(() => globalThis.phasesMesure) : null,
  };
  if (jalons)
    expect([...instrumentations].sort()).toEqual(
      cheminGuest ? ["installation", "journal", "serie"] : ["installation", "journal"],
    );
  if (cheminGuest) {
    const noms = resultat.jalons.map((item) => item.nom);
    for (const nom of [
      "secret-debut",
      "secret-fin",
      "postgresql-debut",
      "postgresql-fin",
      "schema-debut",
      "schema-fin",
    ])
      expect(noms).toContain(nom);
  }
  const canal = process.env.VAULT_MESURE_CHANNEL === "chrome" ? "-chrome" : "";
  const existante = process.env.VAULT_MESURE_ORIGINE ? "-origine-existante" : "";
  const cheminParcours = parcours ? "-parcours" : "";
  const interfaceUx = process.env.VAULT_VERIFIER_INTERFACE === "1" ? "-interface" : "";
  const guest = cheminGuest ? "-guest" : "";
  const reseau = debitMbps > 0 ? `-reseau-${debitMbps}mbps` : "";
  writeFileSync(
    `reports/perf/premier-demarrage-upkeep-coquille${existante}${canal}${cheminParcours}${jalons ? "-jalons" : ""}${interfaceUx}${guest}${reseau}.json`,
    `${JSON.stringify(resultat, null, 2)}\n`,
  );
  console.log(`Premier démarrage de la coquille : ${(dureeMs / 1000).toFixed(1)} s`);
});
