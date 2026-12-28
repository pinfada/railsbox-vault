// `npm run vm:fetch` rejoue un échec passager du téléchargement, et seulement lui (#452).
// Un vrai serveur HTTP local répond ; `fetch` est celui de Node. Seule l'attente est remplacée.

import assert from "node:assert/strict";
import { createServer } from "node:http";
import test from "node:test";

import {
  ATTENTES_MS,
  TENTATIVES_DE_TELECHARGEMENT,
  estPassager,
  telecharger,
} from "../../tools/telechargement-rejoue.mjs";

/** Sert, à chaque requête, la réponse suivante de `reponses` ; rend l'URL et le compte des requêtes. */
async function serveur(t, reponses) {
  let recues = 0;
  const http = createServer((requete, reponse) => {
    const prevue = reponses[Math.min(recues, reponses.length - 1)];
    recues += 1;
    if (prevue === "coupure") {
      requete.socket.destroy();
      return;
    }
    reponse.writeHead(prevue.statut, prevue.message ?? "").end(prevue.corps ?? "");
  });
  await new Promise((resolve) => http.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => http.close(resolve)));
  return { url: `http://127.0.0.1:${http.address().port}/artefact.bin`, recues: () => recues };
}

/** Une attente qui ne dort pas et note ce qu'on lui a demandé. */
function attenteNotee() {
  const demandees = [];
  return { demandees, attendre: async (ms) => void demandees.push(ms) };
}

const texte = (octets) => new TextDecoder().decode(octets);

test("un 503 puis un 200 : le fichier est rendu, et le rejeu est écrit", async (t) => {
  const { url, recues } = await serveur(t, [
    { statut: 503, message: "Backend.max_conn reached" },
    { statut: 200, corps: "octets" },
  ]);
  const { attendre, demandees } = attenteNotee();
  const lignes = [];

  const contenu = await telecharger(url, { attendre, journal: (ligne) => lignes.push(ligne) });

  assert.equal(texte(contenu), "octets");
  assert.equal(recues(), 2);
  assert.deepEqual(demandees, [ATTENTES_MS[0]]);
  assert.equal(lignes.length, 1);
  assert.match(lignes[0], /échec passager \(503 Backend\.max_conn reached\), tentative 1 sur 4/);
});

test("un 404 échoue aussitôt, sans nouvelle tentative", async (t) => {
  const { url, recues } = await serveur(t, [{ statut: 404, message: "Not Found" }]);
  const { attendre, demandees } = attenteNotee();

  await assert.rejects(
    telecharger(url, { attendre }),
    (erreur) => erreur.message === `Téléchargement refusé (404 Not Found) : ${url}`,
  );
  assert.equal(recues(), 1);
  assert.deepEqual(demandees, []);
});

test("une connexion coupée est rejouée comme un 5xx", async (t) => {
  const { url, recues } = await serveur(t, ["coupure", { statut: 200, corps: "octets" }]);
  const { attendre } = attenteNotee();
  const lignes = [];

  const contenu = await telecharger(url, { attendre, journal: (ligne) => lignes.push(ligne) });

  assert.equal(texte(contenu), "octets");
  assert.equal(recues(), 2);
  assert.match(lignes[0], /échec passager \(transport : /);
});

test("un 503 qui dure échoue après le nombre borné de tentatives, en le disant", async (t) => {
  const { url, recues } = await serveur(t, [{ statut: 503, message: "Service Unavailable" }]);
  const { attendre, demandees } = attenteNotee();

  await assert.rejects(
    telecharger(url, { attendre }),
    /Téléchargement refusé \(503 Service Unavailable\) après 4 tentatives : http/,
  );
  assert.equal(recues(), TENTATIVES_DE_TELECHARGEMENT);
  assert.deepEqual(demandees, [...ATTENTES_MS]);
});

test("seuls 429 et 5xx sont passagers", () => {
  assert.deepEqual(
    [200, 301, 400, 401, 403, 404, 410, 429, 500, 502, 503, 504, 599, 600].filter(estPassager),
    [429, 500, 502, 503, 504, 599],
  );
});
