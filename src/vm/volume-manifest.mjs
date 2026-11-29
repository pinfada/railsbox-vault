// Manifeste versionné d'un volume (#10, puis #13 pour le format v2 ; `VAULT-PORT-001`,
// `VAULT-COMPAT-001`).
//
// Le manifeste est le DOCUMENT qui lie les trois identités indépendantes de `docs/release-policy.md`
// — versions du volume, du runtime et de l'application, identité — à sa géométrie. Ses structures
// v1 et v2 sont figées par les ADR 0007 et 0011, et le
// format ne dépend jamais implicitement de la version npm.
//
// Deux formats coexistent donc, et chacun est jugé par SA règle : v2 est le format écrit, v1 reste
// LISIBLE (donc exportable, restaurable et migrable) mais son écriture est refusée par
// `VAULT_MANIFEST_MIGRATION_REQUIRED` jusqu'à ce que `src/vm/volume-migration.mjs` l'ait migré.
//
// Ce module est PUR et déterministe : il ne lit ni OPFS, ni le temps, ni le réseau. La sérialisation
// est canonique (clés triées) pour qu'un même manifeste rende toujours les mêmes octets — condition
// d'une empreinte reproductible. Le calcul de l'empreinte du CONTENU du volume et l'export complet
// sont réservés à #11 ; la restauration inter-origine à #12 ; le détail des migrations à #13. Ici :
// la STRUCTURE, sa sérialisation, et la vérification de version/identité AVANT toute écriture.

import { SECTOR_SIZE, V86_BLOCK_SIZE, assertBlockGeometry } from "./block-geometry.mjs";
import { ALGORITHME } from "./format-chiffre/identite-logique.mjs";
import { MANIFEST_ERROR_CODES, ManifestError } from "./manifest-errors.mjs";
import { validerSchemasMultiples } from "./schemas-multiples.mjs";

/** Marqueur figé : distingue un manifeste Vault d'un objet JSON quelconque. Jamais modifié. */
export const MANIFEST_MAGIC = "railsbox-vault/volume-manifest";

/**
 * Version du format de volume que ce runtime écrit. Un entier, jamais dérivé de la version npm.
 *
 * v2 (#13, ADR 0011) ajoute un champ OBLIGATOIRE, `runtime.minWriter` : la version de runtime la
 * plus ancienne autorisée à écrire ce volume, DÉCLARÉE par le runtime qui l'écrit. v1 devinait ce
 * refus à partir du seul majeur SemVer — une heuristique que l'ADR 0007 signalait déjà comme à
 * revoir (risque n°2) et qui, en série `0.x`, ne peut RIEN refuser : `docs/release-policy.md` y
 * exprime une rupture d'API runtime par un incrément du MINEUR, si bien que les deux majeurs valent
 * 0 et que la comparaison est toujours fausse.
 *
 * v3 (#18, ADR 0016) ajoute un bloc OBLIGATOIRE, `volume` : l'identifiant OPAQUE du volume et le nom
 * de l'algorithme qui scelle ses secteurs. L'ADR 0015 avait constaté l'absence du premier — « aucun
 * champ ne distingue deux volumes de la même application » —, ce qui laissait la propriété P2
 * incomplète : deux volumes n'étaient séparés que par leur clé. Le second épingle `aes-256-gcm`,
 * suivant la règle d'agilité que l'ADR 0011 a posée pour l'empreinte : un second algorithme exigera
 * une version de format et un ADR, jamais une négociation à l'exécution.
 *
 * v4 (#182, ADR 0033) ne change AUCUN champ du manifeste : il change ce que le volume est. Les
 * secteurs ne sont plus scellés sous la DEK mais sous une clé du domaine `volume` qui en descend par
 * HKDF, la racine publie deux compteurs, l'en-tête du fichier porte `VLTVOL04`. Le manifeste bouge
 * tout de même, et il le faut : c'est lui, et lui seul, qui dit à un runtime s'il sait ouvrir ce
 * volume. Un manifeste resté en v3 au-dessus d'un fichier v4 ferait tenter l'ouverture sous la DEK,
 * c'est-à-dire produirait « sceau refusé » — « restaurez une sauvegarde » — pour un volume intact
 * qui demandait une migration.
 */
export const MANIFEST_FORMAT_VERSION = 4;

