// Ce qui est publié sur chacune des DEUX origines de l'ADR 0002, et ce qui ne l'est pas.
//
// `docs/release-policy.md` exige que « les surfaces de mesure soient exclues de l'artefact publié »
// et ajoute que « la liste des chemins publiés est une décision de publication, tranchée par #45 ».
// C'est ce module qui la porte : chaque inclusion nomme sa raison d'être servie, chaque exclusion
// nomme le banc qu'elle retire. Une surface qui n'est ni incluse ni exclue est une SURPRISE, et
// `tests/unit/publication-arborescences.test.mjs` échoue dessus — c'est la seule manière qu'une
// liste écrite à la main ne dérive pas en silence à mesure que le dépôt grandit.
//
// Deux arborescences, jamais une. L'ADR 0002 fait vivre le document applicatif sur une origine
// distincte de la coquille ; les mélanger ici reviendrait à publier la frontière à plat.

import { ORIGINES } from "./publier-en-tetes.mjs";

/**
 * Sources d'un arbre. `depuis` est un chemin du dépôt, `vers` sa place dans l'arbre publié.
 *
 * `optionnel` distingue deux natures d'absence. Les artefacts v86 ne sont pas versionnés
 * (`vendor/v86/artefacts/` est ignoré par git, récupéré par `npm run vm:fetch`) : leur absence dans
 * un clone vierge est normale, elle n'est pas un défaut du dépôt. Elle reste en revanche une
 * publication INCOMPLÈTE, et l'inventaire le dit — voir `runtimeComplet`.
 *
 * @typedef {{ depuis: string, vers: string, role: string, optionnel?: boolean }} Source
 */

