# ADR 0059 — La distribution signée sans clé par l'éditeur : une identité épinglée, un refus, un plancher signé

- Statut : **en cours d'implémentation — tranche 1 livrée le 2026-12-04, tranches 2 et 3 le
  2026-12-07**. Tranche 1 (sans dépendance npm) : correctif § 5 sur le Worker en attente, noyau pur
  d'identité stricte et plancher signé `src/coquille/identite-editeur.mjs`, épinglage scellé
  `src/coquille/epinglage-editeur.mjs`, trois codes de refus et conduites. Tranche 2 : le
  **vérificateur cryptographique** vendu, la racine embarquée et leur composition avec la tranche 1
  (voir la première note du 2026-12-07, ci-dessous). Tranche 3 : le **câblage** — vérification avant
  le déphasage, plancher persisté, bundle rangé avec le descripteur scellé, `plancher` dans
  `image:manifest`, publication et réserve du Service Worker, épreuve Chromium (deuxième note du
  2026-12-07). Tranche 4 en qualification : **schéma d'URL
  `#ouvrir=github.com/<owner>/<repo>[&tag=vX.Y.Z]`** et `latest.json`, **relais de même origine**
  (`/distributions/github.com/...` + Pages Function + garde SW), **épinglage à la création** et
  affichage de l'éditeur vérifié (troisième note du 2026-12-07). **Reste à livrer** : signature dans
  `.github/workflows/`, rafraîchissement TUF en CI, parcours de migration des coffres anciens.
- Date : 2026-11-29
- Numéro : 0059 (0057 et 0058 sont pris par #363 et #364). Le 0053 est porté par la PR #352. Le 0054
  n'existe sur aucune branche, mais les ADR 0055 et 0056 l'ont sauté : il est laissé libre plutôt
  que deviné.
- Issue : [#347](https://github.com/pinfada/railsbox-vault/issues/347) (critique) · invariant
  `SEC-UPDATE-001` · bloque le gate « données sensibles »
- S'appuie sur l'expérience **C-K P2** : branche `experience/ck-p2-signature-sans-cle`, commit
  `36311af`, dossier `experiences/ck-p2-signature-sans-cle/`. Cette expérience est hors produit.
- **Amenderait**, s'il est accepté :
  l'[ADR 0042](0042-le-dephasage-de-versions-le-schema-decide-avant-le-boot.md) (« la signature de
  l'auteur du paquet », hors périmètre jusqu'ici, et le gel de version accepté « tant que les
  paquets ne sont pas signés ») ;
  l'[ADR 0046](0046-le-descripteur-scelle-et-le-demarrage-hors-connexion.md) (le descripteur scellé
  range aussi son bundle) ;
  l'[ADR 0048](0048-le-service-worker-de-la-coquille-sert-la-reserve-hors-connexion.md) § 8 et § 9
  (le plancher du Worker en attente). **Ne touche pas** : la CSP de la coquille
  ([ADR 0013](0013-csp-de-la-coquille-et-boucle-de-v86.md)) dans la voie recommandée, la CSP du
  cadre ([ADR 0052](0052-le-cadre-ne-peut-rien-envoyer-hors-de-son-origine.md)), le format du
  volume.

## Contexte

#347 établit que la coquille n'est authentifiée par rien. La coquille est le code qui reçoit la
phrase et détient les clés. Elle n'est authentifiée ni au premier chargement, ni à la mise à jour.
Le descripteur `/artifacts/application.json` et les images qu'il nomme viennent du même hébergeur.
Leurs SHA-256 prouvent que le descripteur et les octets sont cohérents. Ils ne prouvent pas qui les
a publiés. `SECURITY.md` le dit : « qui contrôle l'origine contrôle ce que la coquille installe et
boote ».

L'issue laisse trois décisions au mainteneur :

1. Où vit la clé de publication ? Quelle est la procédure de rotation et de révocation ?
2. Une version non signée est-elle **refusée**, ou seulement **signalée** ?
3. Le plancher annoncé par un Service Worker **en attente** doit-il cesser de compter comme une
   révocation établie ? (C'est le « constat, non tranché » de la note du 28/11 de l'ADR 0048. La
   recommandation antérieure était « oui ».) L'issue pose aussi une autre question : le premier
   chargement reste-t-il TOFU, et est-ce dit à l'utilisateur ? Le § 5 traite les deux.

L'expérience P2 a cherché une réponse à la décision 1 qui ne crée **aucune** clé à garder. Cet ADR
transforme son résultat en proposition.

**Le périmètre, dit d'emblée.** Cet ADR signe la **distribution** : le descripteur et, par leurs
empreintes, les images qu'il nomme. Il ne signe pas la **coquille**. Le vérificateur est servi par
l'hébergeur même qu'il doit surveiller. Une coquille piégée peut sauter la vérification. La section
« Ce que cet ADR ne résout PAS » en tire les conséquences.

## Note du 2026-12-07 — tranche 2 : le vérificateur cryptographique, ce qui est livré et ce qui change (#347)

**Livré.** Une vérification **hors connexion** d'un bundle Sigstore sans clé, contre la racine
`vendor/sigstore/trusted_root.json`, et sa composition avec la tranche 1 :

- `vendor/sigstore/verificateur-sigstore.mjs` : un module ESM **unique et autonome** (aucun
  `import`, aucun `require`, aucun module `node:` ; interface : `Verifier`, `toSignedEntity`,
  `toTrustMaterial`, `bundleFromJSON`, `TrustedRoot`). Il est **construit** par
  `tools/vendre-sigstore/construire.mjs` (esbuild, déterministe) à partir de `@sigstore/verify`, de
  ses dépendances et de `@noble/*`. Le manifeste `vendor/sigstore/MANIFEST.json` épingle chaque
  paquet embarqué à sa version et à son intégrité npm, le module à son SHA-256, la racine à son
  empreinte et à la date de son obtention. `tests/unit/vendor-sigstore.test.mjs` reconstruit le
  module et exige l'octet.
- `src/coquille/crypto-sigstore-synchrone.mjs` : le substitut synchrone de `node:crypto` (fait 7),
  ECDSA P-256/P-384, Ed25519 (RFC 8032 strict, pas ZIP-215), SHA-256/384/512. **RSA échoue fermé.**
  Jugé contre `node:crypto` comme oracle. `src/coquille/egalite-profonde-sigstore.mjs` remplace
  `util.isDeepStrictEqual`.
- `src/coquille/verificateur-sigstore.mjs` : `verifierBundleSigstore({ bundle, racine })` rend
  l'identité du certificat **vérifié** sous la forme que `verifierIdentiteEditeur` compare (émetteur
  1.8, runner 1.11, URL du dépôt 1.12, référence 1.14, **identifiant numérique 1.15**, SAN, Build
  Signer URI 1.9) et les sujets de l'énoncé. Aucune politique n'est passée à la bibliothèque (fait
  6), et `tests/unit/vendor-sigstore.test.mjs` échoue si `subjectAlternativeName:` ou `policy`
  apparaît dans `src/`.
- `src/coquille/racine-sigstore.mjs` : **pourquoi** une vérification a échoué. La bibliothèque rend
  la même erreur pour une AC absente, une AC close et une chaîne rompue ; le classement est donc
  fait **après l'échec**, sur la racine et le bundle : AC, puis Rekor, puis journal CT, à l'instant
  signé par Rekor. Il rend `RACINE_DE_CONFIANCE_DEPASSEE` (§ 7), distinct de
  `DISTRIBUTION_NON_SIGNEE`.
- `src/coquille/distribution-signee.mjs` : `verifierDistributionSignee(...)` joue, dans cet ordre,
  cryptographie → **sujet lié aux octets reçus** → identité stricte (+ version = étiquette) →
  plancher signé. La version et le plancher sont lus dans les octets **signés**, jamais d'un
  paramètre.

**Ce qui s'écarte de la lettre de l'ADR, et pourquoi.**

1. **`@sigstore/verify` 4.1.4**, et non la 3.1.1 mesurée par P2. La 4.x est la ligne maintenue et
   son `@sigstore/core` 4.x ajoute des contrôles Ed25519 stricts (point d'ordre faible, encodage non
   canonique). Elle exige un substitut un peu plus riche (`KeyObject`, `asymmetricKeyType`,
   `export`), couvert par les épreuves. **Poids : 277 Kio bruts, 65,8 Kio gzip** pour ≈ 54 Kio
   mesurés en P2 : le bundle n'est pas minifié au niveau des identifiants (relisible) et embarque le
   paquet `buffer`. Budget gardé : 80 Kio gzip.
2. **Le SET ET la preuve d'inclusion sont exigés**, là où la bibliothèque se contente de l'un OU de
   l'autre. Le SET date la signature (§ 7), la preuve la range dans le journal. Un bundle qui n'en
   porte qu'un est refusé avant toute cryptographie (`preuve-de-journal-incomplete`).
3. **Le sujet accepte SHA-256 et SHA-512** (toutes les empreintes connues du sujet doivent
   concorder). Les provenances npm réelles qui servent de fixtures nomment du SHA-512 ;
   `attest-build-provenance` nomme du SHA-256. Le sujet est lu dans l'énoncé in-toto **v1**
   seulement.
4. **`SUJET_ABSENT` rend `DISTRIBUTION_NON_SIGNEE`** (raison `sujet-absent`) : aucun refus «
   artefact altéré » n'existe au registre pour un **descripteur**, et le texte (« pas signée par
   l'éditeur ») est exact. À revoir si la tranche 3 préfère un code propre.
