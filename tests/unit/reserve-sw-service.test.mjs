/**
 * Le SERVICE du Service Worker de la coquille (#299, ADR 0048 § 3) : ce qu'il rend d'un fichier listé,
 * et ce qu'il n'invente jamais. Le script éprouvé est celui du PRODUIT, exécuté tel quel dans un `vm`.
 *
 * Gardes éprouvées (numéros de l'annexe A de l'ADR) : 1 (hachage à chaque service), 2 (taille, au
 * service), 15 (en-têtes embarqués), 17 (clé sans chaîne de requête), et la liaison « les octets hachés
 * sont les octets rendus ».
 */

import assert from "node:assert/strict";
import test from "node:test";

import {
  FICHIERS,
  ORIGINE,
  PROFIL_DE_CODE,
  PROFIL_DE_PAGE,
  configurer,
  installe,
  instancier,
  octets,
  sha256,
  texteDe,
} from "./support-sw-reserve.mjs";

test("un fichier listé est rendu depuis la réserve : mêmes octets, type et en-têtes de son profil", async () => {
  const sw = await installe(FICHIERS);
  sw.appels.length = 0;
  const { repondu, reponse } = await sw.requete("/main.mjs", { destination: "script" });
  assert.equal(repondu, true);
  assert.equal(reponse.status, 200);
  assert.equal(await texteDe(reponse), FICHIERS["/main.mjs"]);
  assert.equal(reponse.headers.get("Content-Type"), "text/javascript; charset=utf-8");
  assert.equal(reponse.headers.get("Cache-Control"), PROFIL_DE_CODE["Cache-Control"]);
  assert.deepEqual(sw.appels, [], "le service d'un fichier listé ne touche pas le réseau");
});

test("la page d'index est rendue avec CSP, COOP et X-Frame-Options EMBARQUÉS, jamais lus du réseau (garde 15)", async () => {
  // Le réseau « répond » à `/index.html` avec d'autres en-têtes : ils ne doivent pas être repris.
  const sw = await installe(
    FICHIERS,
    {},
    {
      "/index.html": {
        corps: FICHIERS["/index.html"],
        entetes: { "Content-Security-Policy": "default-src *" },
      },
    },
  );
  sw.appels.length = 0;
  for (const chemin of ["/index.html", "/"]) {
    const { reponse } = await sw.requete(chemin, { destination: "document" });
    assert.equal(reponse.status, 200, chemin);
    assert.equal(await texteDe(reponse), FICHIERS["/index.html"]);
    for (const [nom, valeur] of Object.entries(PROFIL_DE_PAGE)) {
      assert.equal(reponse.headers.get(nom), valeur, `${chemin} : ${nom}`);
    }
  }
  assert.deepEqual(sw.appels, [], "aucune requête réseau : les en-têtes viennent de la liste");
});

test("la clé est le CHEMIN EXACT : la chaîne de requête est sans effet, la casse et `//` sont refusés (garde 17)", async () => {
  const sw = await installe(FICHIERS);
  const avecRequete = await sw.requete("/runtime-worker.mjs?use-scheduling-api", {
    destination: "worker",
  });
  assert.equal(
    avecRequete.reponse.status,
    200,
    "le Worker de confiance est créé avec ?use-scheduling-api",
  );
  assert.equal(await texteDe(avecRequete.reponse), FICHIERS["/runtime-worker.mjs"]);
  for (const chemin of ["/MAIN.mjs", "//main.mjs", "/main.mjs/", "/Main.mjs", "/./main.mjs/x"]) {
    sw.appels.length = 0;
    const { reponse } = await sw.requete(chemin, { destination: "script" });
    assert.equal(reponse.status, 503, chemin);
    assert.ok(reponse.headers.get("X-Vault-Refus"), chemin);
    assert.deepEqual(sw.appels, [], `${chemin} : refusé sans toucher le réseau`);
  }
});