/** @type {readonly Source[]} */
export const SOURCES_COQUILLE = Object.freeze([
  Object.freeze({
    depuis: "public/favicon.ico",
    vers: "favicon.ico",
    role: "Icône du coffre, servie localement pour les onglets et les requêtes automatiques du navigateur.",
  }),
  Object.freeze({
    depuis: "public/index.html",
    vers: "index.html",
    role: "Document de la coquille de confiance. Servi sous la CSP stricte de l'ADR 0013.",
  }),
  Object.freeze({
    depuis: "public/main.mjs",
    vers: "main.mjs",
    role:
      "Script de page de la coquille (#161) : il établit le canal privilégié vers le Worker de " +
      "confiance AVANT tout document applicatif, encadre l'origine applicative et courtie le port " +
      "restreint. Il n'a aucun accès au volume.",
  }),
  Object.freeze({
    depuis: "public/runtime-worker.mjs",
    vers: "runtime-worker.mjs",
    role:
      "Worker de CONFIANCE (#161, ADR 0028). Il détient le handle OPFS exclusif et la clé de " +
      "volume développée ; ni l'une ni l'autre ne franchit un `postMessage` (ADR 0002).",
  }),
  Object.freeze({
    depuis: "public/runtime-worker-deverrouillage.mjs",
    vers: "runtime-worker-deverrouillage.mjs",
    role:
      "Le DÉVERROUILLAGE du Worker de confiance (#191) : enveloppe, clés, ouverture du volume. " +
      "Importé par `runtime-worker.mjs` et exécuté dans lui seul : la KEK et la clé de volume " +
      "qu'il manipule ne franchissent aucun `postMessage`.",
  }),
  Object.freeze({
    depuis: "public/capacite-du-worker.mjs",
    vers: "capacite-du-worker.mjs",
    role:
      "La CAPACITÉ du stockage tenue par le Worker de confiance (#231) : la sonde de l'OPFS, ses " +
      "réessais bornés et le constat d'un échec de lecture. Importé par `runtime-worker.mjs` et exécuté " +
      "dans lui seul ; il ne touche à aucun handle ni à aucune clé.",
  }),
  Object.freeze({
    depuis: "public/relais-du-worker.mjs",
    vers: "relais-du-worker.mjs",
    role:
      "Le RELAIS HTTP côté Worker de confiance (#192, ADR 0038). Il est importé par " +
      "`runtime-worker.mjs` et ne s'exécute que dans lui : il tient la porte HTTP de la session " +
      "guest et le bocal à cookies de la session Rails, dont aucun ne franchit un `postMessage`. " +
      "Il est publié par l'origine de CONFIANCE, et jamais par le territoire applicatif : c'est la " +
      "moitié privilégiée du relais, celle dont la coquille de cadre ne connaît que les réponses.",
  }),
  Object.freeze({
    depuis: "public/portabilite-du-worker.mjs",
    vers: "portabilite-du-worker.mjs",
    role:
      "SAUVEGARDER, RESTAURER et RÉVOQUER EN URGENCE côté Worker de confiance (#207, ADR 0039). " +
      "Importé par `runtime-worker.mjs` et exécuté dans lui seul : l'archive n'y circule que vers " +
      "la page de confiance, jamais vers le territoire applicatif.",
  }),
  Object.freeze({
    depuis: "public/battement-du-worker.mjs",
    vers: "battement-du-worker.mjs",
    role:
      "Le BATTEMENT du Worker de confiance pendant un geste long (#163, #192), sorti de " +
      "`runtime-worker.mjs` avec #207. Il ne porte qu'une corrélation, un rang et un instant.",
  }),
  Object.freeze({
    depuis: "public/derivation-worker.mjs",
    vers: "derivation-worker.mjs",
    role:
      "Worker de DÉRIVATION (#162, ADR 0029, décision 5). Il dérive une KEK d'une phrase par " +
      "Argon2id et meurt. Il ne touche ni l'OPFS, ni l'enveloppe, ni le volume : il existe parce " +
      "qu'Argon2id est un appel WebAssembly SYNCHRONE, et que le porter dans le Worker de " +
      "confiance y bloquait le dispatch des messages pendant deux secondes.",
  }),
  Object.freeze({
    depuis: "public/coquille",
    vers: "coquille",
    role:
      "Modules de BRANCHEMENT de `main.mjs` (#175) : canal privilégié et Worker de confiance, " +
      "frontière applicative, cycle de la page, verrouillage et fins d'onglet. Ils ne décident " +
      "rien — `src/coquille` reste seul maître — et ne détiennent aucune clé de volume.",
  }),
  Object.freeze({
    depuis: "src/coquille",
    vers: "src/coquille",
    role:
      "Contrat de messages, liste d'admission, liste de refus et dérivation de l'origine " +
      "applicative (#161). Chargés tels quels par la page ET par le Worker : le serveur expose " +
      "`/src/`, et les deux côtés de la frontière raisonnent ainsi sur la même table.",
  }),
  Object.freeze({
    depuis: "src/vm",
    vers: "src/vm",
    role: "Modules du runtime de volume : blocs, journal, manifeste, export, import, migration.",
  }),
  Object.freeze({
    depuis: "src/v86-adresses.mjs",
    vers: "src/v86-adresses.mjs",
    role:
      "Dérivation des ADRESSES des artefacts v86 depuis leur manifeste (#123). Publiée parce " +
      "qu'un chargeur servi par cette origine doit pouvoir dériver l'adresse sans emporter un " +
      "outil du dépôt : c'est ce qui permet qu'aucun chemin d'artefact ne soit écrit en dur.",
  }),
  Object.freeze({
    depuis: "artifacts/application.json",
    vers: "artifacts/application.json",
    optionnel: true,
    role:
      "DESCRIPTEUR de l'application servie par cette origine (#163, ADR 0030). Sans lui, la " +
      "coquille publiée reçoit un 404 et se déclare `applicationAbsente` : elle ne saurait ni quels " +
      "morceaux composent le disque système, ni leur empreinte, ni la graine à verser, ni la ligne " +
      "de commande du guest, ni l'identité que le manifeste du volume doit déclarer (v2 depuis " +
      "#236, ADR 0041). Il est OPTIONNEL comme les artefacts v86 — non " +
      "versionné, écrit par `npm run image:build` — et son absence rend l'arbre INCOMPLET, ce que " +
      "l'inventaire déclare au lieu de le taire. Il ne porte que du public : des noms " +
      "d'artefacts, des tailles et une ligne de commande, tous déjà dans le manifeste d'image. " +
      "Ce qu'il NOMME — les artefacts de l'image de référence, plus d'un gibioctet — n'est PAS " +
      "publié ici, et " +
      "c'est une décision : la chaîne de publication recopie et hache tout ce qu'elle émet, et un " +
      "arbre d'un gibioctet ferait passer `npm run check` de deux minutes à des dizaines pour " +
      "quiconque a construit l'image. Déposer les artefacts sur l'origine de confiance est une " +
      "obligation d'EXPLOITANT, mesurable seulement sur une origine réelle (#124–#126) ; la " +
      "conséquence est écrite dans l'ADR 0030 § Limites. `--avec-image` (`tools/publier-image.mjs`, " +
      "ADR 0050) les publie pour `publication.yml` : le défaut, celui de `npm run check`, ne change pas.",
  }),
  Object.freeze({
    depuis: "vendor/v86/artefacts",
    vers: "vendor/v86/artefacts",
    optionnel: true,
    role:
      "Émulateur v86 épinglé par l'ADR 0003, à des adresses qui nomment leur empreinte (#123). " +
      "Non versionné : `npm run vm:fetch` le récupère, DÉJÀ nommé par son empreinte — la copie " +
      "reste une copie, et le nom servi est celui du disque, du serveur de test et de la " +
      "publication à la fois.",
  }),
  Object.freeze({
    depuis: "vendor/v86/MANIFEST.json",
    vers: "vendor/v86/MANIFEST.json",
    role:
      "Épinglage des artefacts v86 : c'est lui qui rend leur provenance vérifiable, et c'est " +
      "l'INDIRECTION par laquelle un chargeur apprend les adresses (#123). Il ne relève donc pas " +
      "de la règle de cache immuable — voir `tools/serve-headers.mjs`.",
  }),
  Object.freeze({
    depuis: "vendor/v86/LICENSE-v86.txt",
    vers: "vendor/v86/LICENSE-v86.txt",
    role: "Licence BSD-2-Clause de v86, exigée par sa redistribution.",
  }),
  Object.freeze({
    depuis: "vendor/v86/LICENSE-bios.txt",
    vers: "vendor/v86/LICENSE-bios.txt",
    role: "Licence LGPL des BIOS redistribués avec l'émulateur.",
  }),
  Object.freeze({
    depuis: "vendor/argon2/argon2.wasm",
    vers: "vendor/argon2/argon2.wasm",
    role:
      "Argon2 de référence compilé en WebAssembly (#22, ADR 0021). Contrairement aux artefacts " +
      "v86 il est VERSIONNÉ : il est chargé à chaque déverrouillage par phrase, et un binaire " +
      "récupéré à la construction ferait dépendre l'ouverture d'un coffre d'un réseau.",
  }),
  Object.freeze({
    depuis: "vendor/argon2/MANIFEST.json",
    vers: "vendor/argon2/MANIFEST.json",
    role: "Épinglage de l'artefact Argon2id : provenance, version et empreinte, vérifiées deux fois.",
  }),
  Object.freeze({
    depuis: "vendor/argon2/LICENSE-argon2-browser.txt",
    vers: "vendor/argon2/LICENSE-argon2-browser.txt",
    role: "Licence MIT de l'empaquetage qui publie le binaire.",
  }),
  Object.freeze({
    depuis: "vendor/sigstore/verificateur-sigstore.mjs",
    vers: "vendor/sigstore/verificateur-sigstore.mjs",
    role:
      "Le VÉRIFICATEUR cryptographique Sigstore sans clé (#347, ADR 0059 § 9) : un module ESM unique, " +
      "construit de façon déterministe depuis `@sigstore/verify` et `@noble/*`, que `src/coquille/" +
      "verificateur-sigstore.mjs` importe à la demande. Il est SERVI par l'origine de confiance, et " +
      "épinglé par empreinte dans la réserve du Service Worker : la distribution signée se vérifie " +
      "HORS CONNEXION, sans aucun appel réseau externe.",
  }),
  Object.freeze({
    depuis: "vendor/sigstore/trusted_root.json",
    vers: "vendor/sigstore/trusted_root.json",
    role:
      "La RACINE de confiance Sigstore EMBARQUÉE (#347, ADR 0059 § 7) : autorités de certification " +
      "Fulcio, journaux Rekor et CT, obtenue par un client TUF complet. C'est la seule ancre de " +
      "confiance de la vérification : elle n'est jamais récupérée à l'exécution, et son empreinte est " +
      "confrontée à `vendor/sigstore/MANIFEST.json` avant publication.",
  }),
  Object.freeze({
    depuis: "vendor/sigstore/MANIFEST.json",
    vers: "vendor/sigstore/MANIFEST.json",
    role:
      "Épinglage du vérificateur Sigstore : paquets embarqués (version et intégrité npm), empreintes du " +
      "module et de la racine, provenance de la racine. Il rend la provenance du module VÉRIFIABLE.",
  }),
  Object.freeze({
    depuis: "vendor/sigstore/LICENCES.txt",
    vers: "vendor/sigstore/LICENCES.txt",
    role:
      "Les licences (MIT, Apache-2.0, BSD) des paquets embarqués dans le module vendu, exigées par " +
      "leur redistribution.",
  }),
  Object.freeze({
    depuis: "vendor/argon2/LICENSE-phc-winner-argon2.txt",
    vers: "vendor/argon2/LICENSE-phc-winner-argon2.txt",
    role: "Licence CC0-1.0 / Apache-2.0 de l'implémentation de référence redistribuée.",
  }),
]);

