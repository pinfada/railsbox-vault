# Développement

## Prérequis

- Git ;
- Node 22, version déclarée dans `.node-version` et `.nvmrc` ;
- les trois moteurs Playwright — Chromium, Firefox et WebKit — requis par `npm run check` ;
- Docker, **uniquement** pour l'application Rails de référence et son image VM (`npm run app:test`,
  `npm run image:build`, `npm run test:vm:reference`). `npm run check` n'en a pas besoin.

Aucun secret et aucune donnée personnelle ne sont nécessaires. Les artefacts VM sont récupérables
par un script versionné (`npm run vm:fetch`) et vérifiés par empreinte ; un fichier transmis
manuellement n'est jamais un prérequis accepté.

## Installation

```sh
git clone https://github.com/pinfada/railsbox-vault.git
cd railsbox-vault
npm ci
npx playwright install chromium firefox webkit
```

Sous Linux CI ou sur une machine vierge, Playwright peut installer les dépendances système avec :

```sh
npx playwright install --with-deps chromium firefox webkit
```

Chromium seul suffit pour `npm run test:browser`. Les trois moteurs sont nécessaires à
`npm run test:compat`, et donc à `npm run check`.

## Boucle rapide

La [trajectoire vers un produit viable](viabilite.md) suit les écarts et les preuves attendues.
`npm run test:viabilite` exécute les parcours de création et de restauration dans Chrome installé,
avec un profil persistant de test et une attestation du navigateur réellement lancé.

```sh
npm run test:unit
npm run lint
npm run format:check
```

## Contextes d'exécution et lint

Le dépôt exécute son code dans cinq contextes qui n'offrent pas les mêmes API globales.
`eslint.config.mjs` n'accorde à chaque fichier que les globals de son contexte, afin qu'un appel
Node dans du code servi au navigateur, ou une API DOM dans un Worker, soit refusé à la première
exécution de `npm run lint` plutôt qu'à la première exécution dans le navigateur.

| Contexte           | Fichiers concernés                                                                                                          | Globals accordés    |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------- | ------------------- |
| Page               | `public/**`, `src/**/page-*.mjs`                                                                                            | navigateur          |
| Worker dédié       | `public/**/*worker*.mjs`, `src/**/*worker*.mjs`                                                                             | Worker              |
| Service Worker     | `public/**/*-sw.mjs`                                                                                                        | Service Worker      |
| Module partagé     | le reste de `src/**`                                                                                                        | navigateur ∩ Worker |
| Node               | `tools/**`, `tests/unit/**`, `tests/vm/**/*.test.mjs`, `*.config.mjs`                                                       | Node                |
| Spécification Node | `tests/browser/**`, `tests/compat/**`, `tests/vm/**/*.spec.mjs`, `tests/e2e/**/*.spec.mjs`, `tests/isolation/**/*.spec.mjs` | Node et navigateur  |

Trois conséquences pour un nouveau module :

- un module de `src/` est **partagé par défaut** : il ne reçoit que les globals communs à la page et
  au Worker. S'il est réservé à la page, son nom commence par `page-` ; s'il est chargé par un
  Worker, son nom contient `worker` ;
- les spécifications Playwright cumulent Node et navigateur parce que les rappels passés à
  `page.evaluate` sont analysés dans le même fichier que le corps du test. Cette exception est
  bornée à `tests/browser/`, `tests/compat/`, `tests/vm/` et `tests/e2e/` ; elle ne doit pas être
  élargie par des commentaires `/* global */`, qui reviendraient à désactiver la règle. Elle couvre
  aussi `tests/isolation/`, ajoutée par le spike #41 ;
- un module réellement partagé entre la page et le Worker doit **vivre sous `src/`** pour recevoir
  l'intersection, y compris s'il n'existe que pour un spike. Il est alors importé par son chemin
  absolu `/src/…`, que le serveur de test sert sous sa propre racine.
  `src/spike/isolation-probe.mjs`, chargé par la coquille du spike #35, par son Worker runtime et
  par le document applicatif, en est l'exemple ; `src/spike/mesure-memoire.mjs`, chargé par la page
  du banc #41 comme par son Worker, en est un second.

`tests/unit/eslint-config.test.mjs` vérifie cette répartition en lintant des chemins virtuels : une
régression de la configuration fait échouer `npm run test:unit`, pas seulement le lint du jour. Une
épreuve y vise en outre un module réel, `isolation-probe.mjs`, et échoue s'il est rangé sous une
racine qui lui accorderait plus que l'intersection.

## Taille des unités

Le dépôt borne ses fichiers à **800 lignes** et ses fonctions à **50 lignes**. Les deux plafonds
sont mesurés ; aucun ne repose plus sur la vigilance d'une revue.

### Fichiers

`tests/unit/taille-des-fichiers.test.mjs` mesure tout `src/` et `public/` (#175, 11/09/2026 — avant
cette date, seul `public/vm/` était couvert : `public/main.mjs` a atteint 1 022 lignes sans qu'aucun
cliquet le voie), en comptant les lignes comme `wc -l` les compte. Il oppose **deux** seuils, et il
en faut deux :

- **800 lignes — plafond**, sans exception ni liste : un fichier qui l'atteint se scinde ;
- **700 lignes — alerte** : un fichier au-delà est inscrit dans `SOUS_SURVEILLANCE` avec sa taille
  relevée et la raison pour laquelle il n'est pas encore scindé. L'inscription est un cliquet.

Un plafond seul se découvre trop tard — le jour où il refuse, c'est au milieu de la tranche qui
avait besoin de place. #93 a trouvé trois fichiers à 789, 791 et 798 lignes : la convention n'avait
pas été violée, elle avait été **atteinte**, ce qui revient au même à l'évolution suivante. Ils sont
scindés, et `SOUS_SURVEILLANCE` est vide.

Un fichier peut aussi être **hors périmètre** (`HORS_PERIMETRE`) : une exclusion documentée, datée
et motivée, réservée au cas où élargir une racine fait rougir un fichier pour une raison qui
n'appartient pas à la tranche qui élargit. C'est le cas de `public/runtime-worker.mjs` depuis #175 :
il dépassait déjà le plafond avant que `public/` rejoigne les racines mesurées, et le scinder —
c'est le Worker de confiance, ADR 0028 — est un chantier de sécurité à part, pas une conséquence de
cette tranche.

