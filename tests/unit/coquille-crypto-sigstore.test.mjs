/**
 * Substitut synchrone de `node:crypto` pour le vérificateur Sigstore vendu (#347, ADR 0059 § 9,
 * fait 7 de l'expérience P2).
 *
 * `@sigstore/core` appelle `createPublicKey`, `createHash`, `verify` et `timingSafeEqual` de façon
 * SYNCHRONE ; WebCrypto est asynchrone. Le substitut s'appuie sur `@noble/curves` et
 * `@noble/hashes`. `node:crypto` sert ici d'ORACLE : chaque verdict du substitut est comparé au
 * sien, signatures valides comme altérées.
 *
 * Ce que ces épreuves tiennent :
 *  - ECDSA P-256 et P-384 (signature DER, S haut compris) et Ed25519 sont vérifiés comme OpenSSL ;
 *  - SHA-256/384/512 donnent les empreintes de `node:crypto` ;
 *  - RSA, une courbe inconnue, un DER tronqué ou un algorithme inconnu échouent FERMÉS ;
 *  - un verdict n'est jamais « vrai » par défaut : toute entrée illisible rend `false`.
 */

import assert from "node:assert/strict";
import nodeCrypto from "node:crypto";
import test from "node:test";

import substitut, {
  KeyObject,
  createHash,
  createPublicKey,
  timingSafeEqual,
  verify,
} from "../../src/coquille/crypto-sigstore-synchrone.mjs";

const DONNEES = Buffer.from("énoncé in-toto à signer");

function cle(type, options) {
  const { publicKey, privateKey } = nodeCrypto.generateKeyPairSync(type, options);
  return { publicKey, privateKey, spki: publicKey.export({ format: "der", type: "spki" }) };
}

const COURBES = [
  ["P-256", "prime256v1", "sha256"],
  ["P-384", "secp384r1", "sha384"],
];

for (const [nom, namedCurve, hash] of COURBES) {
  test(`ECDSA ${nom} : la signature DER de node:crypto est acceptée, comme par l'oracle`, () => {
    const { privateKey, spki, publicKey } = cle("ec", { namedCurve });
    const signature = nodeCrypto.sign(hash, DONNEES, privateKey);
    assert.equal(nodeCrypto.verify(hash, DONNEES, publicKey, signature), true);
    assert.equal(
      verify(hash, DONNEES, createPublicKey({ key: spki, format: "der", type: "spki" }), signature),
      true,
    );
  });

  test(`ECDSA ${nom} : un bit de signature ou de donnée changé est refusé`, () => {
    const { privateKey, spki } = cle("ec", { namedCurve });
    const k = createPublicKey({ key: spki, format: "der", type: "spki" });
    const signature = nodeCrypto.sign(hash, DONNEES, privateKey);
    const altereeSig = Buffer.from(signature);
    altereeSig[altereeSig.length - 1] ^= 1;
    assert.equal(verify(hash, DONNEES, k, altereeSig), false);
    assert.equal(verify(hash, Buffer.from("autre"), k, signature), false);
  });

  test(`ECDSA ${nom} : une signature à S HAUT est acceptée (OpenSSL l'accepte)`, () => {
    // noble refuse S haut par défaut (`lowS: true`) ; Go (Fulcio, Rekor) et OpenSSL ne l'exigent pas.
    const { privateKey, spki, publicKey } = cle("ec", { namedCurve });
    const k = createPublicKey({ key: spki, format: "der", type: "spki" });
    let trouve = false;
    for (let i = 0; i < 64 && !trouve; i += 1) {
      const donnees = Buffer.from(`essai ${i}`);
      const signature = nodeCrypto.sign(hash, donnees, privateKey);
      // DER : 30 len 02 lr r 02 ls s — on lit s, puis on le remplace par n - s (S haut).
      const lr = signature[3];
      const ls = signature[5 + lr];
      const s = BigInt(`0x${signature.subarray(6 + lr, 6 + lr + ls).toString("hex")}`);
      const n = BigInt(
        `0x${nom === "P-256" ? "ffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551" : "ffffffffffffffffffffffffffffffffffffffffffffffffc7634d81f4372ddf581a0db248b0a77aecec196accc52973"}`,
      );
      if (s * 2n >= n) continue; // on veut partir d'un S BAS pour le retourner en S haut
      const sHaut = n - s;
      const hex = sHaut.toString(16);
      const octets = Buffer.from(hex.length % 2 ? `0${hex}` : hex, "hex");
      const sDer = octets[0] & 0x80 ? Buffer.concat([Buffer.from([0]), octets]) : octets;
      const r = signature.subarray(4, 4 + lr);
      const corps = Buffer.concat([Buffer.from([2, lr]), r, Buffer.from([2, sDer.length]), sDer]);
      const haute = Buffer.concat([Buffer.from([0x30, corps.length]), corps]);
      if (corps.length > 127) continue;
      assert.equal(nodeCrypto.verify(hash, donnees, publicKey, haute), true, "oracle");
      assert.equal(verify(hash, donnees, k, haute), true);
      trouve = true;
    }
    assert.ok(trouve, "aucune signature à S bas trouvée en 64 essais");
  });
}