/**
 * Le territoire applicatif publie la COQUILLE DE CADRE, et rien d'autre (#192, ADR 0038).
 *
 * **Ce que cette table disait jusqu'ici, et pourquoi elle a changé.** Elle était VIDE, avec ce
 * motif : « l'ADR 0002 dit qu'en production le HTML applicatif est produit par le guest et relayé
 * par le proxy », donc l'origine applicative n'a rien à porter d'autre que sa configuration. Le
 * raisonnement était juste et il reste juste — mais il lui manquait sa conclusion : **le proxy doit
 * bien être servi par quelqu'un**, et ce quelqu'un ne peut être que cette origine-là. Un document
 * encadré qui n'existe pas ne relaie rien, et la coquille publiée recevrait un 404 là où
 * l'utilisateur attend son application.
 *
 * Ce qui est publié ici est donc exactement le PROXY, et jamais un artefact applicatif : le
 * courtier (`document-applicatif.html` et son module), le Service Worker qui intercepte, leur
 * contrat commun, et les trois modules de la coquille dont ils ont besoin pour parler le contrat de
 * messages. Ce que le guest rend, lui, n'est publié nulle part : il arrive par le port restreint, à
 * l'exécution, et n'a aucune existence dans l'arbre.
 *
 * **Le Service Worker est à la RACINE**, et ce n'est pas un choix de rangement : la portée maximale
 * d'un Service Worker est le répertoire de son script, sauf en-tête `Service-Worker-Allowed` que ce
 * dépôt refuse délibérément de servir. Pour intercepter `/`, il lui faut la racine.
 *
 * **Rien de ceci n'entre dans l'arbre de la COQUILLE.** L'ADR 0030 décision 4 refuse un Service
 * Worker sur l'origine de confiance, et `tests/unit/coquille-sans-service-worker.test.mjs` le
 * surveille — la coquille de cadre y est nommée fichier par fichier, avec l'exigence qu'elle ne
 * figure que dans CET arbre-ci.
 *
 * @type {readonly Source[]} */
