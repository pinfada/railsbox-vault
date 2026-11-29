// Service de fabrication local : jamais servi par le site statique du coffre.
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { creerSuiviDeFabrication } from "./suivi-de-fabrication.mjs";
import { VERSION_DESCRIPTEUR_MULTIBASES } from "../../src/coquille/declaration-multibases.mjs";

const ici = dirname(fileURLToPath(import.meta.url));
const jeton = randomBytes(32).toString("hex");
let travail = null;
let origine;
const serveur = createServer(async (requete, reponse) => {
  const repondre = (statut, corps, type = "application/json") => {
    reponse.writeHead(statut, {
      "Content-Type": `${type}; charset=utf-8`,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy":
        "default-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
    });
    reponse.end(typeof corps === "string" ? corps : JSON.stringify(corps));
  };
  if (requete.headers.host !== new URL(origine).host)
    return repondre(421, "Hôte refusé", "text/plain");
  if (requete.method === "GET" && requete.url === "/")
    return repondre(200, await readFile(join(ici, "interface.html"), "utf8"), "text/html");
  if (requete.method === "GET" && requete.url === "/interface.js")
    return repondre(200, await readFile(join(ici, "interface.js"), "utf8"), "text/javascript");
  if (requete.method === "GET" && requete.url === "/session") return repondre(200, { jeton });
  if (
    (requete.method === "POST" && requete.headers.origin !== origine) ||
    requete.headers["x-vault-session"] !== jeton
  )
    return repondre(403, { erreur: "Session refusée." });
  if (requete.method === "GET" && requete.url === "/etat")
    return repondre(200, travail ?? { etat: "attente", journal: "" });
  if (requete.method === "POST" && requete.url === "/fabriquer") {
    if (travail?.etat === "en cours")
      return repondre(409, { erreur: "Une fabrication est déjà en cours." });
    let corps = "";
    for await (const partie of requete) {
      corps += partie;
      if (corps.length > 4096) return repondre(413, { erreur: "Adresse trop longue." });
    }
    let url;
    try {
      url = JSON.parse(corps).url;
    } catch {
      return repondre(400, { erreur: "Adresse illisible." });
    }
    if (typeof url !== "string" || !url.trim())
      return repondre(400, { erreur: "Indiquez l'adresse du dépôt." });
    const collecteur = creerSuiviDeFabrication();
    travail = collecteur.suivi;
    travail.modeBanc = process.env.VAULT_BANC_IMPORT_MULTIBASES === "1";
    travail.sortie = process.env.VAULT_PAQUET_SORTIE
      ? resolve(process.env.VAULT_PAQUET_SORTIE)
      : join(ici, "../../artifacts/paquets", `fabrication-${randomBytes(12).toString("hex")}`);
    const enfant = spawn(
      process.execPath,
      [join(ici, "importer-git.mjs"), url.trim(), "--distribution-multibases"],
      {
        cwd: join(ici, "../.."),
        env: { ...process.env, VAULT_PAQUET_SORTIE: travail.sortie },
        windowsHide: true,
      },
    );
    enfant.stdout.setEncoding("utf8");
    enfant.stderr.setEncoding("utf8");
    enfant.stdout.on("data", (texte) => collecteur.ajouter(texte, true));
    enfant.stderr.on("data", (texte) => collecteur.ajouter(texte));
    enfant.on("error", (erreur) => {
      collecteur.ajouter(erreur.message);
      collecteur.suivi.erreur = `Impossible de lancer la fabrication : ${erreur.message}`;
      collecteur.suivi.etat = "échec";
    });
    enfant.on("close", (code) => {
      collecteur.terminer();
      travail.distribution =
        code === 0 &&
        existsSync(join(travail.sortie, "distribution", "artifacts", "application.json"));
      if (travail.distribution) {
        travail.cheminDistribution = join(travail.sortie, "distribution");
        try {
          const descripteur = JSON.parse(
            readFileSync(join(travail.cheminDistribution, "artifacts", "application.json"), "utf8"),
          );
          travail.multibases = descripteur.descripteurVersion === VERSION_DESCRIPTEUR_MULTIBASES;
        } catch {
          collecteur.suivi.erreur = "Le descripteur de la distribution est illisible.";
          collecteur.suivi.etat = "échec";
          return;
        }
      }
      collecteur.suivi.etat = code === 0 ? "terminé" : "échec";
    });
    return repondre(202, travail);
  }
  return repondre(404, { erreur: "Page introuvable." });
});

serveur.listen(0, "127.0.0.1", () => {
  origine = `http://127.0.0.1:${serveur.address().port}`;
  console.log(
    `Interface de fabrication : ${origine}\nGardez cette fenêtre ouverte pendant la fabrication.`,
  );
  if (process.env.VAULT_INTERFACE_SANS_NAVIGATEUR === "1") return;
  const commande =
    process.platform === "win32" ? "rundll32" : process.platform === "darwin" ? "open" : "xdg-open";
  const arguments_ =
    process.platform === "win32" ? ["url.dll,FileProtocolHandler", origine] : [origine];
  const ouverture = spawn(commande, arguments_, {
    detached: true,
    stdio: "ignore",
    windowsHide: true,
  });
  ouverture.on("error", () => console.error(`Ouvrez ${origine} dans votre navigateur.`));
  ouverture.unref();
});