test("une entrée altérée DANS le cache est refusée au service, à chaque service (garde 1 : le hachage est recalculé)", async () => {
  const sw = await installe(FICHIERS);
  const cle = `${ORIGINE}/main.mjs`;
  const intact = sw.caches.get(sw.nomDuCache).get(cle);
  // Même taille, un octet retourné : seule l'empreinte le voit.
  const altere = Buffer.from(intact);
  altere[altere.length - 2] ^= 0xff;
  assert.equal(altere.byteLength, intact.byteLength);
  const avant = sw.compteurs.digest;
  assert.equal((await sw.requete("/main.mjs", { destination: "script" })).reponse.status, 200);
  assert.equal(
    sw.compteurs.digest,
    avant + 1,
    "chaque service recalcule le SHA-256 (pas de mémoïsation)",
  );
  sw.caches.get(sw.nomDuCache).set(cle, altere);
  const { reponse } = await sw.requete("/main.mjs", { destination: "script" });
  assert.equal(reponse.status, 503);
  assert.equal(reponse.headers.get("X-Vault-Refus"), "RESERVE_ALTEREE");
  assert.notEqual(
    await texteDe(reponse),
    Buffer.from(altere).toString("utf8"),
    "les octets altérés ne sont jamais rendus",
  );
});

test("une entrée dont la TAILLE diffère est refusée AVANT tout hachage (garde 2 : effet observable, pas présumé équivalent)", async () => {
  const sw = await installe(FICHIERS);
  const cle = `${ORIGINE}/main.mjs`;
  sw.caches
    .get(sw.nomDuCache)
    .set(cle, Buffer.concat([sw.caches.get(sw.nomDuCache).get(cle), octets("!")]));
  const avant = sw.compteurs.digest;
  const { reponse } = await sw.requete("/main.mjs", { destination: "script" });
  assert.equal(reponse.status, 503);
  assert.equal(reponse.headers.get("X-Vault-Refus"), "RESERVE_ALTEREE");
  assert.equal(
    sw.compteurs.digest,
    avant,
    "la taille anormale est refusée sans appel au hachage : le coût est borné",
  );
});

test("une entrée absente du cache est refusée sous RESERVE_INCOMPLETE, sans aller au réseau", async () => {
  const sw = await installe(FICHIERS);
  sw.caches.get(sw.nomDuCache).delete(`${ORIGINE}/main.mjs`);
  sw.appels.length = 0;
  const { reponse } = await sw.requete("/main.mjs", { destination: "script" });
  assert.equal(reponse.status, 503);
  assert.equal(reponse.headers.get("X-Vault-Refus"), "RESERVE_INCOMPLETE");
  assert.deepEqual(sw.appels, []);
});

test("les octets RENDUS sont les octets HACHÉS : une lecture tardive du cache ne les change pas", async () => {
  const sw = await installe(FICHIERS);
  const { reponse } = await sw.requete("/src/coquille/a.mjs", { destination: "script" });
  assert.equal(
    sha256(Buffer.from(await reponse.arrayBuffer())),
    sw.config.liste["/src/coquille/a.mjs"].sha256,
  );
});

test("un rejet transitoire de la lecture du cache est repris UNE fois, vérifié et compté (#479, ADR 0047)", async () => {
  const sw = await installe(FICHIERS);
  const entrees = sw.caches.get(sw.nomDuCache);
  const getOriginal = entrees.get.bind(entrees);
  let lectures = 0;
  entrees.get = (cle) => {
    lectures += 1;
    if (lectures === 1) throw new TypeError("Internal error");
    return getOriginal(cle);
  };
  sw.appels.length = 0;
  const avantDigest = sw.compteurs.digest;
  const { repondu, reponse, erreur } = await sw.requete("/main.mjs", { destination: "script" });
  assert.equal(erreur, undefined);
  assert.equal(repondu, true);
  assert.equal(reponse.status, 200);
  assert.equal(await texteDe(reponse), FICHIERS["/main.mjs"]);
  assert.equal(lectures, 2, "un seul essai supplémentaire après le premier rejet");
  assert.equal(
    sw.compteurs.digest,
    avantDigest + 1,
    "la vérification SHA-256 s'applique après reprise",
  );
  assert.deepEqual(sw.appels, [], "aucun repli réseau");
  assert.equal((await sw.message({ type: "journal" })).journal.reprisesLecture, 1);

  // Après reprise, des octets altérés restent refusés comme au premier essai.
  const cle = `${ORIGINE}/main.mjs`;
  const altere = Buffer.from(getOriginal(cle));
  altere[altere.length - 2] ^= 0xff;
  lectures = 0;
  entrees.get = () => {
    lectures += 1;
    if (lectures === 1) throw new TypeError("Internal error");
    return altere;
  };
  const apresAlteration = await sw.requete("/main.mjs", { destination: "script" });
  assert.equal(apresAlteration.reponse.status, 503);
  assert.equal(apresAlteration.reponse.headers.get("X-Vault-Refus"), "RESERVE_ALTEREE");
  assert.equal((await sw.message({ type: "journal" })).journal.reprisesLecture, 2);
});