/** Format expérimental qui lie les schémas multiples à leur historique complet. */
export const FORMAT_MANIFESTE_MULTIBASES = 5;

/** Plus ancien format que ce runtime sait encore LIRE (donc exporter, restaurer et migrer). */
export const MIN_READABLE_FORMAT_VERSION = 1;

/** Premier format qui porte `runtime.minWriter`. En deçà, le champ n'existe pas. */
export const MIN_WRITER_FORMAT_VERSION = 2;

/** Premier format qui porte le bloc `volume`. En deçà, le volume n'a pas d'identité propre. */
export const MIN_VOLUME_FORMAT_VERSION = 3;

/**
 * Premier format dont les secteurs sont scellés sous une clé DÉRIVÉE, et non sous la DEK (#182).
 *
 * C'est la frontière que le produit refuse de franchir en lecture : un volume en deçà n'est lu que
 * par la migration (ADR 0033, décision 5, point 2).
 */
export const MIN_CLE_DERIVEE_FORMAT_VERSION = 4;

/**
 * SEUL algorithme de scellement admis par le format v3 — celui de l'ADR 0015, épinglé ici pour que
 * le manifeste et le modèle ne puissent pas diverger. Un manifeste qui nommerait autre chose serait
 * un volume affirmant une primitive qu'aucun code n'honore.
 */
export const VOLUME_ALGORITHM = ALGORITHME;

/** Forme TEXTUELLE de l'identifiant de volume : trente-deux hexadécimaux minuscules (ADR 0015). */
const IDENTIFIANT_VOLUME = /^[0-9a-f]{32}$/;

/**
 * SEUL algorithme d'empreinte du format de volume, v1 comme v2. Il est ÉPINGLÉ, et non simplement
 * « une chaîne non
 * vide » : le dépôt ne sait calculer que celui-là (`sha256-stream.mjs`). Accepter une autre étiquette
 * la rendrait persistante sans qu'aucun code ne l'honore — un manifeste affirmerait « sha-1 » pendant
 * que la vérification comparerait un SHA-256. Un second algorithme exigera une version de format.
 */
export const DIGEST_ALGORITHM = "sha-256";

/**
 * Plage de formats que ce runtime prend en charge par défaut. `current` est le format qu'il écrit ;
 * `minReadable` le plus ancien qu'il sait encore lire. Un appelant fournit la sienne à mesure que la
 * matrice de `docs/release-policy.md` grandit ; tant qu'il n'existe qu'un format, les deux valent 1.
 */
export const DEFAULT_SUPPORTED_FORMAT = Object.freeze({
  current: MANIFEST_FORMAT_VERSION,
  minReadable: MIN_READABLE_FORMAT_VERSION,
});

/** SemVer minimal (major.minor.patch, pré-version et métadonnées tolérées mais ignorées). */
const SEMVER =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;

/** Rend `{ major, minor, patch }` ou `null` si la chaîne n'est pas un SemVer valide. */
function parseSemVer(version) {
  if (typeof version !== "string") return null;
  const m = SEMVER.exec(version);
  if (m === null) return null;
  return { major: Number(m[1]), minor: Number(m[2]), patch: Number(m[3]) };
}

/**
 * Compare deux versions SemVer analysées. La pré-version est ignorée, comme à l'analyse : le dépôt
 * n'exprime pas de compatibilité d'écriture au niveau d'une pré-version.
 * @returns {number} négatif si `a` précède `b`, nul s'ils sont égaux, positif sinon
 */
export function compareSemVer(a, b) {
  const x = parseSemVer(a);
  const y = parseSemVer(b);
  if (x === null || y === null) {
    throw new TypeError(`Comparaison SemVer impossible : ${JSON.stringify([a, b])}.`);
  }
  return x.major - y.major || x.minor - y.minor || x.patch - y.patch;
}

/** Gèle en profondeur : un manifeste est immuable comme tout le reste du dépôt. */
function deepFreeze(value) {
  if (value && typeof value === "object") {
    for (const v of Object.values(value)) deepFreeze(v);
    Object.freeze(value);
  }
  return value;
}

/** Sérialisation canonique : clés triées récursivement, donc octets stables pour une même valeur. */
function canonicalize(value) {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value && typeof value === "object") {
    const out = {};
    for (const key of Object.keys(value).sort()) out[key] = canonicalize(value[key]);
    return out;
  }
  return value;
}