export const SOURCES_APPLICATION = Object.freeze([
  Object.freeze({
    depuis: "public/favicon.ico",
    vers: "favicon.ico",
    role: "Icône publique du cadre applicatif, sans code ni accès au coffre ; évite un 404 sur cette origine.",
  }),
  Object.freeze({
    depuis: "public/document-applicatif.html",
    vers: "document-applicatif.html",
    role:
      "LE COURTIER : le document que la coquille encadre. Il s'annonce, reçoit le port restreint, " +
      "ne navigue jamais — l'octroi n'a lieu qu'une fois — et relaie vers le guest ce que le " +
      "Service Worker lui présente. Ce qu'il affiche de l'application vit dans un cadre imbriqué.",
  }),
  Object.freeze({
    depuis: "public/document-applicatif.mjs",
    vers: "document-applicatif.mjs",
    role: "Script de page du courtier : annonce, port, montage de la coquille de cadre.",
  }),
  Object.freeze({
    depuis: "public/service-worker-du-cadre.mjs",
    vers: "service-worker-du-cadre.mjs",
    role:
      "Le SERVICE WORKER de la coquille de cadre, à la racine parce que sa portée l'exige. Il " +
      "intercepte ce que le document servi demande et le fait relayer par le courtier. Il ne " +
      "CACHE rien, ne détient ni clé ni cookie, et s'efface — en laissant passer au réseau — dès " +
      "qu'aucun courtier n'est joignable.",
  }),
  Object.freeze({
    depuis: "public/cadre",
    vers: "cadre",
    role:
      "La coquille de cadre : le contrat interne qui relie le Service Worker au courtier, le courtier " +
      "lui-même, et la page de vidage avec la réponse qui efface (ADR 0068). Aucun n'est une " +
      "frontière — ils vivent tous dans le territoire du guest — et leur en-tête le dit.",
  }),
  Object.freeze({
    depuis: "src/coquille/contrat-du-vidage.mjs",
    vers: "src/coquille/contrat-du-vidage.mjs",
    role: "Le contrat de la page de vidage (ADR 0068), publié des deux côtés : deux chemins, deux messages, trois durées.",
  }),
  Object.freeze({
    depuis: "src/coquille/contrat-de-messages.mjs",
    vers: "src/coquille/contrat-de-messages.mjs",
    role:
      "Le CONTRAT de messages, publié des DEUX côtés de la frontière : un document applicatif ne " +
      "peut pas parler à la coquille sans le connaître, et il est public par construction " +
      "(ADR 0028 : ce que la coquille refuse ne dépend que du type reçu).",
  }),
  Object.freeze({
    depuis: "src/coquille/refus-de-coquille.mjs",
    vers: "src/coquille/refus-de-coquille.mjs",
    role: "Les codes de refus, que le contrat importe. Publics pour la même raison que lui.",
  }),
  Object.freeze({
    depuis: "src/coquille/origines-de-la-coquille.mjs",
    vers: "src/coquille/origines-de-la-coquille.mjs",
    role:
      "La garde de CHEMIN (`cheminSansDetour`), que le relais importe : la même règle pour le " +
      "document encadré et pour ce que le cadre demande (revue de sécurité de la PR #203, constat 4).",
  }),
  Object.freeze({
    depuis: "src/coquille/routage-du-cadre.mjs",
    vers: "src/coquille/routage-du-cadre.mjs",
    role:
      "Le ROUTAGE du Service Worker : quel courtier sert quelle requête, ou quel refus lisible. Pur, " +
      "éprouvé et muté ; il tient qu'aucune requête n'est servie par le courtier d'un autre coffre.",
  }),
  Object.freeze({
    depuis: "src/coquille/relais-http.mjs",
    vers: "src/coquille/relais-http.mjs",
    role:
      "Les décisions du relais. Le courtier en lit le juge de chemin, et le Service Worker la " +
      "liste des chemins qui lui appartiennent. Une COPIE de ces deux listes dans le territoire " +
      "applicatif aurait divergé de celle que la coquille applique — et c'est la coquille qui " +
      "refuse, pas le cadre : ce que le cadre en fait est une politesse, jamais une garantie.",
  }),
]);

