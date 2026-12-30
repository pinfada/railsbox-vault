// Les CHEMINS RÉELS d'un refus ou d'une mort du Worker pendant un démarrage (#502).
//
// Rien n'est écrit dans l'état de la page : le démarrage est un vrai clic, dont le Worker attend le
// descripteur que l'épreuve retient ; la mort est une exception non rattrapée DANS le vrai Worker ; le
// refus vivant est un vrai code mal recopié. Seul le TEXTE servi d'une conduite peut être remplacé,
// pour éprouver une autre longueur sur le même chemin.

import {
  LONG,
  PHRASE,
  afficherLeCode,
  bouton,
  eprouverLaFeuille,
  expect,
  ouvrir,
  titre,
  verrouillerEtRecharger,
} from "./outils-d-apparence.mjs";

const REVOQUER = "Révoquer tous les autres moyens d'ouvrir ce coffre";
const NOUVELLE_FEUILLE = "Je n'ai plus cette feuille — afficher un nouveau code";
const menu = (page) => page.locator("#menu-du-coffre > summary");
const rouvrir = (page) => page.locator("#rouvrir-la-coquille");

/** Remplace, à la source servie, le texte que `module` dit : le chemin du refus reste le vrai. */
export async function servirUnAutreTexte(page, module, avant, apres) {
  await page.route(`**/src/coquille/${module}`, async (route) => {
    const reponse = await route.fetch();
    const source = await reponse.text();
    expect(source, `${module} contient encore le texte remplacé`).toContain(avant);
    await route.fulfill({ response: reponse, body: source.replace(avant, () => apres) });
  });
}

/** Coffre neuf, feuille jamais éprouvée : l'étape 4, avec le bandeau de récupération. */
export async function jusquAuTravailSansFeuille(page) {
  await ouvrir(page);
  await bouton(page, "Commencer").click();
  await page.getByLabel("Votre phrase", { exact: true }).fill(PHRASE);
  await bouton(page, "Créer mon coffre").click();
  await expect(titre(page, "Travailler dans l'application")).toBeVisible(LONG);
}

async function ouvrirParLaPhrase(page) {
  await page.getByLabel("Votre phrase", { exact: true }).fill(PHRASE, LONG);
  await bouton(page, "Ouvrir mon coffre").click();
}

/** Depuis l'écran qui demande la feuille : en créer une autre. Le coffre porte un code de plus. */
async function unCodeDePlus(page) {
  await page.waitForLoadState("load");
  await bouton(page, NOUVELLE_FEUILLE).click(LONG);
  await ouvrirParLaPhrase(page);
  await bouton(page, "Afficher mon code de récupération").click(LONG);
  await expect(page.locator("#feuille-code")).not.toHaveText("");
  return (await page.locator("#feuille-code").textContent()).trim();
}

/** La visite FINIE, jouée en entier : l'écran « Votre application », avec un ou deux codes. */
export async function jusquALAccueil(page, { deuxCodes = false } = {}) {
  let { code } = await afficherLeCode(page);
  if (deuxCodes) {
    await bouton(page, "J'ai recopié mon code").click();
    await verrouillerEtRecharger(page);
    code = await unCodeDePlus(page);
  }
  await eprouverLaFeuille(page, code);
  await bouton(page, "Continuer : Verrouiller et rouvrir").click();
  await verrouillerEtRecharger(page);
  await ouvrirParLaPhrase(page);
  await bouton(page, "Continuer : Restaurer sur un autre appareil").click(LONG);
  await bouton(page, "Continuer : Récupérer votre coffre avec le code").click();
  await verrouillerEtRecharger(page);
  await page.getByLabel("Code de récupération", { exact: true }).fill(code, LONG);
  await bouton(page, "Ouvrir mon coffre avec le code").click();
  await bouton(page, "Terminer sans révoquer").click(LONG);
  await bouton(page, "Revenir à mon application").click(LONG);
  await expect(titre(page, "Votre application")).toBeVisible();
  return code;
}

/** Un démarrage VIVANT : le vrai Worker attend le descripteur, que l'épreuve ne rend jamais. */
export async function demarrerEtRetenir(page) {
  await page.context().route("**/artifacts/application.json", () => {});
  await bouton(page, "Démarrer l'application").click();
  await expect(page.locator("html")).toHaveAttribute("data-travail-pret", "true");
  await expect(page.locator("#cycle-etat")).toHaveText("cycle:demarrage-en-cours");
  await expect(page.locator("#parcours-attente")).not.toBeEmpty();
}