test("ECDSA : sans algorithme, la clé EC signe/vérifie en SHA-256 comme OpenSSL (DSSE)", () => {
  const { privateKey, spki, publicKey } = cle("ec", { namedCurve: "prime256v1" });
  const signature = nodeCrypto.sign(undefined, DONNEES, privateKey);
  assert.equal(nodeCrypto.verify(undefined, DONNEES, publicKey, signature), true, "oracle");
  const k = createPublicKey({ key: spki, format: "der", type: "spki" });
  assert.equal(verify(undefined, DONNEES, k, signature), true);
  assert.equal(verify(null, DONNEES, k, signature), true);
});

test("ECDSA : un hash incompatible avec la signature est refusé", () => {
  const { privateKey, spki } = cle("ec", { namedCurve: "prime256v1" });
  const k = createPublicKey({ key: spki, format: "der", type: "spki" });
  const signature = nodeCrypto.sign("sha256", DONNEES, privateKey);
  assert.equal(verify("sha384", DONNEES, k, signature), false);
  assert.equal(verify("sha512", DONNEES, k, signature), false);
});

test("Ed25519 : accepte la signature de node:crypto, refuse une signature ou un message altéré", () => {
  const { privateKey, spki } = cle("ed25519");
  const k = createPublicKey({ key: spki, format: "der", type: "spki" });
  const signature = nodeCrypto.sign(null, DONNEES, privateKey);
  assert.equal(verify(undefined, DONNEES, k, signature), true);
  assert.equal(verify(null, DONNEES, k, signature), true);
  const alteree = Buffer.from(signature);
  alteree[0] ^= 1;
  assert.equal(verify(null, DONNEES, k, alteree), false);
  assert.equal(verify(null, Buffer.from("autre"), k, signature), false);
});

test("Ed25519 : un algorithme de hachage nommé est refusé (pas de pré-hachage)", () => {
  const { privateKey, spki } = cle("ed25519");
  const k = createPublicKey({ key: spki, format: "der", type: "spki" });
  const signature = nodeCrypto.sign(null, DONNEES, privateKey);
  assert.equal(verify("sha256", DONNEES, k, signature), false);
});

test("Ed25519 : une signature à R NON CANONIQUE est refusée, comme OpenSSL (RFC 8032, pas ZIP-215)", () => {
  // A = l'identité (y = 1), S = 0, R = l'identité encodée NON canoniquement (y = p + 1) : l'équation
  // [S]B = R + [k]A tient, ZIP-215 l'accepte, un vérificateur strict la refuse.
  const spki = Buffer.concat([
    Buffer.from("302a300506032b6570032100", "hex"),
    Buffer.from([1, ...new Array(31).fill(0)]),
  ]);
  const rNonCanonique = Buffer.from([0xee, ...new Array(30).fill(0xff), 0x7f]);
  const signature = Buffer.concat([rNonCanonique, Buffer.alloc(32)]);
  const oracle = nodeCrypto.verify(
    null,
    DONNEES,
    nodeCrypto.createPublicKey({ key: spki, format: "der", type: "spki" }),
    signature,
  );
  assert.equal(oracle, false, "node:crypto refuse");
  assert.equal(verify(null, DONNEES, createPublicKey(spki), signature), false);
});

test("createPublicKey accepte un PEM et un SPKI en base64, comme @sigstore/core", () => {
  const { publicKey, spki, privateKey } = cle("ec", { namedCurve: "prime256v1" });
  const signature = nodeCrypto.sign("sha256", DONNEES, privateKey);
  const pem = publicKey.export({ format: "pem", type: "spki" });
  assert.equal(verify("sha256", DONNEES, createPublicKey(pem), signature), true);
  assert.equal(
    verify("sha256", DONNEES, createPublicKey(spki.toString("base64")), signature),
    true,
  );
  assert.equal(verify("sha256", DONNEES, createPublicKey(spki), signature), true);
});