/**
 * Construit et gèle un manifeste à partir de champs bruts, au format demandé. Une entrée invalide
 * au moment de la
 * CRÉATION est une faute de programmation (`TypeError`/`RangeError`), pas un état de format : elle
 * n'atteint jamais le disque. La géométrie est validée par le contrat commun de #6.
 * @param {{ formatVersion?: number, runtime: object, app: object, volumeSize: number,
 *           identity?: object }} champs
 */
export function createManifest({
  formatVersion = MANIFEST_FORMAT_VERSION,
  runtime,
  app,
  volumeSize,
  identity = { algorithm: "sha-256", digest: null },
  volume,
} = {}) {
  if (!Number.isInteger(formatVersion) || formatVersion < 1) {
    throw new TypeError(`Version de format invalide : ${JSON.stringify(formatVersion)}.`);
  }
  const runtimeNorm = normalizeRuntime(runtime, null, formatVersion);
  const appNorm = normalizeApp(app, TypeError, formatVersion);
  const identityNorm = normalizeIdentity(identity, TypeError);
  const volumeNorm = normalizeVolume(volume, null, formatVersion);
  assertBlockGeometry(volumeSize);

  return deepFreeze({
    magic: MANIFEST_MAGIC,
    formatVersion,
    runtime: runtimeNorm,
    app: appNorm,
    geometry: { volumeSize, sectorSize: SECTOR_SIZE, blockSize: V86_BLOCK_SIZE },
    identity: identityNorm,
    ...(volumeNorm === null ? {} : { volume: volumeNorm }),
  });
}

/**
 * Rend un NOUVEAU manifeste qui porte l'INTENTION d'une migration vers `cible` (#236 T2, ADR 0042) :
 * inscrite AVANT le boot qui migre, elle interdit à toute ouverture suivante de rouvrir ces données
 * avec un code plus ancien que la cible, tant que le manifeste n'a pas suivi la migration.
 *
 * `schemaDuCoffre`, quand il est donné, est inscrit aussi : un coffre de T1 dont le schéma avait été
 * DÉDUIT le garde écrit, et sa reprise ne dépend plus d'un paquet précédent encore servi (revue de la
 * PR #249, constat 5).
 *
 * @param {ReturnType<typeof parseManifest>} manifeste
 * @param {{ version: string, schema: string }} cible
 * @param {string | null} [schemaDuCoffre]
 */
export function manifesteAvecIntention(manifeste, cible, schemaDuCoffre = null) {
  return createManifest({
    formatVersion: manifeste.formatVersion,
    runtime: manifeste.runtime,
    app: {
      ...manifeste.app,
      ...(schemaDuCoffre === null ? {} : { schema: schemaDuCoffre }),
      migration: {
        version: cible.version,
        schema: cible.schema,
        ...(cible.schemas === undefined ? {} : { schemas: cible.schemas }),
        ...(cible.empreinteInventaire === undefined
          ? {}
          : { empreinteInventaire: cible.empreinteInventaire }),
      },
    },
    volumeSize: manifeste.geometry.volumeSize,
    identity: manifeste.identity,
    ...(manifeste.volume === undefined ? {} : { volume: manifeste.volume }),
  });
}

/**
 * Rend un NOUVEAU manifeste, identique à celui-ci sauf son bloc `app` (#236 T2, ADR 0042) — et SANS
 * intention de migration : il n'est écrit que quand les données ont atteint ce schéma.
 *
 * C'est le seul geste qu'une mise à jour d'application fait au manifeste : la version et le schéma
 * CONSTATÉS changent, rien d'autre — ni le format, ni le runtime qui a le droit d'écrire, ni la
 * géométrie, ni l'identité du volume. L'identité de l'APPLICATION ne change jamais par ce chemin :
 * un coffre appartient à une application, et en changer n'est pas une mise à jour.
 *
 * @param {ReturnType<typeof parseManifest>} manifeste
 * @param {{ version: string, schema: string }} app
 */
export function manifesteAvecApplication(
  manifeste,
  { version, schema, schemas, empreinteInventaire },
) {
  if (manifeste.app.schemas !== undefined && schemas === undefined) {
    throw new TypeError(
      "Les schémas multiples constatés sont nécessaires pour mettre à jour ce manifeste.",
    );
  }
  return createManifest({
    formatVersion: manifeste.formatVersion,
    runtime: manifeste.runtime,
    app: {
      id: manifeste.app.id,
      version,
      schema,
      ...(schemas === undefined ? {} : { schemas, empreinteInventaire }),
    },
    volumeSize: manifeste.geometry.volumeSize,
    identity: manifeste.identity,
    ...(manifeste.volume === undefined ? {} : { volume: manifeste.volume }),
  });
}

