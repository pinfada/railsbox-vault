import assert from "node:assert/strict";
import { test } from "node:test";

import {
  MAGIC,
  TAILLE_TRANCHE,
  base64Depuis,
  construireTramesRequete,
  creerAssembleurLignes,
  creerAssembleurReponses,
  decouperReponseHttp,
  octetsDepuisBase64,
} from "../../src/vm/serial-protocol.mjs";

const encodeur = new TextEncoder();

test("une requête sans corps tient en deux trames", () => {
  const trames = construireTramesRequete("7", { method: "GET", path: "/vault/health" });

  assert.equal(trames.tranches.length, 0);
  assert.equal(trames.cloture, `${MAGIC} FIN 7`);
  const descripteur = JSON.parse(
    new TextDecoder().decode(octetsDepuisBase64(trames.ouverture.split(" ")[3])),
  );
  assert.deepEqual(descripteur, {
    method: "GET",
    path: "/vault/health",
    headers: [],
    bodyLength: 0,
  });
});

test("un corps plus long qu'une tranche est découpé en tranches acquittables", () => {
  const corps = new Uint8Array(TAILLE_TRANCHE + 10).fill(65);
  const trames = construireTramesRequete("a1", { method: "POST", path: "/x", body: corps });

  assert.equal(trames.tranches.length, 2);
  const recompose = trames.tranches
    .map((trame) => octetsDepuisBase64(trame.split(" ")[3]))
    .reduce((accumule, morceau) => [...accumule, ...morceau], []);
  assert.deepEqual(new Uint8Array(recompose), corps);
});

test("un identifiant de requête non alphanumérique est refusé", () => {
  assert.throws(
    () => construireTramesRequete("id avec espace", { method: "GET", path: "/" }),
    TypeError,
  );
});

test("l'assembleur de lignes ne rend que des lignes complètes", () => {
  const recues = [];
  const assembleur = creerAssembleurLignes((ligne) => recues.push(ligne));

  assembleur.ajouter("pre");
  assembleur.ajouter("miere\r\nsec");
  assert.deepEqual(recues, ["premiere"]);
  assert.equal(assembleur.reste(), "sec");

  assembleur.ajouter("onde\n\ntroisieme\n");
  assert.deepEqual(recues, ["premiere", "seconde", "troisieme"]);
});

test("une réponse découpée en tranches est réassemblée à l'octet près", () => {
  const assembleur = creerAssembleurReponses();
  const charge = encodeur.encode(
    'HTTP/1.1 200 OK\r\nContent-Type: application/json\r\n\r\n{"a":1}',
  );

  assert.equal(assembleur.traiterLigne(`${MAGIC} RSB 3 ${charge.byteLength}`), null);
  assert.equal(
    assembleur.traiterLigne(`${MAGIC} DAT 3 ${base64Depuis(charge.subarray(0, 8))}`),
    null,
  );
  assert.equal(assembleur.traiterLigne(`${MAGIC} DAT 3 ${base64Depuis(charge.subarray(8))}`), null);

  const evenement = assembleur.traiterLigne(`${MAGIC} END 3`);
  assert.equal(evenement.type, "reponse");
  assert.deepEqual(evenement.octets, charge);
});

test("une réponse tronquée est une erreur, jamais une réponse partielle", () => {
  const assembleur = creerAssembleurReponses();
  assembleur.traiterLigne(`${MAGIC} RSB 4 100`);
  assembleur.traiterLigne(`${MAGIC} DAT 4 ${base64Depuis(encodeur.encode("court"))}`);

  const evenement = assembleur.traiterLigne(`${MAGIC} END 4`);
  assert.equal(evenement.type, "erreur");
  assert.equal(evenement.libelle, "reponse-tronquee");
});

test("une tranche qui déborde de la taille annoncée est refusée", () => {
  const assembleur = creerAssembleurReponses();
  assembleur.traiterLigne(`${MAGIC} RSB 5 2`);

  const evenement = assembleur.traiterLigne(
    `${MAGIC} DAT 5 ${base64Depuis(encodeur.encode("beaucoup"))}`,
  );
  assert.equal(evenement.type, "erreur");
  assert.equal(evenement.libelle, "reponse-plus-longue-qu-annoncee");
});

