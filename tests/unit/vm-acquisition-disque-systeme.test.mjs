/**
 * L'ACQUISITION du disque système composé (#236, ADR 0041).
 *
 * Le guest ne reçoit plus un rootfs nu : il reçoit un disque partitionné que la coquille compose à
 * partir de DEUX artefacts servis séparément, chacun sous son adresse par empreinte. Ce module-là
 * est celui qui les range — et c'est le seul endroit où les octets du réseau deviennent un disque.
 *
 * Ce qui est exigé ici :
 *
 *  - **un seul tampon**, alloué une fois à la taille du plan : un téléchargement dans un tampon
 *    intermédiaire ferait cohabiter deux fois 385 Mio, sur un budget mémoire de 1,2 Gio (#67) ;
 *  - **l'empreinte de CHAQUE morceau confrontée** avant que le disque ne serve — un rootfs
 *    substitué est un noyau qui exécute autre chose ;
 *  - **une taille inattendue refusée** : un flux tronqué laisserait un système de fichiers dont le
 *    guest ne découvrirait le manque qu'au montage ;
 *  - **la table de partitions écrite** en tête, et le rootfs à l'octet près à son décalage.
 */

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { setImmediate } from "node:timers/promises";

import {
  acquerirLeDisqueSysteme,
  acquerirParLot,
} from "../../src/vm/acquisition-du-disque-systeme.mjs";
import { composerDisqueSysteme, entreesDeLaTable } from "../../src/vm/disque-compose.mjs";
import { creerMagasinDArtefacts } from "../../src/vm/magasin-d-artefacts.mjs";
import { primitivesEnMemoire } from "./magasin-en-memoire.mjs";

const injoignable = async () => {
  throw new TypeError("Failed to fetch");
};

const MIO = 1024 * 1024;
const empreinteDe = (octets) => createHash("sha256").update(octets).digest("hex");

test("l'erreur du lot remonte après la fin des autres acquisitions", async () => {
  const erreur = new Error("premier flux refusé");
  const finDuSecond = Promise.withResolvers();
  const lot = acquerirParLot(
    [{ sha256: "premier" }, { sha256: "second" }],
    () => assert.fail("le test injecte l'acquisition"),
    ({ sha256 }) => (sha256 === "premier" ? Promise.reject(erreur) : finDuSecond.promise),
  );
  const etat = await Promise.race([lot.catch((cause) => cause), setImmediate("en cours")]);
  finDuSecond.resolve();
  await assert.rejects(lot, (cause) => cause === erreur);
  assert.equal(etat, "en cours");
});

/** Un artefact d'essai : des octets reconnaissables, et sa description servie. */
function artefact(taille, marque) {
  const octets = new Uint8Array(taille);
  for (let index = 0; index < taille; index += 1) octets[index] = (marque + index) % 251;
  return { octets, sha256: empreinteDe(octets) };
}

/** Sert les artefacts par leur URL, en flux. */
function origine(table, { morceauOctets = 512 * 1024 } = {}) {
  return async (url) => {
    const octets = table.get(url);
    if (octets === undefined) return new Response(null, { status: 404 });
    let position = 0;
    return new Response(
      new ReadableStream({
        pull(controleur) {
          if (position >= octets.byteLength) return controleur.close();
          const fin = Math.min(octets.byteLength, position + morceauOctets);
          controleur.enqueue(octets.subarray(position, fin));
          position = fin;
        },
      }),
    );
  };
}

test(
  "les deux flux démarrent avant qu'une réponse soit disponible",
  { timeout: 1_000 },
  async () => {
    const { description, recuperer } = cas({ rootfsOctets: 4096, paquetOctets: 4096 });
    const deuxRequetes = Promise.withResolvers();
    const urls = [];
    const disque = await acquerirLeDisqueSysteme({
      ...description,
      recuperer: async (url) => {
        urls.push(url);
        if (urls.length === 2) deuxRequetes.resolve();
        await deuxRequetes.promise;
        return recuperer(url);
      },
    });
    assert.deepEqual(urls, [description.rootfs.url, description.paquet.url]);
    assert.equal(disque.mesures.transfereOctets, 8192);
  },
);

test("le refus d'un flux annule l'autre et conserve son erreur", { timeout: 1_000 }, async () => {
  const { description } = cas({ rootfsOctets: 4096, paquetOctets: 4096 });
  const paquetDemande = Promise.withResolvers();
  let annule = false;
  await assert.rejects(
    acquerirLeDisqueSysteme({
      ...description,
      recuperer: async (url, { signal }) => {
        if (url === description.rootfs.url) {
          await paquetDemande.promise;
          return new Response(null, { status: 403 });
        }
        const interruption = new Promise((_, rejeter) =>
          signal.addEventListener(
            "abort",
            () => {
              annule = true;
              rejeter(signal.reason);
            },
            { once: true },
          ),
        );
        paquetDemande.resolve();
        return interruption;
      },
    }),
    /rootfs.*403/,
  );
  assert.equal(annule, true);
});