/** Encode un manifeste en octets déterministes (empreinte reproductible). */
export function serializeManifest(manifest) {
  return new TextEncoder().encode(JSON.stringify(canonicalize(manifest)));
}

/**
 * Valide une entrée (octets, chaîne ou objet) et rend un manifeste GELÉ, ou lève une
 * `ManifestError` `VAULT_MANIFEST_MALFORMED`. Jamais un objet à moitié valide. Le marqueur et la
 * version de format forment le préambule figé : ils sont vérifiés d'abord, pour qu'un manifeste
 * reconnu mais d'un format futur soit ensuite REFUSÉ par `assertCompatible`, et non pris pour du
 * bruit. Les champs inconnus surnuméraires sont tolérés (compatibilité ascendante) ; le cœur exigé
 * par la version de format DÉCLARÉE l'est, lui, sans exception.
 * @param {Uint8Array | string | object} input
 */
export function parseManifest(input) {
  const raw = decodeInput(input);
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
    throw malformed("un manifeste doit être un objet JSON.", { received: typeof raw });
  }
  if (raw.magic !== MANIFEST_MAGIC) {
    throw malformed("marqueur de manifeste absent ou inconnu.", { magic: raw.magic ?? null });
  }
  if (!Number.isInteger(raw.formatVersion) || raw.formatVersion < 1) {
    throw malformed("version de format absente ou non entière.", {
      formatVersion: raw.formatVersion,
    });
  }
  const runtime = normalizeRuntime(raw.runtime, malformedThrower("runtime"), raw.formatVersion);
  const app = normalizeApp(raw.app, malformedThrower("app"), raw.formatVersion);
  const identity = normalizeIdentity(raw.identity, malformedThrower("identity"));
  const geometry = normalizeGeometry(raw.geometry);
  const volume = normalizeVolume(raw.volume, malformedThrower("volume"), raw.formatVersion);

  return deepFreeze({
    magic: MANIFEST_MAGIC,
    formatVersion: raw.formatVersion,
    runtime,
    app,
    geometry,
    identity,
    ...(volume === null ? {} : { volume }),
  });
}

/**
 * Verdict de compatibilité PUR (ne lève rien). Distingue lecture seule tolérée et écriture refusée.
 * `scope` vaut `"read"` quand le refus interdit déjà la lecture, `"write"` quand seule l'écriture est
 * refusée, `null` quand tout est permis.
 * @returns {{ readable: boolean, writable: boolean, refusal: string|null, scope: "read"|"write"|null }}
 */
export function evaluateCompatibility(manifest, expectations = {}) {
  const supported = expectations.supportedFormat ?? DEFAULT_SUPPORTED_FORMAT;

  if (manifest.formatVersion > supported.current) {
    return verdict(false, false, MANIFEST_ERROR_CODES.formatTooNew, "read");
  }
  if (manifest.formatVersion < supported.minReadable) {
    return verdict(false, false, MANIFEST_ERROR_CODES.formatTooOld, "read");
  }
  if (expectations.app && manifest.app.id !== expectations.app.id) {
    return verdict(false, false, MANIFEST_ERROR_CODES.identityMismatch, "read");
  }
  // Lisible à partir d'ici. Restent les refus qui ne bloquent QUE l'écriture.
  if (manifest.formatVersion < supported.current) {
    return verdict(true, false, MANIFEST_ERROR_CODES.migrationRequired, "write");
  }
  if (isRuntimeDowngrade(manifest, expectations)) {
    return verdict(true, false, MANIFEST_ERROR_CODES.runtimeDowngrade, "write");
  }
  return verdict(true, true, null, null);
}

/** Exige la LECTURE : lève si le format est futur, trop ancien, ou l'identité étrangère. */
export function assertReadable(manifest, expectations = {}) {
  const v = evaluateCompatibility(manifest, expectations);
  if (!v.readable) throw refusalError(v.refusal, manifest, expectations);
}