test("une trame ERR du guest reçoit le libellé local de son code", () => {
  const assembleur = creerAssembleurReponses();

  const evenement = assembleur.traiterLigne(`${MAGIC} ERR 6 7 texte-du-guest`);
  assert.deepEqual(evenement, {
    type: "erreur",
    id: "6",
    code: 7,
    libelle: "application-injoignable",
    refusDuPont: true,
  });
});

test("une ligne hors protocole est un journal, pas une réponse", () => {
  const assembleur = creerAssembleurReponses();

  assert.deepEqual(assembleur.traiterLigne("[init] montage du disque applicatif"), {
    type: "journal",
    texte: "[init] montage du disque applicatif",
  });
});

test("la réponse HTTP est découpée en statut, en-têtes et corps", () => {
  const brut = encodeur.encode(
    'HTTP/1.1 409 Conflict\r\nContent-Type: application/json; charset=utf-8\r\nX-Vide: \r\n\r\n{"status":"divergent"}',
  );

  const reponse = decouperReponseHttp(brut);
  assert.equal(reponse.statut, 409);
  assert.equal(reponse.message, "Conflict");
  assert.equal(reponse.entetes["content-type"], "application/json; charset=utf-8");
  assert.equal(new TextDecoder().decode(reponse.corps), '{"status":"divergent"}');
});

test("une réponse sans séparation d'en-tête est refusée explicitement", () => {
  assert.throws(
    () => decouperReponseHttp(encodeur.encode("HTTP/1.1 200 OK")),
    /sans séparation en-tête\/corps/,
  );
});

test("une ligne trop longue est oubliée jusqu'au retour à la ligne, puis le flux reprend", () => {
  const lignes = [];
  const assembleur = creerAssembleurLignes((ligne) => lignes.push(ligne));
  // Une tranche bridge.CHUNK avec le plus long identifiant généré par le client.
  const trame = `${MAGIC} DAT r${Number.MAX_SAFE_INTEGER} ${"A".repeat(8000)}`;
  assembleur.ajouter(trame + "\r\n");
  assembleur.ajouter("x".repeat(100_000));
  assert.equal(assembleur.reste().length, 0);
  assembleur.ajouter("suffixe à jeter\r\n" + "retour\r\n" + "y".repeat(100_000) + "\nfin\n");
  assert.deepEqual(lignes, [trame, "retour", "fin"]);
});

test("le découpeur HTTP refuse une ligne de statut avec un message local fixe", () => {
  assert.throws(() => decouperReponseHttp(encodeur.encode("Texte du guest\r\n\r\n")), {
    code: "VAULT_SERIE_HTTP_INVALIDE",
    message: "ligne de statut HTTP illisible",
  });
});

test("le découpeur admet 100 lignes d'en-tête puis refuse la suivante", () => {
  const reponse = (nombre) =>
    encodeur.encode("HTTP/1.1 200 OK\r\n" + "X-Test: a\r\n".repeat(nombre) + "\r\n");
  assert.equal(decouperReponseHttp(reponse(100)).entetesRepetees.length, 100);
  assert.throws(() => decouperReponseHttp(reponse(101)), { code: "VAULT_SERIE_HTTP_INVALIDE" });
});

test("les refus de transport gardent leur catégorie sans recopier le détail", () => {
  const assembleur = creerAssembleurReponses();
  for (const [trame, code, libelle] of [
    ["75 texte-prive", 75, "requete-avant-reensemencement"],
    ["56 corps-incomplet-10-sur-20", 56, "corps-incomplet"],
    ["56 echec-texte-prive", 56, "echec-http"],
  ]) {
    const evenement = assembleur.traiterLigne(`@VLT1 ERR 1 ${trame}`);
    assert.equal(evenement.code, code);
    assert.equal(evenement.libelle, libelle);
  }
});
