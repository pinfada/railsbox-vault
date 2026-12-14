import assert from "node:assert/strict";
import test from "node:test";
import { formeDuDescripteur } from "../../src/coquille/descripteur-applicatif.mjs";
import { sceller, ouvrirLeDescripteurScelle } from "../../src/coquille/descripteur-scelle.mjs";
import { deriverCleDeScellementDuDescripteur } from "../../src/vm/derivation/cle-du-descripteur-scelle.mjs";
import { distributionPourCeDemarrage } from "../../src/vm/instantane-distribue/reprise-distribuee.mjs";
import { descripteurApplicatif } from "../../tools/build-reference-image/manifest.mjs";
import { descripteurDEpreuve } from "./support-coffre-de-la-coquille.mjs";

const declarations = [{ nom: "CLE_LOCALE", mode: "genere" }];
const v4 = () => ({ ...descripteurDEpreuve(), descripteurVersion: 4, parametres: declarations });

test("la vérification de forme distingue les versions et refuse des paramètres en v3", () => {
  assert.equal(formeDuDescripteur(descripteurDEpreuve()).valide, true);
  assert.equal(
    formeDuDescripteur({ ...descripteurDEpreuve(), parametres: declarations }).valide,
    false,
  );
  assert.equal(formeDuDescripteur(v4()).valide, false);
  assert.equal(formeDuDescripteur(v4(), { autoriserParametres: true }).valide, true);
});

test("le lecteur v4 refuse les déclarations absentes, vides ou invalides", () => {
  for (const parametres of [
    undefined,
    [],
    [{ nom: "PATH", mode: "genere" }],
    [{ nom: "TOKEN", mode: "fourni", libelle: "TOKEN" }],
  ]) {
    const verdict = formeDuDescripteur({ ...v4(), parametres }, { autoriserParametres: true });
    assert.equal(verdict.valide, false);
  }
});

test("un paquet v4 reprend l'instantané public seulement à sa première installation", () => {
  const entrees = {
    descripteur: { ...v4(), instantane: {} },
    cmdline: "",
    manifesteV86: {},
    installee: true,
  };
  assert.equal(distributionPourCeDemarrage(entrees).instantane, entrees.descripteur.instantane);
  assert.equal(distributionPourCeDemarrage({ ...entrees, installee: false }), null);
});

test("le scellé couvre les déclarations v4 et refuse une altération", async () => {
  const cle = await deriverCleDeScellementDuDescripteur({
    cleMaitresse: new Uint8Array(32).fill(1),
    identifiantVolume: "21282f363d444b525960676e757c838a",
  });
  const octets = await sceller({
    descripteur: v4(),
    manifesteV86: { artifacts: [{ name: "v86.wasm", bytes: 10, sha256: "8".repeat(64) }] },
    rangeLe: 5,
    cle,
  });
  const rouvert = await ouvrirLeDescripteurScelle({ octets, cle });
  assert.deepEqual(rouvert.descripteur.parametres, declarations);
  octets[octets.length - 1] ^= 1;
  await assert.rejects(ouvrirLeDescripteurScelle({ octets, cle }));
});

test("la fabrication refuse de perdre silencieusement une déclaration", () => {
  assert.throws(() => descripteurApplicatif({ parametres: declarations }, "1.0.0"), /paramètres/);
  assert.throws(
    () => descripteurApplicatif({ parametres: [] }, "1.0.0", { autoriserParametres: true }),
    /paramètres/,
  );
});

test("la fabrication expérimentale transmet la déclaration dans un descripteur v4", () => {
  const noms = ["root", "app", "graine", "kernel", "initrd", "bios", "vga"];
  const manifeste = {
    manifestVersion: 2,
    parametres: declarations,
    application: { id: "app", version: "1.0.0", schema: "20260815120000" },
    artifacts: noms.map((name) => ({ name, byteSize: 4096, sha256: "a".repeat(64) })),
    boot: {
      rootfs: "root",
      paquet: "app",
      graine: "graine",
      kernel: "kernel",
      initrd: "initrd",
      bios: "bios",
      vgaBios: "vga",
      cmdline: "root=/dev/sda1 rw console=ttyS0 init=/opt/vault/guest-init.sh",
      memoryMiB: 32,
    },
    donnees: { disqueOctets: 4096 },
  };
  const prefixe = "/distributions/github.com/pinfada/upkeep/";
  const resultat = descripteurApplicatif(manifeste, "1.0.0", {
    autoriserParametres: true,
    plancher: "1.0.0",
    prefixe,
  });
  assert.equal(resultat.descripteurVersion, 4);
  assert.equal(resultat.plancher, "1.0.0");
  assert.deepEqual(resultat.parametres, declarations);
  assert.notEqual(resultat.parametres, declarations);
  const options = { autoriserParametres: true, prefixeAttendu: prefixe };
  assert.equal(formeDuDescripteur(resultat, options).valide, true);
  const horsDepot = {
    ...resultat,
    prefixeDesArtefacts: "/distributions/github.com/pinfada/autre/",
  };
  assert.match(formeDuDescripteur(horsDepot, options).motif, /hors de la distribution/);
});