/** Exige l'ÉCRITURE : lève pour tout refus, lecture comme écriture (migration, downgrade compris). */
export function assertWritable(manifest, expectations = {}) {
  const v = evaluateCompatibility(manifest, expectations);
  if (!v.writable) throw refusalError(v.refusal, manifest, expectations);
}

/**
 * Chemin d'OUVERTURE EN ÉCRITURE (`SEC-UPDATE-001`) : lit le manifeste d'un volume et EXIGE une
 * identité et une version connues avant d'autoriser l'écriture. Un volume sans manifeste
 * (`manifestBytes` absent) est refusé — jamais d'écriture sur un support non identifié. Un manifeste
 * malformé ou incompatible propage son refus typé. Rend le manifeste validé en cas de succès.
 * @param {{ manifestBytes: Uint8Array | string | null | undefined, expectations?: object }} args
 */
export function assertVolumeWritable({ manifestBytes, expectations = {} } = {}) {
  if (manifestBytes === null || manifestBytes === undefined) {
    throw new ManifestError(
      MANIFEST_ERROR_CODES.unidentified,
      "Ouverture en écriture refusée : le volume ne porte aucun manifeste identifiable.",
    );
  }
  const manifest = parseManifest(manifestBytes);
  assertWritable(manifest, expectations);
  return manifest;
}

// --- interne ----------------------------------------------------------------------------------

function verdict(readable, writable, refusal, scope) {
  return { readable, writable, refusal, scope };
}

/**
 * Refus du DOWNGRADE d'écriture. Chaque format est jugé par SA propre règle :
 *
 * - à partir de v2, le volume DÉCLARE `runtime.minWriter` ; le refus est une comparaison, pas une
 *   supposition. C'est la règle qui compte, parce que c'est celle que les volumes que ce runtime
 *   écrit portent désormais ;
 * - un manifeste v1 n'a pas ce champ. Il conserve la règle v1 — « majeur du volume > majeur en
 *   cours » — au lieu d'une valeur inventée pour lui. En pratique elle ne s'applique qu'à un
 *   runtime dont le format courant est 1 : sinon `migrationRequired` refuse déjà l'écriture, plus
 *   tôt dans `evaluateCompatibility`.
 */
function isRuntimeDowngrade(manifest, expectations) {
  if (!expectations.runtime) return false;
  const running = parseSemVer(expectations.runtime.version);
  if (running === null) {
    throw new TypeError(
      `Version de runtime en cours invalide : ${JSON.stringify(expectations.runtime.version)}.`,
    );
  }
  if (typeof manifest.runtime.minWriter === "string") {
    return compareSemVer(expectations.runtime.version, manifest.runtime.minWriter) < 0;
  }
  const volume = parseSemVer(manifest.runtime.version);
  // Le manifeste a déjà été validé (SemVer garanti) ; ce garde-fou reste par prudence.
  if (volume === null) return false;
  return volume.major > running.major;
}

function decodeInput(input) {
  if (input instanceof Uint8Array) return parseJson(new TextDecoder().decode(input));
  if (typeof input === "string") return parseJson(input);
  if (input && typeof input === "object") return input;
  throw malformed("entrée de manifeste non décodable.", { received: typeof input });
}

function parseJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    throw malformed("JSON invalide.", {});
  }
}

function malformed(detail, context) {
  return new ManifestError(
    MANIFEST_ERROR_CODES.malformed,
    `Manifeste malformé : ${detail}`,
    context,
  );
}

/** Fabrique un « leveur » d'erreur MALFORMED pour un champ nommé, réutilisé par les normalisateurs. */
function malformedThrower(champ) {
  return (message) => {
    throw malformed(`champ « ${champ} » invalide : ${message}`, { champ });
  };
}

/**
 * Normalise le bloc `runtime`, dont la forme DÉPEND de la version de format. À partir de v2, le
 * champ `minWriter` est exigé : le volume déclare lui-même le plus ancien runtime autorisé à
 * l'écrire, au lieu que chaque ouverture le devine (ADR 0011).
 */