test("un second rejet TypeError consécutif propage l'erreur d'origine après exactement deux essais (#479)", async () => {
  const sw = await installe(FICHIERS);
  const entrees = sw.caches.get(sw.nomDuCache);
  const panne = new TypeError("Internal error");
  let lectures = 0;
  entrees.get = () => {
    lectures += 1;
    throw panne;
  };
  sw.appels.length = 0;
  const { repondu, reponse, erreur } = await sw.requete("/main.mjs", { destination: "script" });
  assert.equal(repondu, true);
  assert.equal(reponse, null);
  assert.equal(erreur, panne, "le second rejet propage la même erreur sans la masquer");
  assert.equal(lectures, 2, "la reprise est strictement bornée à un seul réessai");
  assert.deepEqual(sw.appels, [], "aucun repli réseau");
  assert.equal((await sw.message({ type: "journal" })).journal.reprisesLecture, 1);
});

test("une erreur autre que TypeError n'est jamais reprise : un seul appel, aucune reprise comptée, erreur propagée (#479)", async () => {
  const sw = await installe(FICHIERS);
  const entrees = sw.caches.get(sw.nomDuCache);
  const autrePanne = new RangeError("panne autre");
  let lectures = 0;
  entrees.get = () => {
    lectures += 1;
    throw autrePanne;
  };
  sw.appels.length = 0;
  const { repondu, reponse, erreur } = await sw.requete("/main.mjs", { destination: "script" });
  assert.equal(repondu, true);
  assert.equal(reponse, null);
  assert.equal(erreur, autrePanne, "l'erreur d'un autre type est propagée telle quelle");
  assert.equal(lectures, 1, "aucune reprise hors TypeError");
  assert.equal((await sw.message({ type: "journal" })).journal.reprisesLecture, 0);
  assert.deepEqual(sw.appels, [], "aucun repli réseau");
});

test("corps qui rejette une fois puis deux : reprise unique couvrant arrayBuffer et propagation au second rejet (#479)", async () => {
  const sw = await installe(FICHIERS);
  const entrees = sw.caches.get(sw.nomDuCache);
  const getOriginal = entrees.get.bind(entrees);
  const arrayBufferOriginal = Response.prototype.arrayBuffer;
  const panne = new TypeError("Internal error");
  let lecturesMatch = 0;
  let lecturesCorps = 0;
  let echecsRestants = 1;
  entrees.get = (cle) => {
    lecturesMatch += 1;
    return getOriginal(cle);
  };
  Response.prototype.arrayBuffer = async function arrayBufferFactice() {
    lecturesCorps += 1;
    if (echecsRestants > 0) {
      echecsRestants -= 1;
      throw panne;
    }
    return arrayBufferOriginal.call(this);
  };
  try {
    sw.appels.length = 0;
    const unRejet = await sw.requete("/main.mjs", { destination: "script" });
    assert.equal(unRejet.erreur, undefined);
    assert.equal(unRejet.reponse.status, 200);
    assert.equal(
      Buffer.from(await arrayBufferOriginal.call(unRejet.reponse)).toString("utf8"),
      FICHIERS["/main.mjs"],
    );
    assert.equal(lecturesMatch, 2, "match est rappelé pour obtenir une réponse neuve");
    assert.equal(lecturesCorps, 2, "arrayBuffer est rejoué une seule fois");
    assert.deepEqual(sw.appels, []);
    assert.equal((await sw.message({ type: "journal" })).journal.reprisesLecture, 1);

    lecturesMatch = 0;
    lecturesCorps = 0;
    echecsRestants = 2;
    const deuxRejets = await sw.requete("/main.mjs", { destination: "script" });
    assert.equal(deuxRejets.repondu, true);
    assert.equal(deuxRejets.reponse, null);
    assert.equal(deuxRejets.erreur, panne, "le second rejet sur arrayBuffer propage l'erreur");
    assert.equal(lecturesMatch, 2, "borné à deux essais au total");
    assert.equal(lecturesCorps, 2, "borné à deux essais au total");
    assert.deepEqual(sw.appels, []);
    assert.equal((await sw.message({ type: "journal" })).journal.reprisesLecture, 2);
  } finally {
    Response.prototype.arrayBuffer = arrayBufferOriginal;
  }
});

