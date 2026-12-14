// Ce que la FABRICATION et l'ÉPREUVE sous Node de l'instantané distribué partagent (#349, ADR 0058) :
// lire une distribution locale — descripteur, artefacts, émulateur — EXACTEMENT comme la coquille
// la lit, avec les mêmes modules de `src/`. Le disque système est composé par
// `acquerirLeDisqueSysteme`, la graine décompressée et vérifiée par `acquerirUnMorceau` : si la
// fabrication composait autrement que le navigateur, la mémoire capturée décrirait un autre disque.

import { createHash } from "node:crypto";
import { createReadStream, readFileSync } from "node:fs";
import { cpus, freemem, loadavg } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { pathToFileURL } from "node:url";

import { formeDuDescripteur } from "../../src/coquille/descripteur-applicatif.mjs";
import { acquerirLeDisqueSysteme } from "../../src/vm/acquisition-du-disque-systeme.mjs";
import { acquerirUnMorceau } from "../../src/vm/instantane-distribue/reprise-distribuee.mjs";
import { cheminDeLArtefact, lireManifesteV86, REPOSITORY_ROOT } from "../v86-paths.mjs";

export const RACINE = REPOSITORY_ROOT;

/** Un `fetch` sur un dossier local : l'URL est un nom de fichier sous `dossier`. */
export function recupererDans(dossier) {
  return async (url) => {
    const nom = String(url).split("/").pop();
    try {
      const flux = Readable.toWeb(createReadStream(join(dossier, nom)));
      return new Response(flux);
    } catch {
      return new Response("absent", { status: 404 });
    }
  };
}

const sha256 = (octets) => createHash("sha256").update(octets).digest("hex");

/** Lit un petit artefact du boot, confronté à son épingle. */
function lireEpingle(chemin, pin, nom) {
  const octets = new Uint8Array(readFileSync(chemin));
  if (octets.byteLength !== pin.octets || sha256(octets) !== pin.sha256) {
    throw new Error(`${nom} : ne correspond pas à son épingle`);
  }
  return octets;
}

/** L'émulateur : les octets mêmes que le navigateur exécute, confrontés au manifeste v86. */
async function lireLEmulateur() {
  const manifesteV86 = lireManifesteV86();
  const artefact = (nom) => manifesteV86.artifacts.find((a) => a.name === nom);
  const lib = artefact("libv86.mjs");
  const wasm = artefact("v86.wasm");
  const wasmOctets = lireEpingle(
    cheminDeLArtefact(wasm),
    { sha256: wasm.sha256, octets: wasm.bytes },
    "v86.wasm",
  );
  lireEpingle(cheminDeLArtefact(lib), { sha256: lib.sha256, octets: lib.bytes }, "libv86.mjs");
  const { V86 } = await import(pathToFileURL(cheminDeLArtefact(lib)).href);
  return { V86, wasm: wasmOctets, manifesteV86 };
}

/**
 * LIT une distribution : descripteur contrôlé, artefacts vérifiés, disque système composé, graine
 * décompressée. Chaque appel rend des tampons NEUFS (un tampon de disque ne s'adopte qu'une fois).
 *
 * @param {string} cheminDuDescripteur
 */
export async function lireLaDistribution(cheminDuDescripteur) {
  const descripteur = JSON.parse(readFileSync(cheminDuDescripteur, "utf8"));
  const forme = formeDuDescripteur(descripteur, { autoriserParametres: true });
  if (!forme.valide) throw new Error(`descripteur refusé : ${forme.motif}`);
  const dossier = join(RACINE, descripteur.prefixeDesArtefacts.replace(/^\//, ""));
  const recuperer = recupererDans(dossier);
  const { V86, wasm, manifesteV86 } = await lireLEmulateur();
  const pins = descripteur.boot.empreintes;
  const petit = (cle) => lireEpingle(join(dossier, descripteur.boot[cle]), pins[cle], cle);
  const morceau = (cle) => ({ ...descripteur[cle], url: descripteur[cle].nom });
  const disque = await acquerirLeDisqueSysteme({
    rootfs: morceau("rootfs"),
    paquet: morceau("paquet"),
    recuperer,
  });
  const graine = await acquerirUnMorceau(descripteur.graine, { prefixe: "", recuperer });
  return {
    descripteur,
    dossier,
    recuperer,
    V86,
    manifesteV86,
    artifacts: {
      wasm,
      bios: petit("bios"),
      vgaBios: petit("vgaBios"),
      kernel: petit("kernel"),
      initrd: petit("initrd"),
      disqueSysteme: disque.tampon,
    },
    graine: graine.octets,
  };
}

/** La CHARGE de la machine sur une seconde : la mesure d'un temps ne se lit pas sans elle. */
export async function chargeMachine() {
  const somme = () =>
    cpus().reduce(
      (acc, { times: t }) => ({
        occupe: acc.occupe + t.user + t.sys + t.irq,
        total: acc.total + t.user + t.sys + t.irq + t.idle,
      }),
      { occupe: 0, total: 0 },
    );
  const a = somme();
  await new Promise((r) => setTimeout(r, 1000));
  const b = somme();
  return {
    cpuPourcent: Math.round((100 * (b.occupe - a.occupe)) / (b.total - a.total)),
    coeurs: cpus().length,
    chargeMoyenne: loadavg()[0],
    memoireLibreGio: Number((freemem() / 2 ** 30).toFixed(1)),
  };
}