function normalizeRuntime(runtime, onError, formatVersion) {
  if (!runtime || typeof runtime !== "object") throwWith(onError, "runtime absent.", TypeError);
  if (parseSemVer(runtime.version) === null) {
    throwWith(onError, `version SemVer invalide : ${JSON.stringify(runtime.version)}.`, TypeError);
  }
  const artifact = runtime.artifact ?? null;
  if (artifact !== null && typeof artifact !== "string") {
    throwWith(onError, "artefact de runtime : chaîne ou null attendu.", TypeError);
  }
  if (formatVersion < MIN_WRITER_FORMAT_VERSION) {
    // Le champ n'existe pas avant v2. À la CRÉATION c'est une faute (`onError` absent) ; à la
    // relecture d'un manifeste v1, c'est un champ surnuméraire, toléré et ignoré comme les autres.
    if (runtime.minWriter !== undefined && typeof onError !== "function") {
      throwWith(
        onError,
        `« minWriter » n'existe qu'à partir du format ${MIN_WRITER_FORMAT_VERSION} ; ce manifeste déclare le format ${formatVersion}.`,
        TypeError,
      );
    }
    return { version: runtime.version, artifact };
  }
  if (parseSemVer(runtime.minWriter) === null) {
    throwWith(
      onError,
      `« minWriter » absent ou hors SemVer : ${JSON.stringify(runtime.minWriter)}. Le format ${formatVersion} l'exige : le plus ancien écrivain admis est déclaré, jamais deviné.`,
      TypeError,
    );
  }
  if (compareSemVer(runtime.minWriter, runtime.version) > 0) {
    throwWith(
      onError,
      `« minWriter » (${runtime.minWriter}) est plus récent que le runtime qui écrit (${runtime.version}) : ce volume s'interdirait à son propre auteur.`,
      TypeError,
    );
  }
  return { version: runtime.version, artifact, minWriter: runtime.minWriter };
}

/**
 * Normalise le bloc `volume`, qui n'existe qu'à partir du format v3 (#18, ADR 0016).
 *
 * `id` est l'identifiant OPAQUE du volume : seize octets tirés à la création, rendus par
 * trente-deux hexadécimaux MINUSCULES. La forme est vérifiée strictement plutôt que normalisée,
 * parce qu'elle entre TELLE QUELLE dans les données associées de chaque secteur (ADR 0015,
 * `identifiantVolumeEnTexte`) : une majuscule tolérée ici donnerait une autre étiquette là-bas,
 * c'est-à-dire un autre volume.
 *
 * `algorithm` est épinglé sur l'unique algorithme admis. Accepter une autre étiquette la rendrait
 * persistante sans qu'aucun code ne l'honore — un volume affirmerait « chacha20-poly1305 » pendant
 * que la vérification présenterait un AES-GCM.
 *
 * @returns {{ id: string, algorithm: string } | null} `null` avant v3, où le bloc n'existe pas
 */
function normalizeVolume(volume, onError, formatVersion) {
  if (formatVersion < MIN_VOLUME_FORMAT_VERSION) {
    // Avant v3 le bloc n'existe pas. À la CRÉATION, en fournir un est une faute ; à la relecture,
    // c'est un champ surnuméraire, toléré et ignoré comme les autres.
    if (volume !== undefined && typeof onError !== "function") {
      throwWith(
        onError,
        `« volume » n'existe qu'à partir du format ${MIN_VOLUME_FORMAT_VERSION} ; ce manifeste déclare le format ${formatVersion}.`,
        TypeError,
      );
    }
    return null;
  }
  if (!volume || typeof volume !== "object") {
    throwWith(onError, "bloc « volume » absent : le format v3 l'exige.", TypeError);
  }
  if (typeof volume.id !== "string" || !IDENTIFIANT_VOLUME.test(volume.id)) {
    throwWith(
      onError,
      `identifiant de volume invalide : ${JSON.stringify(volume.id)}. Trente-deux hexadécimaux minuscules sont exigés — la forme entre telle quelle dans les données associées de chaque secteur.`,
      TypeError,
    );
  }
  if (volume.algorithm !== VOLUME_ALGORITHM) {
    throwWith(
      onError,
      `algorithme de scellement non pris en charge : ${JSON.stringify(volume.algorithm)}. Cette version de format n'en admet qu'un : ${VOLUME_ALGORITHM}. Un second exigera une version de format et un ADR.`,
      TypeError,
    );
  }
  return { id: volume.id, algorithm: volume.algorithm };
}

