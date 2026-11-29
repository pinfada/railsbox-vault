// Mesure exploratoire dans v86 sous Node. Les images et la graine sont copiées : aucun coffre réel.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  copyFileSync,
  createReadStream,
  createWriteStream,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { pipeline } from "node:stream/promises";
import { createGzip } from "node:zlib";
import { tranchesEtRacineSync } from "../../src/vm/magasin-d-artefacts.mjs";
import { demarrerVm, pause, RACINE_DEPOT } from "./boot-reference.mjs";

const source = join(RACINE_DEPOT, "artifacts", "reference-image");
const manifeste = JSON.parse(
  readFileSync(join(RACINE_DEPOT, "tools", "build-reference-image", "manifest.json"), "utf8"),
);
const parent = resolve(tmpdir());
const dossier = mkdtempSync(join(parent, "vault-mesure-guest-"));
if (dirname(resolve(dossier)) !== parent || !basename(dossier).startsWith("vault-mesure-guest-")) {
  throw new Error("Dossier temporaire inattendu.");
}

function docker(...args) {
  const resultat = spawnSync(
    "docker",
    ["run", "--rm", "--network", "none", "-v", `${dossier}:/mesure`, "node:22", ...args],
    {
      encoding: "utf8",
      timeout: 120000,
    },
  );
  if (resultat.error || resultat.status !== 0) {
    throw new Error(`Instrumentation impossible : ${resultat.stderr || resultat.error?.message}`);
  }
}

function ajouterAutour(texte, aiguille, avant, apres = "") {
  if (texte.split(aiguille).length !== 2) throw new Error(`Jalon absent ou ambigu : ${aiguille}`);
  return texte.replace(aiguille, `${avant}${aiguille}${apres}`);
}

let vm;
try {
  for (const role of ["rootfs", "graine"]) {
    copyFileSync(join(source, manifeste.boot[role]), join(dossier, manifeste.boot[role]));
  }
  for (const role of ["paquet", "kernel", "initrd", "bios", "vgaBios"]) {
    linkSync(join(source, manifeste.boot[role]), join(dossier, manifeste.boot[role]));
  }
  const image = `/mesure/${manifeste.boot.rootfs}`;
  docker("debugfs", "-R", "dump /opt/vault/guest-init.sh /mesure/init-original.sh", image);
  let init = readFileSync(join(dossier, "init-original.sh"), "utf8");
  init = ajouterAutour(
    init,
    'SECRET_KEY_BASE="$(sh /opt/vault/secret-du-coffre.sh /app/var 2>> /var/log/puma.log)"',
    'echo "[mesure] secret-debut"\n',
  );
  init = ajouterAutour(init, "export SECRET_KEY_BASE", "", '\necho "[mesure] secret-fin"');
  init = ajouterAutour(init, "postgresql_refuse=non", "", '\necho "[mesure] postgresql-debut"');
  init = ajouterAutour(
    init,
    'if [ "$postgresql_refuse" = oui ]; then',
    'echo "[mesure] postgresql-fin"\n',
  );
  init = ajouterAutour(
    init,
    "elif sh /opt/vault/schema-du-volume.sh; then",
    "",
    '\n  echo "[mesure] schema-fin"',
  );
  init = init.replace(
    "elif sh /opt/vault/schema-du-volume.sh; then",
    'elif { echo "[mesure] schema-debut"; sh /opt/vault/schema-du-volume.sh; }; then',
  );
  writeFileSync(join(dossier, "init-instrumente.sh"), init);
  writeFileSync(
    join(dossier, "commandes-debugfs"),
    [
      "rm /opt/vault/guest-init.sh",
      "write /mesure/init-instrumente.sh /opt/vault/guest-init.sh",
      "set_inode_field /opt/vault/guest-init.sh mode 0100755",
      "",
    ].join("\n"),
  );
  docker("debugfs", "-w", "-f", "/mesure/commandes-debugfs", image);
  const rootfs = readFileSync(join(dossier, manifeste.boot.rootfs));
  const artefact = manifeste.artifacts.find((item) => item.name === manifeste.boot.rootfs);
  artefact.sha256 = createHash("sha256").update(rootfs).digest("hex");
  const destinationNavigateur = process.env.VAULT_MESURE_GUEST_SORTIE;
  if (destinationNavigateur) {
    const destination = resolve(destinationNavigateur);
    const archive = join(destination, "rootfs-instrumente.ext4.gz");
    await pipeline(
      createReadStream(join(dossier, manifeste.boot.rootfs)),
      createGzip(),
      createWriteStream(archive, { flags: "wx" }),
    );
    const racine = tranchesEtRacineSync(rootfs, (octets) =>
      createHash("sha256").update(octets).digest("hex"),
    ).racine;
    const description = {
      sha256: artefact.sha256,
      racine,
      octets: rootfs.byteLength,
      transfertOctets: statSync(archive).size,
      archive,
    };
    writeFileSync(
      join(destination, "rootfs-instrumente.json"),
      `${JSON.stringify(description, null, 2)}\n`,
      { flag: "wx" },
    );
    console.log(`Image instrumentée préparée : ${archive}`);
  } else {
    const jalons = {};
    let ligne = "";
    const debut = performance.now();
    vm = await demarrerVm({
      manifeste,
      dossierArtefacts: dossier,
      surSerie: (texte) => {
        ligne += texte;
        if (!ligne.endsWith("\n")) return;
        const match = ligne.match(
          /\[mesure\] (secret-debut|secret-fin|postgresql-debut|postgresql-fin|schema-debut|schema-fin)/,
        );
        if (match) {
          jalons[match[1]] = performance.now() - debut;
          console.log(`${match[1]} : ${(jalons[match[1]] / 1000).toFixed(3)} s`);
        }
        ligne = "";
      },
    });
    const limite = performance.now() + 300000;
    while (!jalons["schema-fin"] && performance.now() < limite) await pause(200);
    for (const nom of ["secret", "postgresql", "schema"]) {
      if (!(nom + "-debut" in jalons) || !(nom + "-fin" in jalons))
        throw new Error(`Mesure incomplète : ${nom}`);
    }
    const resultat = {
      date: new Date().toISOString(),
      application: manifeste.application,
      environnement:
        "v86 sous Node, copie instrumentée du rootfs et copie non chiffrée de la graine, sans navigateur ni OPFS",
      jalonsMs: jalons,
      dureesMs: Object.fromEntries(
        ["secret", "postgresql", "schema"].map((nom) => [
          nom,
          jalons[`${nom}-fin`] - jalons[`${nom}-debut`],
        ]),
      ),
    };
    const sortie = resolve(process.argv[2] ?? "reports/perf/phases-guest-upkeep-node.json");
    mkdirSync(dirname(sortie), { recursive: true });
    writeFileSync(sortie, `${JSON.stringify(resultat, null, 2)}\n`);
    console.log(`Mesure enregistrée : ${sortie}`);
  }
} finally {
  await vm?.arreter();
  rmSync(dossier, { recursive: true, force: true });
}