5. **La racine est obtenue à la main, une fois** (client TUF complet `@sigstore/tuf` 5.0.2, cache
   vide, le 2026-12-06 ; métadonnées TUF datées dans le manifeste), et non par la CI de publication
   de la coquille (§ 7). Ce rafraîchissement en CI, qui demande `@sigstore/tuf` comme dépendance de
   l'outillage, est reporté à la tranche 3.

**Ce que les épreuves prouvent, et ce qu'elles ne prouvent pas.**

- **Prouvé, sur de vrais bundles** : quatre provenances npm émises par GitHub Actions et consignées
  dans Rekor (`npm/node-semver`, `sigstore/sigstore-js`, `evanw/esbuild`, et `pnpm/pnpm` signé
  depuis `refs/tags/v12.26.0`) se vérifient hors connexion et rendent l'identité attendue, champ par
  champ ; signature, énoncé, certificat, SET, chemin et point de contrôle altérés, certificat
  greffé, chaîne rompue, clé publique à la place d'un certificat sont refusés ; une racine sans AC,
  à AC close, sans Rekor ou sans journal CT rend `RACINE_DEPASSEE`.
- **Non prouvé** : le chemin **positif complet** pour `pinfada/railsbox-vault` ou une application
  tierce. Aucun bundle réel n'est signé par `publication.yml` ni par `ouvrir-dans-un-coffre.yml`
  (annexe A, « jamais jouée »). Le positif de la composition est donc éprouvé avec un vérificateur
  injecté qui ne rend que ce que la vraie fonction rend ; la cryptographie et la liaison d'identité
  sont éprouvées séparément, sur les vrais bundles et sur les tables de la tranche 1. Restent non
  prouvés : Firefox et WebKit, Rekor v2, le relais (§ 8). Le verdict ne dépend pas de l'horloge de
  la machine (épreuvé : il est identique à l'an 1970 et à l'an 2100).
- **Campagne de mutation** `tools/muter-gardes-distribution-signee.mjs` : 69 mutants, tous tués.
- **Durcissements de revue (2026-12-07)** : `null` n'est pas « présent » en JSON protobuf (promesse,
  preuve d'inclusion et certificat exigent un objet non nul) ; le BIT STRING d'un SPKI exige 0 bit
  inutilisé ; un OID à arc tronqué, non minimal ou supérieur à 2³² − 1 est refusé, et son premier
  sous-identifiant multi-octets se décode (2.x).

**Ce qui restait (tranche 3).** Appeler `verifierDistributionSignee` avant `deciderLeDephasage` ;
ranger le bundle avec le descripteur scellé ; le champ `plancher` dans `image:manifest` ; l'écran de
création et la migration ; le schéma d'URL et `latest.json` ; le relais (§ 8) ; l'empreinte du
module vendu et de la racine dans la liste épinglée du Service Worker et l'inventaire (ADR 0017,
0048 § 3) ; le rafraîchissement TUF en CI. **Livré : le câblage, le plancher et la publication**
(note suivante) ; **reste : l'écran de création, la migration, le schéma d'URL, le relais et le
rafraîchissement TUF**, tranche 4.

## Note du 2026-12-07 — tranche 3 : le câblage, ce qui est livré et ce qui reste (#347)

La tranche 3 branche le vérificateur de la tranche 2 sur la décision de déphasage (ADR 0042), sans
dépendance npm nouvelle et **sans toucher à `.github/workflows/`**. Un coffre qui n'a pas d'éditeur
épinglé ne voit aucune différence : ni octets exacts demandés, ni bundle lu, ni racine chargée.

**Ce qui est livré.**

1. **Un seul ordre : signature, puis déphasage.** `src/coquille/distribution-du-demarrage.mjs` est
   appelé par `lireEtPreparer` (démarrage et mise à jour) et par `constaterPourLaPage`, **avant**
   `deciderLeDephasage` : un descripteur non signé par l'éditeur épinglé est refusé avant que le
   manifeste du volume ne soit lu, donc avant toute admission, installation ou migration. Les codes
   sont ceux de la tranche 1 : `DISTRIBUTION_NON_SIGNEE` (avec une raison nommée : `bundle-absent`,
   `sujet-absent`, `descripteur-illisible`, `descripteur-different`, `racine-illisible`,
   `epinglage-*`…), `EDITEUR_INATTENDU`, `RACINE_DE_CONFIANCE_DEPASSEE`, `applicationAnterieure`
   (version sous le plancher). Aucun code nouveau.
2. **Les octets sont ceux qui sont décidés.** `lireLeDescripteur({ distribution: true })` lit
   `application.json` en octets, en tire l'objet (jamais d'une seconde requête) et lit le bundle
   voisin `application.json.sigstore.json` (`redirect: "manual"`, absent = `null`). Avant de
   vérifier, la coquille exige que l'objet à décider égale la lecture des octets signés
   (`descripteur-different`).
3. **L'étiquette est celle de la version signée** : `v<application.version>` lue des octets, que le
   certificat doit porter exactement (`refs/tags/v…`, § 2). Un étiquette demandée par le lien
   (`#ouvrir=…@v1.2.0`) est la tranche 4.
4. **Deux formats persistants, tous deux facultatifs.**
   - `epinglage.scelle` : un fichier du magasin d'artefacts, à côté du descripteur scellé, au format
     de `epinglage-editeur.mjs` (magie `VLTEPN01`, HMAC sous une clé HKDF du coffre) — le **même
     mécanisme** que le descripteur scellé, comme le § 2 le demandait, ni `localStorage` ni
     IndexedDB. La rétention des artefacts et l'oubli du descripteur ne le touchent pas.
   - le descripteur scellé (`VLTDSC01`, version du format inchangée) porte, **seulement** quand le
     coffre est épinglé, `distribution: { octets: <base64>, bundle }` : les octets exacts signés et
     le bundle. Hors connexion, le descripteur rangé **repasse par la même vérification** ; un rangé
     sans bundle (rangé avant l'épinglage) est refusé. Un fichier d'avant s'ouvre sans ce champ ;
     une distribution mal formée, même scellée par le bon coffre, est refusée (`contenu`).
5. **Le plancher signé est persisté avant la décision et ne recule jamais.** Une version signée plus
   ancienne qui porte un plancher plus haut le relève même si elle est refusée (son plancher reste
   signé). Seul le démarrage écrit : le constat de la page ne persiste rien.
6. **Un épinglage qui existe mais ne s'ouvre pas refuse.** Sceau faux, format, contenu, ou lecture
   qui échoue : jamais « non épinglé ».
7. **`image:manifest --plancher X.Y.Z`** : SemVer strict, jamais supérieur à la version publiée (il
   revendiquerait sa propre révocation), sérialisé au premier niveau d'`application.json`, validé
   avant toute écriture. Sans l'option, le descripteur ne change pas d'un octet.
8. **Publication et réserve.**
   `vendor/sigstore/{verificateur-sigstore.mjs, trusted_root.json, MANIFEST.json, LICENCES.txt}`
   entrent dans l'arbre de la coquille (jamais dans l'arbre applicatif) ; la réserve du Service
   Worker les épingle par empreinte (la liste est calculée) ; `publier:check` confronte les
   empreintes du module et de la racine à `vendor/sigstore/MANIFEST.json` (un module ou une racine
   absents ou altérés est une **rupture**).

**Un défaut du module vendu, relevé par l'épreuve navigateur.** `@sigstore/protobuf-specs` écrit
`globalThis.Buffer.from(…)` : `inject` ne réécrit pas cette forme, et un navigateur ou un Worker n'a
pas de `Buffer` global. Sous Node, qui en a un, la tranche 2 ne le voyait pas ; sous Chromium, tout
bundle était refusé `bundle-illisible`. `construire.mjs` lie maintenant cette forme au paquet
`buffer` embarqué (`define`), sans poser de global. Épreuves : Node sans `Buffer` global (processus
à part) et Chromium — page **et Worker de module** — sur de vrais bundles, la racine lue de
`/vendor/sigstore/trusted_root.json` par le chargeur de produit.

**Limites assumées.**

- **L'absence du fichier d'épinglage vaut « non épinglé »** : c'est ce qui garde les coffres d'avant
  intacts. Qui peut supprimer un fichier de l'OPFS de l'origine ramène donc un coffre épinglé à «
  non épinglé ». Cet adversaire-là est celui qui sert déjà la coquille (§ « ne résout PAS ») ; la
  tranche 4 devra lier l'existence de l'épinglage à la création du coffre (écran, marqueur dans le
  manifeste du volume) pour que l'absence cesse d'être silencieuse.
- **Rien n'épingle encore en production** : la création du coffre (écran, TOFU, § 2) est la
  tranche 4. `rangerLEpinglage` est prêt, éprouvé, et n'a pas d'appelant produit.
- **Non prouvé** : le chemin positif complet pour `pinfada/railsbox-vault` (aucun bundle réel n'est
  signé par `publication.yml`) ; Firefox et WebKit ; le passage de `lu.distribution` jusqu'au
  rangement pendant un boot réel de la VM (`tests/e2e/`, hors de portée de ce poste, sans image). Le
  rangement lui-même, le magasin et le repli sont éprouvés.