test("createPublicKey refuse ce qu'il ne sait pas lire, sans rien deviner", () => {
  assert.throws(() => createPublicKey(Buffer.from([1, 2, 3])), /clé publique/);
  assert.throws(() => createPublicKey({ key: Buffer.alloc(0), format: "der", type: "spki" }));
  assert.throws(() =>
    createPublicKey({ key: Buffer.from([0x30, 0x80]), format: "der", type: "spki" }),
  );
  assert.throws(() =>
    createPublicKey({ key: new Uint8Array([0x30, 0x00]), format: "der", type: "spki" }),
  );
  assert.throws(() => createPublicKey(42));
  assert.throws(() => createPublicKey("-----BEGIN PUBLIC KEY-----\n!!!\n-----END PUBLIC KEY-----"));
});

test("createPublicKey refuse un SPKI suivi d'octets en trop, ou dont la clé n'est pas le dernier champ", () => {
  const { spki } = cle("ec", { namedCurve: "prime256v1" });
  assert.throws(() => createPublicKey(Buffer.concat([spki, Buffer.from([0])])), /clé publique/);
  // La SEQUENCE extérieure annonce moins que ce qui suit : le BIT STRING ne finit pas avec elle.
  const court = Buffer.from(spki);
  court[1] -= 1;
  assert.throws(() => createPublicKey(court.subarray(0, court.length - 1)), /clé publique/);
});

test("createPublicKey refuse un OID d'algorithme inconnu, même suivi d'une courbe connue", () => {
  const { spki } = cle("ec", { namedCurve: "prime256v1" });
  // id-ecDH (1.3.132.1.12) au lieu de ecPublicKey (1.2.840.10045.2.1), même courbe P-256, même point.
  const point = spki.subarray(spki.length - 68);
  const courbe = Buffer.from("06082a8648ce3d030107", "hex");
  const idEcDh = Buffer.from("06052b8104010c", "hex");
  const algorithme = Buffer.concat([
    Buffer.from([0x30, idEcDh.length + courbe.length]),
    idEcDh,
    courbe,
  ]);
  const corps = Buffer.concat([algorithme, point]);
  const autre = Buffer.concat([Buffer.from([0x30, corps.length]), corps]);
  assert.equal(createPublicKey(spki).asymmetricKeyType, "ec", "le témoin (ecPublicKey) se lit");
  assert.throws(() => createPublicKey(autre), /algorithme de clé publique non géré/);
});

test("createPublicKey refuse un BIT STRING SPKI à bits inutilisés non nuls (DER malformé)", () => {
  const { spki } = cle("ec", { namedCurve: "prime256v1" });
  const i = spki.length - 66; // l'octet « bits inutilisés » précède le point 0x04 || X || Y
  assert.equal(spki[i], 0, "témoin : 0 bit inutilisé");
  assert.equal(spki[i + 1], 4);
  assert.doesNotThrow(() => createPublicKey(spki));
  for (const inutilises of [1, 7, 8, 0x80]) {
    const mauvais = Buffer.from(spki);
    mauvais[i] = inutilises;
    assert.throws(() => createPublicKey(mauvais), /clé publique/, `inutilisés = ${inutilises}`);
  }
  const ed = cle("ed25519").spki;
  const mauvaisEd = Buffer.from(ed);
  mauvaisEd[ed.length - 33] = 1;
  assert.throws(() => createPublicKey(mauvaisEd), /clé publique/);
});

test("createPublicKey refuse un SPKI tronqué ou à structure invalide", () => {
  const { spki } = cle("ec", { namedCurve: "prime256v1" });
  assert.throws(() => createPublicKey(spki.subarray(0, spki.length - 3)));
  const mauvaise = Buffer.from(spki);
  mauvaise[0] = 0x31; // plus une SEQUENCE
  assert.throws(() => createPublicKey(mauvaise));
});

test("RSA échoue FERMÉ : la clé se lit, la vérification rend false", () => {
  const { privateKey, spki } = cle("rsa", { modulusLength: 2048 });
  const signature = nodeCrypto.sign("sha256", DONNEES, privateKey);
  const k = createPublicKey({ key: spki, format: "der", type: "spki" });
  assert.equal(verify("sha256", DONNEES, k, signature), false);
});

test("une courbe non gérée (P-521, secp256k1) échoue fermée", () => {
  for (const namedCurve of ["secp521r1", "secp256k1"]) {
    const { privateKey, spki } = cle("ec", { namedCurve });
    const k = createPublicKey({ key: spki, format: "der", type: "spki" });
    assert.equal(
      verify("sha256", DONNEES, k, nodeCrypto.sign("sha256", DONNEES, privateKey)),
      false,
    );
  }
});