/**
 * Le SCHÉMA d'une application : la version de sa dernière migration ActiveRecord, en chiffres
 * (`20260101000002`). QUATORZE chiffres au plus, sans zéro de tête — l'horodatage de Rails — :
 * c'est la même forme que le guest valide avant toute comparaison (`schema-du-volume.sh`), où un
 * nombre plus long déborderait l'entier de `dash` et désarmerait la comparaison (revue de sécurité
 * de la PR #249, constat 3).
 */
export const SCHEMA_APPLICATIF = /^(0|[1-9][0-9]{0,13})$/;

/**
 * Normalise le bloc `app`. Depuis #236 T2 (ADR 0042, note datée de l'ADR 0007), il peut porter
 * `schema` : le schéma CONSTATÉ des données que ce volume contient. Le champ est FACULTATIF et le
 * format de volume ne change pas — un volume installé avant lui ne le porte pas, et la règle qui le
 * lit alors (« inconnu, celui du paquet de même version, sinon refus ») appartient à la décision de
 * déphasage (`src/coquille/dephasage.mjs`), pas à ce module : il ne devine rien.
 *
 * Absent, il n'est PAS réécrit : la sérialisation canonique d'un manifeste d'avant reste octet pour
 * octet la même, et son empreinte aussi.
 *
 * `migration`, facultatif lui aussi, est l'INTENTION d'une mise à jour en cours : la CIBLE, `{ version,
 * schema }`, inscrite avant le boot qui migre et effacée quand le manifeste a suivi. Présente, elle dit
 * que les données peuvent être à un schéma INTERMÉDIAIRE, et seule la reprise de la mise à jour est
 * admise (ADR 0042) — par une version plus récente que celle du coffre (revue de la PR #249, constat 1).
 */
function normalizeApp(app, onError, formatVersion) {
  if (!app || typeof app !== "object") throwWith(onError, "application absente.", TypeError);
  if (typeof app.id !== "string" || app.id === "") {
    throwWith(onError, "identité d'application absente.", TypeError);
  }
  if (typeof app.version !== "string" || app.version === "") {
    throwWith(onError, "version d'application absente.", TypeError);
  }
  const normalise = { id: app.id, version: app.version };
  if (app.schema !== undefined) normalise.schema = schemaExige(app.schema, "schema", onError);
  if (app.schemas !== undefined)
    normalise.schemas = schemasExiges(app.schemas, normalise.schema, formatVersion, onError);
  if (app.schemas !== undefined || app.empreinteInventaire !== undefined)
    normalise.empreinteInventaire = empreinteInventaireExigee(
      app.empreinteInventaire,
      normalise.schemas,
      onError,
    );
  if (app.migration !== undefined)
    normalise.migration = normaliserIntention(
      app.migration,
      normalise.schemas,
      formatVersion,
      onError,
    );
  return normalise;
}

function normaliserIntention(cible, schemasDuVolume, formatVersion, onError) {
  if (!cible || typeof cible !== "object" || parseSemVer(cible.version) === null) {
    throwWith(
      onError,
      `« migration » d'application invalide : ${JSON.stringify(cible)}. La cible { version, schema } est exigée.`,
      TypeError,
    );
  }
  const migration = {
    version: cible.version,
    schema: schemaExige(cible.schema, "migration.schema", onError),
  };
  if (cible.schemas !== undefined)
    migration.schemas = schemasExiges(cible.schemas, migration.schema, formatVersion, onError);
  if ((schemasDuVolume === undefined) !== (migration.schemas === undefined)) {
    throwWith(
      onError,
      "Les schémas multiples du volume et de la migration doivent être présents ensemble.",
      TypeError,
    );
  }
  if (cible.schemas !== undefined || cible.empreinteInventaire !== undefined)
    migration.empreinteInventaire = empreinteInventaireExigee(
      cible.empreinteInventaire,
      migration.schemas,
      onError,
    );
  return migration;
}

function empreinteInventaireExigee(valeur, schemas, onError) {
  if (schemas === undefined || typeof valeur !== "string" || !/^[a-f0-9]{64}$/.test(valeur))
    throwWith(onError, "Empreinte de l'inventaire multiple absente ou invalide.", TypeError);
  return valeur;
}

function schemasExiges(schemas, schema, formatVersion, onError) {
  if (
    formatVersion < FORMAT_MANIFESTE_MULTIBASES ||
    !validerSchemasMultiples(schemas) ||
    schemas.primary !== schema
  ) {
    throwWith(
      onError,
      "Schémas multiples invalides : un format ultérieur et un schéma principal cohérent sont exigés.",
      TypeError,
    );
  }
  return { ...schemas };
}