/**
 * Contenu de la place tenante de l'origine applicative. Généré, pas copié : rien dans `public/` ne
 * lui correspond, et il ne faut pas qu'un banc finisse par en tenir lieu.
 */
export const PLACE_TENANTE_APPLICATION = `<!doctype html>
<html lang="fr" data-vault-place-tenante="true">
  <head>
    <meta charset="utf-8" />
    <title>Territoire applicatif — RailsBox Vault</title>
    <link rel="icon" href="/favicon.ico" type="image/vnd.microsoft.icon" />
  </head>
  <body>
    <main>
      <h1>Territoire applicatif</h1>
      <p id="place-tenante" role="status">
        Cette origine sert les documents rendus par le guest et relayés par le proxy (ADR 0002).
        Cette origine publie le PROXY — le courtier, son Service Worker et les modules qu'ils
        importent (ADR 0038) — ainsi que l'icône du cadre ; ce document-ci est une place tenante, présente
        pour que la frontière d'origine soit joignable et que le témoin d'en-têtes ait quelque chose
        à encadrer.
      </p>
    </main>
  </body>
</html>
`;

/**
 * Surfaces de `public/` et de `src/` délibérément RETIRÉES de la publication, avec leur motif.
 *
 * Le préfixe est comparé tel quel au chemin du dépôt, séparateurs `/`. Un préfixe qui ne se termine
 * pas par `/` désigne un fichier.
 */