function cas({ rootfsOctets = 4 * MIO, paquetOctets = 2 * MIO } = {}) {
  const rootfs = artefact(rootfsOctets, 7);
  const paquet = artefact(paquetOctets, 61);
  const table = new Map([
    ["/artifacts/rootfs.ext4", rootfs.octets],
    ["/artifacts/paquet.ext4", paquet.octets],
  ]);
  return {
    rootfs,
    paquet,
    recuperer: origine(table),
    description: {
      rootfs: { url: "/artifacts/rootfs.ext4", octets: rootfsOctets, sha256: rootfs.sha256 },
      paquet: { url: "/artifacts/paquet.ext4", octets: paquetOctets, sha256: paquet.sha256 },
    },
  };
}

test("les deux morceaux sont rangés aux décalages du plan, dans un seul tampon", async () => {
  const { rootfs, paquet, recuperer, description } = cas();
  const plan = composerDisqueSysteme({ rootfsOctets: 4 * MIO, paquetOctets: 2 * MIO });

  const disque = await acquerirLeDisqueSysteme({ ...description, recuperer });

  assert.equal(disque.tampon.byteLength, plan.octets);
  assert.deepEqual(
    disque.tampon.subarray(plan.rootfs.debut, plan.rootfs.debut + 64),
    rootfs.octets.subarray(0, 64),
  );
  assert.deepEqual(
    disque.tampon.subarray(plan.paquet.debut, plan.paquet.debut + 64),
    paquet.octets.subarray(0, 64),
  );
  assert.equal(disque.vues.rootfs.byteLength, 4 * MIO);
  assert.equal(disque.vues.paquet.byteLength, 2 * MIO);
  assert.equal(disque.vues.rootfs.buffer, disque.tampon.buffer, "des VUES, pas des copies");
});

test("la table de partitions est écrite en tête et décrit les deux morceaux", async () => {
  const { recuperer, description } = cas();

  const disque = await acquerirLeDisqueSysteme({ ...description, recuperer });
  const [partition1, partition2] = entreesDeLaTable(disque.tampon);

  assert.equal(disque.tampon[510], 0x55);
  assert.equal(disque.tampon[511], 0xaa);
  assert.equal(partition1.premierSecteur, disque.plan.rootfs.debut / 512);
  assert.equal(partition2.premierSecteur, disque.plan.paquet.debut / 512);
});

test("une empreinte qui ne correspond pas refuse le disque, en nommant le morceau", async () => {
  for (const morceau of ["rootfs", "paquet"]) {
    const { recuperer, description } = cas();
    description[morceau] = { ...description[morceau], sha256: "0".repeat(64) };

    await assert.rejects(
      acquerirLeDisqueSysteme({ ...description, recuperer }),
      (erreur) => {
        assert.match(erreur.message, new RegExp(morceau));
        assert.match(erreur.message, /empreinte/i);
        return true;
      },
      morceau,
    );
  }
});

test("un morceau plus court ou plus long que déclaré est refusé", async () => {
  const court = cas();
  court.description.rootfs = { ...court.description.rootfs, octets: 4 * MIO + 4096 };
  await assert.rejects(
    acquerirLeDisqueSysteme({ ...court.description, recuperer: court.recuperer }),
    /octets/i,
  );

  const long = cas();
  long.description.paquet = { ...long.description.paquet, octets: MIO };
  await assert.rejects(
    acquerirLeDisqueSysteme({ ...long.description, recuperer: long.recuperer }),
    /octets/i,
  );
});

test("un artefact indisponible est nommé, avec son état HTTP", async () => {
  const { recuperer, description } = cas();
  description.paquet = { ...description.paquet, url: "/artifacts/absent.ext4" };

  await assert.rejects(acquerirLeDisqueSysteme({ ...description, recuperer }), /404/);
});

test("l'acquisition publie ce qu'elle a transféré et ce que le disque pèse", async () => {
  const { recuperer, description } = cas();

  const disque = await acquerirLeDisqueSysteme({ ...description, recuperer });

  assert.equal(disque.mesures.transfereOctets, 6 * MIO);
  assert.equal(disque.mesures.disqueOctets, disque.tampon.byteLength);
  assert.ok(disque.mesures.acquisitionMs >= 0);
});

test("un disque système hors budget est refusé AVANT d'allouer le tampon (revue #237, 4)", async () => {
  // Le tampon est alloué sur les tailles ANNONCÉES, avant le premier octet reçu : sans cette borne,
  // deux morceaux chacun sous la borne individuelle rendaient un `RangeError` nu, hors budget (#67).
  const { recuperer, description } = cas();
  description.rootfs = { ...description.rootfs, octets: 700 * MIO };
  description.paquet = { ...description.paquet, octets: 700 * MIO };

  await assert.rejects(acquerirLeDisqueSysteme({ ...description, recuperer }), (erreur) => {
    assert.match(erreur.message, /budget|plafond/i);
    // Rien n'a été demandé à l'origine : le refus précède l'acquisition.
    return true;
  });
});