/** TUE le vrai Worker : il se fige `figeMs`, puis une exception que rien ne rattrape l'arrête. */
export async function tuerLeWorker(page, figeMs = 0) {
  const worker = page.workers().find((w) => w.url().includes("/runtime-worker.mjs"));
  await worker.evaluate((duree) => {
    setTimeout(() => {
      const fin = Date.now() + duree;
      while (Date.now() < fin);
      throw new Error("mort provoquée par l'épreuve #502");
    }, 0);
  }, figeMs);
}

export async function attendreLaMort(page) {
  await expect(page.locator("#coquille-etat")).toHaveText("coquille:worker-mort:erreur");
  await expect(rouvrir(page)).toBeVisible();
  await expect(page.locator("#parcours-refus")).not.toBeEmpty();
}

/** Meurt PENDANT une révocation : « Oui » part vers un Worker figé, qui meurt sans l'avoir lue. */
export async function mourirPendantUneRevocation(page) {
  await menu(page).click();
  await page.locator("#revocation-securite > summary").click();
  await bouton(page, REVOQUER).click();
  const oui = bouton(page, "Oui, révoquer les autres moyens");
  await expect(oui).toBeVisible();
  await tuerLeWorker(page, 1500);
  await oui.click();
  await attendreLaMort(page);
  // La révocation était partie : l'état est « incertain », et l'écran reste celui de l'accueil. Une
  // mort sans révocation en vol imposerait « Votre coffre doit être relu ».
  await expect(titre(page, "Votre application")).toHaveCount(1);
}

/** Un code mal recopié dans « Retirer les autres codes », puis le menu refermé. */
export async function refuserUnCodeMalRecopie(page, code) {
  await menu(page).click();
  const faux = code.slice(0, -1) + (code.endsWith("A") ? "B" : "A");
  await page.getByLabel("Code de récupération que vous gardez", { exact: true }).fill(faux);
  await bouton(page, "Retirer les autres codes de récupération").click();
  await expect(page.locator("#retrait-codes-etat")).toContainText("retrait-codes:refuse:");
  await expect(page.locator("#parcours-refus")).not.toBeEmpty();
}

export async function fermerLeMenu(page) {
  await menu(page).click();
  await expect(page.locator("#menu-du-coffre")).not.toHaveAttribute("open", "");
}

/** Les boîtes de l'écran, au même instant avec puis sans le refus : l'écart est ce qu'il déplace. */
export async function mesurer(page) {
  return page.evaluate(() => {
    const noeud = (selecteur) => document.querySelector(selecteur);
    const boite = (selecteur) => {
      const r = noeud(selecteur)?.getBoundingClientRect();
      if (r === undefined || r.height === 0) return null;
      return { top: r.top, bottom: r.bottom, left: r.left, right: r.right };
    };
    // Rien n'est posé DESSUS : le point lu au bord comme au centre appartient à l'élément.
    const decouvert = (selecteur) => {
      const cible = noeud(selecteur);
      const r = boite(selecteur);
      if (r === null) return false;
      const milieu = (r.left + r.right) / 2;
      return [r.top + 3, (r.top + r.bottom) / 2, r.bottom - 3].every((y) => {
        const vu = document.elementFromPoint(milieu, y);
        return vu !== null && (vu === cible || cible.contains(vu));
      });
    };
    const flux = () => ({
      titre: boite("#cycle-description"),
      barre: boite("#parcours-progression"),
    });
    const refus = noeud("#parcours-refus");
    const releve = {
      largeur: document.documentElement.clientWidth,
      hauteur: innerHeight,
      signes: refus.textContent.length,
      refus: boite("#parcours-refus"),
      bouton: boite("#rouvrir-la-coquille"),
      carte: boite("#parcours-attente"),
      refusCoupe: refus.scrollHeight > refus.clientHeight + 1,
      refusDecouvert: decouvert("#parcours-refus"),
      boutonDecouvert: decouvert("#rouvrir-la-coquille"),
      barreDecouverte: decouvert("#parcours-progression"),
      carteDecouverte: decouvert("#parcours-attente"),
      avec: flux(),
    };
    const { parentNode, nextSibling } = refus;
    refus.remove();
    releve.sans = flux();
    parentNode.insertBefore(refus, nextSibling);
    return releve;
  });
}