export const EXCLUSIONS = Object.freeze([
  Object.freeze({
    prefixe: "public/csp/",
    motif:
      "Banc de la frontière CSP (#52, ADR 0013) : il sert des politiques ÉLARGIES pour les mesurer.",
  }),
  Object.freeze({
    prefixe: "public/spike/",
    motif:
      "Bancs des spikes #35 et #41. `public/spike/origin/` contient un document HOSTILE et un " +
      "Service Worker qui intercepte : le publier reviendrait à servir l'adversaire depuis " +
      "l'origine de confiance.",
  }),
  Object.freeze({
    prefixe: "public/vm/",
    motif:
      "Bancs de la machine virtuelle (#4, #6, #14, #16, #73…) : ils ouvrent des volumes, simulent " +
      "des coupures et exposent des commandes que le produit n'expose pas.",
  }),
  Object.freeze({
    prefixe: "public/compat.html",
    motif:
      "Sonde de capacités #2. Elle est EXEMPTÉE de la CSP de la coquille " +
      "(`tools/serve-headers.mjs`) : servie depuis l'origine de confiance, elle y ferait un trou.",
  }),
  Object.freeze({
    prefixe: "public/compat.mjs",
    motif: "Script de page de la sonde de capacités #2.",
  }),
  Object.freeze({
    prefixe: "public/compat-worker.mjs",
    motif: "Worker de la sonde de capacités #2.",
  }),
  Object.freeze({
    prefixe: "src/compat/",
    motif: "Contrat et vecteurs de la sonde de capacités #2 : rien du produit ne les importe.",
  }),
  Object.freeze({
    prefixe: "public/epreuve-distribution-worker.mjs",
    motif:
      "Worker de l'épreuve Chromium de la distribution signée (#347) : il charge le vérificateur dans un " +
      "Worker de module. Rien du produit ne l'importe.",
  }),
  Object.freeze({
    prefixe: "public/coquille-epreuve/",
    motif:
      "Fixture de l'épreuve de frontière #161 : une APPLICATION MALVEILLANTE qui tente la liste " +
      "complète des gestes interdits, et son Service Worker qui répond à la place du serveur. La " +
      "publier reviendrait à servir l'adversaire depuis l'origine qu'il attaque.",
  }),
  Object.freeze({
    prefixe: "src/spike/",
    motif:
      "Contrats des bancs de spike, dont la topologie de mesure `origin-topology.mjs` " +
      "(ports 4173/4174, documents hostiles). Ce n'est pas la topologie de production.",
  }),
]);

