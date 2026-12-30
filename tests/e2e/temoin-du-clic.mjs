import { setTimeout as attendre } from "node:timers/promises";

// Joue un geste dans Rails et, s'il échoue, dit où il s'est arrêté (#500) : quel document a reçu le
// clic, si la requête est partie, ce que le relais de la coquille a compté, ce que chaque cadre
// montrait. Le témoin écoute sans rien retenir ni rejouer : le geste et son échec restent intacts.
export async function avecTemoinDuClic(page, geste, noter) {
  const requetes = [];
  const suivre = (requete) => {
    if (requete.isNavigationRequest())
      requetes.push({ methode: requete.method(), url: requete.url(), requete });
  };
  await Promise.all(
    page.frames().map((cadre) =>
      cadre.evaluate(() => {
        globalThis.gestesRecus = [];
        for (const type of ["pointerdown", "click"])
          document.addEventListener(
            type,
            ({ target }) =>
              globalThis.gestesRecus.push({ type, cible: target.id || target.tagName }),
            { capture: true },
          );
      }),
    ),
  );
  page.on("request", suivre);
  try {
    return await geste();
  } catch (erreur) {
    // Un cadre bloqué ne doit ni retenir ni remplacer l'échec d'origine.
    const lire = (promesse) =>
      Promise.race([
        promesse.catch((echec) => ({ illisible: echec.message })),
        attendre(5_000, { illisible: "sans réponse en 5 s" }, { ref: false }),
      ]);
    const [cadres, relais, reponses] = await Promise.all([
      Promise.all(
        page.frames().map(async (cadre) => ({
          url: cadre.url(),
          ...(await lire(
            cadre.evaluate(() => ({
              // `null` : le document a changé depuis la pose du témoin.
              gestes: globalThis.gestesRecus ?? null,
              texte: document.body.innerText.slice(0, 300),
            })),
          )),
        })),
      ),
      lire(
        page.evaluate(() => {
          const rapport = JSON.parse(document.getElementById("coquille-rapport").textContent);
          return {
            relais: rapport.relais,
            canal: rapport.mesures?.relaisCanal,
            refus: rapport.refusDeRequete,
          };
        }),
      ),
      Promise.all(
        requetes.map(async ({ methode, url, requete }) => ({
          methode,
          url,
          statut: await lire(requete.response().then((reponse) => reponse?.status() ?? null)),
        })),
      ),
    ]);
    noter({ cadres, relais, requetes: reponses });
    throw erreur;
  } finally {
    page.off("request", suivre);
  }
}