/** Un schéma de la forme `SCHEMA_APPLICATIF`, ou le refus nommé. */
function schemaExige(valeur, champ, onError) {
  if (typeof valeur !== "string" || !SCHEMA_APPLICATIF.test(valeur)) {
    throwWith(
      onError,
      `« ${champ} » d'application invalide : ${JSON.stringify(valeur)}. Une version de migration est exigée : des chiffres, quatorze au plus, sans zéro de tête.`,
      TypeError,
    );
  }
  return valeur;
}

function normalizeIdentity(identity, onError) {
  if (!identity || typeof identity !== "object") throwWith(onError, "identité absente.", TypeError);
  if (identity.algorithm !== DIGEST_ALGORITHM) {
    throwWith(
      onError,
      `algorithme d'empreinte non pris en charge : ${JSON.stringify(identity.algorithm)}. Aucun format n'en connaît d'autre : ${DIGEST_ALGORITHM}.`,
      TypeError,
    );
  }
  const digest = identity.digest ?? null;
  if (digest !== null && typeof digest !== "string") {
    throwWith(onError, "empreinte : chaîne ou null attendu.", TypeError);
  }
  return { algorithm: identity.algorithm, digest };
}

/** Géométrie du manifeste : elle DOIT correspondre au contrat figé de #6, sinon c'est un malformé. */
function normalizeGeometry(geometry) {
  if (!geometry || typeof geometry !== "object") {
    throw malformed("géométrie absente.", {});
  }
  if (geometry.sectorSize !== SECTOR_SIZE || geometry.blockSize !== V86_BLOCK_SIZE) {
    throw malformed("géométrie incohérente avec le contrat de blocs figé.", {
      sectorSize: geometry.sectorSize ?? null,
      blockSize: geometry.blockSize ?? null,
    });
  }
  try {
    assertBlockGeometry(geometry.volumeSize);
  } catch (cause) {
    throw malformed(`taille de volume invalide : ${geometry.volumeSize}.`, {
      volumeSize: geometry.volumeSize ?? null,
      cause: cause.message,
    });
  }
  return { volumeSize: geometry.volumeSize, sectorSize: SECTOR_SIZE, blockSize: V86_BLOCK_SIZE };
}

/**
 * Applique `onError` s'il est fourni (contexte parse → MALFORMED), sinon lève l'erreur `Fallback`
 * (contexte création → `TypeError`). Deux appelants, deux natures d'erreur, un seul normaliseur.
 */
function throwWith(onError, message, Fallback) {
  if (typeof onError === "function") onError(message);
  throw new Fallback(message);
}

const REFUSAL_MESSAGES = Object.freeze({
  [MANIFEST_ERROR_CODES.formatTooNew]: "format de volume plus récent que ce runtime : refusé.",
  [MANIFEST_ERROR_CODES.formatTooOld]: "format de volume trop ancien pour ce runtime : refusé.",
  [MANIFEST_ERROR_CODES.migrationRequired]:
    "format antérieur : lecture tolérée, écriture refusée jusqu'à migration. Le refus n'est pas " +
    "administratif — un volume d'avant le format v3 n'a ni région d'authentification ni nonce, si " +
    "bien que le sceau d'un secteur n'aurait nulle part où aller (ADR 0016).",
  [MANIFEST_ERROR_CODES.runtimeDowngrade]:
    "volume écrit par un runtime plus récent : écriture refusée (downgrade dangereux).",
  [MANIFEST_ERROR_CODES.identityMismatch]:
    "l'application en cours ne possède pas ce volume : refusé.",
});

function refusalError(code, manifest, expectations) {
  const supported = expectations.supportedFormat ?? DEFAULT_SUPPORTED_FORMAT;
  return new ManifestError(code, `Compatibilité refusée : ${REFUSAL_MESSAGES[code]}`, {
    formatVersion: manifest.formatVersion,
    supportedFormat: { current: supported.current, minReadable: supported.minReadable },
    volumeRuntime: manifest.runtime.version,
    volumeMinWriter: manifest.runtime.minWriter ?? null,
    runningRuntime: expectations.runtime?.version ?? null,
    volumeApp: manifest.app.id,
    runningApp: expectations.app?.id ?? null,
  });
}