**Ce qui reste (tranche 4, explicitement hors de cette PR).** Le schéma d'URL `#ouvrir=github.com/…`
et `latest.json` ; le relais distant (§ 8) ; l'écran de création et la migration ; la signature dans
`publication.yml` et `ouvrir-dans-un-coffre.yml` (**`.github/workflows/`**) ; le rafraîchissement
automatique de la racine TUF en CI (`@sigstore/tuf` comme dépendance d'outillage).

## Note du 2026-12-07 — tranche 4 : schéma d'URL, relais de même origine et épinglage à la création (#347)

La tranche 4 complète le chemin produit de la distribution signée côté coquille, Worker de confiance
et hébergeur Pages, sans nouvelle dépendance npm et sans toucher `.github/workflows/`.

1. **Schéma d'URL et parseur pur (`src/coquille/lien-distribution.mjs`, § 6 & annexe B).** Fragment
   `#ouvrir=github.com/<owner>/<repo>[&tag=vX.Y.Z]` à grammaire fermée (aucun `%`, aucun blanc ou
   caractère de contrôle, aucune clé inconnue ou répétée, hôte strictement `github.com/`, `<owner>`
   étiquette DNS valide sans tiret de bord, `<tag>` SemVer strict `vX.Y.Z`, refus sans requête
   réseau et sans écho). Compatibilité 100 % conservée avec le catalogue local `#ouvrir=<id>`
   (#368). `public/coquille/canal-de-confiance.mjs` efface le fragment de distribution via
   `history.replaceState` dès qu'il est lu, tout en préservant `#ouvrir=<id>`. Sans `&tag`,
   `src/coquille/descripteur-applicatif.mjs` lit `latest.json` (indication non signée, tag SemVer
   strict exigé) puis vérifie le descripteur signé contre cette étiquette.
2. **Relais de même origine (`src/coquille/relais-distribution.mjs`,
   `tools/pages-distributions-route.mjs`, `tools/preparer-pages-r2.mjs`,
   `tools/reserve/sw-coquille.js`, § 8).** Chemin de même origine
   `/distributions/github.com/<owner>/<repo>/<fichier>`, relayé vers
   `https://<owner>.github.io/<repo>/artifacts/<fichier>`. La Pages Function
   (`functions/distributions/[[chemin]].js`, déclarée dans `_routes.json`) n'admet que `GET`/`HEAD`,
   revalide `<owner>`, `<repo>`, `<fichier>`, n'envoie ni cookie ni en-tête client, exige
   `redirect: "manual"` (3xx amont → 502) et impose `Content-Type` +
   `Content-Security-Policy: default-src 'none'`. Côté coquille, `recupererParRelais` refuse toute
   redirection, toute origine tierce et tout type MIME exécutable. Le Service Worker
   (`sw-coquille.js`) applique exactement la même garde fermée qu'à `/artifacts/**`. La CSP de la
   coquille (`connect-src 'self'`) et celle du cadre restent inchangées.
3. **Vérification et épinglage à la création (`src/coquille/creation-epinglage.mjs`,
   `public/runtime-worker-deverrouillage.mjs`, `public/coquille/editeur-de-la-creation.mjs`, § 2).**
   Avant tout geste de création, le Worker de confiance vérifie le bundle Sigstore, extrait
   l'`idDepot` numérique (OID 1.15) du certificat vérifié, vérifie l'identité stricte et le
   plancher, et renvoie `distributionCreation` sur l'inventaire. L'écran de création affiche la
   plaque `#editeur-verifie` (dépôt, `idDepot`, version/tag, workflow, note TOFU sur l'origine de la
   coquille ; contraste WCAG 2.2 AA, `docs/parcours/relecture-p2.md` mis à jour). En cas de refus,
   la création est bloquée côté Worker et côté interface. Lors de la création valide,
   `scellerEpinglageDeCreation` scelle `epinglage.scelle` avec cette identité et le plancher signé
   initial avant l'effacement de la DEK ; à la réouverture sans fragment d'un coffre épinglé sur un
   dépôt tiers, `preparation-du-demarrage.mjs` relit automatiquement le relais de ce dépôt. Les
   coffres locaux sans lien de distribution restent 100 % rétrocompatibles (aucun `epinglage.scelle`
   écrit).

**Ce qui reste hors de cette tranche.** La signature dans `.github/workflows/` (`publication.yml` et
`ouvrir-dans-un-coffre.yml`) ; le rafraîchissement automatique de la racine TUF en CI ; le parcours
de migration des coffres anciens non épinglés (§ 3) ; un marqueur dans le manifeste du volume
empêchant la suppression silencieuse d'`epinglage.scelle`. La coquille elle-même reste non
authentifiée.

### Qualification de la tranche 4 et prérequis du lot CI (#347)

L'épreuve Chromium affiche l'éditeur, crée le coffre et retrouve le dépôt épinglé à la réouverture
sans fragment. Le cas nominal utilise un verdict cryptographique de conformité. Les bundles Sigstore
réels du dépôt vérifient la cryptographie et les refus, avec d'autres sujets et identités.

L'archive
[`distribution-demo`](https://github.com/pinfada/railsbox-vault/actions/runs/47464874352/artifacts/15909047373)
contient une image et un descripteur v3 `demo` 1.0.0, au préfixe `/artifacts/demo/`. Elle ne
contient ni `application.json.sigstore.json` ni `latest.json`. Le descripteur et le bundle de la
référence renvoient HTTP 404 à l'adresse GitHub Pages attendue par le relais.

La démonstration signée reste à qualifier. Le lot CI doit préparer les éléments suivants.

1. Construire l'application de démonstration à partir d'une étiquette `vX.Y.Z`. Générer le
   descripteur v3 avec `application.version` égal à `X.Y.Z` et `prefixeDesArtefacts` égal à
   `/distributions/github.com/<owner>/<repo>/` avant l'attestation. L'outil `image:manifest` produit
   actuellement `/artifacts/reference-image/`.
2. Attester les octets définitifs d'`application.json` depuis le workflow de l'éditeur admis au § 2,
   sur un runner GitHub hébergé et sur la référence `refs/tags/vX.Y.Z`. Conserver le bundle DSSE
   Sigstore à côté du JSON, sous `application.json.sigstore.json`. Vérifier le bundle et l'identité
   avec la racine TUF embarquée dans la coquille de démonstration.
3. Servir sur l'hébergement de démonstration le JSON, son bundle et les artefacts nommés dans le
   descripteur sous `https://<owner>.github.io/<repo>/artifacts/`, au même niveau et sans
   redirection. Servir aussi `latest.json` avec `{"tag":"vX.Y.Z"}` pour la réouverture sans fragment
   d'un coffre épinglé sur un dépôt tiers. Le relais de la coquille de démonstration doit être actif
   sur sa propre origine. Vérifier la disponibilité des artefacts v86 de la coquille et la capacité
   de l'hébergement à servir les artefacts éditeur, dont le rootfs compressé.
4. Sur l'environnement de référence et un profil Chromium neuf, suivre le lien réellement servi,
   vérifier l'éditeur affiché, créer puis rouvrir le coffre, et réussir la première action Rails.
   Mesurer du clic initial à cette action et vérifier le seuil de 60 s.

## Note du 2027-01-01 — la version installée démarre quand la nouvelle est refusée (#563)

Cette note réalise le paragraphe « L'état “en ligne, mise à jour refusée” » du § 3. Elle ne change
pas la décision. Jusqu'ici, un refus de la version servie arrêtait tout démarrage : l'hébergeur
pouvait priver la personne de son application en servant une version mal signée.

**Ce qui est livré.**

1. **La version installée est relue exactement comme hors connexion.** Quand la version servie est
   refusée par la vérification, `lireEtPreparer` et `constaterPourLaPage` ouvrent le descripteur
   scellé sous la clé du coffre. Ils revérifient sa signature, l'éditeur épinglé, le plancher et la
   version du volume. Cette lecture ne demande rien au réseau : les fichiers viennent du magasin.
2. **Rien de la version refusée ne sert.** Son descripteur n'est ni rangé ni décidé, et ses fichiers
   ne sont pas demandés. Une seule valeur en est retenue : le plancher, si l'éditeur l'a bien signé
   (§ 4). Il vaut aussitôt pour la version installée, même si son écriture échoue.
3. **Si la version installée ne passe pas, rien ne démarre.** C'est le cas d'un descripteur scellé
   absent, abîmé, sans bundle, lié à un autre dépôt, ou d'une version sous le plancher. Le refus dit
   est celui de la version servie, et le texte dit qu'aucune version vérifiée n'est utilisable.
4. **Un bandeau dit le refus en permanence**, avant et pendant l'usage de l'application
   (`bandeau-de-version-refusee.mjs`). Il ne dit jamais « à jour ». Il ne nomme la version installée
   que si elle tourne ou si « Démarrer » l'ouvrirait.
5. **Une migration interrompue** se reprend avec la version installée vérifiée, sur le geste de la
   personne. Si cette version ne peut pas la terminer, `MISE_A_JOUR_INTERROMPUE` est dit, et rien ne
   démarre.
6. **Une étiquette demandée par un lien** (`&tag=vX.Y.Z`) est exigée de la version installée aussi,
   comme hors connexion : un lien qui nomme une version n'en ouvre pas une autre.

**Le plancher et la cible portent sur le paquet démarré (relecture de la PR #583).** Deux défauts
plus anciens que ce ticket, présents en ligne et hors connexion, devenaient plus faciles à atteindre
sous une version refusée. Ils sont fermés dans la décision de déphasage, pour tous les chemins.

- La vérification ne jugeait que le paquet courant. « Plus tard » pouvait donc démarrer le paquet
  précédent sous le plancher signé, contre le § 4. Il n'est plus offert dans ce cas ; la mise à jour
  le reste.
- Une migration interrompue pouvait reprendre avec une version plus ancienne que celle qui avait
  commencé, à schéma égal. La reprise exige maintenant la version visée ou une plus récente
  ([ADR 0042](0042-le-dephasage-de-versions-le-schema-decide-avant-le-boot.md), note du 2027-01-01).

**Un défaut corrigé en route.** Le descripteur scellé d'une application lue par le relais
(`/distributions/github.com/<owner>/<repo>/`) était refusé à l'ouverture. Une telle application ne
démarrait donc pas non plus hors connexion. Le descripteur scellé est maintenant ouvert sous le
préfixe du dépôt demandé, par égalité stricte, et sous aucun autre.

**Ce que l'hébergeur garde.** Il peut toujours geler la version, et le bandeau rend ce gel visible
quand il passe par une version refusée. Il peut toujours bloquer l'application en répondant par une
erreur ou par un descripteur illisible (ADR 0046 : l'origine qui répond fait foi). Il peut aussi
servir une ancienne version signée, encore au-dessus du plancher mais plus ancienne que le volume :
l'ADR 0042 la refuse, et ce refus n'ouvre pas la version installée.

## Note du 2027-01-01 — la relecture du paquet rangé après « Plus tard » (#579)

Le point 2 de la tranche 3 exige que l'objet à décider égale la lecture des octets signés. Après «
Plus tard », le repli sans étiquette explicite peut aussi décider d'un objet qui égale exactement le
descripteur du paquet précédent dérivé de ces octets. Cela vaut hors connexion et quand la version
servie est refusée (§ 3). La signature du descripteur complet et l'identité de l'éditeur épinglé
sont revérifiées, et le plancher (§ 4) s'applique à la version du paquet précédent.

## Ce que l'expérience P2 a établi

Protocole et scripts : `experiences/ck-p2-signature-sans-cle/scripts/`. Résultats bruts :
`resultats/navigateur.json` et `resultats/tailles.json`.

1. **De vrais bundles Sigstore sans clé, émis par GitHub Actions, se vérifient HORS CONNEXION dans
   Chromium headless, sous une CSP stricte.** Les données sont des provenances npm réelles :
   `semver@7.7.3`, `@sigstore/verify@3.1.1`, `esbuild@0.28.2`. Elles viennent de trois dépôts
   différents. La page tourne sous `default-src 'none'; script-src 'self'; connect-src 'self'`. Le
   contexte est hors connexion, et une route bloque toute autre origine. Résultat : **0** requête
   hors origine, **17/17** cas conformes. Moteur : HeadlessChrome 156.0.8078.4.
2. **Ce qui est vérifié, hors réseau :**
   - la signature DSSE ;
   - la chaîne Fulcio jusqu'à la racine de confiance ;
   - le SCT du certificat, une entrée du journal CT ;
   - l'entrée Rekor : preuve d'inclusion et SET, embarqués dans le bundle ;
   - l'empreinte des octets reçus contre le sujet de l'énoncé in-toto.
3. **Coût.** Le vérificateur pèse **53 943 octets gzip** (186 683 octets bruts, 46 586 octets
   brotli). Le module se charge en 28 ms et la racine se prépare en 3 ms. Une vérification à chaud
   prend **≈ 22 ms**. Les plus gros paquets sont `@noble/curves` (42 Kio bruts) et
   `@sigstore/protobuf-specs` (36 Kio).
4. **La liaison d'identité se fait par ÉGALITÉ STRICTE, champ par champ.** Elle a lieu après la
   vérification cryptographique (`src/verifier-editeur.mjs`, `verifierIdentite`). Les champs
   comparés :
   - l'émetteur OIDC, égal à `https://token.actions.githubusercontent.com` ;
   - le SAN, égal au Build Signer URI (extension `1.3.6.1.4.1.57264.1.9`), qui vaut
     `https://github.com/<dépôt>/<workflow>@<réf>` ;
   - l'extension **1.11**, l'environnement du runner, qui doit valoir `github-hosted` ;
   - l'extension **1.12**, l'URL du dépôt ;
   - l'extension **1.14**, la référence ;
   - l'extension **1.15**, l'**identifiant numérique du dépôt**. Elle met en échec un dépôt supprimé
     puis recréé sous le même nom.
5. **Tous les cas négatifs sont refusés :**

   | Cas                                                                                                                                                                         | Refus                 |
   | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------- |
   | autre dépôt ; autre workflow ; dépôt préfixe (`node-semve`) ; tag exigé mais signé depuis `refs/heads/main` ; même nom, autre identifiant numérique                         | `IDENTITE_INATTENDUE` |
   | artefact substitué ; artefact altéré d'un bit                                                                                                                               | `SUJET_ABSENT`        |
   | énoncé DSSE réécrit ; signature altérée ; certificat d'un autre dépôt greffé ; preuve d'inclusion altérée ; SET altéré ; preuve d'inclusion retirée ; racine sans AC Fulcio | `SIGNATURE_INVALIDE`  |

6. **Piège : la politique `subjectAlternativeName` de `@sigstore/verify` est une expression
   régulière NON ANCRÉE.** La bibliothèque fait `signerIdentity.match(policyIdentity)`. Avec elle,
   `github.com/x/y` accepte `github.com/x/y-piege`, et un `.` vaut n'importe quel caractère. P2 ne
   s'en sert pas. Le produit ne s'en servira pas non plus, et une épreuve devra le tenir (§ 9).
7. **Un substitut synchrone de `node:crypto` est nécessaire** (`src/crypto-navigateur.mjs`).
   `@sigstore/core` appelle `createPublicKey`, `createHash`, `verify` et `timingSafeEqual` de façon
   synchrone. WebCrypto est asynchrone. Le substitut couvre ECDSA P-256 et P-384, Ed25519 et
   SHA-256/384/512, avec `@noble/curves` et `@noble/hashes`. **Il ne couvre pas RSA** : une
   vérification RSA échoue fermée.

**Les limites que P2 a trouvées.** Elles sont reprises dans les décisions qui les traitent :

- la coquille elle-même reste non authentifiée ;
- la première identité est TOFU, et un dépôt sosie obtient le même badge ;
- Sigstore n'a pas de révocation ;
- la racine de confiance expire. Les métadonnées TUF embarquées par `@sigstore/tuf` ont expiré le
  22/06/2026. Les rafraîchir demande un client TUF dans le navigateur ;
- les bundles Rekor v2 ne sont pas éprouvés ;
- la CSP de la coquille bloque un téléchargement depuis `*.github.io`.

## Décisions proposées

### 1. Réponse à la décision 1 : il n'y a pas de clé de publication à garder

**Proposition.** La distribution est signée **sans clé**, par Sigstore. Le workflow de publication
de l'éditeur obtient un jeton OIDC de GitHub Actions. Fulcio l'échange contre un certificat éphémère
(10 minutes) qui porte l'identité du workflow. La signature est consignée dans Rekor. Le bundle
(DSSE in-toto, certificat, entrée Rekor avec preuve d'inclusion et SET) est publié à côté du
descripteur. **Aucune clé longue n'existe** : ni chez l'hébergeur, ni dans la CI, ni chez le
mainteneur.

**Qui est l'éditeur.**

- Pour **l'application de référence**, l'éditeur est `pinfada/railsbox-vault` (dépôt n° 1343699083),
  et le workflow est `.github/workflows/publication.yml`, déclenché sur une étiquette.
- Pour une **application tierce**, l'éditeur est le dépôt de l'application. Son workflow est
  `.github/workflows/ouvrir-dans-un-coffre.yml` (annexe A).

**Ce qui se déplace, et vers qui.** La confiance ne disparaît pas. Elle change de mains :

| Ce qui décide d'une distribution acceptée  | Aujourd'hui                              | Avec cet ADR                                                                                                                                                                           |
| ------------------------------------------ | ---------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Qui peut publier des **données** acceptées | quiconque contrôle l'hébergeur du coffre | le seul workflow épinglé, sur une étiquette, dans le seul dépôt épinglé                                                                                                                |
| Le compte de l'éditeur                     | sans rôle                                | **critique** : qui pousse une étiquette dans le dépôt publie une version. Il faut une 2FA, des rulesets qui protègent les étiquettes `v*` et des relecteurs requis sur l'environnement |
| Le contenu du workflow                     | sans rôle                                | **critique** : le fichier, tel qu'il est au commit de l'étiquette, construit ce qui est signé. Ses actions sont épinglées par SHA                                                      |
| GitHub (émetteur OIDC, runners hébergés)   | sans rôle (pas d'usage de GitHub Pages)  | **tiers de confiance** : GitHub peut frapper un jeton pour n'importe quel dépôt. Un runner compromis signe ce qu'il veut                                                               |
| Fulcio (AC de Sigstore)                    | —                                        | **tiers de confiance** : une émission frauduleuse est possible. Elle est **détectable** par le journal CT, et le SCT est exigé                                                         |
| Rekor (journal de transparence)            | —                                        | **tiers de détection** : toute signature acceptée y est publique. L'éditeur peut surveiller son identité dans le journal (questions ouvertes)                                          |
| La racine TUF de Sigstore                  | —                                        | **tiers de confiance** : ses détenteurs de clés décident des AC et des journaux admis. Elle est embarquée par la coquille (§ 7)                                                        |
| **L'hébergeur du coffre**                  | **tout** : code et données               | **tout le code** (coquille, vérificateur, racine de confiance, logique d'épinglage), et **plus les données** tant que la coquille est honnête                                          |
| La CI de publication de l'hébergeur        | publie ce que le coffre installe         | ne peut plus produire une distribution acceptée sans l'identité de l'éditeur                                                                                                           |

**Ce que la décision 1 gagne.** Elle sépare **qui sert** de **qui signe**. Un hébergeur, un relais
ou un miroir compromis ne peut plus substituer, recomposer ou rejouer une distribution sans
l'identité épinglée, **tant que la coquille servie est la bonne**. Le « mélange de deux publications
sous un même descripteur », que `SECURITY.md` dit sans défense, est couvert : le descripteur signé
nomme chaque morceau par son empreinte (il tient déjà le rôle « snapshot » de TUF, ADR 0042).
L'hébergeur qui veut tromper le coffre doit maintenant **changer la coquille**. Ce changement est un
acte plus visible : l'inventaire et l'empreinte de racine de l'ADR 0017 sont comparables hors bande.

**Rotation.** Il n'y a pas de clé, donc pas de rotation de clé. Ce qui peut changer, c'est
l'**identité** : un renommage du dépôt, un transfert, un renommage du workflow. Le § 2 dit ce que
devient l'épinglage dans chaque cas. La règle proposée : un changement d'identité n'est accepté
**que** s'il est annoncé par une déclaration signée par l'**ancienne** identité. Sinon, la personne
fait un geste explicite, présenté comme une nouvelle première confiance. Cette règle est une
question ouverte.

**Révocation.** Sigstore n'a pas de révocation : une signature valide le reste. Une version signée
pendant une compromission du dépôt reste acceptable par tout coffre qui n'a pas vu de plancher plus
haut. La réponse proposée est le **plancher signé** du § 4. Il fonctionne par une nouvelle version,
jamais par un retrait de signature. Écrit comme limite.

### 2. L'identité épinglée à la création du coffre

**Ce qui est épinglé.** Un enregistrement de cinq champs :

| Champ      | Valeur                                                                                                                            | Comparé à                                     |
| ---------- | --------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------- |
| `depot`    | `<owner>/<repo>`, tel que validé par le schéma d'URL (§ 6)                                                                        | extension 1.12 = `https://github.com/<depot>` |
| `idDepot`  | l'identifiant numérique du dépôt, lu dans le **premier** bundle vérifié                                                           | extension 1.15, égalité de chaîne             |
| `workflow` | **fixé par le produit**, jamais par le lien (`.github/workflows/ouvrir-dans-un-coffre.yml` ; `publication.yml` pour la référence) | SAN et extension 1.9                          |
| `emetteur` | **fixé** : `https://token.actions.githubusercontent.com`                                                                          | extension 1.8                                 |
| `runner`   | **fixé** : `github-hosted`                                                                                                        | extension 1.11                                |

**Exception pour un projet de la liste (#621).** Son `idDepot` attendu vient de la liste de la
coquille, et non du premier bundle : [ADR 0067](0067-fabriquer-une-application-depuis-le-coffre.md),
décision 4.

**La règle de la référence (étiquette).**

- La référence signée (extension 1.14) doit valoir **exactement** `refs/tags/<tag>`. `<tag>` est
  l'étiquette demandée, au format `^v[0-9]+\.[0-9]+\.[0-9]+$`. Le préfixe `refs/tags/` ne suffit pas
  : une branche ou une autre étiquette est refusée.
- Le SAN et le Build Signer URI doivent valoir **tous deux**
  `https://github.com/<depot>/<workflow>@refs/tags/<tag>`.
- La **version** du descripteur doit être égale à `<tag>` sans le `v`. Sans cette règle, une
  étiquette `v2.0.0` pourrait signer un descripteur qui se dit `1.0.0`, ou l'inverse.
- La précédence SemVer de l'ADR 0042 s'applique ensuite, inchangée : elle refuse une version
  antérieure à celle déjà migrée dans le volume.

**Égalité stricte, jamais d'expression régulière.** La politique `subjectAlternativeName` de
`@sigstore/verify` n'est pas utilisée (fait 6). Une épreuve devra échouer si elle apparaît dans
`src/`.

**Où l'épinglage est rangé.** Dans l'état scellé du volume `application`, sous une clé du coffre.
C'est le même mécanisme que le descripteur scellé (ADR 0046 § 1), avec un domaine dédié. Le format
exact est à décider par une tranche de conception : il touche un format persistant. Il n'est jamais
rangé dans un stockage de l'origine sans sceau (`localStorage`, IndexedDB en clair). Sans sceau,
l'hébergeur pourrait le réécrire sans connaître la phrase.

**Ce que la personne voit à la création, et qui est TOFU.** Le premier bundle vérifié fixe
`idDepot`. L'écran de création le montre avant tout geste. Exemple de texte, à relire comme les
autres textes du parcours : « Éditeur : github.com/owner/repo (dépôt n° 123456). Ce coffre
n'acceptera que les versions publiées par ce dépôt. Vérifiez que c'est bien celui de l'application
que vous voulez. »

**Le sosie n'est pas arrêté, et le texte ne prétend pas l'arrêter.** Un dépôt
`github.com/0wner/repo` signe aussi bien que l'original. Son badge est identique. La signature
prouve « publié par ce dépôt », pas « ce dépôt est celui que vous croyez ». La seule défense est la
lecture du nom par la personne, à la création. Après la création, l'épinglage refuse le sosie.

**Les changements d'identité.**

- **Dépôt renommé ou transféré.** L'identifiant numérique ne change pas, selon la documentation de
  GitHub (lu, non mesuré). L'URL du dépôt change, et donc le SAN. L'égalité stricte sur `depot`
  refuse la version suivante. Voir la règle de rotation du § 1, question ouverte.
- **Dépôt supprimé puis recréé sous le même nom.** Il a un autre identifiant : **refusé**. C'est le
  but de l'extension 1.15.
- **Workflow renommé.** Il est fixé par le produit : un éditeur qui le renomme ne publie plus de
  version acceptée.

### 3. Réponse à la décision 2 : refusée, une fois l'identité épinglée

**Proposition.** Un coffre dont l'éditeur est épinglé **refuse** toute distribution qui n'est pas
signée par cette identité. Il n'y a ni contournement ni « installer quand même ». Le refus porte sur
l'**installation** et la **mise à jour**. Il n'efface rien et n'arrête pas la version déjà
installée.

**Pourquoi refuser et pas signaler.** Un signalement ne protège que la personne qui le lit et qui le
comprend. Le scénario de #347 est un hébergeur compromis : il sert aussi le texte du signalement. Le
produit a déjà fait ce choix pour le Service Worker (ADR 0048 § 7, Q1) : un seul chemin de code, une
liaison inconditionnelle, et un coût d'accès écrit. Un mode « non signé mais signalé » serait un
second mode du produit, avec sa propre garde et ses propres épreuves.

**Ce que voit une version non signée ou mal signée.** Il y a trois refus typés. Les noms sont
indicatifs : ils iront au registre `refus-de-coquille.mjs`.

| Code proposé (`VAULT_COQUILLE_…`) | Cas                                                                                                | Ce que la personne lit (indicatif)                                                                                                                                                  |
| --------------------------------- | -------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `DISTRIBUTION_NON_SIGNEE`         | aucun bundle, bundle illisible, ou `SIGNATURE_INVALIDE`                                            | « Une nouvelle version est proposée, mais elle n'est pas signée par l'éditeur de ce coffre. Elle n'est pas installée. Votre version actuelle et vos données ne sont pas touchées. » |
| `EDITEUR_INATTENDU`               | `IDENTITE_INATTENDUE`, version ≠ étiquette                                                         | « Cette version est signée par un autre éditeur que celui de ce coffre (github.com/owner/repo, n° 123456). Elle n'est pas installée. »                                              |
| `RACINE_DE_CONFIANCE_DEPASSEE`    | la racine embarquée ne connaît pas l'AC ou le journal du bundle, ou leur période de validité (§ 7) | « Cette coquille est trop ancienne pour vérifier la nouvelle version. Elle n'est pas installée. Votre version actuelle continue de fonctionner. »                                   |

Le cas `SUJET_ABSENT` (octets reçus différents de ceux qui ont été signés) relève d'un refus
existant : l'artefact altéré du magasin (ADR 0044, ADR 0046).

**L'état « en ligne, mise à jour refusée ».** La version installée démarre depuis le descripteur
scellé, comme hors connexion (ADR 0046). Le bandeau dit le refus en permanence. Il ne dit jamais « à
jour ».

**La migration d'un coffre créé AVANT cette fonction.** Ce coffre n'a pas d'épinglage. Proposition :

1. **Tant que l'hébergeur ne sert aucun bundle**, le coffre fonctionne comme aujourd'hui. Il porte
   une indication permanente : « Éditeur non vérifié : ce coffre fait confiance à son hébergeur pour
   les versions de l'application. » C'est l'état actuel, enfin dit.
2. **Au premier descripteur servi AVEC un bundle valide**, le coffre propose l'épinglage. Il montre
   l'identité, comme à la création (§ 2). La personne confirme par un geste explicite et distinct.
   L'épinglage n'est **jamais** silencieux : à ce moment-là, c'est l'hébergeur qui présente
   l'identité, et le geste est une première confiance (TOFU) au même titre que la création.
3. **Après l'épinglage**, la règle de refus s'applique.
4. **Si la personne refuse d'épingler**, le coffre reste dans l'état 1, et l'indication reste.
   Question ouverte : faut-il une date après laquelle un coffre non épinglé ne reçoit plus de mise à
   jour ?
5. **Pour l'application de référence**, l'identité attendue est connue du produit. La coquille peut
   épingler sans question si l'identité du bundle est celle que la coquille embarque. Cette identité
   est servie par l'hébergeur avec la coquille : c'est la même confiance que la coquille, ni plus ni
   moins.

Le retour en arrière d'un épinglage (« désépingler ») n'est pas offert. Changer d'éditeur, c'est
créer un autre coffre et y restaurer une sauvegarde.

### 4. La révocation par l'auteur : un plancher signé

**Le plancher vit dans le descripteur signé.** Le descripteur reçoit un champ `plancher`, une
version SemVer. Ce champ est couvert par la signature, puisque l'énoncé in-toto nomme l'empreinte du
descripteur. Il signifie : « aucune version antérieure à celle-ci ne doit plus être installée ni
démarrée ».

**Le coffre garde le plus haut plancher signé qu'il a vu.** La valeur est rangée dans l'état scellé
du volume, à côté de l'épinglage. Elle est **monotone** : elle ne baisse jamais, comme l'état de
révocation de l'ADR 0048 § 7, mais en persistant au-delà de la vie de la page.

**Ses effets.**

- Une distribution de version inférieure au plancher vu est **refusée**, même correctement signée.
  Cela couvre le rejeu d'une ancienne version signée par un hébergeur qui la ressert.
- Si la version **installée** est inférieure au plancher vu, l'**application** ne démarre plus. Le
  coffre se déverrouille, la sauvegarde et l'export restent offerts, et la mise à jour est proposée.
  Le texte proposé : « L'éditeur a retiré cette version. Mettez à jour l'application avant de
  l'ouvrir. Vos données restent accessibles pour une sauvegarde. »

**Comment l'auteur révoque.** Il publie une nouvelle version, par une étiquette, avec le même
workflow, et un `plancher` relevé. Exemple : une version `v1.4.1` qui porte `plancher: 1.4.1`
révoque toutes les versions antérieures. C'est le seul chemin, et il garde une seule identité et une
seule règle de référence. Son coût : une distribution complète à construire, image comprise.

**Ce que le plancher signé ne fait pas.**

- **Il ne voit rien hors connexion**, ni rien que l'hébergeur cache. Un coffre qui n'a jamais reçu
  `v1.4.1` accepte encore `v1.4.0`, signée et révoquée. C'est le **gel de version** (attaque «
  freeze » de TUF). L'ADR 0042 l'acceptait « tant que les paquets ne sont pas signés ». Avec la
  signature, il faut le borner. Une borne demande une **fraîcheur signée** (un champ `expires`
  re-signé périodiquement). Or un workflow planifié signe depuis `refs/heads/<branche>`, pas depuis
  une étiquette : il faudrait une seconde identité épinglée. Question ouverte. Jusqu'à sa décision,
  il n'y a **aucune durée maximale**, et c'est écrit.
- **Il ne défait pas une compromission.** Une version publiée par un compte volé, avec un plancher
  très haut, bloque toutes les versions légitimes plus basses. L'éditeur s'en sort en publiant une
  version encore plus haute. C'est un déni, pas une exposition.

### 5. Réponse à la décision 3 : le plancher du Worker en attente n'est plus une révocation établie

**Proposition : oui.** C'est la recommandation antérieure, et ce document la reprend.

- Un plancher ou un script de retrait annoncé par un Service Worker **EN ATTENTE** devient une
  **annonce non vérifiée**. Il ne refuse plus le déverrouillage, et il n'écrit plus l'état de
  révocation monotone de l'ADR 0048 § 7. Le bandeau dit, en permanence : « Une autre version de la
  coquille annonce que celle-ci est retirée. Cette annonce n'est pas vérifiée. »
- Restent des révocations établies, qui refusent :
  - un **contrôleur actif** qui est un script de retrait, ou qui porte lui-même un plancher
    supérieur (amendement D1h-b de l'ADR 0048, point 1). La page a été servie par lui, il n'y a donc
    rien de plus à croire ;
  - le **plancher signé** de la distribution (§ 4) ;
  - plus tard, un plancher **signé** de la coquille, si la prochaine étape le crée.

**Pourquoi.** Le refus actuel est un levier pour l'attaquant de #347. Un Worker en attente hostile
annonce un plancher. La page légitime refuse alors de déverrouiller et demande de fermer les
fenêtres. Or fermer les fenêtres active le Worker en attente, donc la coquille piégée. Le refus
pousse vers l'adoption de la version hostile. L'épreuve « CONSTAT #347 » de
`tests/unit/reserve-portail.test.mjs` le montre.

**Ce que ce changement ne fait pas.** Il retire un levier, pas la menace. La version en attente
s'active de toute façon quand tous les clients ont disparu (ADR 0048 § 6). Une coquille piégée gagne
donc au prochain cycle complet de fermeture. Seule l'authentification de la coquille y répond (voir
« Ce que cet ADR ne résout PAS »).

**Ce qu'il coûte.** Une révocation **légitime** de la coquille, publiée par l'éditeur, ne bloque
plus les onglets neufs pendant l'attente. Elle s'applique toujours à la fermeture de tous les
clients. Le coût est un intervalle sans refus, dit par le bandeau.

**La question « le premier chargement reste-t-il TOFU ? ».** Oui, et cet ADR ne le change pas. Il
propose que ce soit dit **à la création du coffre**, à côté de l'identité épinglée. Exemple : « La
coquille de ce coffre vient de <origine>. Ce coffre fait confiance à cette origine pour son code ;
il ne lui fait plus confiance pour les versions de l'application. » La réponse de fond est la
prochaine étape. Cet ADR ne la décide pas.

### 6. Le schéma d'URL, dans le fragment

```text
https://<origine-du-coffre>/#ouvrir=github.com/<owner>/<repo>[&tag=<tag>]
```

- **Fragment, jamais requête.** Le fragment n'est pas envoyé à l'hébergeur : il n'atteint pas ses
  journaux. Il est lu par la coquille, puis **effacé** de l'URL (`history.replaceState`), pour ne
  pas rester dans l'historique ni dans un signet partagé par mégarde.
- **Grammaire fermée.** Seules deux clés sont admises, `ouvrir` et `tag`. Une clé inconnue, une clé
  répétée, un encodage `%` ou un caractère hors grammaire entraînent un refus. Le refus est fait
  sans requête réseau et sans écho de la valeur dans la page.
  - `ouvrir` : la chaîne `github.com/`, puis `owner` au format `^[A-Za-z0-9-]{1,39}$`, `/`, puis
    `repo` au format `^[A-Za-z0-9._-]{1,100}$`. `repo` ne vaut ni `.` ni `..`. Aucune URL libre,
    aucun autre hôte.
  - `tag` : `^v[0-9]+\.[0-9]+\.[0-9]+$`. S'il est absent, le coffre lit un pointeur `latest.json`.
    Ce pointeur est **non signé** : c'est une indication. Le descripteur qu'il désigne est ensuite
    vérifié selon toutes les règles du § 2, et la règle de la référence se fait contre l'étiquette
    que nomme ce descripteur.
- **Ce que le lien NE choisit PAS** : le workflow, l'émetteur, le préfixe de référence, le runner,
  l'origine de téléchargement (dérivée : § 8). Le lien ne nomme qu'un dépôt et, au plus, une
  version.
- **Effet selon le coffre.**
  - **Aucun coffre** sur cet appareil : le lien ouvre la création, avec l'identité à confirmer (§
    2).
  - **Un coffre épinglé sur ce même dépôt** : le lien propose la version, qui suit les règles
    ordinaires de mise à jour (geste, sauvegarde proposée, ADR 0042).
  - **Un coffre épinglé sur un autre dépôt** : le lien ne ré-épingle **jamais**. Il propose de créer
    un autre coffre, et rien de plus.
  - **Un coffre non épinglé** : la migration du § 3.

### 7. La racine de confiance : cycle de vie et mode d'échec

**Proposition : la racine voyage avec la coquille.** `trusted_root.json` est **embarqué** dans
chaque version publiée de la coquille. Il entre dans la liste épinglée du Service Worker (ADR 0048
§ 3) et dans l'inventaire (ADR 0017). Il n'est pas chargé au démarrage depuis Sigstore.

- **À la publication de la coquille**, la CI rafraîchit la racine par un client TUF complet (Node,
  `@sigstore/tuf`), depuis `tuf-repo-cdn.sigstore.dev`. Elle vérifie la chaîne des racines TUF, et
  embarque le `trusted_root.json` obtenu. La CI échoue si les métadonnées TUF ont expiré ou si leur
  vérification échoue. Le dépôt garde une copie datée de la racine embarquée, pour la comparaison
  hors bande.
- **Pas de client TUF dans le navigateur.** Il ajouterait du poids et une requête vers
  `tuf-repo-cdn.sigstore.dev`, que la CSP bloque (§ 8). Surtout, il ne protégerait de rien que la
  coquille ne contrôle déjà. Le client TUF serait servi par le même hébergeur, et une coquille
  hostile n'a pas besoin de la racine pour sauter la vérification. Ce choix est **à revoir** quand
  la coquille sera authentifiée : alors, une racine plus récente que la coquille aurait un sens.
- **Le mode d'échec est fermé, sur l'installation seulement.** Une racine trop ancienne ne connaît
  pas une nouvelle AC Fulcio, ou une nouvelle clé Rekor ou CT. Elle peut aussi les connaître avec
  une période de validité (`validFor`) close avant l'horodatage du bundle. Dans ces cas, la
  vérification échoue avec le code `RACINE_DE_CONFIANCE_DEPASSEE` (§ 3). Ce code est **distinct**
  d'une signature invalide : ce n'est pas une attaque, c'est une coquille en retard. La version
  installée continue de fonctionner, et la mise à jour de la coquille, puis de l'application, le
  résout.
- **Un cas connu de ce mode d'échec** : une fenêtre ouverte depuis des semaines (ADR 0048 § 6) ou un
  coffre resté hors connexion. Les deux restent sur une racine ancienne.
- **Ce qui reste à mesurer.** L'horodatage pris en compte est celui de l'entrée Rekor (SET). Une
  racine qui ne porte que des clés RSA pour un TSA n'est pas vérifiable par le substitut (fait 7).
  Le produit exige donc l'horodatage Rekor et ne dépend pas d'un TSA. Les bundles **Rekor v2**
  (Ed25519, entrées sans SET, horodatage par TSA) **ne sont pas éprouvés** : leur arrivée chez
  GitHub Actions peut rendre le mode d'échec ordinaire. C'est la première mesure à faire avant toute
  implémentation (questions ouvertes).

### 8. Le chemin de téléchargement, compatible avec la CSP

La coquille sert `connect-src 'self'` (ADR 0013). Son Service Worker refuse toute requête vers une
autre origine (ADR 0048 § 4 et § 12). Une distribution publiée par l'auteur sur
`https://<owner>.github.io/<repo>/artifacts/` n'est donc pas atteignable. Le cadre n'est pas
concerné : c'est la coquille qui télécharge, pas l'application, et la CSP du cadre
([ADR 0052](0052-le-cadre-ne-peut-rien-envoyer-hors-de-son-origine.md)) ne change pas.

| Voie                                                                                                                                     | CSP de la coquille                                   | Service Worker de la coquille                                             | Canal de fuite neuf pour une coquille piégée ou un XSS                    | Ce que l'hébergeur du coffre apprend                                                                     | Exploitation et coût                                                                                                                                                               | Verdict                                                           |
| ---------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------- | ------------------------------------------------------------------------- | ------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| **(a) Relais de même origine** : `/distributions/github.com/<owner>/<repo>/…` relayé vers `https://<owner>.github.io/<repo>/artifacts/…` | **inchangée**                                        | un passage de données de plus, aux mêmes règles que `/artifacts/**` (§ 4) | **aucun**                                                                 | quelle application et quelle version chaque coffre télécharge (pas le fragment, mais la requête relayée) | une fonction chez l'hébergeur (Pages Functions, Netlify Edge) : l'arbre publié est statique aujourd'hui ; la bande passante des images (plus de 200 Mio par version) passe par lui | **recommandée**                                                   |
| **(b) Origine de téléchargement dédiée**, exploitée par le projet : `connect-src 'self' https://distributions.<domaine>`                 | une origine nommée de plus, dans `securityHeaders()` | une exception nommée au refus `HORS_ORIGINE`                              | **une** origine, celle du projet                                          | rien (l'origine dédiée apprend ce que (a) apprend à l'hébergeur)                                         | un service de plus à exploiter ; la CSP et la `CONFIG` du SW changent pour toutes les versions                                                                                     | repli si (a) est impossible                                       |
| **(c) `connect-src https://*.github.io`**                                                                                                | joker                                                | joker                                                                     | **tout `github.io`** : n'importe qui y publie. La coquille tient les clés | rien                                                                                                     | nul                                                                                                                                                                                | **écartée**                                                       |
| **(d) Une CSP calculée par coffre** (l'origine de l'éditeur épinglé)                                                                     | variable                                             | variable                                                                  | une origine par coffre                                                    | rien                                                                                                     | impossible : la CSP est servie par l'hébergeur et rejouée par la `CONFIG` du SW. Elle est fixe pour une publication, et elle ne peut pas dépendre d'un coffre                      | **écartée**                                                       |
| **(e) L'éditeur publie chez l'hébergeur du coffre** (`/artifacts/`, comme aujourd'hui)                                                   | inchangée                                            | inchangé                                                                  | aucun                                                                     | tout, comme aujourd'hui                                                                                  | aucun : c'est le chemin actuel                                                                                                                                                     | **gardée pour la référence** ; ne sert pas un éditeur indépendant |

**Pourquoi (a).** La signature rend le relais **non cru** : il ne peut que refuser de servir, ce qui
est un déni. Il ne peut pas tromper le coffre. La CSP reste la première barrière contre la fuite,
sans exception. Le prix est l'exploitation d'une fonction et la connaissance, par l'hébergeur, des
applications téléchargées. L'ADR 0017 classe déjà un reverse proxy après un hébergeur statique, sans
l'écarter.

**Règles du relais, si (a) est retenue.**

- Le relais ne vise que l'hôte dérivé, `<owner>.github.io`, avec le chemin `/<repo>/artifacts/`.
  `owner` et `repo` sont revalidés par le relais selon la grammaire du § 6.
- Le relais ne suit aucune redirection. Il ne transmet ni cookie ni en-tête de la requête du coffre.
- Il impose un type de données (`application/octet-stream` ou `application/json`) et le
  `Content-Security-Policy: default-src 'none'` d'une réponse de données.
- Le Service Worker de la coquille applique au chemin `/distributions/**` exactement la garde de
  `/artifacts/**` : destination exécutable refusée, chemin encodé refusé, redirection jamais suivie.

**Ce qui n'est pas mesuré.** Les en-têtes CORS de GitHub Pages ne comptent que pour (b) et (c), et
(a) n'en dépend pas. Les limites de GitHub Pages pour une image de plus de 200 Mio sont à juger par
le profil d'hébergeur de l'ADR 0050. La disponibilité d'une fonction chez l'hébergeur choisi n'est
pas vérifiée.

### 9. Coût et forme du vérificateur dans le produit

- **Poids** : ≈ 54 Kio gzip de plus dans la réserve (≈ 2,9 Mio aujourd'hui, ADR 0048 § 10).
  **Temps** : ≈ 22 ms par vérification, plus 3 ms pour préparer la racine. Ces coûts sont
  négligeables devant le démarrage.
- **Où la vérification a lieu.** Avant l'admission du descripteur, donc avant `deciderLeDephasage`
  (ADR 0042), avant tout téléchargement d'image et avant le magasin (ADR 0044). Le bundle est
  **rangé avec le descripteur scellé** (ADR 0046). Le démarrage hors connexion revérifie alors le
  descripteur rangé contre l'épinglage. Le coût est de 22 ms, et le sceau du coffre ne suffit plus à
  lui seul : un descripteur scellé avant l'épinglage n'est pas cru après.
- **Le substitut synchrone** de `node:crypto` (`@noble/curves`, `@noble/hashes`) entre dans les
  dépendances vendues, avec leurs licences et leur épinglage par empreinte, comme Argon2. Le
  vérificateur est vendu en un seul module, et sa taille est gardée par un budget.
- **Épreuves exigées** à l'implémentation : les 17 cas de P2 rejoués dans le produit, sur les trois
  moteurs ; un mutant par champ d'identité ; un mutant « préfixe au lieu d'égalité » sur la
  référence ; l'interdiction de `policy.subjectAlternativeName` ; un cas de racine dépassée qui rend
  `RACINE_DE_CONFIANCE_DEPASSEE` et pas `SIGNATURE_INVALIDE` ; un cas où la version du descripteur
  diffère de l'étiquette ; un cas de plancher vu puis distribution inférieure rejouée.

## Ce que cet ADR ne résout PAS

**La coquille reste non authentifiée.** C'est le cœur de #347, et cet ADR ne le traite pas.

- Le vérificateur, la racine de confiance, la logique d'épinglage et les textes sont servis par
  l'hébergeur qu'ils doivent surveiller. Une coquille piégée ne vérifie rien, et elle affiche «
  éditeur vérifié ». Le scénario de #347 reste entier : l'hébergeur, son compte ou sa CI est
  compromis après la création, une coquille piégée est publiée, et elle reçoit la phrase au prochain
  déverrouillage.
- Le premier chargement reste TOFU (§ 5).
- La mise à jour de la coquille reste non vérifiée. Le Service Worker installé vérifie la nouvelle
  liste contre ce que l'hébergeur sert (ADR 0048).
- Le gel de version et le retour arrière de la **coquille** restent dits et non empêchés.

**Ce que cet ADR change quand même.** L'hébergeur ne peut plus tromper un coffre par les seules
**données**. Il doit remplacer le **code**. Cet acte est plus visible et comparable hors bande. Le
jour où la coquille sera authentifiée, la distribution signée sera déjà en place.

**Prochaine étape proposée, NON décidée ici.** Elle demande une conception et un défi C-K à part.

| Piste                                                                                                                                                                                                                                                              | Ce qu'elle ferme                                                                                       | Ce qu'elle laisse                                                                                                                                                                                                                                                  |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Coquille signée sans clé**. `publication.yml` signe la liste épinglée du SW, sa séquence et son plancher. Le SW **installé** vérifie, avant l'`install` de la nouvelle liste, la signature de `pinfada/railsbox-vault` (n° 1343699083) avec le même vérificateur | la mise à jour piégée, après la première installation ; le plancher de la coquille devient signé (§ 5) | le premier chargement ; tout chargement sans contrôleur ; un SW altéré entre deux vérifications ; une étape préalable : prouver qu'un SW peut **refuser** une mise à jour (le navigateur installe un script différent sans lui demander son avis : mesure à faire) |
| **Installateur épinglé** : une extension, ou une petite page de démarrage d'empreinte connue, distribuée hors de l'hébergeur                                                                                                                                       | le premier chargement                                                                                  | le coût d'accès (installer quelque chose) ; la mise à jour de l'installateur lui-même                                                                                                                                                                              |
| **Journal public des empreintes** de la coquille, comparé par un tiers                                                                                                                                                                                             | rien n'est empêché ; une publication piégée devient **détectable**                                     | la prévention                                                                                                                                                                                                                                                      |

## Ce qui est écarté, et pourquoi

| Écarté                                                                     | Pourquoi                                                                                                                                                      |
| -------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Une clé de publication longue (fichier, HSM, clé matérielle du mainteneur) | elle doit être gardée, tournée et révoquée. Volée avec la CI, elle signe tout. P2 montre qu'une signature sans clé suffit pour la vérification hors connexion |
| La politique `subjectAlternativeName` de `@sigstore/verify`                | expression régulière non ancrée (fait 6)                                                                                                                      |
| Signaler sans refuser                                                      | un second mode du produit. Le texte vient de l'hébergeur qu'il devrait dénoncer (§ 3)                                                                         |
| Épingler en silence le premier bundle vu par un coffre ancien              | l'hébergeur choisirait l'identité sans que la personne la lise (§ 3)                                                                                          |
| Un client TUF dans le navigateur                                           | aucun gain tant que la coquille est servie par l'hébergeur ; une requête que la CSP bloque (§ 7)                                                              |
| `connect-src https://*.github.io` ; une CSP par coffre                     | un canal de fuite ouvert à tous ; impossible avec une CSP fixe par publication (§ 8)                                                                          |
| Le préfixe `refs/tags/` comme règle de référence                           | une autre étiquette signerait la version demandée. L'égalité exacte, avec la version du descripteur, est exigée (§ 2)                                         |

## Questions ouvertes, à trancher par le mainteneur

1. **Accepter les réponses aux trois décisions** : signature sans clé (§ 1) ; refus une fois épinglé
   (§ 3) ; plancher du Worker en attente réduit à une annonce (§ 5).
2. **Le chemin de téléchargement** : relais de même origine (a), ou origine dédiée (b) (§ 8).
   L'hébergeur choisi doit savoir exécuter une fonction pour (a), ce que personne n'a vérifié.
3. **La migration des coffres existants** : faut-il une date après laquelle un coffre non épinglé ne
   reçoit plus de mise à jour (§ 3, point 4) ?
4. **Le changement d'identité** : faut-il une déclaration de passation signée par l'ancienne
   identité, et sous quelle forme (§ 1, § 2) ? Que faire d'un renommage de dépôt ?
5. **La fraîcheur signée** : faut-il borner le gel de version par un `expires` re-signé ? Cela
   demande une seconde identité épinglée, sur une branche (§ 4).
6. **La révocation d'urgence** : la révocation passe-t-elle seulement par une version complète (§
   4), ou faut-il une déclaration légère signée par le même workflow ?
7. **Rekor v2** : mesurer un bundle Rekor v2 réel (Ed25519, TSA) avant toute implémentation (§ 7).
   Si GitHub Actions passe à Rekor v2, le substitut sans RSA et l'exigence du SET sont à revoir.
8. **La surveillance** : le projet surveille-t-il Rekor pour l'identité de `pinfada/railsbox-vault`
   (signature inattendue = compromission), et le recommande-t-il aux éditeurs ?
9. **Le bouton** : quel badge, et à quelle origine (annexe B) ? Une origine de coffre « officielle »
   n'existe pas : chaque éditeur pointerait vers l'hébergeur de son choix.
10. **La prochaine étape** pour l'authentification de la coquille : laquelle des trois pistes passe
    en défi C-K ?

## Preuves, et ce qui n'est pas prouvé

**Prouvé par P2** (Chromium headless seul, hors produit) : la vérification hors connexion sous une
CSP stricte, l'égalité stricte des champs d'identité, les 17 cas positifs et négatifs, le poids et
le temps.

**Non prouvé** :

- Firefox et WebKit ;
- un bundle produit par `actions/attest-build-provenance` pour un **descripteur** (P2 a vérifié des
  provenances npm, de même nature mais d'un autre producteur). Le workflow de l'annexe A n'a
  **jamais été joué** ;
- les bundles Rekor v2 ;
- une racine de confiance rafraîchie par TUF dans la CI ;
- le relais (§ 8) ;
- la règle « version du descripteur = étiquette » ;
- le plancher signé ;
- l'épinglage scellé et la migration.

Chacun est une exigence de la tranche d'implémentation.

## Annexe A — Esquisse du workflow de l'auteur (non jouée)

À poser dans le dépôt de l'**application**, sous `.github/workflows/ouvrir-dans-un-coffre.yml`. Le
nom de fichier fait partie de l'identité vérifiée. Source :
`experiences/ck-p2-signature-sans-cle/auteur/ouvrir-dans-un-coffre.yml` (`36311af`). Le texte
ci-dessous reprend sa structure. Les actions marquées « à épingler » doivent l'être au SHA avant
tout usage réel. Les options de `publier.mjs` sont à confirmer.

```yaml
name: Ouvrir dans un coffre

on:
  push:
    tags: ["v*"]

permissions: {}

concurrency:
  group: ouvrir-dans-un-coffre-${{ github.ref }}
  cancel-in-progress: false

jobs:
  distribution:
    runs-on: ubuntu-24.04 # ADR 0045
    permissions:
      contents: read
      id-token: write # le jeton OIDC que Fulcio échange contre le certificat
      attestations: write
    env:
      RAILSBOX_VAULT_SHA: "<sha épinglé de pinfada/railsbox-vault>"
    steps:
      - name: Application (ce dépôt)
        uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
        with: { path: application, persist-credentials: false }

      - name: Outillage railsbox-vault (épinglé)
        uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
        with:
          repository: pinfada/railsbox-vault
          ref: ${{ env.RAILSBOX_VAULT_SHA }}
          path: vault
          persist-credentials: false

      - uses: actions/setup-node@949feb2413d6458794dcd2491c4babbbce0c15c1 # v7.1.0
        with: { node-version: 24, cache: npm, cache-dependency-path: vault/package-lock.json }

      - name: Dépendances de l'outillage
        working-directory: vault
        run: npm ci

      - name: Fabriquer la distribution (rootfs, paquet, descripteur)
        working-directory: vault
        env:
          VERSION_DU_TAG: ${{ github.ref_name }} # jamais de ${{ … }} dans un run:
        run: |
          set -euo pipefail
          version="${VERSION_DU_TAG#v}"
          node tools/build-reference-image/verify-pinning.mjs
          npm run image:build
          npm run app:paquet -- --source "$GITHUB_WORKSPACE/application" --version "$version"
          npm run image:manifest
          test -s artifacts/application.json

      - name: Attester le descripteur (Sigstore sans clé)
        id: attestation
        uses: actions/attest-build-provenance@v3 # À ÉPINGLER au SHA
        with:
          subject-path: vault/artifacts/application.json

      - name: Ranger la distribution et son bundle
        env:
          BUNDLE: ${{ steps.attestation.outputs.bundle-path }}
        run: |
          set -euo pipefail
          mkdir -p site/artifacts
          node vault/tools/publier.mjs --avec-image --sortie site-vault --tolerer-incomplet
          cp -R site-vault/application/artifacts/. site/artifacts/
          cp "$BUNDLE" site/artifacts/application.json.sigstore.json
          # Rien d'autre : ni coquille, ni Service Worker. L'éditeur publie des DONNÉES.

      - uses: actions/upload-pages-artifact@v4 # À ÉPINGLER au SHA
        with: { path: site }

  pages:
    needs: distribution
    runs-on: ubuntu-24.04
    permissions: { pages: write, id-token: write }
    environment: { name: github-pages }
    steps:
      - uses: actions/deploy-pages@v4 # À ÉPINGLER au SHA
```

**Ce que l'éditeur doit régler dans son dépôt** (recommandé, non vérifiable par le coffre) :

- un ruleset qui protège les étiquettes `v*` (création réservée, ni suppression ni déplacement) ;
- la 2FA de tous les comptes qui peuvent pousser ;
- l'environnement `github-pages` réservé aux étiquettes ;
- la surveillance de Rekor pour son identité.

**Ce que le coffre vérifie** : la règle de la référence (§ 2) suppose que l'étiquette poussée
`vX.Y.Z` donne `--version X.Y.Z`, et donc un descripteur de version `X.Y.Z`. Le champ `plancher` du
§ 4 est à ajouter à `image:manifest`, par une option à décider.

## Annexe B — Le bouton du README et le schéma d'URL

Source : `experiences/ck-p2-signature-sans-cle/auteur/bouton-et-schema-d-url.md` (`36311af`).

Dans le README de l'application :

```markdown
[![Ouvrir dans un coffre](https://<origine-du-coffre>/badge.svg)](https://<origine-du-coffre>/#ouvrir=github.com/<owner>/<repo>&tag=v1.4.0)
```

```html
<a href="https://<origine-du-coffre>/#ouvrir=github.com/<owner>/<repo>&tag=v1.4.0">
  <img
    src="https://<origine-du-coffre>/badge.svg"
    alt="Ouvrir dans un coffre"
    width="180"
    height="32"
  />
</a>
```

Le coffre lit le fragment (§ 6), télécharge `application.json` et `application.json.sigstore.json`
par le chemin du § 8, puis applique la politique :

```js
{
  depot: "<owner>/<repo>",
  workflow: ".github/workflows/ouvrir-dans-un-coffre.yml",
  reference: "refs/tags/<tag>",       // égalité exacte, et version du descripteur = <tag> sans « v »
  idDepot: "<épinglé à la création>", // extension 1.15
  runnerHeberge: true,                // extension 1.11 = github-hosted
}
```

Il compare ensuite l'empreinte SHA-256 du descripteur reçu au sujet de l'énoncé in-toto. Les images
suivent, chacune vérifiée contre l'empreinte que nomme le descripteur (inchangé, ADR 0044).

**Ce que le badge dit, et ce qu'il ne dit pas.** Le badge est une image servie par l'origine du
coffre. Il ne prouve rien par lui-même. Un dépôt sosie peut afficher le même badge. La preuve est la
vérification faite par le coffre, et la seule défense contre le sosie est la lecture de l'identité à
la création (§ 2).