### La page BRANCHE, `src/coquille/` DÉCIDE (#175, 11/09/2026)

`public/main.mjs` portait à lui seul 1 022 lignes : le canal privilégié et le Worker de confiance,
la frontière applicative, le cycle de démarrage et le verrouillage. #175 l'a scindé en quatre
modules de BRANCHEMENT sous `public/coquille/` — un par sujet (`canal-de-confiance.mjs`,
`frontiere-applicative.mjs`, `cycle-de-la-page.mjs`, `verrouillage-et-fins-d-onglet.mjs`) —,
assemblés par `public/main.mjs`, qui n'est plus qu'un point d'assemblage.

La règle qui en résulte, et qui s'applique à toute évolution future de ce périmètre :

- **la page BRANCHE.** `public/coquille/*.mjs` relie des événements (`message`, `error`, un geste de
  l'utilisateur) à des appels vers `src/coquille/`, et publie ce qui en résulte dans le relevé. Elle
  ne décide d'aucun refus, d'aucune conduite après une mort ou un verrouillage, d'aucune forme de
  message : ce sont des DÉCISIONS, et elles vivent toutes dans `src/coquille/`, seul périmètre que
  les campagnes `tools/muter-gardes-*` éprouvent (une garde écrite dans la page ne serait éprouvable
  que par un navigateur, jamais par une campagne de mutation) ;
- **les quatre modules de branchement ne s'importent pas entre eux.** Ils ne se parlent que par le
  RELEVÉ public (`rapport`, partagé par référence) et par le petit pont de fonctions que
  `public/main.mjs` assemble, au fur et à mesure que chaque module existe ;
- **la page est COMPTÉE comme le reste** : `public/` entier est désormais dans `RACINES` du cliquet
  de taille ci-dessus, et `tests/unit/publication-arborescences.test.mjs` exige que toute surface
  neuve soit publiée ou exclue, avec son motif.

### Fonctions

Le plafond des fonctions est mesuré par `tests/unit/taille-des-fonctions.test.mjs`, sur tout `src/`
et `public/vm/`. Il applique `max-lines-per-function` d'ESLint **en surcharge** de
`eslint.config.mjs`, sans l'y activer : une règle activée dans la configuration ne se tairait qu'au
prix d'un `eslint-disable` par dépassement, donc d'une justification éparpillée. La liste des
exceptions vit dans l'épreuve, où elle se lit d'un bloc.

Les lignes se comptent comme la règle les compte : commentaires et lignes vides compris, de
l'accolade ouvrante à l'accolade fermante.

Un dépassement se traite de trois façons, et d'aucune autre :

- **la convention des fabriques de contrat** l'admet, sans rien inscrire nulle part ;
- **le découper** en fonctions nommées, à comportement inchangé, la suite existante servant de
  preuve ;
- **l'inscrire** dans `JUSTIFIEES`, avec un motif qui tienne devant une revue et l'issue qui l'a
  tranché, et répéter ce motif en tête du module concerné.

La liste `DETTE_ANTERIEURE` est d'une autre nature : elle date les dépassements que le relevé de #77
a découverts hors de son périmètre. Ils ne sont pas justifiés, seulement **bornés** — l'épreuve
échoue si l'un grandit, si un nouveau apparaît, ou si une inscription devient périmée. #93 les a
soldés, et cette liste est vide.

#### La convention des fabriques de contrat

L'idiome dominant du dépôt est la clôture qui rend un objet littéral de méthodes documentées.
`max-lines-per-function` compte ce littéral comme du corps de fonction, alors que c'est une
**déclaration** : elle n'enchaîne aucune décision. Le plafond vise l'enchaînement de décisions, pas
la déclaration d'un contrat — et #93 en fait une mesure plutôt qu'un jugement de revue.

Une fabrique est **admise** au-delà du plafond si les trois conditions tiennent :

1. elle rend un littéral qui déclare au moins une **méthode** — un littéral de données n'est pas un
   contrat, et la fonction qui l'assemble fait un travail qui se mesure comme tout autre ;
2. son **corps hors de ce littéral** tient sous le plafond — au-delà, ce n'est plus une déclaration
   entourée de quelques gestes, c'est un module qui se termine par un contrat ;
3. **aucune méthode** du littéral ne dépasse le plafond — sinon c'est la méthode qui se découpe, et
   l'exemption de la fabrique masquerait sa taille.

« Hors du littéral » se compte ainsi : les lignes de la fonction, moins les lignes **intérieures**
au ou aux littéraux qu'elle rend. Les accolades restent comptées ; un littéral rendu par une
fonction imbriquée appartient à cette fonction-là, qui porte sa propre mesure.

Le prédicat vit dans `tests/unit/mesure-taille-des-fonctions.mjs` (`estFabriqueDeContrat`), mesuré
par une règle ESLint écrite sur place — l'AST qu'ESLint vient de construire, sans dépendance
nouvelle ni second analyseur. `taille-des-fonctions.test.mjs` l'éprouve sur des fragments : chaque
condition y décide seule, et une épreuve refuse un prédicat qui admettrait tout ou rien.

Une fabrique admise n'est **pas** inscrite dans `JUSTIFIEES` : la règle la couvre, et le jour où
elle cesse de la couvrir l'épreuve la redemande sans qu'une revue ait à y penser.

## Navigateur

```sh
npm start
```

La page est servie sur `http://127.0.0.1:4173`. Le serveur ne sert que trois racines — `public/`,
les modules de contrat sous `src/`, et les artefacts vérifiés sous `vendor/` — et il refuse toute
traversée hors de celles-ci.

Pour observer la sonde de capacités à la main, il faut un contexte isolé multi-origine, sans quoi
`SharedArrayBuffer` disparaît :

```sh
node tools/serve.mjs --port 4180 --cross-origin-isolated
```

La sonde est alors visible sur `http://127.0.0.1:4180/compat.html`, avec un tableau des verdicts.
Elle est exemptée de la CSP de la coquille : une politique qui lui refuserait WebAssembly lui ferait
rendre « capacité absente » sur un moteur qui la possède.

### Deux origines

L'ADR 0002 sépare la coquille de confiance et le document applicatif par une frontière d'origine. Le
serveur de test prend donc un rôle :

```sh
node tools/serve.mjs --role shell --host 127.0.0.1 --port 4173   # coquille, CSP stricte
node tools/serve.mjs --role app   --host localhost  --port 4174   # territoire applicatif
```

`127.0.0.1` et `localhost` sont deux origines distinctes au sens du navigateur et deux contextes
sécurisés : la frontière est réelle sans DNS ni certificat. Le rôle `shell` sert une CSP stricte à
ses propres documents et n'en impose aucune sous `/spike/origin/app*`, territoire applicatif. Le
paramètre `?isolation=require-corp` ajoute COOP/COEP à une réponse, pour mesurer l'isolation
cross-origin. `playwright.config.mjs` démarre les deux serveurs.

La coquille du spike s'ouvre à l'adresse
`http://127.0.0.1:4173/spike/origin/shell.html?topologie=T2-origine-distincte-sandbox` ; les
topologies disponibles sont listées dans `src/spike/origin-topology.mjs`.

## Machine virtuelle et backend de blocs

Les artefacts v86 et l'image de guest ne sont pas versionnés. Ils sont décrits par
`vendor/v86/MANIFEST.json` — nom, taille, empreinte SHA-256, licence, URL source — et récupérés dans
`vendor/v86/artefacts/`, dossier ignoré par git :

Depuis #123, le NOM du fichier récupéré porte son empreinte : `v86.wasm` est déposé sous
`v86-8a969d64cf8f64b8.wasm`, et c'est cette adresse-là que `tools/serve.mjs` sert, que la
publication recopie et que le navigateur demande. Un seul nom, du disque au navigateur : il n'y a
pas de correspondance à tenir en double entre le serveur de développement et la publication. Un
outil qui a besoin d'un artefact demande son nom d'ADR 0003 — « v86.wasm » — à
`cheminsDesArtefacts()` ou `adressesServiesV86()` de `tools/v86-paths.mjs`, et
`tests/unit/v86-adresses.test.mjs` refuse tout chemin d'artefact écrit en dur.

```sh
npm run vm:fetch      # télécharge ce qui manque, vérifie toutes les empreintes
npm run vm:check      # vérifie seulement, sans réseau
```

`vm:check` échoue si un artefact manque ou si son empreinte diffère : une mesure de VM ne provient
jamais d'un binaire non identifié. Environ 9,9 Mio sont transférés au premier appel. `vm:fetch`
ÉLAGUE en outre ce que le manifeste ne déclare plus : puisque le nom porte l'empreinte, une montée
de version n'écrase plus les octets d'hier, elle écrit à côté — et ce qui traîne partirait chez
l'hébergeur pour un an de cache immuable. Chaque retrait est nommé sur la sortie.

Un échec passager du téléchargement — réponse 5xx ou 429, connexion coupée — est rejoué, quatre
tentatives au plus (2, 4 puis 8 s d'attente), et chaque rejeu est écrit sur la sortie
(`tools/telechargement-rejoue.mjs`, #452). Un 404 ou une empreinte fausse échouent toujours aussitôt
: l'adresse est épinglée, et un octet faux n'est jamais redemandé jusqu'à ce qu'il passe.

Le **contrôle de mémoire partagée fait partie de `vm:check`** (#75). C'est une vérification
distincte de l'empreinte : elle lit la section « memory » de `v86.wasm` et refuse un module qui
déclare ou importe une mémoire `shared` — code de sortie **2**, message nommant l'ADR 0010, dont la
décision de ne pas imposer l'isolation multi-origine repose précisément sur ce fait. Un artefact
absent, illisible ou disparu du manifeste rend **3** ; une empreinte fautive rend **1** comme
auparavant. Les deux verdicts sont imprimés à chaque exécution : un échec d'empreinte n'en masque
pas un de mémoire, ni l'inverse.

### Monter v86 de version

1. mettre à jour `vendor/v86/MANIFEST.json` : version npm, empreinte de l'archive, commit amont,
   puis taille et SHA-256 de chaque artefact ;
2. exécuter `npm run vm:fetch`, qui télécharge les nouvelles adresses, ÉLAGUE les anciennes, et
   refuse tout octet étranger au manifeste **et** tout `v86.wasm` réclamant une mémoire partagée.
   Vider `vendor/v86/artefacts/` au préalable n'est plus nécessaire — l'élagage s'en charge —, mais
   reste sans danger ;
3. si le contrôle de mémoire partagée échoue, ne pas le contourner : l'ADR 0010 doit être rouvert
   par un nouvel ADR (#76) avant que la montée de version soit prise ;
4. rejouer `npm run test:vm` puis `npm run vm:protocol` — une empreinte dit la provenance, pas le
   comportement ;
5. inscrire dans la pull request la version amont, le commit épinglé et la date de mesure des
   empreintes ;
6. relever, dans l'inventaire de publication, que les ADRESSES ont changé : c'est ce qui rend le
   ré-épinglage visible chez le navigateur, et ce qui autorise le cache immuable (ADR 0023,
   amendement du 2026-09-05). Une adresse qui n'aurait pas bougé signalerait une empreinte non mise
   à jour dans le manifeste.

Le coût d'adaptation à une montée de version — les quatre noms conservés par la compilation Closure
dont le dépôt dépend — est décrit par [l'ADR 0003](decisions/0003-backend-de-blocs-v86.md). Trois
portent le pont de durabilité et cassent bruyamment. Le quatrième, `tick_counter`, porte le chien de
garde du premier tour (#52) et **ne casse rien** : son renommage rend seulement la garde aveugle.
Après une montée, vérifier donc aussi que `observationsRuntime` reste vide dans les comptes rendus —
un `VAULT_RUNTIME_TICKS_UNREADABLE` y annonce un instrument perdu.

**Une cinquième dépendance est apparue avec #74**, et elle ne casse pas bruyamment non plus : v86
choisit `scheduler.postTask` en cherchant la sous-chaîne `use-scheduling-api` dans `location.href`.
C'est cette condition qui fait emprunter à l'émulateur la boucle d'ordonnancement fournie par Vault
(`src/vm/scheduling-loop.mjs`). Une montée de version qui la supprimerait ou la renommerait ferait
retomber v86 sur son Worker imbriqué `blob:`, que la CSP refuse. Le fait à vérifier après une montée
est publié dans chaque compte rendu : **`boucleOrdonnancement.appels` doit être positif**, et
`npm run test:vm` l'exige déjà sur les trois moteurs. Zéro tâche pour un émulateur qui bat signifie
que v86 emprunte une autre boucle que la nôtre.

```sh
npm run test:vm       # preuve « intégration VM » : Chromium complet, plus le démarrage du runtime
                      # sur Firefox et WebKit (périodique, hors `npm run check`)
npm run vm:protocol   # protocole de mesure complet sous Node → reports/vm/protocole.json
```

Le banc s'observe aussi à la main : `npm start`, puis `http://127.0.0.1:4173/vm/`. La page ne fait
rien elle-même ; elle démarre le Worker runtime et affiche son compte rendu. La console offre
`await bancVault.executer({ scenario: "filesystem", mode: "full" })`. `scenario` vaut `barrier`,
`filesystem` ou `opfs-persistence` — ce dernier adosse le disque du guest au backend OPFS et ne
prend pas de `mode` autre que `full` en pratique. `mode` vaut :

| Mode       | Comportement de v86                                                     |
| ---------- | ----------------------------------------------------------------------- |
| `observe`  | amont exact ; seules les commandes ATA sont journalisées                |
| `identify` | le disque annonce un cache d'écriture, mais la barrière reste chez v86  |
| `full`     | la barrière du guest atteint le backend et n'est acquittée qu'après lui |

Les trois modes existent parce que les deux ruptures mesurées par le spike #4 sont en série : sans
le mode intermédiaire, on ne saurait pas laquelle des deux corrections produit quel effet.

### Coût de l'isolation multi-origine

Le banc du spike #41 se lance à la main comme les autres — `npm start`, puis
`http://127.0.0.1:4173/spike/isolation/`. La page ne fait rien d'elle-même ; la console offre :

```js
await bancIsolation.capacites(); // isolation du Worker, et raison typée s'il ne peut pas porter v86
await bancIsolation.mesurer({}); // un boot de guest et les étapes chronométrées
bancIsolation.isolationDocument(); // ce que voit le DOCUMENT ; il ne le déduit pas du Worker
```

Servi par `npm start`, le banc est en condition **nue**. Pour la condition isolée :

```sh
node tools/serve.mjs --role shell --host 127.0.0.1 --port 4185 --cross-origin-isolated
```

La campagne complète, deux serveurs et trois moteurs, est `npm run test:isolation` ; elle est hors
de `npm run check`. `VAULT_ISOLATION_ESSAIS` règle le nombre d'essais, `VAULT_MOTEURS` les moteurs,
et `VAULT_ISOLATION_ENTRELACEMENT=non` rejoue le protocole en blocs dont le spike publie le faux
résultat. L'inventaire des dépendances à l'isolation, lui, n'a besoin d'aucun navigateur :

```sh
npm run isolation:inventaire   # → reports/isolation/inventaire.json
```

## Publier les deux origines

La chaîne de publication (#45, [ADR 0017](decisions/0017-chaine-de-publication.md)) construit les
deux arborescences de l'ADR 0002 dans `artifacts/publication/`, dossier ignoré par git :

```sh
npm run publier                   # depuis l'arbre de travail
node tools/publier.mjs --commit HEAD           # depuis les OCTETS de ce commit (git show)
node tools/publier.mjs --verifier artifacts/publication/coquille
```

La construction produit, par arbre, un `_headers` **dérivé** de `tools/serve-headers.mjs` — jamais
recopié, et portant `# origine:` dans ses octets pour qu'une bascule d'origine change l'empreinte —
et un `inventaire.json` portant l'empreinte de chaque fichier plus une empreinte de racine
**accompagnée** du commit (elle est adressée par contenu : deux versions dont aucun octet publié ne
diffère la partagent). Ce qui est publié et ce qui est retiré vit dans
`tools/publier-arborescences.mjs`, chaque ligne avec sa raison ;
`tests/unit/publication-arborescences.test.mjs` échoue si un fichier de `public/` ou de `src/` n'est
ni publié ni exclu. Ajouter un banc demain oblige donc à décider.

Sans `npm run vm:fetch`, la publication est **constructible mais incomplète**, et son inventaire le
déclare (`complet: false`). Avec, l'épinglage v86 de l'ADR 0003 est vérifié dans l'arbre publié.

### Témoin d'en-têtes

`npm run publier:check` — rattaché à `npm run check`, 4 s environ — construit, vérifie, puis sert
les arbres par un serveur qui **applique leur `_headers`** et confronte les en-têtes reçus à ceux
déclarés. Il relève aussi `window.opener` sur une fenêtre ouverte depuis l'autre origine, avec son
témoin négatif : le même arbre servi sans COOP, où `opener` doit survivre.

```sh
npm run publier:temoin                                    # Chromium
VAULT_MOTEURS=chromium,firefox,webkit npm run publier:temoin
npm run publier:sonde:meta                                # ce qu'un <meta http-equiv> CSP applique
npm run publier:sonde:hebergement                         # en-têtes servis, Public Suffix List (réseau)
node tools/publier-sonde-hebergement.mjs --hors-ligne     # rejoue le dernier relevé
```

Les rapports partent dans `reports/publication/`. La chaîne complète — artefacts v86 réels, trois
moteurs, épreuve de retour arrière, dépôt des arborescences en artefacts GitHub — est
`.github/workflows/publication.yml`, en `workflow_dispatch` **seulement** : elle ne déploie rien, et
aucune fusion ne la déclenche.

## Backend de blocs OPFS

Le banc du backend de persistance vit à `http://127.0.0.1:4173/vm/opfs.html` et n'exige **aucun**
artefact v86. La page n'ouvre aucun volume : elle démarre `public/vm/opfs-runtime-worker.mjs`, seul
contexte autorisé à détenir un handle exclusif (ADR 0002). La console offre :

```js
await bancOpfs.executer({ scenario: "persistance" }); // écrire, fermer, rouvrir, tout relire
await bancOpfs.executer({ scenario: "exclusivite" }); // second détenteur refusé, puis rendu
await bancOpfs.executer({ scenario: "adaptateur" }); // contrat de tampon v86 sur support durable
await bancOpfs.sondePage(); // ce que la PAGE obtient d'OPFS : rien
```

Les volumes vivent sous `vault-volumes/` dans l'OPFS de l'origine. Chaque scénario supprime le sien
avant de commencer : une mesure de persistance ne doit rien devoir à l'exécution précédente. Pour
repartir de zéro à la main, vider les données de site de `127.0.0.1:4173` dans le navigateur.

La suite automatisée correspondante, `tests/browser/opfs-block-backend.spec.mjs`, est rattachée à
`npm run check`.

## Application Rails de référence

`apps/reference/` est l'application Rails minimale qui porte l'invariant durable de
`VAULT-PERSIST-001` : un enregistrement d'UUID figé et une pièce jointe d'empreinte connue. Elle
n'est pas un exemple d'usage ni un gabarit d'application ; c'est un instrument de mesure.

Le choix d'`apps/` plutôt que de `fixtures/` est délibéré : `tests/fixtures/` désigne déjà, dans ce
dépôt, des données de test versionnées. Une application Rails complète, avec son `Gemfile.lock`, ses
migrations et sa suite Minitest, n'est pas une donnée de test — et `apps/` laisse la place à une
seconde application de référence (PostgreSQL, cf. ADR 0004) sans réorganisation.

Aucun secret n'y figure : ni `config/master.key`, ni `credentials.yml.enc`. La clé de signature est
dérivée d'une chaîne publique documentée dans `apps/reference/vault-invariant.json`, et
`verify-pinning.mjs` refuse la construction si l'un de ces fichiers réapparaît.

### Suite Minitest

```sh
npm run app:test
```

La suite tourne dans une image Docker `ruby:3.3.12-slim-bookworm` épinglée par digest, pas avec le
Ruby de la machine : la fixture promet Ruby 3.3.12 et un `Gemfile.lock` résolu pour la plateforme
`ruby`, et un Ruby local d'une autre version ferait passer des tests qui échoueraient dans la VM.
L'image de test est **amd64** pour rester en minutes ; elle ne prouve donc rien sur i386, ce que
seul `npm run test:vm:reference` peut faire.

Pour une commande arbitraire dans le même environnement :

```sh
node tools/run-app-tests.mjs bundle exec ruby bin/rails test test/lib/fixture_test.rb
node tools/run-app-tests.mjs bundle exec ruby bin/vault-fixture verify --json
```

### Construction de l'image VM

```sh
npm run image:build                       # tout
npm run image:build -- --seulement=app    # le paquet applicatif et sa graine
npm run image:build -- --taille-app=768   # taille du disque de données, en Mio
npm run image:build -- --sans-cache
npm run image:manifest                    # réécrit le manifeste depuis les artefacts présents
```

`tools/build-reference-image/manifest.json` est SUIVI par git : `image:manifest` le réécrit, et une
reconstruction locale le laisse modifié dans l'arbre. Il ne se commite que lorsqu'une ENTRÉE de
l'image change (sources épinglées, Dockerfile, application de référence) ; une reconstruction de
confort se défait par `git restore tools/build-reference-image/manifest.json` (#212).

La construction refuse de commencer si un artefact n'est pas épinglé ou si un secret est requis :

```sh
node tools/build-reference-image/verify-pinning.mjs
```

Ce que la commande produit, dans `artifacts/reference-image/` (dossier ignoré par git) :

| Artefact                            | Rôle                                                                              |
| ----------------------------------- | --------------------------------------------------------------------------------- |
| `reference-rootfs.ext4`             | **partition 1** de `hda` : Debian i386, Ruby, scripts du guest, pont série        |
| `reference-rootfs-vmlinuz`          | noyau démarré directement par v86, sans amorceur                                  |
| `reference-rootfs-initrd`           | initrd (pilotes ext2/ext4 avant montage de la racine)                             |
| `<id>-<version>-<empreinte>.ext4`   | **partition 2** de `hda` : le PAQUET — code, bundle i386, cache Bootsnap          |
| `<id>-<version>-graine-<empr>.ext4` | la GRAINE : base migrée et vide, `storage/` vide, marqueur `.vault-schema`        |
| `paquet.json`                       | contrat du paquet : identité, schéma, empreintes, exigences, dérivation du secret |
| `seabios.bin`                       | micrologiciel exigé par v86 pour exécuter l'option ROM du noyau                   |
| `vgabios.bin`                       | micrologiciel VGA                                                                 |

`hda` n'est plus un artefact : la coquille le COMPOSE (table MBR calculée, rootfs en partition 1,
paquet en partition 2 ; ADR 0041). Le harnais Node fait la même composition dans un fichier local,
`reference-hda-composee-<empreinte du paquet>.img` (un fichier par paquet depuis #236 T2), refait
seulement quand l'un des deux morceaux change.

Les artefacts binaires ne sont **jamais** commités. Le manifeste
`tools/build-reference-image/manifest.json` l'est : il porte nom, taille, empreinte SHA-256, licence
et origine de chaque artefact, ainsi que les versions de la chaîne. Il est la référence à laquelle
`npm run test:vm:reference` se compare.

Coût mesuré le 2026-08-23 (Windows 11, Docker Desktop 29.4.3, 28 threads logiques, 32 Gio) :

| Étape                                                 |           Temps | Résultat                                                             |
| ----------------------------------------------------- | --------------: | -------------------------------------------------------------------- |
| `outils` : Debian i386 + Ruby 3.3.12 compilé          |      env. 4 min | image intermédiaire, jamais publiée                                  |
| `rootfs` : noyau, bibliothèques, scripts du guest     |      env. 2 min | 367 Mio en ext4                                                      |
| `disque-app` : bundle i386, migration, invariant créé |      env. 4 min | paquet (ext4 sans journal) + graine (512 Mio, ext4 journalisé, #209) |
| Fabrication des deux systèmes de fichiers             |    env. 1,5 min | —                                                                    |
| **Construction complète, cache vide**                 | **env. 12 min** | 927 Mio d'artefacts, ≈ 200 Mio compressés                            |
| Cache Docker conservé sur l'hôte                      |               — | environ 3 Gio                                                        |

Une reconstruction sans changement de `Gemfile.lock` ni de paquets réutilise le cache Docker : elle
se limite aux étapes modifiées et retombe sous les deux minutes.

### Fabriquer un paquet applicatif

Une application Rails s'installe dans un coffre sous la forme d'un **paquet** : une image du code
(ext4 sans journal, montée en lecture-écriture éphémère sur `/app`) et une **graine** de données
(ext4 journalisé, versée dans le volume du coffre et montée sur `/app/var`). Voir l'ADR 0041.

```sh
npm run app:paquet                                   # apps/reference, le premier paquet
npm run app:paquet -- --source ../mon-application    # un dossier HORS du dépôt
npm run app:paquet -- --source ../mon-app --id mon-app --version 1.2.0
npm run app:paquet -- --taille-donnees=1024          # taille du disque de données, en Mio
```

Un dossier extérieur n'est **jamais copié dans l'arbre** : il entre par un contexte de construction
nommé BuildKit (`--build-context application=<dossier>`, lu par `COPY --from=application`), et le
contexte principal reste la racine du dépôt.

L'identité vient, champ par champ, des options, puis de `vault-app.json` à la racine de
l'application, puis — pour la référence seule — de `vault-invariant.json` :

```json
{
  "application": { "id": "mon-application", "version": "1.2.0" },
  "secretKeyBase": {
    "derivation": "SHA-256 de « mon-application/secret/1 », documenté dans README"
  }
}
```

**Ce que l'application doit respecter** pour être empaquetable :

- **Ruby 3.3.12**. Le bundle est compilé en i386 par le Ruby de l'image, sous
  `BUNDLE_FORCE_RUBY_PLATFORM` ; un `Gemfile.lock` qui ne connaît que `x86_64-linux` reçoit la
  plateforme `ruby` dans la COPIE, à la construction (#351, ADR 0055). Si le Gemfile porte une
  directive `ruby`, elle doit accepter ce Ruby, lu dans `tools/build-reference-image/sources.json`
  (#342, `tools/paquet/ruby-demande.mjs`, sémantique de `Gem::Requirement` reprise de RailsBox) :
  `ruby "~> 3.3.10"`, `ruby "~> 3.3"` ou `ruby ">= 3.1", "< 3.5"` passent, `ruby "3.3.10"` est
  refusé. `ruby file: ".ruby-version"` est une égalité stricte, et ce fichier doit entrer dans le
  paquet, car Bundler le relit au démarrage. Un `.ruby-version` seul, sans directive, n'engage pas
  Bundler et ne refuse rien ;
- **SQLite ou PostgreSQL**, selon l'adaptateur que la section `production` de `config/database.yml`
  déclare (#343, `tools/paquet/base-de-donnees.mjs`, ADR 0056). SQLite vit sous `/app/var/db`
  (`VAULT_DATABASE_PATH`). Pour `adapter: postgresql`, la fabrication prépare un cluster PostgreSQL
  15 dans la graine (`/app/var/pg`, `initdb --data-checksums`, migrations, arrêt propre), et le
  guest le démarre après le montage du disque de données puis fournit `DATABASE_URL` à Rails :
  l'application n'a rien à changer. La configuration du serveur est celle de l'outil (`fsync`,
  `synchronous_commit` et `full_page_writes` à `on`, refusée sinon par `verify-pinning.mjs`, relue
  par `SHOW` à chaque boot). MySQL et un mélange de moteurs sont refusés en clair. ActiveStorage vit
  sous `/app/var/storage` (`VAULT_STORAGE_ROOT`) ;
- **une seule base : le coffre est l'hébergeur** (#360, ADR 0057). `guest/environnement-vault.rb`,
  chargé par `RUBYOPT`, garde la base primaire et retire les bases `cache`, `queue` et `cable` de
  Rails 8 (et les répliques). Il remplace le cache Solid ou Redis par `:memory_store`, les jobs par
  `:async`, le courrier par une boîte en mémoire sous `/run/vault-courriels`, le cable par `async`,
  et un stockage distant par `Disk` sous `/app/var/storage`. Ce qui est déjà local dans
  l'application est gardé. Une base secondaire qui porte de vraies données (`analytics`…) est
  refusée avant le premier `docker build` (`tools/paquet/bases-secondaires.mjs`). Le banc
  `node tools/vm/banc-environnement-hebergeur.mjs [--connexion-upkeep] [--redemarrer]` boote le
  paquet servi sous Node et constate une base, un cache et un job exécuté ;
- **toute écriture durable sous `/app/var`, et nulle part ailleurs.** Ce qui est écrit dans `/app`
  (y compris `tmp/` et le cache) vit en RAM pour la session et disparaît au boot à froid, **sans
  erreur** : c'est une exigence de compatibilité, pas un défaut (#210, `SECURITY.md`) ;
- **aucun secret** : la fabrication refuse tout fichier que désigne un motif de `SECRETS_REFUSES`
  (`tools/paquet/identite-de-l-application.mjs`), c'est-à-dire la clé maîtresse
  (`config/master.key`), les identifiants chiffrés accompagnés de leur clé, les clés et identifiants
  d'environnement (`config/credentials/*.key`, `config/credentials/*.yml.enc`), les fichiers
  d'environnement (`.env`, `.env.*`, à toute profondeur), les certificats et magasins (`*.pem`,
  `*.p12`, `*.pfx`, `*.jks`, `*.keystore`), les clés SSH privées (`id_rsa`, `id_dsa`, `id_ecdsa`,
  `id_ed25519`) et, sous `config/`, tout fichier dont le nom annonce un secret (`secret`, `key`). Un
  `credentials.yml.enc` SANS sa clé — le cas de tout dépôt `rails new` — est EXCLU du paquet, et la
  fabrication le dit (#351). Le `secret_key_base` est fourni par le coffre (`SECRET_KEY_BASE`, tiré
  au premier démarrage, `SECURITY.md`). La fabrication refuse avant le premier `docker build`, et le
  Dockerfile refuse à nouveau les secrets de Rails (clé maîtresse, identifiants chiffrés, clés et
  identifiants d'environnement) ;
- **aucun secret dans le CONTENU des fichiers** non plus (#342,
  `tools/paquet/secrets-du-contenu.mjs`, signaux repris de `tools/detect/env-secrets.mjs` de
  RailsBox). Une valeur à forme de jeton connu (`ghp_…`, `sk_live_…`, `AKIA…`, clé privée PEM…) est
  refusée dans tout fichier texte. Une clé dont le nom annonce un secret (`password`, `secret`,
  `token`, `api_key`…) et dont la valeur est écrite en clair est refusée sous `config/` et dans les
  graines (`db/seeds.rb`, `db/seeds/`). Une valeur lue ailleurs (`<%= ENV["…"] %>`, `#{…}`) ou vide
  passe. Une valeur de démonstration se déclare publique dans `vault-app.json`, une entrée par
  fichier et par clé, sans joker. Une valeur à forme de jeton n'est jamais couverte :

  ```json
  { "secretsAssumesPublics": [{ "fichier": "db/seeds.rb", "cle": "password" }] }
  ```

- **aucun lien symbolique** (#342, `tools/paquet/liens-de-la-source.mjs`) : la copie suivrait le
  lien et embarquerait sa cible sous un nom anodin. Un fichier qui fait partie de l'application est
  copié, pas lié ;
- **au moins une migration** : le schéma du paquet (dernière migration, lue de `db/schema.rb` ou du
  plus grand préfixe de `db/migrate/`) est ce qui décidera d'une mise à jour ;
- **une taille de données fixe** : le disque de données est dimensionné à la fabrication (512 Mio
  par défaut) et ne grandit pas ensuite (ADR 0035).

Les liens, le Ruby demandé et les secrets par contenu sont examinés ensemble, avant le premier
`docker build`. Un refus les rapporte tous d'un coup, chacun avec son code entre crochets, ce qui
bloque, pourquoi, et quoi changer. La valeur suspecte n'est jamais recopiée dans le rapport.

La fabrication dépose les deux images, nommées par leur empreinte, et `paquet.json` dans
`artifacts/reference-image/`.

**Ce que le dossier sert : un paquet COURANT, et au plus un PRÉCÉDENT.** `paquet.json` est le paquet
servi ; `paquet-precedent.json`, facultatif, est une version ANTÉRIEURE de la MÊME application,
celle que « Plus tard » ouvre (rétention 1, ADR 0042). Les trois gestes ci-dessous ont été joués
tels quels sous Docker le 19/09/2026 (recette QA de la PR #249, défauts 4 et 5) ; aucun des deux
gestes de rétention (`--retirer-precedent`, `--courant-devient-precedent`) ne construit quoi que ce
soit.

1. **Servir une version SEULE** — une première version, ou une application extérieure :

   ```sh
   npm run app:paquet -- --retirer-precedent    # s'il y a un précédent : son contrat et ses images
   npm run app:paquet -- --source ../mon-app --id mon-app --version 1.0.0
   npm run image:manifest                       # le descripteur sert mon-app 1.0.0, seule
   ```

2. **Publier une NOUVELLE version en gardant la précédente** :

   ```sh
   npm run app:paquet -- --courant-devient-precedent   # le paquet servi devient le précédent
   npm run app:paquet -- --source ../mon-app --id mon-app --version 1.1.0
   npm run image:manifest                              # le descripteur sert 1.1.0 ET 1.0.0
   ```

   Le précédent garde ainsi les images EXACTES qui ont installé les coffres existants : refabriquer
   la même source ne les redonnerait pas à l'octet (#212).

3. **Retirer le précédent** (servir la version courante seule) :

   ```sh
   npm run app:paquet -- --retirer-precedent
   npm run image:manifest
   ```

Pour revenir à la référence : `npm run image:build`, ou `npm run app:paquet` sans `--source` puis
`npm run image:manifest`.

**Ce que les outils disent.** `app:paquet --source` qui remplace le paquet servi le dit (« remplace
le paquet servi : <ancien> → <nouveau> »). Fabriquer comme courant la version que le précédent
désigne retire ce précédent — il n'en serait plus un — et le dit. `--precedent` sur la version du
paquet courant est refusé avant toute construction, avec le geste qui convient. `image:manifest`
ÉCARTE, en une ligne qui le dit, un précédent d'une AUTRE application ou qui n'est pas STRICTEMENT
antérieur : le descripteur sert alors le courant seul, et la coquille, elle, refuserait un tel
descripteur. Si ce sont les images du précédent qui manquent, il le dit aussi, au lieu de renvoyer à
`image:build`.

Les images d'une AUTRE application ou d'une AUTRE version restent dans le dossier (leur nom porte
l'identifiant et la version) ; celles d'une construction antérieure de la MÊME version sont
retirées.

La fabrication sert chaque image **compressée** : `<image>.ext4.gz`, gzip déterministe (niveau 9,
en-tête sans nom ni date, octet OS « inconnu » — une même image a la même empreinte sous Windows et
sous Linux). `paquet.json` en porte le nom, la taille et l'empreinte (`servi`) ; le descripteur,
lui, garde `octets` et `sha256` de l'image DÉCOMPRESSÉE et ajoute `compression` et
`transfertOctets`. Le rootfs est compressé par `image:build` sous
`reference-rootfs-<empreinte>.ext4.gz`. Une origine les sert en `application/octet-stream`, **sans**
`Content-Encoding` : la coquille décompresse elle-même (ADR 0041, note du 19/09/2026).

### Publier une nouvelle version d'un paquet (#236 T2, ADR 0042)

Un coffre garde ses données d'une version à l'autre ; ce qui décide d'une mise à jour est le
**schéma** (la dernière migration) et la **version** (SemVer 2.0.0), comparés AVANT le boot à ceux
que le coffre a constatés. Pour publier :

1. **augmenter la version** (`vault-app.json` ou `--version`) — une version égale ou inférieure à
   celle d'un coffre y est refusée, même à schéma égal (retour arrière) ;
2. **ajouter les migrations** dans `db/migrate/` : le guest les joue au premier démarrage qui suit
   le geste « Mettre à jour l'application », une par une, après avoir écrit l'intention
   `/app/var/.vault-migration` ; une coupure entre deux migrations se REPREND, jamais avec l'ancien
   code ;
3. **garder le paquet servi comme PRÉCÉDENT, puis fabriquer le courant** (rétention 1) :

   ```sh
   npm run app:paquet -- --courant-devient-precedent
   npm run app:paquet -- --source <dossier de la nouvelle version>
   npm run image:manifest    # le descripteur sert le courant ET le précédent
   ```

   Un précédent qui n'a jamais été servi se fabrique depuis sa source :
   `npm run app:paquet -- --source <dossier de la version précédente> --precedent`. `--precedent`
   écrit `paquet-precedent.json` au lieu de `paquet.json`. Sans précédent servi, « Plus tard » n'est
   pas offert : un coffre de l'ancienne version ne s'ouvre qu'en se mettant à jour.

Pour la référence, `npm run image:build` fait les trois gestes : le précédent est refabriqué depuis
la révision git que `sources.json` épingle (`paquetPrecedent`), par `git archive` — la construction
a donc besoin de l'historique (`fetch-depth: 0` en CI), puis `apps/reference` est fabriqué en
courant. `--seulement=precedent` ne refait que le premier.

**Ce qu'une migration doit respecter** : être réversible par la SAUVEGARDE, pas par Rails (la
coquille propose une sauvegarde avant la mise à jour, et c'est elle qui rouvre les données sur
l'ancien paquet) ; tenir dans une transaction SQLite (le DDL de SQLite est transactionnel, une
migration coupée s'annule entière) ; ne rien écrire hors de `/app/var`.

### Servir deux applications côte à côte en local (`#ouvrir=<id>`, #368)

`tools/serve.mjs` sert tout ce qui vit sous `artifacts/`. Pour disposer de deux applications sur la
même origine locale sans écraser `artifacts/application.json` :

1. placez les artefacts et le descripteur de chaque application dans son propre sous-dossier sous
   `artifacts/<id>/`, où `<id>` suit `^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$` sans `..` :
   - `artifacts/app-a/application.json` (avec `"prefixeDesArtefacts": "/artifacts/app-a/"`) et ses
     images (`rootfs`, `paquet`, `graine`, `kernel`, `initrd`, `seabios.bin`, `vgabios.bin`) ;
   - `artifacts/app-b/application.json` (avec `"prefixeDesArtefacts": "/artifacts/app-b/"`) et ses
     images ;
2. démarrez les deux origines locales
   (`node tools/serve.mjs --role shell --host 127.0.0.1 --port 4173` et
   `--role app --host localhost --port 4174`) ;
3. ouvrez la première sur `http://127.0.0.1:4173/#ouvrir=app-a` et la seconde sur
   `http://127.0.0.1:4173/#ouvrir=app-b`.

Le fragment survit aux rechargements (verrouillage, reprise) et n'est jamais déplacé en query
string. Un descripteur chargé via `#ouvrir=<id>` dont `prefixeDesArtefacts` n'est pas exactement
`/artifacts/<id>/` est refusé avant tout boot. Si le coffre du navigateur contient déjà `app-a` et
que vous ouvrez `#ouvrir=app-b`, la coquille refuse (`VAULT_COQUILLE_APPLICATION_ETRANGERE`) sans
rien toucher et indique de rouvrir avec `#ouvrir=app-a`. Sans fragment,
`/artifacts/application.json` reste servi comme avant.

### Boot réel

```sh
npm run test:vm:reference
VAULT_VM_VERBEUX=1 npm run test:vm:reference     # relaie la console du guest
```

Voir [`testing.md`](testing.md) pour ce que cette suite affirme, ce qu'elle ne peut pas affirmer, et
pourquoi elle n'est pas rattachée à `npm run check`.

## Vérification avant une PR

```sh
npm run check
```

Cette commande est la référence locale et CI. Une nouvelle suite stable doit y être rattachée ou
documenter explicitement pourquoi elle reste périodique.

### Construire et publier une distribution en CI

L’[essai de distribution](../.github/workflows/essai-distribution.yml) fabrique l’application Rails
de démonstration à chaque push sur `essai-distribution/**`. Le workflow réutilisable prend `source`,
un chemin relatif dans le dépôt appelant (`.` pour sa racine), ou la paire `git_url` et `git_ref`
pour une source Git. L’`id` commence par une lettre ou un chiffre (lettres, chiffres, points, tirets
et soulignés, sans `..`). Les noms d’artefacts générés ont la forme
`<id>-<version>[-graine]-<8 hex>.ext4.gz` (plus l’instantané
`<id>-<version>-instantane-delta-<8 hex>.bin.gz`), que le relais limite chacun à 64 caractères :
`id` + `version` doivent donc laisser au moins 30 caractères de marge (en pratique, un `id` court,
d’au plus ~25 caractères pour une version `X.Y.Z`). Sur une branche, fournir `version: X.Y.Z`. Sur
une étiquette `vX.Y.Z`, le workflow déduit la version et vérifie que toute valeur explicite
concorde.

Depuis un autre dépôt sur GitHub.com, remplacer `<sha>` par le SHA complet d’une révision qui
contient le workflow et l’outillage de distribution.

```yaml
jobs:
  distribution:
    permissions:
      contents: read
    uses: pinfada/railsbox-vault/.github/workflows/distribuer-application.yml@<sha>
    with:
      source: .
      id: demo
      version: 1.0.0
```

L’artefact Actions `distribution-demo` contient le répertoire `artifacts/` prêt à servir. Il réunit
`application.json`, `latest.json` et les fichiers nommés par le descripteur, dont l’instantané. Le
descripteur utilise le préfixe du relais `/distributions/github.com/<owner>/<repo>/` du dépôt
appelant.

Pour publier depuis un dépôt public d’éditeur, reprendre
[`essai-distribution.yml`](../.github/workflows/essai-distribution.yml) sous le nom
`.github/workflows/ouvrir-dans-un-coffre.yml` (en remplaçant le fichier existant dans un fork qui
conserve l’outillage, afin qu’un seul workflow se déclenche sur chaque étiquette) et adapter
`source`, `id` et le nom de l’artefact téléchargé. Dans un fork qui conserve l’outillage, garder
l’appel local. Dans un dépôt applicatif autonome, utiliser l’appel épinglé ci-dessus et ajouter
`repository: pinfada/railsbox-vault` et `ref: <sha>` à l’étape `actions/checkout` du job
`signature`, avec le même SHA. Conserver la déduction de la version sur étiquette.

Activer GitHub Actions comme source de GitHub Pages et autoriser les étiquettes dans l’environnement
`github-pages`. Pousser une étiquette `vX.Y.Z`. Le job `signature` du workflow de l’éditeur atteste
`artifacts/application.json`, vérifie le bundle Sigstore DSSE avec la racine embarquée et le place à
côté du descripteur. Le job `publication` déploie l’arbre vérifié sur
`https://<owner>.github.io/<repo>/`. Le nom du workflow et l’étiquette font partie de l’identité
vérifiée par la coquille. Voir
l’[ADR 0059](decisions/0059-la-distribution-signee-sans-cle-par-l-editeur.md) et la
[politique de publication](release-policy.md#distribution-signée-sur-github-pages-347).

Le résumé Actions affiche le lien
[Ouvrir dans un coffre](https://railsbox-vault-coquille.pages.dev/#ouvrir=github.com/owner/repo).
Partager ce lien après le déploiement signé, avec la casse exacte de `owner/repo`. La variable
Actions `COFFRE_URL` permet de viser une autre coquille HTTPS équipée du relais de l’ADR 0059.