test("verify ne lève jamais : signature illisible, hash inconnu, clé absente rendent false", () => {
  const { spki } = cle("ec", { namedCurve: "prime256v1" });
  const k = createPublicKey({ key: spki, format: "der", type: "spki" });
  assert.equal(verify("sha256", DONNEES, k, Buffer.from([1, 2, 3])), false);
  assert.equal(verify("sha256", DONNEES, k, Buffer.alloc(0)), false);
  assert.equal(verify("md5", DONNEES, k, Buffer.alloc(70, 1)), false);
  assert.equal(verify("sha256", DONNEES, null, Buffer.alloc(70, 1)), false);
  assert.equal(verify("sha256", DONNEES, { pas: "une clé" }, Buffer.alloc(70, 1)), false);
  assert.equal(verify("sha256", DONNEES, k, undefined), false);
});

test("createHash : SHA-256/384/512 égalent node:crypto, par fragments", () => {
  for (const algo of ["sha256", "sha384", "sha512"]) {
    const attendu = nodeCrypto.createHash(algo).update(DONNEES).update("suite").digest();
    const obtenu = createHash(algo).update(DONNEES).update(Buffer.from("suite")).digest();
    assert.ok(Buffer.isBuffer(obtenu) || obtenu instanceof Uint8Array);
    assert.equal(Buffer.from(obtenu).toString("hex"), attendu.toString("hex"));
  }
});

test("createHash : un algorithme inconnu lève (jamais d'empreinte devinée)", () => {
  assert.throws(() => createHash("md5"), /algorithme/);
  assert.throws(() => createHash("sha1"), /algorithme/);
});

test("timingSafeEqual : égalité, différence, longueurs différentes (lève comme Node)", () => {
  assert.equal(timingSafeEqual(Buffer.from("abc"), Buffer.from("abc")), true);
  assert.equal(timingSafeEqual(Buffer.from("abc"), Buffer.from("abd")), false);
  assert.equal(timingSafeEqual(Buffer.from("xbc"), Buffer.from("abc")), false, "premier octet");
  assert.equal(timingSafeEqual(Buffer.alloc(0), Buffer.alloc(0)), true);
  assert.throws(() => timingSafeEqual(Buffer.from("abc"), Buffer.from("abcd")), /longueur/);
});

test("KeyObject : instanceof, type de clé et export SPKI, comme @sigstore/core 4.x les lit", () => {
  for (const [type, options, attendu] of [
    ["ec", { namedCurve: "prime256v1" }, "ec"],
    ["ec", { namedCurve: "secp384r1" }, "ec"],
    ["ed25519", undefined, "ed25519"],
    ["rsa", { modulusLength: 2048 }, "rsa"],
  ]) {
    const { spki, publicKey } = cle(type, options);
    const k = createPublicKey({ key: spki, format: "der", type: "spki" });
    assert.ok(k instanceof KeyObject);
    assert.equal(k.asymmetricKeyType, publicKey.asymmetricKeyType);
    assert.equal(k.asymmetricKeyType, attendu);
    assert.equal(k.type, "public");
    assert.equal(k.export({ format: "der", type: "spki" }).toString("hex"), spki.toString("hex"));
  }
});

test("KeyObject : export d'un autre format refusé, état interne inaccessible, objet gelé", () => {
  const { spki } = cle("ed25519");
  const k = createPublicKey(spki);
  assert.throws(() => k.export({ format: "pem", type: "spki" }), /export/);
  assert.throws(() => k.export(), /export/);
  assert.deepEqual(Object.keys(k), []);
  assert.ok(Object.isFrozen(k));
  // une clé PKCS#1 (RSA) se déclare mais ne s'exporte pas
  const rsa = createPublicKey({ key: Buffer.from([1]), format: "der", type: "pkcs1" });
  assert.equal(rsa.asymmetricKeyType, "rsa");
  assert.throws(() => rsa.export({ format: "der", type: "spki" }), /export/);
  assert.equal(verify("sha256", DONNEES, rsa, Buffer.alloc(64)), false);
});

test("createHash accepte du texte, comme `crypto.digest` de @sigstore/core 4.x", () => {
  const attendu = nodeCrypto.createHash("sha256").update("abc").digest("hex");
  assert.equal(createHash("sha256").update("abc").digest().toString("hex"), attendu);
});

test("l'export par défaut porte exactement ce que @sigstore/core appelle", () => {
  assert.deepEqual(Object.keys(substitut).sort(), [
    "KeyObject",
    "createHash",
    "createPublicKey",
    "timingSafeEqual",
    "verify",
  ]);
});
