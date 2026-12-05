// Préparation d'une source Git pour le fabricant existant. Aucun shell n'est invoqué.
import { spawnSync } from "node:child_process";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { estUneVersion } from "../../src/coquille/dephasage.mjs";
import { fichiersRetenus } from "./exclusions-de-la-source.mjs";

/** Adresse HTTPS ou SSH ; les mots de passe intégrés et options Git sont refusés. */
export function adresseDuDepot(texte) {
  if (
    typeof texte !== "string" ||
    /\s/u.test(texte) ||
    [...texte].some((caractere) => caractere.charCodeAt(0) < 32)
  ) {
    throw new Error("Adresse du dépôt invalide : indiquez une adresse Git HTTPS ou SSH.");
  }
  const scp = texte.match(/^([a-zA-Z0-9_][a-zA-Z0-9._-]*)@([a-zA-Z0-9][a-zA-Z0-9.-]*):([^:]+)$/u);
  let url;
  if (scp) {
    url = { protocol: "ssh:", href: texte, pathname: `/${scp[3]}`, username: scp[1] };
  } else {
    try {
      url = new URL(texte);
    } catch {
      throw new Error("Adresse du dépôt invalide : indiquez une adresse Git HTTPS ou SSH.");
    }
  }
  if (
    !["https:", "ssh:"].includes(url.protocol) ||
    (url.protocol === "https:" && url.username) ||
    url.password ||
    url.search ||
    url.hash
  ) {
    throw new Error("Utilisez une adresse HTTPS ou SSH sans mot de passe, paramètre ni fragment.");
  }
  const dernierSegment = url.pathname.split("/").filter(Boolean).at(-1) ?? "";
  let nom;
  try {
    nom = (scp ? dernierSegment : decodeURIComponent(dernierSegment)).replace(/\.git$/i, "");
  } catch {
    throw new Error("Adresse du dépôt invalide : son nom contient un encodage incorrect.");
  }
  const id = nom
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  if (id.length < 2 || id.length > 64) {
    throw new Error("Le nom du dépôt ne permet pas de créer un identifiant de 2 à 64 caractères.");
  }
  return { url: url.href, id };
}

function git(args, cwd) {
  const resultat = spawnSync("git", ["-c", "core.hooksPath=/dev/null", ...args], {
    cwd,
    encoding: "utf8",
    env: {
      ...process.env,
      GIT_TERMINAL_PROMPT: "0",
      GCM_INTERACTIVE: "Never",
      GIT_CONFIG_NOSYSTEM: "1",
      // SSH ne doit pas attendre une confirmation ou une phrase secrète dans une fenêtre cachée.
      // Une commande GIT_SSH_COMMAND explicitement fournie reste prioritaire.
      GIT_SSH_COMMAND: process.env.GIT_SSH_COMMAND ?? "ssh -oBatchMode=yes -oConnectTimeout=20",
    },
    maxBuffer: 1024 * 1024,
  });
  if (resultat.error?.code === "ENOENT") {
    throw new Error("Git est introuvable. Installez Git, puis relancez la fabrication.", {
      cause: resultat.error,
    });
  }
  if (resultat.error || resultat.status !== 0) {
    throw new Error(
      `Git n'a pas pu accéder au dépôt : ${(resultat.stderr || resultat.error?.message || "erreur inconnue").trim()}`,
    );
  }
  return resultat.stdout.trim();
}

/** Adapte le dernier tag au contrat du paquet ; sans tag, conserve le commit. */
export function versionDuDepot(tag, commit) {
  if (!/^[0-9a-f]{40,64}$/i.test(commit)) throw new Error("Commit Git illisible.");
  const version = tag?.replace(/^v(?=\d)/i, "");
  if (
    version &&
    version.length <= 80 &&
    /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(version) &&
    estUneVersion(version)
  ) {
    return version;
  }
  const suffixe = tag
    ?.toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
  const candidate = suffixe
    ? `0.0.0-tag.${suffixe}.${commit.slice(0, 12)}`
    : `0.0.0-git.${commit.slice(0, 12)}`;
  if (estUneVersion(candidate)) return candidate;
  return suffixe
    ? `0.0.0-tag.t${suffixe}.g${commit.slice(0, 12)}`
    : `0.0.0-git.g${commit.slice(0, 12)}`;
}

/** Le dossier temporaire appartient à l'appelant et doit être libéré après fabrication. */
export function clonerLeDepot(adresse) {
  const { url, id } = adresseDuDepot(adresse);
  const temporaire = mkdtempSync(join(tmpdir(), "vault-source-git-"));
  const source = join(temporaire, "source");
  const nettoyer = () => {
    const cible = realpathSync(temporaire);
    const parent = realpathSync(tmpdir());
    const normaliser = (chemin) => (process.platform === "win32" ? chemin.toLowerCase() : chemin);
    if (
      normaliser(dirname(cible)) !== normaliser(parent) ||
      !basename(cible).startsWith("vault-source-git-")
    ) {
      throw new Error("Le dossier temporaire a changé d'emplacement : nettoyage refusé.");
    }
    rmSync(cible, { recursive: true, force: true });
  };
  try {
    try {
      git(["clone", "--no-recurse-submodules", "--", url, source]);
    } catch (erreur) {
      if (url.startsWith("ssh:") || /^[^@]+@[^:]+:/.test(url)) {
        throw new Error(
          `${erreur.message}\nPour une adresse SSH, vérifiez l'accès au serveur, sa clé d'hôte et la présence d'une clé d'accès déjà déverrouillée dans votre agent SSH. La fabrication ne peut pas répondre aux demandes interactives.`,
          { cause: erreur },
        );
      }
      throw erreur;
    }
    const index = git(["ls-files", "--stage", "-z"], source).split("\0").filter(Boolean);
    if (index.some((ligne) => ligne.startsWith("160000 "))) {
      throw new Error(
        "Le dépôt contient des sous-modules Git, qui ne sont pas encore pris en charge par la fabrication.",
      );
    }
    // Sous Windows, Git peut extraire un lien comme un simple fichier texte (core.symlinks=false).
    // Le mode enregistré dans l'index reste 120000 : il permet de refuser ce qui serait masqué.
    const liens = index
      .filter((ligne) => ligne.startsWith("120000 "))
      .map((ligne) => ligne.slice(ligne.indexOf("\t") + 1));
    const liensRetenus = fichiersRetenus(liens);
    if (liensRetenus.length > 0) {
      throw new Error(
        `Le dépôt contient des liens symboliques dans les fichiers à empaqueter : ${liensRetenus.map((lien) => JSON.stringify(lien)).join(", ")}. Remplacez-les par des fichiers ou dossiers ordinaires.`,
      );
    }
    const commit = git(["rev-parse", "HEAD"], source);
    const tags = git(["tag", "--sort=-creatordate"], source);
    const tag = tags.split(/\r?\n/).find(Boolean) ?? null;
    const commitDuTag =
      tag === null ? null : git(["rev-parse", `refs/tags/${tag}^{commit}`], source);
    return {
      source,
      id,
      version: versionDuDepot(tag, commit),
      tag,
      tagSurCommit: commitDuTag === commit,
      commit,
      nettoyer,
    };
  } catch (erreur) {
    nettoyer();
    throw erreur;
  }
}
