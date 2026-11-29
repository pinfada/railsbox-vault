// Prépare uniquement des copies temporaires pour le banc navigateur expérimental.
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { RACINE_DEPOT } from "./boot-reference.mjs";
import { composerLeDisqueSysteme } from "./composer-hda.mjs";
import { mesurerEnFlux } from "../paquet/compression.mjs";

function docker(args) {
  const resultat = spawnSync("docker", args, { encoding: "utf8", timeout: 120000 });
  if (resultat.error || resultat.status !== 0)
    throw new Error(`Docker : ${resultat.error?.message ?? resultat.stderr}`);
  return resultat.stdout.trim();
}

export async function preparerImagesNavigateur(
  dossier,
  image,
  { paquetConstruit = null, runtimeConstruit = null } = {},
) {
  if (paquetConstruit === null && !/^railsbox-vault-experience:[a-z0-9][a-z0-9_.-]*$/.test(image))
    throw new Error("Image expérimentale requise.");
  const manifeste = JSON.parse(
    readFileSync(join(RACINE_DEPOT, "tools/build-reference-image/manifest.json"), "utf8"),
  );
  const source = join(RACINE_DEPOT, "artifacts/reference-image");
  if (paquetConstruit !== null) {
    for (const [partie, destination] of [
      [paquetConstruit.contrat.image, "paquet.ext4"],
      [paquetConstruit.contrat.graine, "graine.ext4"],
    ]) {
      if (basename(partie.name) !== partie.name || partie.name.includes("\\"))
        throw new Error("Nom de disque invalide.");
      const chemin = join(paquetConstruit.dossier, partie.name);
      const observe = await mesurerEnFlux(chemin);
      if (observe.byteSize !== partie.byteSize || observe.sha256 !== partie.sha256)
        throw new Error("Disque fabriqué incohérent avec son contrat.");
      copyFileSync(chemin, join(dossier, destination));
    }
  } else {
    const conteneur = docker(["create", "--platform", "linux/386", image]);
    try {
      const extraction = spawn("docker", ["export", conteneur], {
        stdio: ["ignore", "pipe", "inherit"],
      });
      const fabrication = spawn(
        "docker",
        [
          "run",
          "--rm",
          "-i",
          "-v",
          `${dossier}:/sortie`,
          "-e",
          "BLOC=4096",
          "--entrypoint",
          "/usr/local/bin/fabriquer-paquet",
          "railsbox-vault-diskbuilder:local",
          "512",
        ],
        { stdio: ["pipe", "inherit", "inherit"] },
      );
      extraction.stdout.pipe(fabrication.stdin);
      const codes = await Promise.all(
        [extraction, fabrication].map(
          (processus) =>
            new Promise((resolve, reject) => {
              processus.once("error", reject);
              processus.once("close", resolve);
            }),
        ),
      );
      if (codes.some((code) => code !== 0)) throw new Error(`Disques : ${codes.join(", ")}`);
    } finally {
      docker(["rm", "-f", conteneur]);
    }
  }
  if (runtimeConstruit !== null) {
    const chemin = join(runtimeConstruit.dossier, "reference-rootfs.ext4");
    const observe = await mesurerEnFlux(chemin);
    if (
      observe.byteSize !== runtimeConstruit.contrat.rootfs.octets ||
      observe.sha256 !== runtimeConstruit.contrat.rootfs.sha256
    )
      throw new Error("Runtime construit incohérent avec son contrat.");
    manifeste.boot.rootfs = "reference-rootfs-construit.ext4";
    copyFileSync(chemin, join(dossier, manifeste.boot.rootfs));
    manifeste.artifacts.push({
      name: manifeste.boot.rootfs,
      byteSize: observe.byteSize,
      sha256: observe.sha256,
    });
  } else {
    copyFileSync(join(source, manifeste.boot.rootfs), join(dossier, manifeste.boot.rootfs));
    const debugfs = (...args) =>
      docker([
        "run",
        "--rm",
        "--network",
        "none",
        "-v",
        `${dossier}:/mesure`,
        "node:22",
        "debugfs",
        ...args,
      ]);
    const rootfs = `/mesure/${manifeste.boot.rootfs}`;
    debugfs("-R", "dump /opt/vault/env.sh /mesure/env-original.sh", rootfs);
    const env =
      readFileSync(join(dossier, "env-original.sh"), "utf8") +
      '\nif [ -f /run/vault-bases-experimentales.env ]; then\n  . /run/vault-bases-experimentales.env\n  export RUBYOPT="$RUBYOPT -r/opt/vault/connexions-postgresql.rb"\nfi\n';
    writeFileSync(join(dossier, "env-experience.sh"), env);
    const fichiers = [
      "guest-init.sh",
      "connexions-postgresql.rb",
      "constater-bases-postgresql.rb",
      "preparer-bases-experimentales.rb",
      "parametres-applicatifs.py",
      "recevoir-parametres.py",
      "lancer-avec-parametres.py",
      "ancre-migrations.py",
      "recevoir-ancre-migrations.py",
      "inventorier-bases-postgresql.rb",
      "planifier-migrations-multiples.rb",
    ];
    for (const nom of fichiers)
      copyFileSync(
        join(RACINE_DEPOT, "tools/build-reference-image/guest", nom),
        join(dossier, nom),
      );
    const commandes = [
      "rm /opt/vault/guest-init.sh",
      "rm /opt/vault/env.sh",
      "write /mesure/env-experience.sh /opt/vault/env.sh",
    ];
    for (const nom of fichiers) commandes.push(`write /mesure/${nom} /opt/vault/${nom}`);
    commandes.push("set_inode_field /opt/vault/guest-init.sh mode 0100755");
    writeFileSync(join(dossier, "debugfs.txt"), `${commandes.join("\n")}\n`);
    debugfs("-w", "-f", "/mesure/debugfs.txt", rootfs);
    manifeste.artifacts.find((element) => element.name === manifeste.boot.rootfs).sha256 =
      createHash("sha256")
        .update(readFileSync(join(dossier, manifeste.boot.rootfs)))
        .digest("hex");
  }
  const hash = (chemin) => createHash("sha256").update(readFileSync(chemin)).digest("hex");
  manifeste.boot.paquet = "paquet.ext4";
  manifeste.artifacts.push({
    name: "paquet.ext4",
    byteSize: statSync(join(dossier, "paquet.ext4")).size,
    sha256: hash(join(dossier, "paquet.ext4")),
  });
  const disque = await composerLeDisqueSysteme({ manifeste, dossierArtefacts: dossier });
  return { disque: disque.chemin, graine: join(dossier, "graine.ext4"), manifeste, source };
}