test("double rejet pendant une installation : l'installation échoue sans retélécharger ni écraser (#479, ADR 0047)", async () => {
  const config = configurer(FICHIERS);
  const nom = `reserve-${config.identite}`;
  const reseau = Object.fromEntries(
    Object.entries(FICHIERS).map(([chemin, corps]) => [chemin, { corps }]),
  );
  reseau["/"] = { corps: FICHIERS["/index.html"] };
  const sw = instancier(config, {
    reseau,
    caches: { [nom]: { [`${ORIGINE}/main.mjs`]: FICHIERS["/main.mjs"] } },
  });
  const entrees = sw.caches.get(nom);
  const getOriginal = entrees.get.bind(entrees);
  entrees.get = (cle) => {
    if (cle === `${ORIGINE}/main.mjs`) throw new TypeError("Internal error");
    return getOriginal(cle);
  };
  const erreur = await sw.installer();
  assert.ok(erreur instanceof TypeError, "l'installation échoue sur lecture illisible");
  assert.deepEqual(
    sw.appels.filter((a) => a.chemin === "/main.mjs"),
    [],
    "une entrée illisible n'est pas retéléchargée comme si elle était absente",
  );
  assert.equal(sw.caches.has(nom), true, "le cache préexistant n'est pas supprimé");
});

test("double rejet pendant une réparation : la réparation rejette sans retélécharger ni écraser (#479, ADR 0047)", async () => {
  const sw = await installe(FICHIERS);
  const entrees = sw.caches.get(sw.nomDuCache);
  const getOriginal = entrees.get.bind(entrees);
  entrees.get = (cle) => {
    if (cle === `${ORIGINE}/main.mjs`) throw new TypeError("Internal error");
    return getOriginal(cle);
  };
  sw.appels.length = 0;
  await assert.rejects(
    () => sw.message({ type: "reparer" }),
    /Internal error/,
    "la réparation propage le rejet au lieu de traiter l'entrée comme manquante",
  );
  assert.deepEqual(sw.appels, [], "aucun retéléchargement réseau sur entrée illisible");
});

test("double rejet pendant `verifier` : ne compte pas l'entrée comme absente et rejette (#479, ADR 0047)", async () => {
  const sw = await installe(FICHIERS);
  const entrees = sw.caches.get(sw.nomDuCache);
  const getOriginal = entrees.get.bind(entrees);
  entrees.get = (cle) => {
    if (cle === `${ORIGINE}/main.mjs`) throw new TypeError("Internal error");
    return getOriginal(cle);
  };
  await assert.rejects(
    () => sw.message({ type: "verifier" }),
    /Internal error/,
    "verifier ne classe pas une entrée illisible dans manquants",
  );
});

test("témoin d'absence réelle : une entrée absente du cache n'est jamais rejouée (#479)", async () => {
  const sw = await installe(FICHIERS);
  const entrees = sw.caches.get(sw.nomDuCache);
  entrees.delete(`${ORIGINE}/main.mjs`);
  const getOriginal = entrees.get.bind(entrees);
  let lectures = 0;
  entrees.get = (cle) => {
    lectures += 1;
    return getOriginal(cle);
  };
  sw.appels.length = 0;
  const { reponse } = await sw.requete("/main.mjs", { destination: "script" });
  assert.equal(reponse.status, 503);
  assert.equal(reponse.headers.get("X-Vault-Refus"), "RESERVE_INCOMPLETE");
  assert.equal(lectures, 1, "une absence réelle ne déclenche aucune reprise");
  assert.equal((await sw.message({ type: "journal" })).journal.reprisesLecture, 0);
  assert.deepEqual(sw.appels, []);
});
