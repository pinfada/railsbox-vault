// Essai #597 : un projet préparé d'avance s'ouvre-t-il aujourd'hui, avec une VRAIE signature ?
//
//   node tools/essai-fabrication-depuis-le-coffre/verifier-prepare.mjs [relevé.json]
//
// Lecture seule. Le script passe par le relais de la coquille publiée, puis laisse décider le code du
// produit, sans rien simuler : vérificateur Sigstore vendu, racine embarquée, identité, plancher. Le
// dépôt lu est notre dépôt d'essai de décembre : un dépôt à part, qui ne sert qu'à publier.

import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { Readable } from "node:stream";
import { createGunzip } from "node:zlib";

import { verifierDistributionPourCreation } from "../../src/coquille/creation-epinglage.mjs";
import {
  formeDuDescripteur,
  lireLeDescripteur,
} from "../../src/coquille/descripteur-applicatif.mjs";
import { verifierDistributionSignee } from "../../src/coquille/distribution-signee.mjs";
import { fichiersDeLImage } from "../publier-image.mjs";
import { refaireLeDescripteur } from "./projet-prepare.mjs";

const COQUILLE = "https://railsbox-vault-coquille.pages.dev";
const PREPARATION = "pinfada/railsbox-vault-essai-distribution";
const fragment = `#ouvrir=github.com/${PREPARATION}`;
const recuperer = (adresse, options) => fetch(new URL(adresse, COQUILLE), options);
const racine = JSON.parse(
  await readFile(new URL("../../vendor/sigstore/trusted_root.json", import.meta.url), "utf8"),
);
const depuis = (debut) => Math.round(performance.now() - debut);

const debut = performance.now();
const creation = await verifierDistributionPourCreation({
  fragment,
  recuperer,
  racine,
  origine: COQUILLE,
});
const decisionMs = depuis(debut);
if (!creation.ok) throw new Error(`Le coffre refuse : ${creation.code}, ${creation.raison}.`);

// Le même paquet, présenté à un coffre qui attend un AUTRE dépôt de préparation.
const lu = await lireLeDescripteur({ recuperer, fragment, distribution: true, origine: COQUILLE });
const autreNumero = await verifierDistributionSignee({
  bundle: lu.bundle,
  octets: lu.octets,
  racine,
  tag: lu.tag,
  epinglage: { ...creation.epinglage, idDepot: "1" },
});
if (autreNumero.ok) throw new Error("Un autre numéro de dépôt a été accepté.");

// Le produit admet-il déjà un descripteur qui nomme le projet d'origine ? Octets réels, NON signés.
const refait = refaireLeDescripteur({
  recu: lu.descripteur,
  base: lu.descripteur,
  source: { depot: "compte/projet", idDepot: "101", commit: "a".repeat(40) },
  schema: lu.descripteur.application.schema,
  version: "0.1.2",
  versionPubliee: lu.descripteur.application.version,
});
if (!refait.ok) throw new Error(`Descripteur non refait : ${refait.raison}.`);
const forme = formeDuDescripteur(refait.descripteur, {
  prefixeAttendu: lu.descripteur.prefixeDesArtefacts,
});

async function relire({ nom, octets, sha256, decompresse }) {
  const reponse = await recuperer(`${lu.descripteur.prefixeDesArtefacts}${nom}`);
  if (!reponse.ok) throw new Error(`${nom} : ${reponse.status}.`);
  const empreinte = createHash("sha256");
  let recus = 0;
  const flux = Readable.fromWeb(reponse.body).on("data", (partie) => (recus += partie.length));
  const clair = decompresse === null ? flux : flux.pipe(createGunzip());
  for await (const partie of clair) empreinte.update(partie);
  if (recus !== octets || empreinte.digest("hex") !== (decompresse?.sha256 ?? sha256)) {
    throw new Error(`${nom} : octets différents de ceux que la signature couvre.`);
  }
  return { nom, octetsTransferes: recus };
}

const debutImages = performance.now();
const images = [];
for (const fichier of fichiersDeLImage(lu.descripteur)) images.push(await relire(fichier));

const releve = {
  date: new Date().toISOString().slice(0, 10),
  coquille: COQUILLE,
  signatureSimulee: false,
  decision: { ms: decisionMs, ...creation },
  autreNumeroDeDepot: { code: autreNumero.code, raison: autreNumero.raison },
  sourceNommeeDansLeDescripteurSigne: lu.descripteur.source ?? null,
  descripteurAvecSourceAdmisParLeProduit: forme.valide,
  images: {
    ms: depuis(debutImages),
    octets: images.reduce((somme, { octetsTransferes }) => somme + octetsTransferes, 0),
    conformes: images,
  },
};
const texte = `${JSON.stringify(releve, null, 2)}\n`;
if (process.argv[2]) await writeFile(process.argv[2], texte);
process.stdout.write(texte);