/** Racines du dépôt dont chaque fichier doit être soit publié, soit explicitement exclu. */
export const RACINES_SOUS_INVENTAIRE = Object.freeze(["public", "src"]);

/** @param {string} chemin chemin du dépôt, séparateurs `/` */
export function motifDExclusion(chemin) {
  const exclusion = EXCLUSIONS.find(
    ({ prefixe }) => chemin === prefixe || chemin.startsWith(prefixe),
  );
  return exclusion ? exclusion.motif : null;
}

/**
 * Ce chemin est-il publié, dans l'UN OU L'AUTRE des deux arbres ?
 *
 * Les deux, depuis #192 : l'arbre applicatif a cessé d'être vide, et une question qui n'aurait
 * interrogé que l'arbre de la coquille aurait réclamé un motif d'exclusion pour des fichiers
 * publiés — c'est-à-dire qu'elle aurait demandé d'écrire un motif faux pour passer au vert.
 *
 * @param {string} chemin chemin du dépôt, séparateurs `/`
 */
export function estPublie(chemin) {
  return [...SOURCES_COQUILLE, ...SOURCES_APPLICATION].some(
    ({ depuis }) => chemin === depuis || chemin.startsWith(`${depuis}/`),
  );
}

/** Publié par l'arbre de la COQUILLE, c'est-à-dire servi par l'origine de confiance. */
export function estPublieParLaCoquille(chemin) {
  return SOURCES_COQUILLE.some(
    ({ depuis }) => chemin === depuis || chemin.startsWith(`${depuis}/`),
  );
}

/** Publié par l'arbre APPLICATIF, c'est-à-dire servi par le territoire du guest. */
export function estPublieParLApplication(chemin) {
  return SOURCES_APPLICATION.some(
    ({ depuis }) => chemin === depuis || chemin.startsWith(`${depuis}/`),
  );
}

/**
 * Les deux arbres, dans l'ordre où ils sont construits. `origine` renvoie à la table d'en-têtes,
 * unique source de vérité de ce qui est servi.
 */
export const ARBRES = Object.freeze([
  Object.freeze({
    nom: "coquille",
    origine: ORIGINES.coquille,
    sources: SOURCES_COQUILLE,
    placeTenante: null,
    role: "Coquille de confiance et runtime (ADR 0002, origine de confiance).",
  }),
  Object.freeze({
    nom: "application",
    origine: ORIGINES.application,
    sources: SOURCES_APPLICATION,
    placeTenante: Object.freeze({ vers: "index.html", contenu: PLACE_TENANTE_APPLICATION }),
    role:
      "Territoire applicatif (ADR 0002, origine applicative). Il porte la COQUILLE DE CADRE " +
      "(#192, ADR 0038) — le proxy —, et jamais ce que le guest rend : cela arrive par le port " +
      "restreint, à l'exécution.",
  }),
]);

/** @param {string} nom */
export function arbre(nom) {
  const trouve = ARBRES.find((candidat) => candidat.nom === nom);
  if (!trouve) {
    const noms = ARBRES.map((candidat) => candidat.nom).join(", ");
    throw new Error(`Arbre inconnu : ${nom}. Valeurs admises : ${noms}.`);
  }
  return trouve;
}
