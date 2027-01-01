// POSER un coffre VERROUILLÉ, sans passer par l'écran (#603, ADR 0069).
//
// Sans coffre, la coquille ne crée plus aucun cadre. Les épreuves de la frontière, qui n'ouvrent rien,
// posent donc une VRAIE enveloppe dans l'OPFS avant de charger la page. Sans OPFS (WebKit éphémère), rien
// n'est posé : la coquille y encadre comme avant, puisqu'aucun coffre ne peut y naître.

/* global navigator -- lu dans la page, par `evaluate` */
import { SHELL_ORIGIN } from "../../src/spike/origin-topology.mjs";
import { magasin } from "../unit/support-archive-recuperation.mjs";
import { poserLEnveloppe } from "../unit/support-coffre-de-la-coquille.mjs";

const ENVELOPPE = "coquille.cles";

async function octetsDUneEnveloppe() {
  const banc = magasin();
  await poserLEnveloppe(banc);
  return [...banc.store.snapshot(ENVELOPPE)];
}

/**
 * @param {import("@playwright/test").Page} page
 * @param {string} [origine] l'origine de la coquille
 */
export async function poserUnCoffreVerrouille(page, origine = SHELL_ORIGIN) {
  await page.goto(`${origine}/src/coquille/contrat-du-vidage.mjs`);
  await page.evaluate(
    async ({ nom, octets }) => {
      const racine = await navigator.storage.getDirectory().catch(() => null);
      if (racine === null) return;
      const dossier = await racine.getDirectoryHandle("vault-volumes", { create: true });
      const fichier = await dossier.getFileHandle(nom, { create: true });
      const flux = await fichier.createWritable();
      await flux.write(new Uint8Array(octets));
      await flux.close();
    },
    { nom: ENVELOPPE, octets: await octetsDUneEnveloppe() },
  );
}
