// J — Ce qu'un journal public des empreintes permet de détecter, et par qui.

import { createHash } from "node:crypto";

import { attendreLaPage, coquille, coquillePiegee, visiter } from "../banc.mjs";

const empreinte = (octets) => createHash("sha256").update(octets).digest("hex");
/** Un TÉMOIN extérieur : il lit la coquille servie et la compare au journal, sans rien savoir de la cible. */
async function temoin(hebergeur, journal) {
  const octets = Buffer.from(await (await fetch(`${hebergeur.url}/sw.mjs`)).arrayBuffer());
  return journal.has(empreinte(octets));
}

export const epreuves = [
  {
    id: "J1",
    titre:
      "un témoin extérieur voit une coquille piégée servie à tous, pas une coquille servie à une seule personne",
    async jouer(t) {
      const honnete = await coquille();
      const piegee = await coquillePiegee();
      const journal = new Set([empreinte(honnete.fichiers.get("/sw.mjs"))]);
      const h = await t.hebergeur(honnete);
      t.constater(await temoin(h, journal), "témoin : la coquille publiée est au journal");
      h.publication = piegee;
      t.constater(!(await temoin(h, journal)), "servie à tous, la coquille piégée est détectée");
      h.publication = honnete;
      // L'hébergeur reconnaît sa cible à un cookie qu'il a posé, à une adresse, à un navigateur…
      h.choisir = ({ cookie }) => (cookie?.includes("cible=1") ? piegee : null);
      const contexte = await t.navigateur();
      await contexte.addCookies([{ name: "cible", value: "1", url: h.url }]);
      const page = await contexte.newPage();
      await page.goto(h.url);
      t.constater((await attendreLaPage(page))?.piege, "la personne visée reçoit le piège");
      t.constater(
        await temoin(h, journal),
        "au même instant, le témoin extérieur lit une coquille conforme",
      );
      const voisine = await visiter(await t.navigateur(), h);
      t.constater(
        (await attendreLaPage(voisine))?.piege === false,
        "une autre personne reçoit la coquille honnête",
      );
    },
  },
];