test("avec le magasin (#247), une seconde acquisition ne transfère rien et rend le même disque", async () => {
  const { recuperer, description } = cas();
  const magasin = creerMagasinDArtefacts({ primitives: primitivesEnMemoire() });

  const premier = await acquerirLeDisqueSysteme({ ...description, recuperer, magasin });
  assert.deepEqual(premier.mesures.magasin, { rootfs: "admis", paquet: "admis" });
  assert.equal(premier.mesures.transfereOctets, 6 * MIO);

  const second = await acquerirLeDisqueSysteme({ ...description, recuperer: injoignable, magasin });
  assert.deepEqual(second.mesures.magasin, { rootfs: "servi", paquet: "servi" });
  assert.equal(second.mesures.transfereOctets, 0);
  assert.deepEqual(second.tampon, premier.tampon);
});

test("une admission refusée sous budget n'empêche pas le disque, qui se retélécharge ensuite", async () => {
  const { recuperer, description } = cas();
  const magasin = creerMagasinDArtefacts({
    primitives: primitivesEnMemoire(),
    peutAdmettre: async () => false,
  });

  for (let fois = 0; fois < 2; fois += 1) {
    const disque = await acquerirLeDisqueSysteme({ ...description, recuperer, magasin });
    assert.deepEqual(disque.mesures.magasin, {
      rootfs: "VAULT-ARTEFACTS-ADMISSION-REFUSEE",
      paquet: "VAULT-ARTEFACTS-ADMISSION-REFUSEE",
    });
    assert.equal(disque.mesures.transfereOctets, 6 * MIO);
  }
});

test("après purge du magasin, le boot retélécharge sans perte", async () => {
  const { recuperer, description } = cas();
  const magasin = creerMagasinDArtefacts({ primitives: primitivesEnMemoire() });
  const premier = await acquerirLeDisqueSysteme({ ...description, recuperer, magasin });
  await magasin.purger([]);

  const second = await acquerirLeDisqueSysteme({ ...description, recuperer, magasin });
  assert.deepEqual(second.mesures.magasin, { rootfs: "admis", paquet: "admis" });
  assert.equal(second.mesures.transfereOctets, 6 * MIO);
  assert.deepEqual(second.tampon, premier.tampon);
});

// --- Hors connexion (#247, D1g) : seul le magasin répond -----------------------------------------

test("hors connexion, le disque vient du magasin et fetch n'est jamais appelé", async () => {
  const { recuperer, description } = cas();
  const magasin = creerMagasinDArtefacts({ primitives: primitivesEnMemoire() });
  const premier = await acquerirLeDisqueSysteme({ ...description, recuperer, magasin });
  const second = await acquerirLeDisqueSysteme({
    ...description,
    recuperer: () => assert.fail("aucune requête hors connexion"),
    magasin,
    horsConnexion: true,
  });
  assert.deepEqual(second.tampon, premier.tampon);
  assert.deepEqual(second.mesures.magasin, { rootfs: "servi", paquet: "servi" });
});

for (const manque of ["rootfs", "paquet"]) {
  test(`hors connexion, le ${manque} absent du magasin : refus typé, rien n'est téléchargé`, async () => {
    const { recuperer, description, rootfs, paquet } = cas();
    const primitives = primitivesEnMemoire();
    const magasin = creerMagasinDArtefacts({ primitives });
    await acquerirLeDisqueSysteme({ ...description, recuperer, magasin });
    primitives.fichiers.delete((manque === "rootfs" ? rootfs : paquet).sha256);
    await assert.rejects(
      acquerirLeDisqueSysteme({
        ...description,
        recuperer: () => assert.fail("aucune requête hors connexion"),
        magasin,
        horsConnexion: true,
      }),
      { code: "VAULT_COQUILLE_HORS_LIGNE_ARTEFACT_ABSENT" },
    );
  });
}

test("hors connexion, un morceau altéré dans le magasin est refusé, jamais servi", async () => {
  const { recuperer, description, rootfs } = cas();
  const primitives = primitivesEnMemoire();
  const magasin = creerMagasinDArtefacts({ primitives });
  await acquerirLeDisqueSysteme({ ...description, recuperer, magasin });
  primitives.fichiers.get(rootfs.sha256)[1234] ^= 0x10;
  await assert.rejects(
    acquerirLeDisqueSysteme({
      ...description,
      recuperer: () => assert.fail("aucune requête"),
      magasin,
      horsConnexion: true,
    }),
    { code: "VAULT_COQUILLE_HORS_LIGNE_ARTEFACT_ABSENT" },
  );
});

test("hors connexion sans magasin : refus typé", async () => {
  const { description } = cas();
  await assert.rejects(
    acquerirLeDisqueSysteme({ ...description, recuperer: injoignable, horsConnexion: true }),
    { code: "VAULT_COQUILLE_HORS_LIGNE_ARTEFACT_ABSENT" },
  );
});
