# Attributs de qualité et budgets

Les budgets sont des seuils d'acceptation révisables par ADR, pas des promesses marketing. Toute
mesure publie machine, navigateur, volume, nombre d'essais et percentile ; une moyenne seule ne
suffit pas.

## Environnement de référence initial

- poste de bureau 4 cœurs physiques, 16 Gio de RAM ;
- profil navigateur neuf, alimentation secteur ;
- réseau limité à 100 Mbit/s pour le premier chargement ;
- application et jeu de données synthétiques de référence définis par #5, figés ci-dessous ;
- 10 essais après un échauffement, résultats p50 et p95.

Toute autre machine est publiée séparément et ne remplace pas cette référence.

## Fixture de référence figée

L'issue #5 a figé la fixture. Elle est décrite par deux fichiers commités, et par eux seuls :

| Fichier                                     | Ce qu'il fige                                                                                       |
| ------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| `apps/reference/vault-invariant.json`       | identité de l'application, UUID de l'invariant, empreinte et règle de dérivation de la pièce jointe |
| `tools/build-reference-image/manifest.json` | artefacts produits : nom, taille, empreinte SHA-256, licence, origine, versions de la chaîne        |

Caractéristiques exactes :

| Élément              | Valeur                                                                       |
| -------------------- | ---------------------------------------------------------------------------- |
| Identifiant          | `railsbox-vault-reference`, version `1.0.0`                                  |
| Enregistrement       | un seul, UUID v4 figé `f2b2a4e0-6a5f-4a3c-9c1a-1d0a5b8e7c31`, clé primaire   |
| Champs déterministes | `label`, `payload`, `sequence`, `recorded_at` figé au `2026-01-01T00:00:00Z` |
| Pièce jointe         | ActiveStorage sur disque local, 4096 octets, SHA-256 publié                  |
| Base                 | SQLite, `journal_mode = delete`, `synchronous = extra` (ADR 0004, #209)      |
| Ruby / Rails         | 3.3.12 / 8.1.3.1, épinglés dans `Gemfile.lock`                               |
| Guest                | Debian bookworm i386, noyau `linux-image-686`, boot direct bzImage + initrd  |
| Mémoire VM           | 512 Mio                                                                      |

Le jeu de données est **synthétique et reproductible** : les 4096 octets de la pièce jointe sont la
concaténation de 128 blocs `SHA-256("railsbox-vault-reference/invariant/" + i)`, règle publiée dans
le contrat et réappliquée par la suite Minitest.

Ce que la fixture ne contient pas, délibérément : aucun secret, aucune donnée réelle, aucune
fonction applicative. Elle mesure la persistance et rien d'autre.

### Mesures initiales de la fixture

Relevé du 2026-08-23 sur la machine de développement — **ce n'est pas l'environnement de référence
ci-dessus**, et ces chiffres ne valent donc que comme ordre de grandeur et point de comparaison :

| Élément   | Valeur                                                                                |
| --------- | ------------------------------------------------------------------------------------- |
| Machine   | Windows 11, Node 24.14.0, Docker Desktop 29.4.3, 28 threads logiques, 32 Gio          |
| Émulateur | v86 0.5.432 sous Node, disque en mémoire, VM à 512 Mio                                |
| Protocole | `node tools/vm/mesurer-boot.mjs --essais=4`, chaque essai depuis un boot à froid neuf |
| Brut      | `reports/vm/mesures-boot.json`                                                        |

**Taille des artefacts**

| Artefact                     |  Sur disque | Compressé (gzip) |
| ---------------------------- | ----------: | ---------------: |
| `reference-rootfs.ext4`      |     367 Mio |          127 Mio |
| `reference-app.ext4`         |     512 Mio |     48,5 Mio (1) |
| `reference-rootfs-initrd`    |    24,1 Mio |   déjà compressé |
| `reference-rootfs-vmlinuz`   |     5,4 Mio |       non mesuré |
| `seabios.bin`, `vgabios.bin` |    0,16 Mio |       non mesuré |
| **Total**                    | **927 Mio** |    **≈ 200 Mio** |

(1) Une seule valeur, mesurée le 13/09/2026 sur l'ext4 journalisé de #209 (revue de la PR #211,
constat 8) : `gzip -6 -c artifacts/reference-image/reference-app.ext4 | wc -c` → **50 858 045 o**
(gzip 1.13). La revue a relevé 50 853 159 o sur une autre construction : la fabrication n'est pas
reproductible à l'octet (#212). Aucune taille compressée de l'ancien ext2 n'est publiée, faute d'une
mesure faite avec la même commande.

**Temps de boot à froid jusqu'à `GET /vault/health`** — 4 essais : 96 s, 119 s, 91 s, 90 s. **p50 =
91 s, p95 = 119 s**, pour un budget « premier boot de preuve p95 ≤ 15 min ». Le p95 est ici la
valeur maximale des quatre essais : avec si peu d'essais, la méthode du plus proche rang ne peut
rien affirmer de plus fin, et c'est le sens conservateur.

**Mémoire** — pic de RSS du processus hôte Node : 940 Mio au premier essai, depuis une base de 56
Mio. Le budget prototype (≤ 1,5 Gio) est tenu, mais deux réserves valent d'être dites : la mesure
porte sur **Node**, pas sur un navigateur, et les essais suivants du même processus héritent de la
mémoire non encore rendue par le ramasse-miettes — leurs pics (jusqu'à 1227 Mio) ne sont donc pas
des mesures indépendantes. Seul le premier essai est propre.

Ces chiffres ne remplacent pas l'environnement de référence : la machine a 28 threads logiques et 32
Gio, non 4 cœurs et 16 Gio, et le protocole demande 10 essais après échauffement. Ils sont publiés
comme point de départ mesuré, pas comme relevé de référence.

Trois réserves, à ne pas perdre de vue quand ces chiffres seront comparés à d'autres :

- le boot mesuré utilise le **disque en mémoire** de v86, pas le backend de blocs OPFS (#4, #6). Le
  temps de boot d'une image servie depuis OPFS sera différent, probablement plus long ;
- le budget « ≤ 500 Mio transférés par application au premier usage » est tenu **après compression**
  (≈ 200 Mio), pas sur disque (927 Mio). Le budget porte sur les octets transférés ; encore faut-il
  que la publication (#45) et le backend de blocs (#6) servent effectivement des artefacts
  compressés. Tant qu'ils ne l'ont pas décidé, l'écart brut reste un risque, pas un acquis ;
- le disque applicatif est dimensionné à 512 Mio pour laisser de la place aux écritures du guest,
  alors que son contenu en occupe bien moins. Les 469 Mio libres sont des zéros, d'où le rapport de
  compression de 12 pour 1 ; c'est un gaspillage sur disque et presque rien sur le fil.

**Taille d'une sauvegarde (#269).** Une sauvegarde pèse la taille du disque de données — 512 Mio par
défaut, soit ≈ 547 Mio avec l'en-tête et la région d'authentification du volume — quel que soit son
contenu : tous les secteurs sont scellés (AES-GCM) dès la création et l'archive recopie le fichier
chiffré entier, son engagement portant sur ces octets (ADR 0034). La réduire change le format ;
c'est l'objet d'une issue de suite, que le superviseur ouvre (numéro à renseigner ici), et la
coquille se borne à annoncer la taille avant le geste.

## Budgets prototype

| Attribut                               | Seuil de sortie du jalon concerné                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| -------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Installation                           | `npm ci` + navigateurs reproductibles depuis un clone vierge                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Premier boot de preuve                 | p95 ≤ 15 min, aucun timeout silencieux                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| Reprise locale au MVP                  | cible p95 ≤ 60 s ; **gate OUVERT le 2026-09-04** pour la reprise PAR INSTANTANÉ — p95 **0,84 s** sur la géométrie de l'environnement de référence (4 vCPU, 16 Go, dix essais après échauffement), équivalence verte 10/10 ; le boot à FROID reste hors budget (p95 125,9 s) et le dit (#65, ADR 0005 amendé, ADR 0024)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| Mémoire                                | pic navigateur ≤ 1,5 Gio au prototype ; cible MVP ≤ 1,2 Gio                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| Artefacts                              | ≤ 500 Mio transférés par application au premier usage, inventaire détaillé publié                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| Écriture acquittée                     | RPO 0 **dès l'acquittement**, inconditionnel pour les écritures SQLite et les pièces jointes ActiveStorage de l'application de référence (#209) : commit `synchronous = extra`, pièce `DurableDisk`, disque ext4 journalisé — mesuré 9/9 relues après verrouillage à 0, 5 et 30 s puis boot à froid, le disque rouvert acceptant chaque fois l'écriture suivante (13/09/2026, Chromium, local ; avant : 4/4 perdues à 0 s). Non couvertes : les écritures d'une application tierce hors SQLite et ActiveStorage (#210)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| Récupération                           | dernière génération valide trouvée en ≤ 60 s hors temps de boot VM — **mesurée** (#91, OPFS réel)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| Surmémoire de récupération             | ≤ 64 Mio, comme l'export — **mesurée à 1 Mio**, indépendante de la taille de la charge (#91)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Coupures injectées                     | 100 % des points donnent ancien état, nouvel état ou erreur explicite — **mesuré à 100 %** (#16, trois graines, OPFS réel)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Export                                 | archive ≤ 2× la taille logique utilisée ; surmémoire de streaming ≤ 64 Mio                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Restauration                           | empreinte vérifiée avant première mutation ; aucune écriture sur incompatibilité                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Portabilité (`VAULT-PORT-001`)         | un volume exporté est restauré et OUVRABLE sur un autre appareil — **prouvé pour v2 depuis #12**, et **prouvé pour v3 avec un moyen de récupération depuis #149 (ADR 0027)** : le cycle export → restauration → ouverture PAR LE CODE → lecture du clair est prouvé au niveau unitaire (`tests/unit/vm-restauration-recuperation.test.mjs`), et le bout en bout inter-origine avec boot Rails (`tests/e2e/archive-recuperation-inter-origine.spec.mjs`) est **vert en CI** — run `Reprise MVP` 34050810833 du 6 septembre 2026, 56 min. **Ce qui reste hors gate est dit** : un volume v3 SANS moyen de récupération produit toujours une archive que personne n'ouvre ailleurs, et le produit ne l'empêche pas — il le déclare (`recovery: null`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| Déverrouillage depuis la coquille      | l'attente est ANNONCÉE avant d'être subie, et les deux délais sont publiés depuis le GESTE — **mesuré depuis #162 (ADR 0029)** : geste → annonce sous 20 ms sur les trois moteurs, geste → coffre ouvert 400 à 700 ms (Chromium) et 2 100 à 2 600 ms (Firefox), pour une attente annoncée de 446 et 2 207 ms lue de la table de l'ADR 0021. **Ce qui est AFFIRMÉ par l'épreuve** est le seul rapport qui ne dépende pas de la machine : l'annonce précède l'ouverture. Aucun seuil n'est posé — un seuil sur un exécutant partagé mesurerait la charge de l'exécutant. Sur WebKit, l'état rendu est `indisponible` : l'OPFS synchrone manque au Worker, et ce n'est pas le geste qui a échoué                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| Famine du Worker de confiance          | le geste ADMIS du document applicatif est servi PENDANT une dérivation — **mesuré depuis #162 (ADR 0029, décision 5)** : question d'état au repos p50 0,2 ms / max 0,9 ms (Chromium) et 1 / 2 ms (Firefox) ; **pendant** une dérivation Argon2id, 0,2 / 0,9 ms et 1 / 2 ms. Avant la correction, la revue de la PR #167 mesurait **1 777 à 2 158 ms sous Firefox** : Argon2id est un appel WebAssembly SYNCHRONE, et le fil du Worker de confiance ne dispatchait plus aucun message. La dérivation vit désormais dans un Worker DÉDIÉ. **Ce qui est AFFIRMÉ** est le seul rapport indépendant de la machine : le maximum observé reste sous le budget que le document applicatif s'accorde (1 000 ms, relu de la fixture)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Coquille de produit (`SEC-ORIGIN-001`) | l'assemblage de la frontière publie ce qu'il coûte, sans seuil — **mesuré depuis #161** : canal privilégié établi en 100 ms (Chromium), 345 ms (Firefox), 560 ms (WebKit) en médiane sur cinq exécutions ; cadre applicatif chargé en 318 ms, 3 879 ms et 761 ms. **Ce qui reste hors gate est dit** : le cycle de vie est ASSEMBLÉ depuis #163 (ADR 0030) — l'ordre des huit étapes est daté et publié étape par étape (`#coquille-rapport` › `cycle`), et `reports/e2e/reprise-coquille.json` publie le prix d'un boot Rails DANS la coquille à côté de celui du banc ; le VERROUILLAGE est mesuré depuis #169 (ADR 0031) — geste → coffre `verrouille` publié sans seuil dans `mesures.verrouillageMs` sur les trois moteurs, délai d'inactivité de dix minutes éprouvé pour de bon à sa borne d'une minute, sur Chromium et Firefox (WebKit n'ouvre rien, donc n'arme rien), et prix de la réouverture publié dans `reports/e2e/reprise-coquille.json` — l'instantané SURVIT au verrouillage, et le relevé du 8 septembre 2026 le chiffre : verrouiller 1 859,5 ms, rouvrir par instantané 1 038,2 ms, contre 114,1 s de boot à froid, soit un rapport de cent dix pour un ; les FINS D'ONGLET sont mesurées par moteur depuis #170 (ADR 0032) — `pagehide` livré à la fermeture sur les trois moteurs, un retour arrière depuis le bfcache qui RESTAURE la coquille sur Chromium fenêtré et que `pageshow` fait recharger jusqu'à `verrouille` en deux chargements, et un gel que le harnais ne sait pas provoquer, chaque ligne « non simulable » avec son motif dans `docs/compatibility.md` ; le document encadré est SERVI par le guest depuis #192 (ADR 0038, mesures au § « Ce que SERVIR l'application coûte ») ; l'ouverture par un SECOND code de récupération est échantillonnée depuis #214 (PR #219, en recette) — ouverture entière 8 ms par le second et 6 ms par le premier sous Chromium, 57 et 48 ms sous Firefox, le 16/09/2026, sans budget opposé ; ce qui reste hors de cette mesure est le SIGNAL DE PRÉSENCE du cadre (#176), sans lequel une personne qui travaille dans l'application est comptée comme absente |
| Multi-onglets                          | jamais deux écrivains ; relais ou refus explicite en ≤ 5 s                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Accessibilité                          | parcours coquille conformes WCAG 2.2 AA avant qualification produit                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |

Le budget de premier boot accepte temporairement la réalité de l'émulation ; il ne vaut pas
validation produit. La cible à 60 secondes est un gate : snapshot cohérent, autre stratégie de
reprise ou changement de runtime devront être évalués plutôt que d'abaisser silencieusement
l'exigence. Cette évaluation est faite dans
[ADR 0005](decisions/0005-qualification-de-la-reprise.md) : la voie retenue est l'instantané lié à
une génération arrêtée, et la cible reste 60 s. Cette voie est CONSTRUITE depuis #65
([ADR 0024](decisions/0024-instantane-de-reprise.md)), mesurée plus bas sur la géométrie de
l'environnement de référence, et **le gate est OUVERT depuis le 4 septembre 2026** — pour la reprise
par instantané seulement. Le boot à froid, lui, reste hors budget, et le budget ne lui est pas
abaissé : un premier boot, ou une réouverture dont l'instantané a été écarté, coûte deux minutes sur
cet environnement, et c'est écrit là où le gate est ouvert.

Le premier boot mesuré sur la fixture de #5 tient largement sous ce budget, mais il le doit à une
image dépouillée — un seul service, aucune base serveur, aucun processus de fond — et à un disque
servi depuis la mémoire. Il ne préjuge donc pas du boot d'une application réelle sur le backend de
blocs de #4.

### Première mesure de reprise sur le backend OPFS (#7)

Relevé du 2026-08-24 par `npm run test:e2e`, sur le disque applicatif **adossé à OPFS** — donc, pour
la première fois, dans les conditions réelles du produit et non sur un disque en mémoire. **Ce n'est
pas l'environnement de référence** (28 threads, 32 Gio au lieu de 4 cœurs, 16 Gio ; trois essais au
lieu de dix) : ces chiffres valent comme premier ordre de grandeur, pas comme relevé de référence.

| Élément                    | Valeur                                                            |
| -------------------------- | ----------------------------------------------------------------- |
| Machine                    | Windows 11, Node 24.14.0, Chromium (Playwright), VM à 512 Mio     |
| Disque applicatif          | 512 Mio dans OPFS ; runtime (rootfs, noyau, initrd, BIOS) 437 Mio |
| Boot à chaud (santé Rails) | 94 s ; 40 écritures et 1 barrière durable acquittée vers OPFS     |
| Reprise à froid, 3 essais  | 94,5 s, 92,2 s, 162,1 s → **p50 = 94,5 s, p95 = 162,1 s**         |

**Le p95 de reprise dépasse la cible de 60 s.** Conformément au budget ci-dessus, un dépassement
n'abaisse pas l'exigence en silence : il **exige un ADR** de qualification produit. Cet ADR est
désormais rendu — [ADR 0005](decisions/0005-qualification-de-la-reprise.md), accepté : la voie de
qualification retenue est un **instantané mémoire lié à une génération proprement arrêtée**, et **le
gate reste fermé** tant qu'il n'est pas construit puis mesuré sur l'environnement de référence. La
tranche #7 prouve que la reprise **fonctionne** hors ligne à froid, pas qu'elle tient le budget.

### Décomposition mesurée de la reprise (#60)

Relevé du 2026-08-24, `npm run test:e2e`, **même machine de développement** que #7 (donc pas
l'environnement de référence), trois reprises. Le troisième essai aberrant de #7 (162 s) **ne s'est
pas reproduit** : p50 92,4 s, p95 94,1 s — ce qui conforte l'hypothèse d'un point isolé (contention
ou ramasse-miettes) que le protocole à dix essais de l'environnement de référence départagera. Même
sans cette aberration, le p95 dépasse la cible de ~57 %.

La décomposition est **outillée** (jalons `performance.now()` et repères du flux série brut du
guest, publiés dans `reports/e2e/reprise-boot-froid.json`, champ `repriseTimeline`) et non
modélisée. Un jalon jamais atteint reste `null`. Valeurs représentatives des trois essais, de
`emulator.run()` à la première réponse `/vault/health` :

| Étape                                            |     Durée |      Part |
| ------------------------------------------------ | --------: | --------: |
| Instanciation v86 + WebAssembly + contrôleur IDE |   ~130 ms |      ~0 % |
| BIOS → premier octet série                       |    ~3,4 s |      ~4 % |
| Boot noyau → init (montage `/app`)               |   ~15,5 s |     ~17 % |
| Montage du disque applicatif OPFS (`/dev/sdb`)   |    ~65 ms |      ~0 % |
| **Boot Puma/Rails → première `/vault/health`**   | **~73 s** | **~79 %** |
| **Total (`healthMilliseconds`)**                 | **~92 s** |     100 % |

Deux enseignements portent l'ADR 0005 : le **boot de Puma/Rails sur l'i386 émulé domine** (~79 %),
et le **backend OPFS n'est pas le goulot** (montage ~65 ms). L'hypothèse de #7 — le surcoût
viendrait de ce que le disque est servi depuis OPFS — est donc infirmée pour la part dominante : le
coût est du CPU émulé, non de la latence OPFS. Aucune optimisation de boot à froid ne peut à elle
seule tenir 60 s, puisque le seul boot Rails (~73 s) dépasse déjà la cible.

### Reprise avec la boucle d'ordonnancement de Vault (#74)

Relevé du 2026-08-26, `npm run test:e2e`, **même machine de développement** que #7 et #60. Depuis
#74, la boucle d'ordonnancement de v86 est fournie par Vault et non plus par le moteur
([ADR 0013](decisions/0013-csp-de-la-coquille-et-boucle-de-v86.md), § « Mise en œuvre par #74 »).
C'est un changement du **rythme de tout l'émulateur** : il devait être mesuré ici, pas supposé.

| Mesure                                   | Boucle native | Boucle de Vault |   Écart |
| ---------------------------------------- | ------------: | --------------: | ------: |
| Boot à chaud jusqu'à `/vault/health` (1) |     99 475 ms |      110 465 ms | +11,0 % |
| Reprise à froid, p50 (3 essais)          |     94 870 ms |       97 568 ms |  +2,8 % |
| Reprise à froid, p95 (3 essais)          |    109 412 ms |      110 140 ms |  +0,7 % |
| Boot après migration de format (1)       |     97 173 ms |      105 293 ms |  +8,4 % |

**Ces écarts ne sont pas distinguables du bruit de cette machine, et cela ne veut pas dire qu'ils
sont nuls.** L'étendue à l'intérieur d'une même série de trois reprises atteint 17,4 % avant et 15,8
% après ; les deux lignes marquées « (1) » sont des points uniques, et le boot à chaud « après » a
en outre produit **60 écritures OPFS contre 40** — deux boots qui n'ont pas fait le même travail.
Une conclusion de non-régression exigerait le protocole de l'environnement de référence : dix essais
après échauffement, sur 4 cœurs et 16 Gio.

Ce que le relevé établit sans ambiguïté : **aucun budget de cette page n'est franchi**, la barrière
durable reste émise et acquittée, et **le gate de reprise reste fermé** pour la même raison qu'avant
— la cible est p95 ≤ 60 s, le mesuré reste autour de 100 s, et la voie de qualification retenue par
l'ADR 0005 est l'instantané de #65. Cette tranche ne l'a ni rapproché ni éloigné.

La mémoire publiée par le relevé (`memoireTasJs`) est le **tas JS de la page**, pas l'empreinte de
la VM : v86 et ses 512 Mio de RAM invitée vivent dans le Worker, que `performance.memory` de la page
ne mesure pas. Une mesure de l'empreinte réelle du processus navigateur reste à outiller (issue de
suivi).

### Accélération du boot Rails de l'image de référence (#66)

L'[ADR 0005](decisions/0005-qualification-de-la-reprise.md) a établi que le boot de Puma/Rails pèse
~79 % de la reprise et poursuivi cette accélération **en atténuation**, pas comme voie de
qualification. #66 mesure ce que l'atténuation rend, levier par levier.

**Le banc.** `node tools/mesurer-attribution-boot.mjs` reproduit sous Node la décomposition que
`repriseTimeline` publie côté navigateur, sans toucher au banc du navigateur. Chaque jalon est un
événement RÉELLEMENT observé — un octet reçu sur le port série, une ligne de `guest-init.sh`, une
ligne de `puma.log` relayée par le pont, une réponse 200 de `/vault/health` ; un jalon jamais
atteint reste `null`. Un essai = un **processus Node neuf**, et deux images se comparent par **bras
entrelacés**, protocole du spike #41 et de #86.

**Ce relevé n'est PAS l'environnement de référence** (Windows 11, Node 24.14.0, 28 threads logiques,
32 Gio ; cinq paires au lieu de dix essais après échauffement), et les disques y sont servis depuis
la mémoire de Node, pas depuis OPFS. Les valeurs absolues valent comme ordre de grandeur ; sur la
machine de référence, plus lente, on attend des durées plus longues.

**L'attribution AVANT toute modification**, cinq boots à froid sur l'image de `main` :

| Étape                                |         p50 |     p95 | Étendue |
| ------------------------------------ | ----------: | ------: | ------: |
| Instanciation v86 + WebAssembly      |      ~10 ms |  ~10 ms |       — |
| BIOS → premier octet série           |       4,1 s |   6,2 s |   2,6 s |
| Boot noyau → init (montage `/app`)   |      20,9 s |  27,2 s |  11,5 s |
| Montage `/app` → lancement de l'app  |       0,1 s |   0,1 s |       — |
| **Boot Puma/Rails jusqu'à « prêt »** |  **82,8 s** |  91,0 s |  17,3 s |
| Détection par la sonde (pas de 5 s)  |       2,0 s |   4,7 s |   5,1 s |
| **Total jusqu'à la première 200**    | **110,7 s** | 117,7 s |  22,1 s |

Les proportions de l'ADR 0005 sont reproduites hors navigateur : le boot Rails domine, le montage du
disque applicatif ne coûte rien. **L'étendue est publiée avec les percentiles parce qu'elle est
grande** — 22,1 s sur le total, soit 20 % du p50 : sur cette machine, un écart plus petit ne se lit
pas dans une comparaison marginale, et c'est l'entrelacement par paires qui le rend visible.

Le boot Rails se décompose lui-même en deux moitiés, lues dans le flux série : **19 s** entre le
lancement de l'application et la bannière de Puma (Bundler, Rack, Puma), puis **~52 s** de
chargement de l'application jusqu'à `Listening on`.

#### Levier retenu — cache Bootsnap pré-chauffé dans l'image

Bootsnap met en cache la résolution du `$LOAD_PATH` et la compilation des fichiers Ruby en
`InstructionSequence`. Le cache est rempli **à la construction du disque applicatif** (14 Mio, 1561
fichiers) et n'est plus effacé : le premier boot chez l'utilisateur lit un cache complet.

Cinq paires entrelacées, brut dans `reports/perf/attribution-bootsnap.json` :

| Étape        |   p50 avant |  p50 après |   Écart p50 | Écart apparié médian | Paires en gain |
| ------------ | ----------: | ---------: | ----------: | -------------------: | -------------: |
| BIOS         |       4,1 s |      3,6 s |      −0,5 s |               −0,1 s |            4/5 |
| noyau + init |      20,9 s |     17,3 s |      −3,6 s |               −3,6 s |            4/5 |
| boot Rails   |      82,8 s |     66,6 s | **−16,3 s** |          **−16,5 s** |        **5/5** |
| **total**    | **110,7 s** | **90,9 s** | **−19,8 s** |          **−20,1 s** |        **5/5** |

**Le gain est attribué à l'étape que le levier vise**, et à elle seule : le boot Rails est la seule
ligne dont les cinq paires vont dans le même sens (le plus faible écart apparié vaut −12,8 s). BIOS
et noyau restent à 4/5, donc indécis — Bootsnap ne les touche pas, et la mesure ne prétend pas le
contraire.

**La règle marginale de #86 ne conclut sur aucune ligne**, parce que l'étendue de la campagne
atteint 25,2 s. C'est le verdict apparié qui sépare, et il repose sur cinq paires : une chance sur
trente-deux sous le seul hasard de signe. Ce n'est pas une preuve forte ; c'est ce que cinq paires
permettent d'affirmer, et l'écart de 20 s dépasse largement le plus grand écart apparié de sens
contraire jamais observé sur cette série (il n'y en a aucun).

**Ce que le levier coûte.** Le disque applicatif ne change pas de taille (512 Mio fixes), mais son
gzip passe de **43,0 à 48,5 Mio** — +5,5 Mio d'octets transférés, soit ≈ 205 Mio au total, toujours
sous le budget de 500 Mio. Le rootfs est inchangé (126,8 Mio compressés). Deux gemmes entrent dans
le verrou, `bootsnap` et `msgpack`.

#### Fuseaux horaires chargés à la demande (#542)

Le coffre laisse Rails charger son code d'avance et charge chaque fuseau à sa première utilisation.
Il fournit les données de `tzinfo-data` avec le paquet applicatif. La version des données suit celle
de la gemme épinglée à la fabrication. Si l'application livre sa propre gemme, Bundler la fait
passer en premier. La fabrication compile les définitions de fuseaux et vérifie que Bootsnap les
relit. Si la version ou la configuration de Bootsnap empêche une vérification, le journal indique
pourquoi et la fabrication se poursuit.

L'image ainsi fabriquée écarte les instantanés pris sous l'ancienne image, comme prévu par
l'[ADR 0024](decisions/0024-instantane-de-reprise.md). Les épreuves existantes de Reprise MVP
relèvent le démarrage à froid et chronomètrent le premier fuseau après la première page dans une
requête de contrôle. Le relevé est désactivé dans l'image publiée. Les relevés avant et après sont
consignés dans la [PR #544](https://github.com/pinfada/railsbox-vault/pull/544).

#### Levier RETIRÉ — lanceur mono-processus, gain non établi

`bundle exec puma` démarre **deux** machines virtuelles Ruby et charge Bundler, Rack et Puma
**avant** `config/boot.rb`, donc hors de portée de Bootsnap : c'est ce que valent les 19 s de la
première moitié du boot Rails. Un lanceur `bin/vault-server` a été construit — une seule machine
virtuelle, Bootsnap activé avant `require "puma/cli"` — et mesuré contre l'image précédente, cinq
paires entrelacées (`reports/perf/attribution-lanceur.json`).

| Paire     |        1 |         2 |    3 |     4 |     5 |
| --------- | -------: | --------: | ---: | ----: | ----: |
| avant (s) |    101,0 |      99,7 | 90,6 |  90,8 | 111,0 |
| après (s) |     96,1 |      87,2 | 99,6 | 136,2 | 119,3 |
| écart (s) | **−4,9** | **−12,5** | +8,9 | +45,4 |  +8,3 |

**Deux paires en gain sur cinq, écart apparié médian +8,3 s : le levier est retiré.** La campagne
est en outre plus bruitée que la précédente — 49,1 s d'étendue intra-série sur le bras candidat
contre 20,4 s sur le bras de référence, et une paire à 136,2 s qui n'a rien à voir avec le code
mesuré. Le mécanisme reste plausible (une machine virtuelle Ruby de moins, et Puma sous Bootsnap) ;
ce relevé ne l'**établit pas**, et un mécanisme plausible non mesuré ne se garde pas. Le refaire
demanderait le protocole de l'environnement de référence, machine au repos.

## Première mesure du taux de coupures atomiques (#15)

Le budget « Coupures injectées » du tableau ci-dessus — _100 % des points donnent ancien état,
nouvel état ou erreur explicite_ — n'avait jusqu'ici aucun instrument. #15 en fournit un et publie
sa **première mesure**. Il ne rapproche pas le budget de sa cible : il rend enfin visible l'écart
qui l'en sépare. La garantie est l'objet de #16.

Relevé du 2026-08-26, `npm run test:vm`, projet `chromium`, volume OPFS réel. Graine `2026`, huit
points de coupure, vingt-quatre blocs de 512 octets suivis par point. Le Worker runtime écrit une
suite de blocs connus ; la page l'arrête par `Worker.terminate()`, handle exclusif ouvert, sans
fermeture et sans barrière ; le volume est rouvert et classé.

| Genre de coupure         | Points | Verdicts obtenus                               |
| ------------------------ | -----: | ---------------------------------------------- |
| `ecriture-dechiree`      |      3 | 3 × `corrompu` (un bloc déchiré à chaque fois) |
| `arret-brutal`           |      3 | 3 × `melange`                                  |
| `coupure-avant-barriere` |      2 | 1 × `melange`, 1 × `nouveau`                   |

| Mesure                                       |                                                Valeur |
| -------------------------------------------- | ----------------------------------------------------: |
| Taux « ancien ou nouveau » (**cible 100 %**) |                                            **12,5 %** |
| Verdicts de volume                           |            0 ancien, 1 nouveau, 4 melange, 3 corrompu |
| Blocs classés                                | 114 ancien, 75 nouveau, 3 déchirés, 0 non rattachable |
| Blocs durables au moment de la coupure       |    40 sur 192, à partir de 93 entrées de journal lues |

Le même relevé sur le **double calibré** de Node — mêmes huit points, même graine — donne la même
répartition et le même taux (`tests/unit/vm-crash-matrice.test.mjs` le fige). Les deux supports ne
divergent donc pas, ce qui est la condition pour que le chiffre publié dise quelque chose du SUPPORT
et non de l'instrument.

**Ce que le relevé établit.** Sept points sur huit laissent aujourd'hui un état **non atomique** :
un volume où d'anciens et de nouveaux blocs cohabitent, ou un bloc dont une partie seulement des
octets a atteint le support. Aucune coupure n'a produit de bloc non rattachable, et aucune n'a
produit de succès silencieux : chacune s'est traduite par une erreur typée du stockage
(`VAULT_STORAGE_PARTIAL_WRITE` ou `VAULT_STORAGE_HANDLE_LOST`). Aucune non plus n'a violé
`SEC-DURABLE-001` : quarante blocs étaient acquittés ET franchis par une barrière au moment de la
coupure, et les quarante étaient sur le support. Que cette règle sache mordre est vérifié par un
témoin négatif — un rapport réel rejugé avec un journal trafiqué — et non déduit de son silence.

**Ce qu'il n'établit pas.** Le seul point classé `nouveau` est une coupure posée sur la **dernière**
barrière : les vingt-quatre écritures avaient eu lieu, les deux premières barrières avaient été
acquittées, et les huit dernières écritures — qu'aucune barrière n'avait franchies — se sont elles
aussi retrouvées sur le support après la mort du Worker. Ce relevé n'a donc observé **aucune perte
d'écriture non barriérée** sur l'OPFS de Chromium — ce qui ne veut pas dire qu'il n'y en a pas :
huit points, une machine, un moteur, et une écriture qui atteint le fichier n'est pas une écriture
qui a atteint le disque. Un `Worker.terminate()` ne tue d'ailleurs ni le processus du navigateur ni
la machine : aucun cache volatil n'est perdu au passage. La question relève de #16 et d'un protocole
qui coupe plus bas.

**Rejeu.** La graine et le point complet sont publiés pour chaque ligne du compte rendu ; la même
graine rejoue la même matrice, ce que la suite vérifie en l'exécutant deux fois sur le vrai support.
Le protocole est décrit dans [`testing.md`](testing.md), § « Résilience : arrêts, écritures
partielles et rejeu ».

## Le taux de coupures atomiques atteint sa cible (#16)

Relevé du 2026-08-27, `npm run test:vm`, projet `chromium`, volume OPFS réel. **La cadence et la
matrice sont celles de #15** : vingt-quatre blocs distincts, une barrière tous les huit, et une
suite de points identique point pour point, ce que `tests/unit/vm-crash-cadence.test.mjs` épingle.

Ce qui a changé pour que la comparaison ait un sens, c'est l'**oracle**. Celui de #15 ne connaissait
que deux états de référence — « tout l'ancien », « tout le nouveau » — et rangeait donc toute
génération intermédiaire VALIDÉE dans `melange` : le 100 % demandé était hors d'atteinte de tout
mécanisme, la borne valant 50 % sur la graine 2026 et 37,5 % sur les deux autres. Il reçoit
désormais la **suite des générations attendues du scénario** — `[∅, {0..7}, {0..15}, {0..23}]` — et
n'accepte un volume que si les blocs publiés en forment EXACTEMENT une. Les verdicts intermédiaires
sont nommés (`generation-1`, `generation-2`).

C'est un juge **strictement plus discriminant**, pas plus indulgent : la suite est dérivée du
scénario et non du mécanisme, l'oracle refuse une suite qui ne croît pas strictement — un appelant
ne peut donc pas y glisser l'état que son mécanisme produit —, et tout ce que #15 refusait est
encore refusé.

| Mesure                                                             |                                    #15 |                                                #16 |
| ------------------------------------------------------------------ | -------------------------------------: | -------------------------------------------------: |
| Taux de coupures laissant une génération validée (**cible 100 %**) |                                 12,5 % |                                          **100 %** |
| Verdicts, graine 2026                                              | 0 anc., 1 nouv., 4 mélange, 3 corrompu | **4 `ancien`, 3 `generation-1`, 1 `generation-2`** |
| Blocs déchirés                                                     |                                      3 |                                              **0** |
| Blocs non rattachables                                             |                                      0 |                                              **0** |

Deux autres graines, jamais employées pour mettre le mécanisme au point, sur le même support :

| Graine   |  Taux | Verdicts                                                              |
| -------- | ----: | --------------------------------------------------------------------- |
| `7`      | **1** | 3 `ancien`, 3 `generation-1`, 2 `generation-2`, 0 mélange, 0 corrompu |
| `424242` | **1** | 3 `ancien`, 3 `generation-1`, 2 `generation-2`, 0 mélange, 0 corrompu |

Le **double calibré** de Node rend exactement la même répartition sur les trois graines
(`tests/unit/vm-crash-matrice.test.mjs`) : les deux supports ne divergent pas.

**Ce que le relevé établit.** Les huit points de chaque graine laissent le volume dans un état qui
est exactement l'une des générations attendues, et trois des quatre états possibles sont exercés :
l'extrême bas et les deux générations intermédiaires. Chaque coupure s'est traduite par une erreur
typée du stockage, et chaque réouverture a NOMMÉ ce que la récupération a fait — génération écartée,
rejouée, ou rien en attente —, l'état attendu étant DÉDUIT du point plutôt qu'accepté au hasard.

**Ce que la mesure vaut, établi par mutation.** Un taux de 100 % ne prouve rien tant qu'on n'a pas
montré qu'il sait descendre. Deux magasins mutés acquittent au guest puis ne scellent rien :

| Magasin                                |  2026 |     7 | 424242 |
| -------------------------------------- | ----: | ----: | -----: |
| Sain                                   | **1** | **1** |  **1** |
| Perd les générations après la première | 0,875 |  0,75 |   0,75 |
| Les perd toutes                        |   0,5 | 0,375 |  0,375 |

Les points trahis tombent en `corrompu` par la règle `SEC-DURABLE-001`. Ceux qui ne le sont pas —
coupés avant la barrière que le mutant honore encore — rendent le même verdict qu'un magasin sain :
il n'y a rien à trahir quand rien n'a été promis, et c'est pourquoi le taux ne tombe pas à zéro.

**Ce qu'il n'établit pas.** Le verdict `nouveau` — les vingt-quatre blocs publiés — est
**inatteignable par la matrice** : la troisième barrière suit la vingt-quatrième écriture, et les
trois genres de coupure tombent tous avant son acquittement. L'extrême haut est donc exercé par un
témoin positif au niveau unitaire — le scénario sans faute doit rendre `nouveau` — et le zéro de
cette colonne est publié plutôt que masqué.

Et la coupure reste un `Worker.terminate()` : ni le processus du navigateur ni la machine ne
meurent, aucun cache volatil n'est perdu. Ce que #16 change sur ce point est plus étroit qu'il n'y
paraît — une perte de cache volatil ne peut plus produire un MÉLANGE, puisque les octets non validés
sont dans le journal et qu'une charge incomplète est écartée ; mais qu'elle ne le produise pas n'est
pas MESURÉ ici.

**Le surcoût d'écriture n'a pas de budget opposable, et ce relevé n'en fabrique pas.** L'ADR 0014
mesure ×2,06 sur son banc — chaque octet écrit par le guest entre deux barrières est écrit une fois
dans le journal, une fois dans le volume — et deux barrières du support par barrière du guest au
lieu d'une. Le tableau des budgets ne reçoit **aucune** ligne « surcoût d'écriture » : un seuil posé
sans mesure opposable serait une promesse, pas un budget.

### Ce que `test:rythme` dit, et surtout ce qu'il ne dit pas (#16)

Relevé du 2026-08-26, `npm run test:rythme`, cinq essais par bras entrelacés, machine de
développement. **Vert**, verdict publié « dans le bruit de cette machine ».

| Bras            |   p50 (ms) | p95 (ms) | Étendue intra-série | Écritures OPFS par boot |
| --------------- | ---------: | -------: | ------------------: | ----------------------: |
| Boucle native   |    114 362 |  117 616 |               5,4 % |                 63 à 73 |
| Boucle de Vault |    115 468 |  118 875 |               7,6 % |                 63 à 72 |
| **Écart p50**   | **+1,0 %** |        — |         bruit 7,6 % |                       — |

**Ce banc ne mesure PAS le surcoût de #16.** Il compare deux boucles d'ordonnancement, et **les deux
bras portent la génération transactionnelle** : le surcoût d'écriture est présent des deux côtés et
s'annule dans l'écart. Ce qu'il établit est plus modeste, et c'est la non-régression demandée : avec
#16, la reprise reste conforme, l'invariant Rails aussi, et la boucle de Vault ne dérive pas.

Comparé au relevé #74 sur la même machine (boucle de Vault, boot à chaud, point unique : 110 465
ms), le p50 de cinq essais passe à **115 468 ms**, soit **+4,5 %** — sous l'étendue intra-série de
15,8 % que ce relevé-là publiait. Et le bras NATIF a bougé davantage encore, de 99 475 à 114 362 ms
(+15 %), alors qu'il porte exactement le même stockage. **L'écart entre les deux relevés est donc
dominé par l'état de la machine, pas par #16**, et personne ne peut conclure autrement à partir de
ces chiffres. Le nombre d'écritures OPFS par boot, lui, est inchangé : le journal ne multiplie pas
les écritures LOGIQUES, il double les octets écrits sur le support.

Conclure « pas de régression du surcoût d'écriture » exigerait un protocole que cette tranche n'a
pas exécuté : dix essais après échauffement sur l'environnement de référence, avec un bras SANS
génération transactionnelle. C'est du travail découvert. Le gate de reprise reste fermé pour les
raisons de l'ADR 0005, qui n'ont pas changé.

## Ce que coûtera le scellement d'un secteur (#17)

L'[ADR 0015](decisions/0015-proprietes-cryptographiques-du-format.md) décide d'ajouter un
chiffrement authentifié à chaque secteur. **Rien n'est encore chiffré dans le produit** : ce relevé
mesure le modèle de référence, pour que la décision soit prise sur un chiffre plutôt que sur une
intuition. La règle de l'ADR 0014 s'applique — « un coût que personne ne mesure finit par être
supposé nul ».

Relevé du **2026-08-27**, `node tools/mesurer-scellement.mjs --navigateur --essais=5`. **Ce n'est
pas l'environnement de référence** (Windows 11, Intel i7-14700HX, 28 cœurs logiques, Node 24.14.0,
Chromium 151 par Playwright ; cinq essais au lieu de dix, une machine au lieu de quatre cœurs) : ces
chiffres valent comme ordre de grandeur mesuré. Lot de 4 Mio, 8 192 blocs de 512 octets,
AES-256-GCM.

| Moteur                   | Sceller un bloc | Ouvrir un bloc | Débit par blocs |    4 Mio en UN appel |
| ------------------------ | --------------: | -------------: | --------------: | -------------------: |
| **Chromium 151, Worker** |    **17,87 µs** |   **13,50 µs** |      27,3 Mio/s |   4,5 ms → 889 Mio/s |
| Node 24.14               |        50,45 µs |       48,19 µs |       8,1 Mio/s | 3,2 ms → 1 268 Mio/s |

**Le chiffre qui décide n'est pas le débit d'AES, c'est le coût par APPEL.** Les mêmes 4 Mio coûtent
146,4 ms en 8 192 appels contre 4,5 ms en un seul : un facteur **32,5** qui n'est pas imputable au
chiffrement, mais au coût fixe d'un appel à `crypto.subtle` (≈ 17,3 µs, contre ≈ 0,5 µs de calcul
pour 512 octets). Et **Node est 2,8 fois plus lent par appel que Chromium** : sa mesure ne peut pas
se substituer à celle du navigateur, ce qui justifie d'avoir monté le banc dans un Worker de module
réel plutôt que sous Node seul.

Le **tirage du nonce** coûte ≈ 4 µs par scellement : c'est l'écart entre les 13,73 µs d'un premier
relevé, où le nonce était dérivé de la génération et du rang, et les 17,87 µs d'aujourd'hui, où il
est tiré de `crypto.getRandomValues`. Ce surcoût est le prix d'une **correction**, pas d'un confort
: l'[ADR 0015](decisions/0015-proprietes-cryptographiques-du-format.md) dit quelle réfutation l'a
imposé. L'ouverture, elle, ne tire rien et reste à 13,50 µs.

Rapporté aux budgets ci-dessus, avec les chiffres de Chromium :

| Geste                                                            | Scellement |                                                                                               Rapporté à |
| ---------------------------------------------------------------- | ---------: | -------------------------------------------------------------------------------------------------------: |
| Boot Rails mesuré par #16 (285 lectures, 13 écritures)           | **4,1 ms** |                                                                   ~92 s de boot → **0,004 %**, invisible |
| Une génération de la taille mesurée par #16 (90 304 o)           | **3,2 ms** |                                                                         s'ajoute à une barrière du guest |
| Récupération d'une génération au plafond de 64 Mio               |  **1,8 s** | budget « dernière génération valide trouvée en ≤ 60 s » — tenu avec plus d'un ordre de grandeur de marge |
| Scellement initial d'un volume de 512 Mio (extrapolé)            | **18,7 s** |                                              tous les secteurs devront être scellés, y compris les zéros |
| Lecture du volume entier (export #11, si l'archive est en clair) | **14,2 s** |                                                l'export n'a pas de budget de temps ; il en aurait besoin |

### Ce que le SUPPORT RÉEL a rendu, à 512 Mio (#101)

Les deux lignes ci-dessus sont des extrapolations : un coût par scellement mesuré sur le modèle,
multiplié par le nombre de secteurs. Les chiffres qui suivent sont des **mesures**, prises par les
scénarios de bout en bout sur **OPFS réel**, dans Chromium, sur le volume applicatif de **512 Mio**
de l'image de référence. Elles sont relevées dans `reports/e2e/*.json` à chaque exécution.

| Geste, sur OPFS réel                                               |     Mesuré | Ce que le chiffre couvre                                                     |
| ------------------------------------------------------------------ | ---------: | ---------------------------------------------------------------------------- |
| **Scellement initial** d'un volume v3 neuf de 512 Mio              | **19,1 s** | l'ouverture d'un volume qui naît : 1 048 576 secteurs scellés, zéros compris |
| **Versement** du disque applicatif dans ce volume                  | **18,9 s** | les 512 Mio de l'image écrits par le chemin chiffré, après le scellement     |
| **Migration** v1 → v3 d'un volume de 512 Mio, jusqu'à la coupure   | **55,9 s** | déplacement de la charge entière, puis scellement de la moitié des secteurs  |
| **Reprise** de cette migration, depuis un volume à moitié converti | **33,2 s** | relecture de chaque secteur pour savoir lequel est converti, puis le reste   |
| **Restauration** d'une archive de 512 Mio                          | **11,1 s** | recopie du fichier chiffré, sans clé — elle ne scelle ni ne déchiffre rien   |

**Le scellement initial mesuré (19,1 s) dépasse l'extrapolation (18,7 s) de 2 %**, ce qui est
au-dessous du bruit d'une machine de bureau : l'extrapolation ne comptait que `crypto.subtle`, pas
les écritures OPFS qui l'accompagnent, et les deux se rejoignent. Elle était un ordre de grandeur
juste, et c'est ce qu'on lui demandait.

**La migration coûte plusieurs fois le scellement initial, et c'est explicable plutôt que
surprenant.** Elle fait trois choses là où une création n'en fait qu'une : elle **déplace** les 512
Mio de charge pour ouvrir la région d'authentification, elle **relit** chaque secteur avant de le
sceller — un volume qui naît scelle des zéros qu'il n'a pas eu à lire —, et elle rejoue la chaîne v1
→ v2 → v3.

**Ce que « REPRISE » qualifie, et ce qu'il qualifiait avant.** Le premier chiffre publié — 112,7 s —
décrivait une migration reprise après une coupure qui tombait AVANT que la conversion ne touche un
octet : la reprise y refaisait une conversion intégrale d'un volume intact, et le mot « reprise »
n'apportait rien. La revue de #110 l'a relevé. Le scénario coupe désormais **au milieu du
scellement** — fichier déjà agrandi, charge déplacée, une moitié des secteurs scellée et l'autre en
clair —, et les deux lignes ci-dessus décrivent les deux moitiés réelles : **55,9 s** jusqu'à la
coupure, **33,2 s** pour la reprise. Leur somme, 89,1 s, est ce que coûte une migration de 512 Mio
interrompue une fois — moins qu'une migration d'un trait mesurée à 112,7 s, parce que la reprise ne
redéplace pas la charge et ne rescelle pas ce qui l'est déjà. Elle relit en revanche chaque secteur
pour savoir lequel est converti, ce qu'une première conversion n'a pas à faire.

**Le clair est CONSERVÉ à l'octet à travers l'interruption et la reprise**, et c'est le scénario qui
le vérifie : l'empreinte du clair après migration égale celle du fichier avant migration. Sans cette
vérification, les durées ci-dessus mesureraient la vitesse à laquelle un volume se détruit.

**Deux exécutions de la même suite, sur la même machine, ont rendu 55,9 s / 33,2 s puis 79,4 s /
44,2 s pour les deux lignes de migration** — quarante pour cent d'écart, selon ce qui tournait à
côté. Le tableau porte le relevé le plus favorable, et cette phrase est là pour qu'on ne le prenne
pas pour une garantie : l'ordre de grandeur tient, le chiffre à la seconde près ne veut rien dire
sur une machine de bureau.

**Aucune de ces valeurs n'est un budget**, et la règle de #16 s'applique telle quelle : « un seuil
posé sans mesure opposable serait une promesse, pas un budget ». Ce sont des relevés sur une machine
qui n'est pas l'environnement de référence. Ce qu'ils permettent de dire est plus modeste et plus
utile : migrer un volume de 512 Mio prend **de l'ordre de la minute et demie**, pas de l'ordre de la
seconde ni de l'heure, et l'interface qui le proposera devra le dire à l'utilisateur avant de
commencer.

**En espace** : 34 octets par secteur du volume (nonce 12 + étiquette 16 + génération 6), soit
**6,641 %** et 34,00 Mio sur le volume applicatif de 512 Mio ; **34 octets par enregistrement du
journal** aussi (**6,641 %**), et non 28 comme l'ADR 0015 l'annonçait — le journal n'est vidé qu'au
point de contrôle, si bien qu'une charge validée porte plusieurs générations et que la génération
d'un enregistrement ne se déduit pas de sa racine (amendement du 2026-08-28 à l'ADR 0015) ; et
**zéro octet de plus** pour la racine, dont l'en-tête passe de 60 à 136 octets dans le secteur déjà
alloué par l'ADR 0014.

**Aucune ligne n'est ajoutée au tableau des budgets**, et c'est délibéré. La règle posée par #16
vaut ici : « un seuil posé sans mesure opposable serait une promesse, pas un budget ». Ces valeurs
sont des mesures prises sur une machine qui n'est pas l'environnement de référence, sur un seul
moteur. Firefox et WebKit ne sont pas mesurés, et l'effet du scellement sur le rythme de l'émulateur
ne l'est pas non plus — `test:rythme` ne saurait pas plus conclure ici qu'il ne le savait pour #16.

### Ce que le PAQUET APPLICATIF change à l'installation (#236, ADR 0041)

Le disque unique de 512 Mio qui portait le code ET les données a été scindé le 17/09/2026 : le code
est un PAQUET servi à part (partition 2 du disque système), et le volume du coffre reçoit une GRAINE
— la base migrée et vide.

| Grandeur, mesurée le 17/09/2026                          |         Avant |         Après | Ce que le chiffre couvre                                           |
| -------------------------------------------------------- | ------------: | ------------: | ------------------------------------------------------------------ |
| Contenu **non nul** de ce que l'installation verse       | **117,7 Mio** |   **0,4 Mio** | blocs de 4 Kio non nuls (`reference-app.ext4` → graine)            |
| Octets réellement **écrits** dans le volume au versement |     512,0 Mio |   **0,4 Mio** | versement creux : un volume neuf est scellé à zéro à sa naissance  |
| Taille du **paquet** (code, bundle i386, cache Bootsnap) |             — | **137,0 Mio** | ext4 sans journal, marge +5 % + 16 Mio, sur 116 Mio occupés        |
| Taille du **disque système** téléchargé pour booter      |     385,0 Mio | **522,0 Mio** | rootfs (385) + paquet (137), chacun sous son adresse par empreinte |
| **Graine** téléchargée au premier démarrage              |     512,0 Mio | **512,0 Mio** | téléchargée EN ENTIER : seule l'écriture est creuse (issue #241)   |

**Le premier démarrage transfère encore plus d'un gibioctet** : disque système (522 Mio) plus graine
entière (512 Mio) — la recette QA du 18/09/2026 a relevé 1,06 Gio transférés. Le versement est
creux, le TÉLÉCHARGEMENT de la graine ne l'est pas encore ; la graine creuse est renvoyée à T2
(#241). **Corrigé par T2** : les trois morceaux voyagent en gzip, 177 Mio au premier démarrage
(section suivante).

**Le versement n'écrit plus que ce qui n'est pas nul.** Les 18,9 s mesurées en #101 couvraient 512
Mio de chiffrement et d'écriture ; il en reste 0,4 Mio. Le **scellement initial** du volume (19,1 s)
ne change pas : il appartient au format, pas au contenu, et c'est lui qui domine désormais
l'installation.

**Ce que cela coûte en mémoire, mesuré le 18/09/2026** (`node tools/mesurer-memoire.mjs --essais=1`,
Chromium, image avec paquet) :

| Phase        | Relevés |   Pic (Mio) | Moyen (Mio) | Privé AU pic (Mio) | Privé max (Mio) |
| ------------ | ------: | ----------: | ----------: | -----------------: | --------------: |
| base         |       3 |       270,5 |       239,9 |              144,8 |           144,8 |
| préparation  |      99 |       651,5 |       489,3 |              516,9 |           516,9 |
| boot à chaud |      57 | **1 550,0** |     1 294,4 |            1 733,8 |         1 769,9 |
| reprise 1    |      56 | **1 596,4** |     1 312,6 |            1 925,0 |         1 925,0 |

**La cible de 1,2 Gio (#67) est dépassée**, et l'issue #238 est ouverte avec ces chiffres : le
disque système tient désormais rootfs + paquet (522 Mio) en RAM pour la session.

**Deux colonnes, deux grandeurs, et elles ne se comparent pas entre elles.** « Privé AU pic » est le
privé de l'ÉCHANTILLON du pic ; « privé max » est le plus grand privé de la phase. Le relevé
précédent n'en publiait qu'une, calculée par un maximum indépendant, et la présentait comme un
encadrement du pic (revue de sécurité de la PR #237, constat 5). Le « résident » est un working set,
le « privé » un engagement (`PrivatePageCount` sous Windows, `RssAnon` sous Linux) : le second peut
dépasser le premier, et cela ne dit rien d'une incohérence.

**Ce qui n'est PAS établi** : la comparaison avant/après **sur le même poste**. Le pic de 940 Mio
publié plus haut vient d'une autre campagne, et l'écart dépasse ce que le seul paquet explique.
Rejouer la mesure sur `main` est le premier geste de #238.

### Ce que les morceaux GZIP et la mise à jour coûtent (#236 T2, ADR 0042)

**Le transfert** — tailles des fichiers servis, relevées le 19/09/2026 sur les artefacts construits
par `npm run image:build` (gzip déterministe, niveau 9) :

| Morceau servi              | Image (Mio) | Transféré avant T2 (Mio) | Transféré après (Mio) |
| -------------------------- | ----------: | -----------------------: | --------------------: |
| rootfs                     |       385,0 |                    385,0 |             **128,4** |
| paquet 1.1.0               |       137,0 |                    137,0 |              **48,5** |
| graine (base migrée, vide) |       512,0 |                    512,0 |               **0,5** |
| **les trois morceaux** (3) |     1 034,0 |              **1 034,0** |             **177,4** |
| **rootfs + paquet**        |       522,0 |                **522,0** |             **176,9** |

**Ce qu'un démarrage transfère VRAIMENT**, relevé par la recette QA du 19/09/2026 (Chrome installé,
octets de chaque artefact au réseau) : le **premier démarrage** transfère **206,9 Mio** — les trois
morceaux ci-dessus, plus le noyau (5,7 Mo), l'initrd (25,3 Mo) et le BIOS. Le tableau ne compte que
les morceaux applicatifs ; le chiffre de 177,4 Mio publié d'abord comme « premier démarrage »
omettait noyau et initrd. **Tout démarrage qui boote** — mise à jour, reprise d'une mise à jour, «
Plus tard », boot à froid — retélécharge le rootfs, le paquet, le noyau et l'initrd : **≈ 206 Mio
chacun**, cache inchangé. Une mise à jour ne transfère donc PAS « le paquet seul » (48,5 Mio), comme
publié d'abord : c'est #247 — un magasin d'artefacts OPFS adressé par empreinte — qui l'évitera. La
recette QA du 18/09/2026 avait mesuré 1,06 Gio transférés au premier démarrage avant les morceaux
gzip (#241). La décompression se fait en flux (`DecompressionStream`), hachée au fil de l'eau :
l'empreinte reste celle de l'image décompressée, et le tampon du disque système n'est pas plus grand
qu'avant (rootfs + paquet, en RAM, #238).

**La réouverture par instantané** ne change pas de nature : les deux morceaux du disque système sont
retéléchargés à chaque ouverture (le mode de cache ne change pas, ADR 0042 § « écarté » ; un magasin
d'artefacts OPFS adressé par empreinte est le chantier qui l'évitera). Ce qui change est ce qu'elle
transfère : 522 → 176,9 Mio.

**Mesuré dans la coquille, sous Chromium** (`tests/e2e/mise-a-jour-du-paquet.spec.mjs`, 19/09/2026,
poste de développement, origine en boucle locale, un seul ouvrier) :

| Geste                                              |      Durée | Détail                                             |
| -------------------------------------------------- | ---------: | -------------------------------------------------- |
| installation 1.0.0 (premier démarrage, boot Rails) |    114,9 s | boot publié par la coquille                        |
| **mise à jour 1.0.0 → 1.1.0** (geste complet)      |    165,2 s | boot 151,0 s, dont **51,4 s de migrations** (deux) |
| boot à froid après la mise à jour                  |    115,5 s | aucune migration rejouée, manifeste déjà suivi     |
| réouverture par instantané, morceaux **gzip**      | **16,2 s** | acquisition 13,6 s pour 176,9 Mio transférés       |
| réouverture par instantané, morceaux **bruts**     | **14,1 s** | acquisition 11,9 s pour 522,0 Mio transférés       |

**Mesuré par la recette QA** (19/09/2026, Chrome installé et fenêtré, même poste) : mise à jour
1.0.0 → 1.1.0 **215,9 s** du clic à l'application ; « Plus tard » (démarrage de la 1.0.0, boot à
froid, disque système retéléchargé) **163 s** ; installation 137,5 s. L'accueil annonce donc une
durée par chemin : « environ trois à quatre minutes » pour la mise à jour (165 à 216 s mesurés), «
jusqu'à environ trois minutes » pour « Plus tard » (`DUREE_DE_LA_MISE_A_JOUR`, `DUREE_DE_PLUS_TARD`
dans `src/coquille/textes-du-parcours.mjs`) — une borne HAUTE : la contre-recette a mesuré 14 s
quand un instantané de la version actuelle existe, ce que la page ne sait pas sans coût.

**En boucle locale, gzip ne fait pas gagner de temps à la réouverture** : le transfert y est presque
gratuit, et la décompression coûte ≈ 1,7 s de plus. Le gain est dans les OCTETS (522 → 176,9 Mio, ÷
2,95) et il se change en secondes dès que le débit réseau est la borne : à 50 Mbit/s, 522 Mio
coûtent ≈ 88 s de transfert, 176,9 Mio ≈ 30 s. Ce dernier calcul n'est PAS une mesure ; la
réouverture de 18 à 36 s relevée par la recette QA du 18/09 (#241) avait été mesurée à travers un
serveur local, comme ici.

sur l'image réelle (`tests/vm/migration-coupee.test.mjs`, 19/09/2026, poste de développement,
épreuves VM jouées en parallèle) : la REPRISE d'une mise à jour coupée — Rails chargé pour
`db:migrate`, une migration restante (`add_index`), le marqueur et le `sync` — a pris **38,5 s**
avant que Rails ne soit relancé pour servir. Un boot qui migre charge donc Rails deux fois ; son
délai est doublé (`FACTEUR_DU_DELAI_DE_MIGRATION`).

### Ce que le paquet ne porte plus, et pourquoi Bootsnap reste (#361)

L'expérience C-K P1 a mesuré le paquet d'upkeep 1.0.0 : la moitié ne s'exécute jamais dans le guest.
L'étage `disque-app` n'installe plus les groupes `development` et `test` (noms standard seulement ;
le réglage voyage dans `.bundle/config`), et `elaguer-le-bundle.rb` retire les archives
`cache/*.gem`, les copies `.so` de `lib/` identiques à celles d'`extensions/`, et les sources `ext/`
des gemmes compilées. Il prouve sous `bundle exec` que chaque extension élaguée se résout encore
vers `extensions/`, et refuse la fabrication sinon.

**Tailles**, relevées le 29/11/2026 (`npm run app:paquet`, poste de développement). Le transfert est
le `.gz` servi, ce que le coffre télécharge :

| Paquet                                     | Code (`du`) | Image ext4 | **Transfert gzip** |
| ------------------------------------------ | ----------: | ---------: | -----------------: |
| upkeep 1.0.0, avant                        |     155 Mio |  178,0 Mio |       **51,6 Mio** |
| upkeep 1.0.0, après                        |      84 Mio |  104,0 Mio |       **21,5 Mio** |
| upkeep 1.0.0, après et sans cache Bootsnap |           — |   89,0 Mio |           16,3 Mio |
| référence 1.1.0, avant (manifeste de main) |           — |  137,0 Mio |           48,5 Mio |
| référence 1.1.0, après                     |           — |   91,0 Mio |       **22,5 Mio** |
| `rails new` (fixture de la CI), avant      |           — |  265,0 Mio |           92,5 Mio |
| `rails new` (fixture de la CI), après      |           — |  121,0 Mio |       **28,3 Mio** |

Les deux lignes `rails new` sont relevées après #360 (le coffre est l'hébergeur, ADR 0057), les deux
bras construits sur le même `main` ; upkeep, refabriqué après #360, garde 21,5 Mio.

Pour upkeep, l'élagage retire 13,2 Mio d'archives `.gem`, 9,9 Mio de doublons `.so` (20 extensions)
et 5,8 Mio de sources `ext/` ; `vendor/bundle` passe de 141 à 69 Mio, le reste est celui des groupes
exclus (brakeman, rubocop, parser, debug, web-console…). Kamal et net-ssh RESTENT : le `Gemfile` de
`rails new` les range dans le groupe par défaut, et un groupe propre au déploiement ne se devine
pas.

**Bootsnap : le cache reste.** Il coûte 5,2 Mio de transfert (21,5 contre 16,3). Son gain a été
mesuré par `tools/vm/mesurer-premiere-reponse.mjs` : boot à froid sous Node v86 jusqu'à la première
réponse HTTP d'upkeep (un 302 vers la connexion), sept tours entrelacés avant / après / après sans
cache, le 29/11/2026, sur un poste partagé avec d'autres constructions Docker. Le tour 1 est écarté,
car le témoin (noyau, montages, PostgreSQL, que nul paquet ne touche) y valait 51 à 96 s, contre 32
à 43 s ensuite. Tours 2 à 7, six boots par bras :

| Bras                 | Total p50 | Min – max       | Chargement de Rails p50 (Puma → `Listening`) |
| -------------------- | --------: | --------------- | -------------------------------------------: |
| avant (non élagué)   |   137,1 s | 130,2 – 178,1 s |                       65 s (5 relevés sur 6) |
| après (élagué)       |   128,1 s | 114,8 – 168,1 s |                                         60 s |
| après, sans Bootsnap |   183,0 s | 179,8 – 206,2 s |                                        116 s |

Sans cache, le boot est plus lent dans les **six tours sur six**, de 29 à 72 s (médiane appariée ≈
+52 s) : tout l'écart est dans le chargement de Rails, la phase que Bootsnap couvre. Cinquante
secondes de boot à chaque démarrage à froid valent plus que 5,2 Mio téléchargés une fois (≈ 1 s à 50
Mbit/s, calcul et non mesure). Sans cache, Bootsnap l'écrirait en outre au boot dans la marge du
paquet (+5 % et 16 Mio), donc dans le delta en RAM. L'élagage lui-même ne ralentit pas le boot :
après contre avant, quatre tours sur six en gain, médiane appariée ≈ −7 s, dans le bruit.

## Le budget de récupération est mesuré, et le plafond de charge en découle (#91)

Le budget « dernière génération valide trouvée en ≤ 60 s hors temps de boot VM » existait depuis le
premier jalon et **n'était mesuré nulle part** : aucune épreuve ne chronométrait une récupération,
et aucune ne la faisait porter sur une charge réaliste. La surmémoire de la récupération, elle,
n'était pas bornée du tout — la charge validée était lue d'un seul tenant, soit jusqu'à ~128 Mio à
l'ancien plafond, alors que ce document borne la surmémoire de streaming à 64 Mio et l'exige
explicitement de l'export et de la restauration.

Relevé du **2026-08-27**, `npm run test:vm` (`tests/vm/recuperation-generation.spec.mjs`), OPFS réel
sous Chromium, machine de développement — **pas l'environnement de référence**. Série complète dans
`reports/vm/recuperation-generation.json`.

| Charge rejouée              | Granularité          | Enregistrements |       p50 |           p95 | Échantillons | Étendue relative | Surmémoire de pointe |
| --------------------------- | -------------------- | --------------: | --------: | ------------: | -----------: | ---------------: | -------------------: |
| 16 Mio (plafond)            | 64 Kio               |             255 |    282 ms |        453 ms |            7 |             79 % |                1 Mio |
| 16 Mio (plafond)            | 4 Kio                |           4 080 |  1 586 ms |      1 704 ms |            7 |             22 % |                1 Mio |
| 16 Mio (plafond)            | **512 o** (pire cas) |          31 775 | 11 809 ms | **24 714 ms** |            5 |            125 % |                1 Mio |
| **64 Mio** (ancien plafond) | **512 o**            |         127 100 | 51 503 ms |     59 483 ms |            3 |             27 % |                1 Mio |

**La granularité décide, pas les octets.** Un rejeu écrit au moins une fois dans le volume par
enregistrement, et un appel OPFS synchrone se paie en centaines de microsecondes : à charge égale,
la même charge coûte **une quarantaine de fois** plus cher en enregistrements de 512 octets qu'en
enregistrements de 64 Kio. Publier un seul profil laisserait croire que la durée suit les octets.
Elle suit le nombre d'écritures que le guest a émises entre deux barrières.

**L'étendue intra-série est publiée parce qu'elle est grande, et parfois énorme.** 79 % sur le
profil le plus court : à 280 ms de médiane, quelques dizaines de millisecondes d'ordonnancement
pèsent lourd en relatif. Mais elle atteint **125 %** sur le profil qui décide — celui de 512 octets
—, où une répétition sur cinq a mis 27,7 s quand la plus rapide en mettait 9,6. La même série,
machine au repos, donnait 20 % d'étendue et un p95 de 12,4 s : ce que ce chiffre mesure est l'état
de la machine, pas l'instabilité du mécanisme.

C'est pourquoi la décision sur le plafond s'appuie sur la **pire valeur observée** et non sur la
médiane. Un p95 sans son étendue laisserait croire à une précision que cinq à sept répétitions sur
une machine de développement n'ont pas.

**Le témoin ne dépasse pas franchement le budget : il l'ENCADRE, et c'est pire.** La série à 64 Mio
a été rejouée quatre fois sur cette machine, à des états de charge différents, et ses relevés
INDIVIDUELS tombent des deux côtés des 60 s : **71,1 s**, **53,2 s**, puis 40,3 / 41,4 / 39,4 s
machine au repos, puis **60,4** / 46,3 / 51,5 s. Étendue de bout en bout : **39,4 s à 71,1 s**, pour
la même charge et le même code. Un budget que la mesure franchit dans un sens ou dans l'autre selon
ce que la machine faisait par ailleurs n'est pas un budget tenu : sa marge est nulle, et
l'environnement de référence n'est pas cette machine-ci.

À 16 Mio, la pire valeur individuelle jamais relevée au pire cas vaut **27,7 s** — un facteur deux
sous le budget dans la plus mauvaise des exécutions, 9,6 s dans la meilleure. La conclusion cesse de
dépendre de l'état de la machine, et c'est ce qu'on attend d'une marge.

**Le budget n'a pas bougé d'une seconde ; le plafond de charge, si** — de 64 Mio à 16 Mio
(`PLAFOND_CHARGE_OCTETS`). C'est la règle que #91 s'était donnée : si la mesure ne tient pas, c'est
le plafond qu'on révise, pas le budget. Le nouveau chiffre est deux fois le seuil de point de
contrôle — un guest qui émet des barrières n'est jamais refusé — et près de deux cents fois la seule
génération jamais observée de l'image de référence. Voir l'amendement du 2026-08-27 de
[ADR 0014](decisions/0014-generation-transactionnelle.md).

**La surmémoire de récupération vaut 1 Mio, et ne suit pas la charge.** C'est la taille de la
fenêtre glissante avec laquelle le journal est relu ; elle est une constante du magasin. Relever le
plafond ne la relèverait pas. Elle est **mesurée du côté du support** — la plus grande lecture qu'il
reçoit — et non déclarée par le code qu'elle contrôle.

### Le budget tient encore en v4, avec la fraîcheur RÉELLE en plus (#196)

Le banc déclarait `fraicheur: null` — il n'ouvrait ni région d'authentification ni témoin, et le
relevé ci-dessus ne portait donc que le coût du JOURNAL. #186 a fait passer `FORMAT_VOLUME_COURANT`
à 4, et `formatEcritSousFraicheur` (`generation-format.mjs`) refuse depuis lors d'écrire une racine
sans fraîcheur pour ce format : le banc rougissait sur `main` depuis la fusion de #186, repéré par
le nocturne le lendemain sans qu'aucune CI de PR ne l'ait vu venir. Le remède n'est pas de relâcher
la garde : c'est le banc qui suivait un chemin que le produit n'a jamais emprunté
(`opfs-volume-ouverture.mjs` fournit toujours une source de fraîcheur). Il ouvre désormais sa propre
région et son propre témoin, sur le même contrat que `opfs-generation-voisins.mjs`.

Relevé du **2026-09-12**, `npm run test:vm` (`tests/vm/recuperation-generation.spec.mjs`), OPFS réel
sous Chromium, même machine de développement — **partagée avec d'autres processus pendant la
mesure**, ce que l'étendue relative montre plus qu'elle ne le cachait déjà. Série complète dans
`reports/vm/recuperation-generation.json`.

| Charge rejouée              | Granularité          | Enregistrements |       p50 |           p95 | Échantillons | Étendue relative | Surmémoire de pointe |
| --------------------------- | -------------------- | --------------: | --------: | ------------: | -----------: | ---------------: | -------------------: |
| 16 Mio (plafond)            | 64 Kio               |             255 |    346 ms |        436 ms |            7 |             49 % |                1 Mio |
| 16 Mio (plafond)            | 4 Kio                |           4 046 |  2 059 ms |      2 496 ms |            7 |             45 % |                1 Mio |
| 16 Mio (plafond)            | **512 o** (pire cas) |          29 852 | 15 446 ms | **16 510 ms** |            5 |             18 % |                1 Mio |
| **64 Mio** (ancien plafond) | **512 o**            |         119 410 | 64 572 ms |     74 722 ms |            3 |             23 % |                1 Mio |

**Le budget tient, avec plus de trois fois et demie de marge au pire cas.** Le p95 le plus
défavorable des trois profils confrontés au budget — 512 octets, granularité qui décide depuis #91 —
vaut **16,5 s contre 60 s**, une marge plus large que celle du relevé du 2026-08-27 (24,7 s) : rien
ici ne dit que la fraîcheur coûterait plus cher que le bruit d'une machine de développement partagée
d'un jour à l'autre, et une comparaison chiffre à chiffre entre deux machines, deux jours et deux
charges d'arrière-plan différentes resterait une opinion. Ce que ce relevé AFFIRME est plus étroit
et plus sûr : la fraîcheur réelle — hachage de la région d'authentification, écriture du témoin
après chaque racine — n'a fait basculer AUCUN des trois profils confrontés au budget au-delà de 60
s, et le pire d'entre eux garde plus de 3,5× de marge.

**Le témoin hors budget dépasse maintenant les 60 s qu'il encadrait déjà (2026-08-27 : p95 59,5
s).** Attendu : il porte l'ANCIEN plafond de 64 Mio, quatre fois la charge que #91 a retenue, et il
n'est délibérément confronté à aucun budget — voir l'en-tête de `recuperation-generation.spec.mjs`.
Le publier reste ce qui distingue la décision de #91 d'une opinion, fraîcheur comprise.

**Ce qui change, et ce qui ne change pas.** Le nombre d'enregistrements par profil a légèrement
bougé depuis le relevé du 2026-08-27 (255, 4 046, 29 852 ici contre 255, 4 080, 31 775 alors) : le
surcoût fixe d'un enregistrement (en-tête et sceau) n'a pas varié à cause de la fraîcheur — il vit
dans `SURCOUT_ENREGISTREMENT`, que ce chantier ne touche pas —, mais il a évolué au fil des formats
intervenus entre les deux relevés (#143 notamment). Le plafond de charge, lui, N'A PAS bougé : c'est
toujours `PLAFOND_CHARGE_OCTETS` = 16 Mio (#91), et cette PR ne le révise pas.

**Preuve locale.** `npm run test:vm` joué jusqu'au bout sur cette machine : **20/20**, Chromium,
Firefox et WebKit compris ; `recuperation-generation.spec.mjs` seule dure **16,9 min** — la
préparation du témoin (149 à 182 s par répétition, trois répétitions) domine ce budget, pas la
fraîcheur, dont le coût par racine se mesure en millisecondes (`fraicheur-region-cout.spec.mjs`, sur
un volume 32× plus grand, reste sous le pour-cent du budget de reprise).

## Ce que le format de volume coûte RÉELLEMENT (#18, #181, #182)

L'[ADR 0015](decisions/0015-proprietes-cryptographiques-du-format.md) avait chiffré ce que le
scellement coûterait, sur le MODÈLE et par extrapolation. #18 le mesure sur le CHEMIN DE PRODUCTION,
et les deux chiffres ne coïncident pas — c'est précisément pourquoi la mesure valait d'être refaite.

### Le scellement initial d'un volume

« Un secteur jamais écrit n'existe pas en v3 » : la création d'un volume scelle TOUS ses secteurs.
Relevé du **2026-08-28**, `node tools/mesurer-creation-v3.mjs --mio=512 --essais=2`, machine de
développement (Windows 11, Intel i7-14700HX, Node 24.14.0). **Support en MÉMOIRE**, pour isoler le
coût du chiffrement de celui d'OPFS, et **sous Node**, dont l'ADR 0015 a mesuré qu'il est ~2,8 fois
plus lent par appel à `crypto.subtle` que Chromium.

| Taille logique | Fichier           |     Surcoût | Secteurs scellés | Médiane sur 2 essais | Par secteur |
| -------------- | ----------------- | ----------: | ---------------: | -------------------: | ----------: |
| 64 Mio         | 71 565 824 o      |     6,641 % |          131 072 |               13,0 s |     99,2 µs |
| **512 Mio**    | **572 523 008 o** | **6,641 %** |    **1 048 576** |           **87,6 s** | **83,5 µs** |

**Ce que ce chiffre dit, et ce qu'il ne dit pas.** Il dit que le chemin de production coûte environ
**1,7 fois** ce que l'ADR 0015 mesurait pour un `scellerBloc` seul sous Node (50,45 µs) : la
différence est l'encodage du sceau, les copies de tampon et la tenue du compteur, c'est-à-dire tout
ce qu'un modèle pur n'a pas. Il ne dit PAS ce que Chromium mettra : en appliquant le facteur 2,8 de
l'ADR 0015 on obtiendrait ~31 s pour 512 Mio, là où l'ADR 0015 estimait 18,7 s — mais un facteur
appliqué à une extrapolation n'est pas une mesure, et **la création d'un volume de 512 Mio sur OPFS
réel n'a pas été chronométrée par cette tranche**. C'est un manque nommé, pas un chiffre supposé.

### La MIGRATION v3 → v4 : le geste le plus lourd du dépôt (#182)

Chaque secteur est OUVERT sous la clé v3 puis RESCELLÉ sous la clé du domaine `volume` de la v4 —
aucune clé ne traverse une version de format. Relevé du **2026-09-11**,
`VAULT_HARNAIS_CLE_DE_VOLUME=cle-de-test node --max-old-space-size=4096 tools/mesurer-migration-v4.mjs --mio=512 --essais=1`,
même machine de développement, **support en MÉMOIRE** et **sous Node**, avec les mêmes réserves que
le relevé précédent.

| Grandeur                                           | 32 Mio (65 536 secteurs) | **512 Mio (1 048 576 secteurs)** |
| -------------------------------------------------- | -----------------------: | -------------------------------: |
| Scellement initial v3, **mesuré dans le même run** |                    3,1 s |                       **52,4 s** |
| **Migration v3 → v4**                              |                    6,3 s |                       **98,8 s** |
| Par secteur                                        |                  96,2 µs |                      **94,2 µs** |
| **Rapport au scellement initial**                  |                 **2,03** |                         **1,89** |
| Inscriptions au journal de migration               |                      257 |                        **4 097** |
| Écriture anticipée, total                          |                   2,2 Mo |                      **35,7 Mo** |
| Surcoût de l'écriture anticipée                    |                   6,64 % |                       **6,64 %** |

**Le RAPPORT est le chiffre à retenir, pas la seconde.** Le scellement initial relevé le 2026-08-28
valait 87,6 s sur la même machine ; il en vaut 52,4 dans ce run-ci, sur un Node plus récent et une
machine moins chargée. Comparer 98,8 s à 87,6 s n'apprendrait donc rien. Ce que la mesure établit
est que **la migration coûte 1,89 fois le scellement initial du même volume**, et la raison se lit :
elle fait DEUX appels AES-GCM par secteur là où la création en fait un — une ouverture sous la clé
v3, un scellement sous celle de la v4.

**Ce que le facteur n'est pas.** Il n'est pas 3. Une première rédaction sondait la clé v4 avant la
clé v3 sur chaque secteur, ce qui coûtait une ouverture GCM de plus pour un état que le journal
exclut : le facteur mesuré était alors **3,65**. Une suite qui n'est pas REPRISE est entièrement v3,
parce que rien n'y a été écrit — l'écriture anticipée est durable AVANT le premier octet du volume —
et sonder la clé v4 n'y a donc aucun sens. Le facteur est tombé à 2,03 par cette seule conséquence
de l'ordre des barrières.

**L'ÉCRITURE ANTICIPÉE coûte 6,64 %** des octets réécrits — trente-quatre octets de sceau v3 par
secteur — et c'est le prix de la reprenabilité. L'alternative pesée, journaliser les octets v4
complets, aurait DOUBLÉ les écritures du volume : 512 Mio de plus pour un volume de 512 Mio (ADR
0035, décision 3). Le journal est réécrit 4 097 fois pour un volume de 512 Mio, soit deux
inscriptions par suite de 512 secteurs, plus la dernière.

**Et sur OPFS RÉEL, dans un navigateur.** Le scénario
`tests/e2e/migration-volume-versionne.spec.mjs` joue la CHAÎNE ENTIÈRE — v1 → v2 → v3 → v4, dont
deux pas destructifs — sur un vrai volume OPFS de 512 Mio, dans Chromium, avec une interruption et
une reprise. Relevé du **2026-09-11**, même machine, `reports/e2e/migration-volume-versionne.json` :

| Ce qui est chronométré                                |       Durée |
| ----------------------------------------------------- | ----------: |
| la tentative INTERROMPUE (coupée après la révocation) |  **59,6 s** |
| la REPRISE, jusqu'au manifeste v4 inscrit et relu     | **144,7 s** |

**Ces 144,7 s ne sont PAS comparables aux 98,8 s du relevé précédent**, et il faut le dire : elles
couvrent la chaîne entière — la conversion v2 → v3 qui déplace la charge et la scelle, PUIS la
conversion v3 → v4 qui la rescelle — plus l'export de la sauvegarde, sa vérification, le report du
journal de génération, la racine initiale et l'inscription du manifeste. Le relevé Node, lui, ne
mesure que le rescellement. Ce que la comparaison dit tout de même : la conversion v3 → v4 sur OPFS
réel et dans Chromium tient dans le même ordre de grandeur que le rescellement seul sous Node, ce
qui est cohérent avec le facteur ~2,8 que l'ADR 0015 a mesuré entre les deux moteurs.

**Ce que ces chiffres ne disent toujours pas** : Firefox et WebKit. Le scénario de migration tourne
sur Chromium seul, comme les autres scénarios de `tests/e2e/`. C'est un manque nommé, pas un chiffre
supposé.

### Ce qu'AES-GCM-SIV coûterait par secteur (#185, spike T3)

Relevé du **2026-09-12**, médiane de trois exécutions de
`VAULT_SPIKE_ESSAIS=9 VAULT_SPIKE_CIBLE_MS=150 npx playwright test --config tools/spike-gcm-siv/playwright.spike.config.mjs`,
même machine de développement, **trois moteurs**, secteur de 512 octets, données associées de 118,
AES-256. Ce n'est pas un chiffre du produit : AES-GCM-SIV n'est adopté nulle part, et
l'[ADR 0033](decisions/0033-hierarchie-de-cles-derivees-par-domaine.md) a répondu « non — pas
maintenant » le jour de ce relevé. Il est publié ici parce que la décision s'appuie dessus et qu'une
décision sans son chiffre n'est pas relisable. Compte rendu complet, méthode et réserves comprises :
[`spikes/0185-aes-gcm-siv.md`](spikes/0185-aes-gcm-siv.md).

| Voie, en µs par scellement d'un secteur                         | Chromium 151 | Firefox 153 | WebKit 26.5 |
| --------------------------------------------------------------- | -----------: | ----------: | ----------: |
| **AES-256-GCM de WebCrypto** — ce que fait le produit           |      **4,8** |    **56,6** |   **102,0** |
| AES-GCM-SIV **composé** sur AES-CTR, sans dépendance            |        252,3 |     3 073,5 |      31 400 |
| — dont le seul plancher de ses 39 appels sur 40                 |        212,8 |     1 880,0 |      15 667 |
| — la même voie, suites indépendantes émises en **vagues**       |        279,8 |       803,8 |      30 833 |
| AES-GCM-SIV **logiciel** (`@noble/ciphers`, évalué, non adopté) |     **44,1** |     1 062,5 |    **63,5** |

**Ce que ce tableau établit, et ce qu'il n'établit pas.**

La voie **sans dépendance** demande quarante appels à `crypto.subtle` par secteur là où AES-GCM en
demande un — les deux suites de compteurs de la RFC 8452 incrémentent leurs quatre premiers octets
en petit-boutiste, quand AES-CTR de WebCrypto incrémente ses derniers bits en gros-boutiste. Elle
coûte donc **de 43 à 56 fois le scellement natif sous Chromium** sur les trois exécutions, dont un
facteur 44 pour les seuls appels. **Ce facteur ne ferme aucun budget** : la part cryptographique
d'une reprise au plafond de charge passe de 0,3 s à 16,5 s aux microsecondes de cette machine, soit
33 s contre 60 s de budget ; projetée par rapports sur l'environnement de référence — dont le seul
chiffre de scellement publié est 18,2 µs par secteur, ci-dessus, un facteur 3,8 au-dessus de cette
machine — elle atterrit au budget ou un peu au-dessus. Les deux projections sont au § 2.5 du compte
rendu ; le spike ne tranche pas entre elles et n'en a pas besoin.

**SIV ne coûte que dix à vingt pour cent de plus que GCM dans la même implémentation** — le rapport
entre les deux séries de la candidate se tient entre 0,96 et 1,10 sous Chromium. Ce qui coûte est de
**quitter WebCrypto** : un facteur neuf sous Chromium, rien sous WebKit, dont les appels à
`crypto.subtle` sont assez chers pour qu'un AES logiciel les rattrape.

**Les chiffres de WebKit décrivent son ordonnanceur, pas AES**, et une première rédaction s'y était
trompée : `node tools/spike-gcm-siv/cout-par-appel.mjs` mesure qu'une **enveloppe `async`** autour
d'un appel — même sans lire son résultat — coûte 15,4 ms sous WebKit contre 120 µs pour la promesse
rendue telle quelle. Ce n'est pas la lecture des octets, c'est un tour de reprise, de l'ordre du tic
d'horloge de Windows. Les 39 blocs d'un secteur passent de 601 ms à 16 ms en retirant l'enveloppe,
et à 15 ms en une vague. WebKit reste par ailleurs `refusé (OPFS absent)` : c'est Chromium qui
décide.

**Les valeurs absolues varient d'un facteur trois et demi d'une exécution à l'autre selon ce qui
tourne à côté ; les rapports tiennent en dix pour cent.** Comme pour la migration v3 → v4, c'est le
rapport qu'il faut retenir, pas la seconde. Une série n'a pas pu être stabilisée et le compte rendu
le dit : la candidate sous Firefox, entre 64 et 1 325 µs selon l'exécution, sans cause trouvée.

### La RACINE INITIALE de la création, et l'ENGAGEMENT de la première ouverture (#181)

Relevé du **2026-09-10**,
`npx playwright test --config playwright.config.mjs --project frontiere-engagement-<moteur>`,
scénario `cout` du banc `public/vm/engagement.html`, même machine de développement — **pas
l'environnement de référence**. Le hachage est en JavaScript PORTABLE (`sha256-stream.mjs`, faute
d'un hachage incrémental dans WebCrypto) : sa vitesse est celle du moteur, et c'est pourquoi les
trois sont relevés.

**Aucun seuil n'est posé ici**, et l'épreuve n'en pose pas non plus : elle exige que la mesure
existe et soit strictement positive. Poser un seuil sur cette machine publierait une garantie que
l'environnement de référence ne tient pas.

| Ce qui est haché                             |  Octets | Chromium |   Firefox |   WebKit |
| -------------------------------------------- | ------: | -------: | --------: | -------: |
| **Région d'authentification** (racine init.) |  34 Mio |   465 ms |    943 ms |   337 ms |
| **Fichier entier** (engagement)              | 512 Mio | 4 771 ms | 13 425 ms | 5 441 ms |

**Ce que ces chiffres disent.**

- **La RACINE INITIALE d'une création de 512 Mio coûte une empreinte de région**, soit ≈ 0,5 s sur
  Chromium, plus **trois scellements AES-GCM et deux barrières** — la racine, son témoin, et la
  barrière de chacun. Rapporté aux **87,6 s** du scellement initial mesuré plus haut, c'est **moins
  de 1 %** du geste. La création gagne **une écriture de secteur et une écriture de témoin** ;
- **l'ENGAGEMENT coûte le hachage du fichier ENTIER**, et il ne se paie **qu'une fois** : à la
  PREMIÈRE ouverture d'un volume restauré. Les ouvertures suivantes passent par le chemin normal, le
  voisin ayant été consommé. Une ouverture ordinaire ne paie donc rien de cette tranche.

**Ce qu'ils ne disent pas.** La LECTURE du support n'y est pas : le chiffre est celui du hachage
seul, sur un tampon réémis. `empreinteDuFichier` lit le fichier par blocs de 4 Mio, et ce coût-là
s'ajoute. Et le VERSEMENT d'un disque applicatif hors transaction paie une SECONDE empreinte de
région, celle de `daterLaCreation` : le banc de référence la publie sous `datationMs`, et elle n'a
pas été relevée sur l'image #5 par cette tranche.

### Le rythme de l'émulateur, mesuré sur v3

Relevé du **2026-08-28**, `npm run test:rythme`, cinq essais par bras entrelacés, sur l'image de
référence — même machine que les relevés précédents, **pas l'environnement de référence**. Série
complète dans `reports/rythme/boucle-ordonnancement.json`. Les DEUX bras tournent sur un volume v3
chiffré : ce banc compare les boucles d'ordonnancement, et il donne au passage le boot ABSOLU sous
le nouveau format.

| Bras            |                  p50 |        p95 |         Étendue intra-série |
| --------------- | -------------------: | ---------: | --------------------------: |
| Boucle native   |            95 150 ms | 101 261 ms |            8 460 ms (9,1 %) |
| Boucle de Vault |            97 147 ms |  97 263 ms |            2 114 ms (2,2 %) |
| **Écart p50**   | **1 997 ms (2,1 %)** |            | **verdict : dans le bruit** |

**Le format v3 n'ajoute rien de mesurable au boot.** Le rapprochement avec le relevé de #74, sur le
format v2 et la même machine, le montre — avec la réserve qu'il s'agit de deux bancs différents
(`test:e2e` là-bas, `test:rythme` ici) et que la comparaison est donc indicative, pas opposable :

| Bras            | v2 (#74, 3 essais) | v3 (#18, 5 essais) |  Écart |
| --------------- | -----------------: | -----------------: | -----: |
| Boucle native   |          94 870 ms |          95 150 ms | +0,3 % |
| Boucle de Vault |          97 568 ms |          97 147 ms | −0,4 % |

C'est ce que l'ADR 0015 laissait attendre et que personne n'avait vérifié : le boot mesuré par #16
émet 285 lectures et 13 écritures, soit **quelques millisecondes** de scellement sur ~97 s de boot.
Le coût du chiffrement est réel, il est mesuré ailleurs sur cette page, et il ne se voit pas ici.

**Conséquence pour le lot par appel.** La question n° 5 de l'ADR 0015 devait être rouverte « si la
reprise dégrade au-delà du bruit ». Elle ne dégrade pas : l'écart est de 2,1 % contre un bruit de
9,1 %, et le verdict que le banc rend lui-même est « dans le bruit de cette machine ». **Le lot par
appel n'est donc pas activé**, conformément à l'ADR 0016, qui l'instruit, nomme son découpage
candidat et écrit ce qu'il coûterait en granularité de refus.

**Ce que ce relevé n'établit toujours pas**, et c'est inchangé depuis #74 : le gate de reprise reste
FERMÉ. La cible est p95 ≤ 60 s, le mesuré reste autour de 97 s, et la voie de qualification retenue
par l'ADR 0005 est l'instantané de #65. Cette tranche ne l'a ni rapproché ni éloigné.

### La récupération d'une génération, avec déchiffrement

Relevé du **2026-08-28**, `npm run test:vm` (`tests/vm/recuperation-generation.spec.mjs`), OPFS réel
sous Chromium, même machine — **pas l'environnement de référence**. Série complète dans
`reports/vm/recuperation-generation.json`. Le protocole et les profils sont ceux de #91, à
l'identique, pour que la comparaison ait un sens.

| Charge rejouée              | Granularité          |  p50 (v2) |  p50 (v3) |  p95 (v2) |      p95 (v3) |
| --------------------------- | -------------------- | --------: | --------: | --------: | ------------: |
| 16 Mio (plafond)            | 64 Kio               |    282 ms |    273 ms |    453 ms |        278 ms |
| 16 Mio (plafond)            | 4 Kio                |  1 586 ms |  2 080 ms |  1 704 ms |      3 096 ms |
| 16 Mio (plafond)            | **512 o** (pire cas) | 11 809 ms | 13 164 ms | 24 714 ms | **17 125 ms** |
| **64 Mio** (témoin, ancien) | **512 o**            | 51 503 ms | 68 306 ms | 59 483 ms |     75 925 ms |

**Le budget de 60 s est tenu au plafond, avec plus d'un facteur trois de marge** : 17,1 s de p95 au
pire cas contre 60 s. La conclusion de #91 — le plafond de charge à 16 Mio — n'est pas remise en
cause ; elle est confortée, puisque le témoin à 64 Mio s'éloigne encore du budget (75,9 s de p95
contre 59,5 s en v2, soit **+28 %**).

**Les comparaisons de p95 se lisent avec l'étendue de #91 en tête.** Le p95 v2 du pire cas (24,7 s)
avait été relevé avec une étendue intra-série de 125 % ; celui de v3 (17,1 s) tombe donc DANS
l'étendue de la mesure précédente, et conclure « v3 est plus rapide » serait lire du bruit. Ce que
la série établit est plus modeste et plus sûr : **le déchiffrement ne fait pas franchir le budget**,
à aucune des trois granularités.

**Le coût du chiffrement se voit là où le nombre d'enregistrements est grand**, ce qui est cohérent
avec le facteur qui domine depuis #91 : la granularité, pas les octets. À 4 Kio la médiane monte de
**31 %** (1,59 s → 2,08 s) ; à 512 octets de **11 %** ; à 64 Kio l'écart est dans le bruit. Chaque
enregistrement est désormais ouvert DEUX fois — une passe de vérification, une passe de rejeu —, et
c'est le prix de la promesse de l'ADR 0014 : la première passe ne touche pas le volume, si bien
qu'une charge abîmée n'y laisse rien.

**Une borne de surmémoire a changé de nature, et le chiffre publié ne la voit pas.** Le rapport
continue d'annoncer 1 Mio, qui est la fenêtre glissante du journal — mesurée, elle, du côté du
support. Mais une étiquette AES-GCM couvre un enregistrement ENTIER : ouvrir un enregistrement exige
de tenir son chiffré et son clair en mémoire, et cette allocation-là ne passe pas par le compteur.
La surmémoire réelle du rejeu est donc « 1 Mio + deux fois le PLUS GRAND ENREGISTREMENT ». Au
plafond de 16 Mio, un enregistrement unique de cette taille en tiendrait 32 — sous le budget de 64
Mio, mais plus du tout constant. C'est la limite 6 de
l'[ADR 0016](decisions/0016-format-de-volume-v3-dispositions.md), et
`tests/unit/vm-generation-store.test.mjs` la mesure au lieu de l'affirmer. Borner ou découper un
enregistrement relève de #91, pas de cette tranche.

### La plus grande génération que l'image de référence produit

Le plafond ne vaut que confronté à ce qu'un guest demande RÉELLEMENT entre deux barrières. Jusqu'à
#91 le seul relevé était celui du scénario Bout en bout de #16 — 90 304 octets déposés entre la
première barrière acquittée de Rails et la coupure —, et ce n'était pas un maximum : le point de
contrôle remet la charge validée à zéro à chaque rangement, si bien que seule la DERNIÈRE génération
d'un boot restait lisible.

Le magasin retient désormais **deux hautes eaux**, que chaque boot publie, et il a fallu les
distinguer : `PLAFOND_CHARGE_OCTETS` borne la charge **DÉPOSÉE** depuis le dernier point de contrôle
— barrière ou pas —, et non la génération validée. Relevé du 2026-08-27, `npm run test:e2e`, vrai
Rails sur volume OPFS de 512 Mio :

| Scénario                     | Charge DÉPOSÉE max | Plus grande génération scellée |
| ---------------------------- | -----------------: | -----------------------------: |
| Boot à chaud, mutation Rails |          992 208 o |                        4 112 o |
| Reprise à froid, essai 1     |          979 904 o |                        4 112 o |
| Reprise à froid, essai 2     |        1 008 640 o |                        4 112 o |
| Reprise à froid, essai 3     |        1 004 512 o |                        4 112 o |
| Boot après migration         |    **1 012 688 o** |                        4 112 o |
| **Plafond**                  |   **16 777 216 o** |                              — |

**L'écart entre les deux colonnes est le fait le plus instructif du relevé.** La plus grande
génération SCELLÉE vaut 4 112 octets partout — un bloc de 4 Kio et son en-tête, ce que SQLite écrit
puis fait suivre d'un `fsync`. La charge DÉPOSÉE, elle, atteint près d'un Mio : un boot de l'image
de référence produit **soixante et une écritures OPFS pour UNE seule barrière acquittée**. Rails
écrit beaucoup et barrière peu, si bien que c'est la charge non validée qui approche le plafond.

**Le plafond laisse 16,6× au-dessus de la pire charge observée.** C'est confortable, et ce n'est pas
immense : une application qui écrirait seize fois plus que l'image de référence entre deux barrières
serait refusée. Le facteur valait 66 avec l'ancien plafond de 64 Mio — l'abaissement le réduit sans
l'annuler, et c'est le prix assumé d'un budget de récupération tenu plutôt que supposé.

**Ce qu'un refus coûte au guest**, puisque le plafond refuse au lieu de dégrader : un guest qui
dépasserait reçoit `VAULT_STORAGE_GENERATION_OVERFLOW`, traduit en erreur d'E/S ATA — pour Linux, un
disque qui refuse d'écrire, donc système de fichiers en lecture seule et transaction SQLite échouée.
Bruyant, typé, sans perte silencieuse, mais bloquant. `SEC-DURABLE-001` n'en est pas affaibli : une
écriture refusée n'est annoncée durable à personne.

**Ce que ce relevé ne couvre pas.** `rails db:seed` et les migrations de schéma ne tournent pas au
boot : l'image de référence les exécute à la CONSTRUCTION, dans Docker, hors du backend de blocs.
Une application qui sèmerait ou migrerait au démarrage écrirait davantage d'un coup, et personne ne
l'a mesurée. Le plafond reste donc un garde-fou **révisable**, et le signal qui déclenche sa
révision est nommé : un seul `VAULT_STORAGE_GENERATION_OVERFLOW` observé en E2E. Les trois scénarios
de bout en bout l'assertent à chaque exécution — leur rouge précède l'incident d'un utilisateur.

## Ce que l'ENVELOPPE DE CLÉ coûte (#21)

`node tools/mesurer-enveloppe.mjs`, Node v24.14.0, win32 x64, 200 tours, support **en mémoire** — la
mesure porte sur la cryptographie, pas sur le disque. Le pire cas est mesuré exprès : une enveloppe
PLEINE (huit emplacements) dont la clé présentée occupe le DERNIER, puisque l'ouverture les essaie
tous sans court-circuit ([ADR 0020](decisions/0020-enveloppe-de-cle.md)).

| Geste                                   | médiane |     p95 |     max |
| --------------------------------------- | ------: | ------: | ------: |
| ouvrir — un seul emplacement            | 0,23 ms | 0,52 ms | 0,95 ms |
| ouvrir — 8 emplacements, clé au dernier | 1,06 ms | 1,75 ms | 2,86 ms |
| refus — 8 emplacements, clé inconnue    | 0,58 ms | 1,10 ms | 1,68 ms |
| créer                                   | 0,27 ms | 0,59 ms | 0,93 ms |
| ajouter puis révoquer (deux mutations)  | 2,39 ms | 3,20 ms | 4,73 ms |

**« Négligeable » est justifié plutôt qu'affirmé.** Le boot à froid de l'application de référence se
compte en dizaines de secondes (p95 mesuré à 162 s, ADR 0005) et le scellement d'un volume neuf de
512 Mio en 87,6 s (#18, plus haut). Une milliseconde de déverrouillage est quatre à cinq ordres de
grandeur en dessous : elle ne pèse sur aucun budget de ce document.

**Ce que ces chiffres ne disent PAS.** Trois choses, et chacune compte davantage que le nombre :

1. **le coût de #22.** Dériver une clé de déverrouillage d'une phrase secrète par Argon2id est
   DÉLIBÉRÉMENT coûteux, et dominera de plusieurs ordres de grandeur tout ce qui est relevé ici. La
   mesure de #21 porte sur l'enveloppe seule, une clé étant déjà en main ;
2. **le temps d'un refus par rapport à celui d'un succès.** Ils diffèrent — le succès ajoute la
   vérification de la racine — et cela n'a pas à être caché : réussir ou échouer est déjà connu de
   celui qui présente la clé. Ce qui doit rester indiscernable, ce sont les deux ÉCHECS entre eux,
   et ce qui en est mesuré est le NOMBRE d'invocations AEAD, pas le temps d'horloge ;
3. **le disque.** Le support est en mémoire. L'écriture réelle d'une page de 8192 octets et sa
   barrière OPFS ne sont pas dans ces nombres ; elles sont du même ordre que celles du manifeste
   voisin, que ce document ne chiffre pas non plus.

### Ce que la PAGE v2 et sa migration coûtent (#182, T2b)

La page d'enveloppe passe en version 2 : sa racine est scellée sous une clé à usage unique dérivée
par HKDF, avec un sel de trente-deux octets tiré et écrit en clair (§ 6.11 de la spécification).
Deux coûts s'ajoutent, et les deux se comptent plutôt qu'ils ne s'estiment.

**Le sel, en OCTETS.** L'en-tête d'une page passe de 108 à 140 octets. La question que l'ADR 0033
rangeait dans ses risques — « cela peut coûter un emplacement dans le pire cas » — se répond par un
calcul :

| Grandeur                                                   |    Octets |
| ---------------------------------------------------------- | --------: |
| une page                                                   |     8 192 |
| en-tête v2                                                 |       140 |
| pire cas de liste : 8 emplacements × (72 + 512 paramètres) |     4 672 |
| **reste**                                                  | **3 380** |

Il reste de quoi porter **cinq emplacements de plus au pire tarif**. Le sel ne coûte AUCUN
emplacement, et il n'en coûterait un que si le plafond de huit passait à quatorze.

**La dérivation, en APPELS.** Une page écrite coûte **deux appels WebCrypto de plus** qu'en v1 : un
`importKey` du matériau HKDF et un `deriveKey`, là où la v1 faisait un `importKey` AES-GCM. Une page
LUE coûte les deux mêmes. C'est le même surcoût que les domaines du volume paient déjà depuis T2a,
et il se compare à ce que le tableau ci-dessus mesure : un déverrouillage d'enveloppe pleine coûte
1,06 ms de médiane, dont huit ouvertures AES-GCM. Deux appels de dérivation sont du même ordre
qu'une de ces ouvertures, et le geste reste quatre ordres de grandeur sous le boot à froid.

**La MIGRATION d'une page v1, en gestes.** Deux écritures et deux barrières — écrire la page v2 sur
la page libre, publier —, puis une RELECTURE complète du fichier de seize kilo-octets. Elle a lieu
UNE FOIS dans la vie d'un volume, à la première ouverture réussie, et elle ne demande aucune clé de
déverrouillage : la liste des emplacements est recopiée telle quelle. Comparée à la ligne « ajouter
puis révoquer » du tableau — deux mutations, 2,39 ms de médiane —, elle coûte moins : une seule
mutation, sans l'effacement de la page libérée.

**Ce que ces chiffres ne disent pas.** Ils portent sur un support en mémoire, comme le reste de
cette section. Sur OPFS, le coût dominant d'une migration de page est la BARRIÈRE, qui n'est pas
dans ces nombres et qui est du même ordre que celle de n'importe quelle mutation d'enveloppe.

## Ce que la FRAÎCHEUR du volume coûte (#19)

L'[ADR 0019](decisions/0019-fraicheur-du-volume.md) ajoute une empreinte de la région
d'authentification, scellée par la racine de génération et confrontée à l'ouverture avant toute
lecture de secteur. C'est un coût nouveau sur le chemin que
l'[ADR 0005](decisions/0005-qualification-de-la-reprise.md) borne à 60 s, et il est mesuré plutôt
que supposé.

### La grandeur en jeu, d'abord

L'issue #19 annonçait « ≈ 2,3 Mio pour 512 Mio ». **C'est faux**, et la mesure a commencé par le
corriger : la région d'un volume de 512 Mio fait `1 048 576 × 34 = 35 651 584` octets, soit **34 Mio
exactement** (ADR 0016). L'estimation de l'issue était quinze fois trop basse ; c'est la vraie
grandeur qui est chronométrée ci-dessous.

### Le relevé, sur OPFS réel

`npm run test:vm` (`tests/vm/fraicheur-region-cout.spec.mjs`) alloue un fichier à la taille support
d'un volume de 512 Mio, remplit sa région, et chronomètre `empreinteDeRegion` — les lectures OPFS
par tranches de 1 Mio et le hachage incrémental qui les absorbe. Chromium, `win32 x64`, Node 24.14,
2026-08-28, machine de développement :

| exécution | relevés (ms)          | p50   | p95   | étendue relative | part du budget de 60 s |
| --------- | --------------------- | ----- | ----- | ---------------- | ---------------------- |
| 1         | 386,5 · 354,1 · 353,3 | 354,1 | 383,3 | 9,1 %            | **0,64 %**             |
| 2         | 350,8 · 344,8 · 339,4 | 344,8 | 350,2 | 3,3 %            | **0,58 %**             |

**Six échantillons sur deux exécutions, de 339,4 à 386,5 ms** — une étendue de 47 ms, soit 13 % de
la médiane. La dispersion est publiée parce qu'un chiffre unique laisserait croire à une précision
que six mesures sur une machine de développement n'ont pas ; ce qu'elle établit tient malgré elle :
le coût est du même ordre à chaque exécution, et il est **deux ordres de grandeur sous le budget de
reprise**.

Un banc Node de contrôle isole la part de CPU pur du même chemin — 281,9 à 288,5 ms sur cinq
exécutions, médiane 282,9 ms, étendue 2,3 %. L'écart avec le support réel, une soixantaine de
millisecondes, est le prix des 34 lectures OPFS. Il sert à savoir, le jour où un relevé dérive, si
c'est le disque ou le hachage qui a bougé.

### Le seuil, et ce qu'il engage

L'épreuve épingle **un pour cent du budget de reprise** — 600 ms. Ce n'est pas une observation,
c'est un engagement : au-delà, la fraîcheur cesserait d'être un coût qu'on peut ignorer dans le
budget de l'ADR 0005, et l'ADR 0019 dit alors quoi faire — empreinte à un seul coup d'abord,
puisqu'elle ne change aucun octet de format, empreinte incrémentale par suites ensuite, qui en
change. **Amortir, pas relever le seuil.**

### Ce que ce relevé ne couvre pas

- **La fréquence, pas seulement le coût unitaire.** L'empreinte n'est rehachée que si le volume a
  été écrit depuis la dernière : une session en paie une à l'ouverture, et une par point de
  contrôle. Une application qui rangerait cent fois par boot paierait cent fois 350 ms — personne ne
  l'a mesurée, et le seuil de rangement de l'ADR 0014 (8 Mio de charge validée) rend ce régime
  improbable sans l'interdire.
- **Le scellement du volume**, qui coûte 87,6 s à cette taille (#18) et n'entre pas dans cette
  fenêtre : le hachage ne dépend pas de ce que la région contient, seulement de sa taille.
- **La machine de l'utilisateur.** Le relevé est daté, situé, et publié avec son étendue.

## Ce que la DÉRIVATION d'une clé de déverrouillage coûte (#22)

`VAULT_MESURER_DERIVATION=20 npm run test:deverrouillage`, sur les trois moteurs de la matrice #2,
Windows 11 sur une machine de développement, Playwright 1.62.1. Vingt dérivations calibrées par
moteur — Argon2id, **64 Mio, trois passes, quatre voies**, la deuxième option recommandée par la RFC
9106 § 4 —, **deux exécutions** pour que la dispersion soit visible.

| Moteur       | exéc. 1 — p50 |     p95 | exéc. 2 — p50 |     p95 |
| ------------ | ------------: | ------: | ------------: | ------: |
| Chromium 151 |        364 ms |  443 ms |        363 ms |  446 ms |
| WebKit 26.5  |        329 ms |  458 ms |        324 ms |  418 ms |
| Firefox 153  |      2 141 ms | 2205 ms |      2 136 ms | 2207 ms |

**La dispersion entre les deux exécutions est inférieure à 2 % partout ; celle entre les MOTEURS ne
l'est pas**, et c'est le résultat qui compte. Firefox paie près de **six fois** le prix de Chromium
pour exactement le même travail. Ce n'est ni un défaut de la calibration ni une erreur de mesure :
c'est le rendement de son moteur WebAssembly sur une boucle qui écrit 64 Mio en mémoire trois fois
de suite.

**Coût du PRF WebAuthn**, sur Chromium avec un authentificateur virtuel : **p50 1 ms, p95 1 à 2 ms**
(dix assertions). Ce n'est pas un calcul, c'est un aller-retour vers l'authentificateur suivi d'un
seul HKDF.

**Ce que ces chiffres décident, et ce qu'ils ne décident pas.**

1. **Ils ne font pas baisser la calibration.** Deux secondes sont à la limite haute de ce qu'un
   déverrouillage interactif peut demander, et c'est le moteur le plus lent qui fixe la borne — mais
   abaisser le coût pour Firefox reviendrait à affaiblir le coffre de tous, sous le plancher de la
   RFC 9106. Ce que la mesure appelle est un travail d'INTERFACE (#24) : annoncer l'attente plutôt
   que la subir. L'ADR 0021 l'écrit comme une condition d'abandon, pas comme un réglage ;
2. **le chiffre du PRF n'est pas le coût ressenti.** Sur un authentificateur RÉEL, le coût dominant
   sera le GESTE HUMAIN — toucher un lecteur, taper un code —, que ce banc ne mesure pas et ne
   prétend pas mesurer. Ce que 1 ms établit est que la partie logicielle est négligeable ; la
   comparaison utile n'est donc pas « 1 ms contre 364 ms » mais « instantané contre visible » ;
3. **elles portent sur une machine, et sur un authentificateur virtuel.** Le matériel d'un
   utilisateur — surtout un téléphone — n'est pas dans ces nombres, et un authentificateur virtuel
   répond instantanément là où un vrai ne le fait pas ;
4. **la dérivation domine tout le reste du déverrouillage.** L'enveloppe de #21 coûte 0,23 ms à
   l'ouverture et 1,06 ms dans son pire cas (plus haut) : trois ordres de grandeur en dessous. Ce
   que #21 avait annoncé — « le coût de #22 dominera de plusieurs ordres de grandeur » — est mesuré,
   et le rapport est de 340 à 2 000 selon le moteur.

## Ce que la RÉOUVERTURE après coupure coûte, et son budget (#129)

Entre la mort du Worker qui tenait un volume et sa réouverture par le suivant, le moteur reprend
l'exclusivité des fichiers à son rythme. `rouvrirApresCoupure`
(`public/vm/resilience-scenarios.mjs`) tolère un refus `VAULT_STORAGE_BUSY`, borne l'attente à
soixante essais espacés de 50 ms, et PUBLIE ce que la réouverture a coûté. Ce coût n'avait jamais
été budgété : la suite VM exigeait `reouverture.essais === 1`, une valeur figée qui a fini par
rougir deux nuits sur trois.

### La grandeur en jeu, d'abord

`tests/unit/vm-reouverture-handles.test.mjs` mesure ce que la suite tenait pour acquis. Une session
de volume v3 tient **trois** handles exclusifs, et non un :

| handle            | depuis | rendu par                               |
| ----------------- | ------ | --------------------------------------- |
| `<volume>`        | #6     | `OpfsBlockBackend#close`                |
| `<volume>.gen`    | #16    | `GenerationStore#close`, via le backend |
| `<volume>.temoin` | #19    | la source de fraîcheur, via le magasin  |

`<volume>.cles` (#21) n'y figure PAS : `supportEnveloppeOpfs` ouvre et referme son handle à chaque
geste. La mesure établit trois choses : **un seul des trois encore tenu suffit à rendre `busy`** ;
**l'ordre d'acquisition n'allonge pas l'attente** — les trois fichiers sont indépendants, et l'ordre
décide seulement lequel NOMME le refus ; **un essai perdu ne laisse rien derrière lui** — un refus
sur le témoin a déjà saisi puis rendu les deux premiers. La réouverture aboutit donc quand le PLUS
LENT des trois est rendu, là où un volume à un handle ne dépendait que d'un délai.

### Le budget, et ce qu'il engage

**`ESSAIS_MAX_REOUVERTURE = 3`** (`tests/vm/budget-reouverture.mjs`) : un essai perdu par handle
tenu, soit au plus deux intervalles d'attente — 100 ms — entre le premier essai et le dernier admis.
Ce n'est pas une observation, c'est un engagement sur le moteur : au delà, ce n'est plus le nombre
de voisins qui explique le retard, c'est Chromium qui met à rendre l'exclusivité plus longtemps que
l'ouverture ne le suppose. **Le remède est alors d'espacer les essais ou de réduire le nombre de
voisins tenus, pas de relever le plafond.**

La borne DURE du harnais — soixante essais, trois secondes — reste ce qu'elle est : un garde-fou
contre une réouverture impossible, pas un budget.

### Le relevé, sur OPFS réel

`npm run test:vm` publie `vm-resilience-reouverture.json` (et un fichier par graine de contrôle) :
pour chaque point de coupure, `essais`, `attenteMs` et l'attente réellement subie
`(essais - 1) × attenteMs`. Chromium, `win32 x64`, Node 24.14, 2026-09-04, machine de développement.
Vingt-quatre points de coupure par exécution — trois graines de huit —, plus la déchirure nommée et
les deux plans de panne de fraîcheur, soit **vingt-sept relevés par exécution** :

| exécution                                    | relevés | `essais` observés | `essaisMax` | attente subie max |
| -------------------------------------------- | ------- | ----------------- | ----------- | ----------------- |
| 1 (`npm run test:vm`, 19 tests, 14,1 min)    | 27      | tous à 1          | 1           | 0 ms              |
| 2 (`npm run test:vm`, 19 tests, 14,1 min)    | 27      | tous à 1          | 1           | 0 ms              |
| 3 (les deux specs seules, `--repeat-each=3`) | 81      | tous à 1          | 1           | 0 ms              |

`attenteMs` vaut 50 ms partout : c'est l'espacement que `runResilienceClasser` impose, et il est
publié pour que `essais` se convertisse en durée.

**Sur cette machine, le moteur rend les trois handles avant le premier essai.** La CI, elle, a
mesuré `2` deux nuits sur trois — c'est cette dispersion-là que le budget couvre, et c'est
exactement pourquoi le relevé est **publié plutôt qu'épinglé** : une valeur figée à 1 ne dit rien de
plus qu'« aujourd'hui, ici », et elle rougit ailleurs.

### Ce que ce relevé ne couvre pas

- **Le délai de restitution du moteur en lui-même.** Il n'est pas isolé : `essais` le mesure au
  grain de `attenteMs`, pas à la milliseconde. Un relevé plus fin demanderait un banc dédié, et rien
  ne le demande tant que le budget tient.
- **Les autres moteurs.** OPFS impose Chromium à cette suite (`docs/testing.md`).
- **La mort du PROCESSUS.** La coupure reste un `Worker.terminate()` : c'est la limite de #15, et
  elle vaut ici aussi.

## Ce que la REPRISE PAR INSTANTANÉ rend, et ce qui a ouvert le gate (#65)

L'[ADR 0024](decisions/0024-instantane-de-reprise.md) construit la voie que l'ADR 0005 avait
retenue. Cette section publie ce qu'elle coûte, ce qu'elle rend, pourquoi le gate n'a PAS été ouvert
sur les deux premiers relevés, et **sur quel relevé il l'a été**.

### Le relevé, sur le harnais Node

`VAULT_HARNAIS_CLE_DE_VOLUME=cle-de-test node tools/vm/mesurer-boot.mjs --reprise --essais=4`.
Chaque essai enchaîne un boot à froid complet, la capture d'un instantané, puis une reprise dans un
émulateur NEUF — et confronte les deux invariants applicatifs.

**Ce relevé n'est PAS l'environnement de référence**, et c'est la première chose à lire : Windows
11, Node 24.14.0, i7-14700HX, **28 threads logiques, 31,7 Gio**, quatre essais au lieu de dix après
échauffement. Le protocole exige quatre cœurs et 16 Gio. Les disques y sont servis depuis des
fichiers avec les écritures du guest en mémoire, pas depuis OPFS.

| Grandeur                                     |        p50 |        p95 | Étendue relative |
| -------------------------------------------- | ---------: | ---------: | ---------------: |
| Boot à FROID jusqu'à `/vault/health`         |     85,7 s |     85,8 s |            0,001 |
| **REPRISE par instantané**, même mesure      | **1,44 s** | **1,53 s** |            0,093 |
| Capture (point de contrôle, sceau, écriture) |     0,88 s |     0,98 s |            0,126 |
| Ouverture de l'instantané (lecture + sceau)  |     0,53 s |     0,55 s |            0,046 |

| Taille                        | Valeur                    |
| ----------------------------- | ------------------------- |
| État v86 brut                 | 264 586 184 o (252,3 Mio) |
| Fichier `<volume>.instantane` | 264 586 344 o (+ 160 o)   |

**Cette taille n'est pas celle du banc de compression** de l'ADR 0024, décision 7 (262 501 556 o),
et ce n'est pas une incohérence : ce sont deux EXÉCUTIONS. L'état v86 embarque le delta du rootfs —
les blocs que le guest a réellement écrits pendant ce boot-là —, et deux boots de la même image n'en
écrivent pas exactement le même nombre. Un instantané n'a pas de taille canonique ; il a une taille
par capture, et chaque relevé de ce document nomme la sienne.

**L'ÉQUIVALENCE est verte 4/4.** Le corps de la réponse de `/vault/invariant` — l'invariant SQLite
de l'[ADR 0004](decisions/0004-sqlite-pour-l-application-de-reference.md), qui porte l'identifiant
de l'enregistrement et le SHA-256 de la pièce jointe de 4096 octets — est **identique octet pour
octet** entre le boot à froid et la reprise, sur les quatre essais : `3b02a2e9aa449652…` des deux
côtés à chaque fois. Ce n'est pas un statut « conforme » comparé à un statut « conforme » : ce sont
les mêmes octets.

### Le relevé du NAVIGATEUR, sur OPFS réel

Le relevé Node mesure le coût de la voie ; celui-ci mesure **le chemin du produit**. Scénario
`tests/e2e/instantane-reprise.spec.mjs`, Chromium sous Playwright, profil PERSISTANT adossé au
disque (ADR 0012), volume applicatif de 512 Mio dans OPFS, un seul essai — **ce n'est pas non plus
l'environnement de référence**.

| Grandeur                                                | Valeur                    |
| ------------------------------------------------------- | ------------------------- |
| Boot à FROID jusqu'à `/vault/health`                    | 76,1 s puis 78,0 s        |
| **REPRISE par instantané**, même mesure                 | **0,214 s**               |
| Boot complet de la reprise (runtime acquis compris)     | 0,82 s                    |
| Capture (solde du journal, quiescence, sceau, écriture) | 1,33 s                    |
| Ouverture de l'instantané (lecture, sceau, liaison)     | 0,39 s                    |
| Fichier `<volume>.instantane`                           | 256 387 300 o (244,5 Mio) |
| dont DELTA du rootfs éphémère                           | 24 657 920 o (23,5 Mio)   |

**Le rapport est de 354 pour 1** entre le boot à froid et la reprise, sur le support du produit. Le
delta du rootfs justifie à lui seul la décision 9 de l'ADR 0024 : sans lui, l'état capturé aurait
porté le disque entier — 385 Mio — au lieu de 23,5.

**Trois propriétés sont ASSERTÉES par ce scénario, pas seulement publiées** :

1. **l'invariant applicatif est identique** — le verdict ENTIER, pas son statut — entre le boot qui
   capture, la reprise, et le boot à froid qui suit le rejet ;
2. **le clair du volume est identique avant et après la reprise**,
   `cc87935d9dd16d3a79900322ed7fc0227858794bf8be5ad180271148e90c0175` des deux côtés, et le fichier
   lui-même n'a pas bougé. L'égalité est **encadrée** : le scénario constate d'abord que la session
   reprise n'a **acquitté aucune barrière** et **validé aucune génération**, si bien que rien n'a pu
   être rangé. Restaurer un état mémoire ne touche pas le volume ;
3. **un instantané périmé est écarté ET retiré.** Après un boot complet qui écrit et franchit une
   barrière, la réouverture suivante rejette l'instantané au motif
   `VAULT_INSTANTANE_ECART_GENERATION`, supprime le fichier, et boote à froid en 78,0 s avec
   l'invariant intact.

### Ce qu'une session REPRISE écrit, mesuré ailleurs

Le scénario ci-dessus constate qu'une session Rails reprise ne **valide** rien, et c'est une
propriété de la fixture : l'application de référence n'a que deux routes, toutes deux en lecture
(ADR 0004), et le pont série ne relaie que du HTTP. Elle n'émet en revanche pas toujours ZÉRO appel
d'écriture — deux runs de septembre 2026 en ont relevé 21, sans barrière ni génération validée ;
c'est #152, et la note datée du 11 septembre 2026 de l'ADR 0024 dit ce que la mesure distingue. La
question qui compte pour la sûreté — **une mémoire restaurée peut-elle encore écrire, et son
écriture survit-elle ?** — est donc mesurée sur le guest de la matrice #2, qui rend un shell sur le
port série : `tests/vm/instantane-ecriture-apres-reprise.spec.mjs`, Chromium, OPFS réel, volume de
16 Mio.

| Grandeur                                     | Valeur                              |
| -------------------------------------------- | ----------------------------------- |
| Fichier `<volume>.instantane`                | 54 450 152 o (51,9 Mio)             |
| Capture (solde, quiescence, sceau, écriture) | 260,9 ms                            |
| Ouverture de l'instantané                    | 117,2 ms                            |
| Écritures de la session REPRISE              | 1, avec 1 barrière acquittée        |
| Réouverture suivante                         | `VAULT_INSTANTANE_ECART_GENERATION` |
| Marques retrouvées par le boot à froid       | 2 sur 2                             |

L'instantané y est cinq fois plus petit que celui de l'image applicative : le guest a 128 Mio de RAM
au lieu de 512. Ce relevé ne dit rien des durées de l'image Rails ; il dit qu'une écriture faite par
une mémoire restaurée est durable au même titre qu'une autre, et que l'instantané qu'elle périme est
écarté avec son motif.

### Les conditions d'abandon de l'ADR 0005, vérifiées

- **« coût capture + restauration ≈ boot à froid évité »** — non réalisée, et de loin. Capture 0,98
  s plus reprise 1,53 s font **2,5 s** contre **85,8 s** de boot évité : un rapport de 1 à 34. Même
  en supposant la capture entièrement sur le chemin critique — ce qu'elle n'est pas, elle a lieu à
  la fermeture — la voie reste profitable de plus d'un ordre de grandeur ;
- **« taille d'instantané rognant le gain »** — non réalisée, et à surveiller. 252,3 Mio à côté d'un
  volume applicatif de 547 Mio (512 de charge, 34 de région, un secteur d'en-tête) portent
  l'empreinte OPFS à **~799 Mio**, soit **+46 %**. Le premier levier est écrit et mesuré dans l'ADR
  0024, décision 7 : gzip niveau 1 divise la taille par **2,89** (252,3 → 86,7 Mio) pour 2,6 s à la
  capture et 0,8 s à la restauration. Il n'est pas tiré tant que le quota n'est pas contraignant.

### Le gate « reprise ≤ 60 s » n'a PAS été ouvert par les deux relevés ci-dessus

Les deux conditions **mesurables** y étaient réunies, avec une marge de facteur 39. Trois choses
manquaient, et les nommer valait mieux que d'ouvrir un gate sur une mesure qui ne remplit pas son
propre protocole :

1. **l'environnement de référence.** Les deux relevés viennent d'une machine à 28 threads et 31,7
   Gio ; le protocole exige quatre cœurs et 16 Gio, dix essais après échauffement. Toutes les
   mesures de reprise publiées ici depuis #7 portaient la même réserve ;
2. **le chemin du produit.** Le harnais Node n'a ni volume OPFS, ni journal de génération, ni région
   d'authentification : la LIAISON de l'instantané y est déclarée inerte — séquence et génération à
   zéro, empreinte de région nulle —, seule l'empreinte d'image étant réelle. Ce que la liaison
   refuse est éprouvé par la suite unitaire et par la campagne de mutation ; ce que la voie coûte
   est éprouvé par le harnais. Les deux ne se remplacent pas ;
3. **le navigateur.** L'outil lui-même refuse de conclure : il publie `conditionsMesurablesReunies`
   et écrit que l'environnement de référence n'est pas attesté par lui. Un programme ne sait pas
   s'il tourne sur la machine du protocole — il lit le nombre de cœurs, pas l'intention de celui qui
   l'a lancé.

### Le gate « reprise ≤ 60 s » est OUVERT depuis le 4 septembre 2026, et voici sur quoi

**Le relevé qui compte** vient du workflow manuel `Mesure de la reprise`
(`.github/workflows/mesure-reprise.yml`, run 33894145816), sur un exécutant GitHub `ubuntu-latest`
dont la géométrie est celle du protocole : **4 vCPU, 16 Go** (AMD EPYC 7763, Linux x64, Node
22.23.2). Un échauffement complet hors série, puis **dix essais**, chacun enchaînant un boot à
froid, une capture et une reprise dans un émulateur neuf, avec confrontation des deux invariants
applicatifs. Artefact : `mesures-reprise-environnement-de-reference`.

| Grandeur                                     |         p50 |         p95 | Étendue relative |
| -------------------------------------------- | ----------: | ----------: | ---------------: |
| Boot à FROID jusqu'à `/vault/health`         |     124,1 s |     125,9 s |            0,058 |
| **REPRISE par instantané**, même mesure      | **0,808 s** | **0,839 s** |            0,080 |
| Capture (point de contrôle, sceau, écriture) |     0,848 s |     0,920 s |            0,179 |
| Ouverture de l'instantané (lecture + sceau)  |     0,171 s |     0,179 s |            0,059 |

Instantané 264 679 096 o (252,4 Mio). **Invariant identique 10/10.** L'échauffement, publié à part
(`echauffement-reprise.json`), donne 125,1 s et 0,801 s : il ne diffère pas de la série, ce qui dit
que les caches froids de l'exécutant ne pèsent pas ici.

**Le chemin du produit, sur le même exécutant.** Le job `Reprise MVP` (`reprise.yml`, run
33877729348, sur la tête de la PR #133) a joué `tests/e2e/instantane-reprise.spec.mjs` dans
Chromium, profil neuf, OPFS réel, liaison RÉELLE (séquence 3, génération 2, empreinte de région
confrontée) : reprise **0,267 s** de santé et **0,92 s** de boot complet contre **110,8 s** de boot
à froid, capture 1,03 s, ouverture 0,137 s, invariant conforme sur les trois boots, clair du volume
identique avant et après. C'est **un** essai, pas dix ; il ne porte pas le p95, il porte la preuve
que le chemin réel du produit — OPFS, journal, région — rend le même ordre de grandeur que le
harnais.

**Ce que les trois réserves sont devenues.** La première est levée : la géométrie est celle du
protocole, dix essais après échauffement. La deuxième est levée par le relevé du navigateur
ci-dessus, sur le même exécutant. La troisième reste vraie et le restera : l'outil n'atteste
toujours pas l'environnement, c'est **ce document** qui l'atteste, à la lecture du modèle de CPU et
de la mémoire que le relevé publie.

**Ce que ce relevé ne dit PAS, et ce qui reste écrit.**

- **Le boot à froid est hors budget, et de loin** : 125,9 s p95 sur cet environnement, contre 86 s
  sur la machine de développement. Un premier boot, ou une réouverture dont l'instantané a été
  écarté — volume écrit par un autre chemin, restauration, migration, coupure pendant la capture —
  coûte deux minutes. Le gate s'ouvre pour la reprise **ordinaire**, celle d'un volume fermé
  proprement ; il ne s'ouvre pas pour le boot à froid, et le budget de premier boot (p95 ≤ 15 min)
  reste le seul qui le couvre.
- **4 vCPU ne sont pas 4 cœurs physiques** : un vCPU d'exécutant partagé est un fil d'exécution d'un
  cœur serveur, plus lent qu'un cœur de poste de bureau, pas plus rapide. L'écart va dans le sens de
  la prudence, et le boot à froid le montre (125,9 s ici contre 86 s sur 28 threads).
- **Le réseau à 100 Mbit/s du protocole ne s'applique pas** : une reprise ne télécharge rien —
  l'instantané est dans OPFS, le runtime dans le cache — et le harnais Node lit l'image sur disque.
- **Le modèle de CPU d'un exécutant varie d'un run à l'autre.** Le relevé le publie ; une conclusion
  se prend sur un run nommé, jamais sur « la CI ». Rejouer : `Mesure de la reprise`, déclenchement
  manuel, dix essais par défaut.
- **L'acquisition du runtime depuis le cache HTTP**, que le plan de mesure de l'ADR 0005 demandait
  d'inclure, n'est mesurée que par le scénario navigateur (elle est dans ses 0,92 s de boot
  complet), pas par la série de dix.

## Reprise MVP : un ou deux ouvriers, puis deux lots (#200)

**Le diagnostic.** Le job `Reprise MVP` (`reprise.yml`) tournait avec `workers: 1` : dix scénarios
en séquence, 54 à 60 min, pour une construction d'image qui n'en prend que 6. La recommandation du
mainteneur (#200) : mesurer `workers: 2` sur le MÊME commit, avec un objectif de 35 à 40 min sans
rien retirer ni ajouter de reprise, et sharder ENSUITE si deux ouvriers n'y suffisent pas.

**Un ou deux ouvriers, DANS UN SEUL job — le relevé.** Deux runs `workflow_dispatch` sur le commit
`e599d12`, exécutant `ubuntu-latest` (4 vCPU, 15,61 Gio) :

| Grandeur                    | 1 ouvrier (run 34687386546) | 2 ouvriers (run 34690113393) |
| --------------------------- | --------------------------: | ---------------------------: |
| Job total                   |                   60 min 37 |                    48 min 09 |
| Étape E2E (10 scénarios)    |        54 min 17 (« 54.3m») |         41 min 30 (« 41.5m») |
| Mémoire disponible minimale |                   12,15 Gio |                    11,09 Gio |
| Mémoire au pic              |                    3,46 Gio |                     4,52 Gio |
| Disque disponible minimal   |                   78,88 Gio |                    77,79 Gio |
| Résultat                    |        10 passed, 0 skipped |         10 passed, 0 skipped |
| Invariant Rails             |              conforme 10/10 |               conforme 10/10 |

Détail par fichier, à un ouvrier (séquentiel, la mesure de référence) :
`reprise-mutation-boot-froid` 10,79 min, `restauration-inter-origine` 8,76, `instantane-reprise`
7,25, `migration-volume-versionne` (deux épreuves) 4,98 + 5,02, `archive-recuperation-inter-origine`
5,09, `enveloppe-rotation-boot-froid` 4,38, `coupure-generation-boot-froid` 3,56,
`reprise-coquille-boot-froid` 2,94, `export-volume-verifiable` 1,43.

**Ce que deux ouvriers dans UN job ne corrigent pas.** 41,5 min reste au-dessus de la fenêtre visée
(35-40 min), et le relevé dit pourquoi : deux ouvriers se PARTAGENT les 4 vCPU d'un seul exécutant,
et chaque scénario en pâtit individuellement — `reprise-mutation-boot-froid` passe de 10,79 à 15,90
min, `restauration-inter-origine` de 8,76 à 14,01, `instantane-reprise` de 7,25 à 11,36. Le gain net
(54,3 → 41,5 min) vient du recouvrement, pas d'une exécution plus rapide ; ni la mémoire (4,52 Gio
sur 15,61) ni le disque (77,79 Gio restants) n'expliquent la limite — c'est le CPU.

**Décision (point 3 de #200, sur mesure) : deux LOTS, deux exécutants.** Puisque deux ouvriers dans
un seul job restent au-dessus de 40 min, `reprise.yml` répartit désormais les scénarios en deux lots
— deux jobs, chacun sur son propre exécutant, un seul ouvrier chacun — plutôt que deux ouvriers
partageant un job. L'image de référence est construite UNE fois (job `image`) et partagée par
artefact ; les scénarios sont répartis par la durée mesurée ci-dessus, pas par décompte de fichiers
(`migration-volume-versionne.spec.mjs` garde ses deux épreuves dans le même lot, pour ne pas casser
le rang stable dont sa chronologie a besoin) :

- **lot 1** — `reprise-mutation-boot-froid`, `instantane-reprise`,
  `archive-recuperation-inter-origine`, `coupure-generation-boot-froid` (≈ 27 min visées) ;
- **lot 2** — `migration-volume-versionne` (deux épreuves), `restauration-inter-origine`,
  `enveloppe-rotation-boot-froid`, `reprise-coquille-boot-froid`, `export-volume-verifiable` (≈ 27
  min visées).

**Le relevé du pipeline en lots**, commit `75380d8`, run 34695120844 :

| Job                                   |         Durée | Résultat                                           | Mémoire au pic | Disque disponible minimal |
| ------------------------------------- | ------------: | -------------------------------------------------- | -------------: | ------------------------: |
| `image` (construction, une fois)      |      6 min 11 | succès                                             |              — |                         — |
| `reprise` — lot 1 (4 scénarios)       |     27 min 22 | 4 passed (« 26.6m »)                               |       3,41 Gio |                 81,50 Gio |
| `reprise` — lot 2 (6 scénarios)       |     24 min 25 | 6 passed (« 23.6m »)                               |       3,12 Gio |                 80,15 Gio |
| `fusion` (mesures + rapport fusionné) |      0 min 12 | succès                                             |              — |                         — |
| **Pipeline complet**                  | **33 min 52** | **10 passed, 0 skipped, invariant conforme 10/10** |              — |                         — |

Chaque lot retrouve quasiment le coût mémoire d'UN ouvrier seul (3,1-3,4 Gio, contre 3,46 Gio à un
ouvrier dans le relevé du dessus) : aucune contention, parce que chaque lot a son propre exécutant.
33 min 52 tient sous la fenêtre de 35-40 min visée par #200, sans reprise ajoutée ni scénario retiré
— les dix passent, sur les deux relevés.

**Depuis #207 (13/09/2026)**, `portabilite-coquille` rejoint le lot 1 — le plus court mesuré ce
jour-là (25 min), `parcours-page-rails` ayant rejoint le lot 2 avec #192. Il coûte **6,3 min en
local** (un ouvrier : deux boots de Rails à 101 et 102 s, sauvegarde d'une archive de 546 Mio en 9,1
s, restauration en 13,2 s, et 45 s d'attente temporaire avant la sauvegarde, que #209 a retirée). Le
lot 1 vise donc ≈ 32 min, ≈ 31 sans cette attente. **Mesuré en CI** (run 34775718482, commit
e3f63ef, attente retirée) : **lot 1 36 min**.

**Depuis #209 (revue de la PR #211, constat 1), un lot 3 dédié** à `durabilite-du-commit`. Placé
d'abord au lot 2, ce scénario l'a porté à **58 min 23 s pour une borne de 60** sur le même run, dont
**24,2 min** pour lui seul (18,5 min en local, soit ×1,3) : dix boots de Rails, que la dispersion
des exécutants — boot de 71 à 118 s selon les recettes récentes — aurait suffi à faire dépasser. Sa
répétition ×3 par délai (0, 5, 30 s) est conservée en CI. Répartition qui en découle, un ouvrier par
lot : **lot 1 36 min** (mesuré), **lot 2 ≈ 34 min** (58 min 23 s moins 24,2), **lot 3 ≈ 26 min**
(24,2 min de scénario et la préparation d'un job). Aucune borne relevée ; ≈ 26 min-exécutant de plus
par recette, durée murale inchangée. La mesure du premier run à trois lots remplacera ici les deux
valeurs déduites.

**Ce que le premier essai du pipeline en lots a raté, et pourquoi ce n'est pas répété.** Le tout
premier run (34692793350, commit `c105c48`) a rougi sur `reprise-coquille-boot-froid.spec.mjs`
(lot 2) : `artifacts/application.json` — le descripteur SERVI (ADR 0030), écrit par le même geste
que le manifeste mais comme un SIBLING de `artifacts/reference-image/`, pas un fichier dedans —
n'était pas partagé entre le job `image` et les lots. Corrigé au commit `75380d8` ; c'est le run
cité ci-dessus qui en porte la preuve.

## Ce que SERVIR l'application coûte : le pont série sur une page réelle (#192)

Ces chiffres sont pris **avant** la décision de
l'[ADR 0038](decisions/0038-servir-l-application-dans-le-cadre.md), et c'est ce qui les rend utiles
: le mécanisme qui sert l'application dans le cadre — Service Worker, shim, réseau virtuel v86 — se
choisit contre eux, pas contre une intuition.

Le dépôt mesurait jusqu'ici le BOOT (p95 = 125,9 s) et deux requêtes JSON de quelques centaines
d'octets. Une page HTML avec ses actifs, un formulaire et une redirection est un autre régime.
L'application de référence a donc reçu une surface HTML pour qu'il y ait quelque chose à mesurer :
un document, une feuille de style, un script, une image, un formulaire protégé par un jeton
anti-CSRF, une redirection 303 et un cookie de session.

### Le relevé, Chromium

Banc : `tests/vm/mesure-pont-serie-http.spec.mjs`, phase `mesure-relais` du Worker de référence, sur
le guest réel de l'image #5. Il n'est joué par AUCUNE recette — `vm.yml` ne construit pas l'image de
référence, et la suite s'y ignore (revue d'intégration de la PR #203, constat 11) : c'est une mesure
LOCALE, et son relevé brut est donc versionné.

**Remesuré le 13 septembre 2026, Chromium** — relevé BRUT versionné tel quel :
[`docs/mesures/pont-serie-http-chromium-2026-09-13.json`](mesures/pont-serie-http-chromium-2026-09-13.json).

| Geste                                      | 12 septembre (publié) | 13 septembre (relevé brut)    | Octets reçus |
| ------------------------------------------ | --------------------- | ----------------------------- | ------------ |
| page d'accueil (document HTML)             | 351,5 ms              | 519,4 ms                      | 1 083        |
| `/vault.css`                               | 50,8 ms               | 49,7 ms                       | **705**      |
| `/vault.js`                                | 75,4 ms               | 107,8 ms                      | **425**      |
| `/vault.png`                               | 63,3 ms               | 87,3 ms                       | 2 053        |
| les trois actifs demandés **en parallèle** | 186,9 ms              | 224,9 ms                      | —            |
| page suivante (session chaude)             | 281,8 ms              | 375,2 ms                      | 1 083        |
| soumission du formulaire (POST, 303)       | 380,2 ms              | 636,0 ms                      | 0            |
| redirection suivie (la note créée)         | 112,4 ms              | 180,1 ms                      | **770**      |
| **total du parcours**                      | 1 315,4 ms            | **1 955,5 ms** sur 7 requêtes | **6 119**    |

**La table du 12 septembre portait trois octets faux**, et la revue d'intégration de la PR #203
(constat 2) l'a relevé : `/vault.css` à 402 o, `/vault.js` à 396 o, la page d'arrivée à 1 102 o, là
où les fichiers pèsent 705 et 425 o à chacun des commits de la branche. Le total, lui, était juste —
402 + 396 + 1 102 = 705 + 425 + 770 —, parce qu'il avait été recopié du relevé quand les trois
lignes avaient été retranscrites à la main. **Ce n'était pas un décalage de trame du découpeur** :
les deux relevés, celui du relecteur et celui-ci, rendent la taille exacte de chaque fichier, et le
banc l'EXIGE désormais à l'octet. Le relevé est publié brut, et la table en est tirée. Les durées du
13 septembre sont plus lentes d'environ un tiers, sur la même machine chargée par d'autres chantiers
: la conclusion ci-dessous ne change pas.

**Une page complète coûte environ 540 à 750 ms** — document plus trois actifs —, soit sept à dix
fois moins que le seuil de cinq secondes que l'issue #192 posait comme condition d'abandon.

**Le parallélisme n'achète rien** : 186,9 ms pour trois actifs demandés ensemble, contre 189,5 ms en
série. Le fil série les sérialise de toute façon. C'est la grandeur qui décide qu'un relais n'a
aucune raison d'être malin sur la concurrence : sa borne d'en-vol est une borne de MÉMOIRE (seize
requêtes), pas un réglage de débit.

### Le prix d'une écriture durable dès l'acquittement (#209)

Même banc, même machine, cinq soumissions par colonne, le 13 septembre 2026, Chromium. « Barrières »
compte les FLUSH CACHE que le guest a émis ET que le pont a acquittés pendant le POST, chacun après
validation d'une génération OPFS. Relevés bruts, un par colonne :
[`avant`](mesures/pont-serie-http-chromium-2026-09-13-avant-209.json) (13:23 UTC),
[`ext2, extra, DurableDisk`](mesures/pont-serie-http-chromium-2026-09-13-ext2-extra-209.json) (13:45
UTC, avant la décision de l'ext4 ; versé après la revue de la PR #211, constat 3) et
[`après`](mesures/pont-serie-http-chromium-2026-09-13-apres-209-ext4.json) (17:10 UTC).

| Soumission (POST `/notes`, 303)    | Avant : `full`, `Disk`, ext2 | ext2, `extra`, `DurableDisk` (non retenu) | **Après : ext4 journalisé, `extra`, `DurableDisk`** |
| ---------------------------------- | ---------------------------- | ----------------------------------------- | --------------------------------------------------- |
| note seule — barrières             | 3                            | 3                                         | **8**                                               |
| note seule — durée                 | 171–238 ms                   | 190–495 ms                                | **153–203 ms**                                      |
| note + pièce de 64 Kio — barrières | non mesurable (1)            | 7                                         | **18**                                              |
| note + pièce de 64 Kio — durée     | non mesurable (1)            | 649–1 206 ms                              | **563–813 ms**                                      |

(1) **Non mesurable avant #209** : le formulaire de `main` (4bb129e) n'est pas multipart et le
contrôleur ignore le champ `piece`, si bien que le banc a soumis une note SEULE au corps de 64 Kio —
le relevé brut « avant » porte `pieceJointe: false` sur ses cinq soumissions (revue de la PR #211,
constat 2 ; reproduction :
`node -e "const j=require('./docs/mesures/pont-serie-http-chromium-2026-09-13-avant-209.json');console.log(j.relais.ecrituresDurables.notesEtPieces.map(n=>n.pieceJointe))"`).
Une note avec pièce n'existait pas avant cette tranche ; il n'y a donc pas de colonne « avant » à
lui opposer avec le même protocole, et aucun surcoût « par rapport au régime non durable » n'est
publié pour elle.

Ce qu'il faut en lire : **pour une note seule, le nombre de barrières augmente, la durée ne suit
pas**. Sur ext4, un `fsync` valide une transaction du journal jbd2, qui se termine par ses propres
barrières ; la séquence relevée pour une note seule est `w2F w1F w2F w1F w3F w1F w1F w1F` (écritures
puis barrière acquittée), huit barrières dont la répartition exacte entre journal SQLite, base et
répertoire n'est PAS décomposée ici. Chacune coûte quelques millisecondes de validation OPFS : la
note seule reste dans la dispersion d'avant. La note avec pièce, mesurée seulement depuis #209,
prend 563 à 813 ms avec 18 barrières sur ext4 — moins que les 649 à 1 206 ms de l'ext2 avec `extra`
et `DurableDisk`, même protocole, pièce réellement jointe. L'« avant » n'était pas durable : 4 notes
sur 4 perdues à 0 s (#208).

### Ce que le RELAIS ajoute au pont, et ce qu'il coûte par requête

| Grandeur                                   | Valeur                                                                                                                                                                                   |
| ------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| ports franchis par requête                 | 3 — Service Worker → courtier, courtier → coquille, coquille → Worker                                                                                                                    |
| surcoût d'encodage du corps                | +33 % (base64) ; ~2 Kio sur la page mesurée                                                                                                                                              |
| pourquoi le base64 plutôt qu'un tampon     | `sansCapacite` refuse toute vue sur un tampon ; le relais ne demande AUCUNE dérogation                                                                                                   |
| plafond d'un corps de requête              | 1 Mio                                                                                                                                                                                    |
| plafond d'un corps de réponse              | 8 Mio — plus de 4 000 fois le plus lourd actif mesuré                                                                                                                                    |
| requêtes relayées en vol au plus           | 16 côté Worker, 32 côté coquille (la borne de corrélations de #166)                                                                                                                      |
| bornes d'une requête relayée               | pont série 120 s < coquille 150 s < Service Worker 180 s : la plus EXTÉRIEURE attend le plus longtemps, et le refus le plus précis arrive le premier (l'ordre est exigé par une épreuve) |
| en-têtes sur ce que le Service Worker sert | ceux de l'hébergeur pour le rôle `app` — `nosniff`, CORP, `Cache-Control: no-store` —, rejoués (revue #203, 7)                                                                           |

Le scénario de bout en bout `tests/e2e/parcours-page-rails.spec.mjs` publie les mêmes grandeurs sur
le chemin SERVI — première page, page suivante, soumission, et première page après un boot à froid —
dans `reports/e2e/parcours-page-rails.json`. Elles incluent, elles, le rendu du navigateur.

### Ce que l'UTILISATEUR attend, mesuré sur le chemin servi

Les chiffres ci-dessus sont ceux du PONT, pris dans un Worker. Ceux-ci sont ceux du PARCOURS, pris
dans le navigateur : ils incluent le Service Worker, le courtier, le port restreint, le canal de
relais, le pont, Rails, et le RENDU. Banc : `tests/e2e/parcours-page-rails.spec.mjs`, Chromium,
**deux exécutions consécutives le 13 septembre 2026**, après les corrections des revues de la PR
#203 — c'est la table qui fait foi ; celles du 12 septembre (trois exécutions ici, quatre dans le
corps de la PR) décrivaient un produit qui déclarait le Worker mort par silence sur d'autres
machines.

| Geste                                                            | 1        | 2        |
| ---------------------------------------------------------------- | -------- | -------- |
| boot de l'application (premier démarrage, installation comprise) | 116,6 s  | 82,0 s   |
| **plus long silence du Worker pendant ce démarrage**             | 8,3 s    | 5,7 s    |
| **première page servie**, après le démarrage                     | 157 ms   | 266 ms   |
| page suivante (un clic dans la page réelle)                      | 310 ms   | 337 ms   |
| soumission du formulaire, 303 suivie, page rendue                | 1 515 ms | 953 ms   |
| réouverture après verrouillage (par l'instantané)                | 1 281 ms | 1 084 ms |
| première page servie après le boot à froid                       | 28 ms    | 34 ms    |
| durée du scénario entier                                         | 3,6 min  | 2,9 min  |

Le même jour, le témoin `tests/e2e/reprise-coquille-boot-froid.spec.mjs` — qui porte désormais la
coquille de cadre ACTIVE — passe deux fois (2,7 et 2,8 min), sans neutraliser le Service Worker.

**Le plus long silence du Worker est la grandeur de la correction I1.** La borne de mort par silence
est de trente secondes (ADR 0030, décision 3), et le scénario exige que ce silence reste sous la
moitié. Avant la correction, mesuré dans Chrome sur le même premier démarrage : 22,6 s coquille de
cadre active, 32,2 s coquille de cadre neutralisée, 84 s onglet caché — la cause était
l'installation du disque applicatif, dont les boucles ne rendaient jamais la main (ADR 0038,
décision 5 bis), et non le relais.

**La première page tombe en quelques dizaines à quelques centaines de millisecondes** : le cadre
attend l'ANNONCE DE BARRIÈRE qui suit le démarrage, puis redemande sa page une fois.

**La réouverture coûte 1,1 à 1,3 s au lieu de 80 à 120 s** : c'est l'instantané que le verrouillage
laisse (ADR 0031, décision 3), mesuré ici sur un parcours d'utilisateur plutôt que sur un banc.

**La soumission, mesurée dans le navigateur (0,95 à 1,52 s), coûte plus que la somme des deux
requêtes du pont.** L'écart est le RENDU et les deux navigations que la redirection impose au moteur
— la page d'arrivée est chargée en entier, avec ses trois actifs. C'est pour cela que les deux
tables sont publiées côte à côte : l'une dit ce que le pont coûte, l'autre ce que le parcours coûte.

### L'ÉCART : la mesure Firefox n'existe pas

Elle a été tentée deux fois, sous deux budgets, et Rails n'a jamais répondu à `/vault/health` dans
le guest sous ce moteur : à 300 s, « le pont a refusé la requête : application-injoignable (code 7)
» ; à 900 s, « aucune réponse à GET /vault/health en 5000 ms ». Le pont série répond d'abord — donc
le guest tourne et Python vit — puis se tait ; Puma n'écoute jamais. Firefox paie six fois le prix
de Chromium sur v86 (#74, reconfirmé le 12 septembre 2026 : invite du guest à 3 852 ms sous
Chromium, 22 982 ms sous Firefox, soit 5,97×) ; un boot Rails qui répond à `/vault/health` en 106 s
sous Chromium en demande donc environ 633 s — dix minutes — sous Firefox, et le premier budget
essayé, cinq minutes, était structurellement trop court. Ce qui reste INEXPLIQUÉ est le silence du
pont observé au second essai, à quinze minutes (« aucune réponse à GET /vault/health en 5000 ms »).
Aucun budget n'a été relâché pour faire passer ce moteur. L'épreuve s'ignore en NOMMANT sa cause
plutôt que de passer au vert par vacuité, et `compatibility.md` porte la même phrase.

WebKit n'ouvre aucun volume sous Playwright (`VAULT_STORAGE_UNSUPPORTED`) : aucun guest n'y boote
sur un disque, et la question ne se pose donc pas.

## Compatibilité

La cible produit est les deux dernières versions stables de Chromium, Firefox et Safari sur
ordinateur. Depuis les mesures de #2, Chromium et Firefox sont **mesurés** et Safari reste
**candidat** : le moteur WebKit de Playwright ne le qualifie pas. Un moteur n'est annoncé supporté
que si toute capacité obligatoire et le scénario E2E du jalon passent dans sa CI ou sa recette
publiée. Les verdicts par capacité sont dans [`compatibility.md`](compatibility.md).

Le mobile est exploratoire tant que mémoire, stockage, fermeture des Workers et WebAuthn PRF ne
satisfont pas les mêmes preuves.

## Durabilité et sécurité

- aucun succès silencieux après corruption ou espace insuffisant ;
- aucune donnée réelle avant fermeture des gates sécurité de `SECURITY.md` ;
- aucun changement de format sans vecteur de compatibilité et sauvegarde ;
- aucune mesure de performance ne désactive `flush`, authentification ou séparation d'origine.

## Mesures de sortie du lot D1 — magasin d'artefacts (#247, 04/10/2026)

Instruments : ceux du lot D-0 (`docs/mesures/2026-10-lot-d-reference.md`) et l'épreuve
`tests/e2e/magasin-d-artefacts.spec.mjs`, qui publie `reports/e2e/magasin-d-artefacts.json`.

| Mesure                   | Référence D-0    | Sortie D1               | Statut         |
| ------------------------ | ---------------- | ----------------------- | -------------- |
| Réouverture et transfert | 18–36 s, 177 Mio | —                       | non mesuré (1) |
| Mise à jour de paquet    | —                | environ 48 Mio attendus | non mesuré (1) |
| Surmémoire d'admission   | —                | —                       | non mesuré (1) |
| Pic mémoire (témoin)     | inchangé attendu | —                       | non mesuré (2) |
| Taille du magasin        | —                | —                       | non mesuré (1) |
| Boot hors ligne          | —                | —                       | non mesuré (3) |

1. Le 04/10, sur le poste de l'agent, le banc `/vm/reference.html` échoue à la préparation du volume
   (`VAULT_STORAGE_HANDLE_LOST` sur la suppression du voisin `.gen`, profil neuf) ; l'épreuve
   existante `reprise-mutation-boot-froid.spec.mjs` échoue de la même façon sans la tranche. Les
   artefacts construits localement ne correspondent pas non plus au manifeste suivi. À reprendre en
   CI ou sur un poste où l'épreuve de reprise passe.
2. `node tools/mesurer-memoire.mjs --essais=2` dépend du même banc.
3. Le mode hors ligne est implémenté depuis le lot D1g (ADR 0046), et son scénario de bout en bout
   (`tests/e2e/hors-ligne.spec.mjs`, lot 5 de `reprise.yml`) est écrit ; **exécuté sur l'image
   réelle (local, puis lot 5 de la recette)** sous un harnais qui donne au code de la coquille une
   fraîcheur : avec les en-têtes de production, le démarrage hors connexion échoue avant la réserve
   (#299 : décision prise, option b, livraison par D1h). `libv86` n'est pas lié aux octets exécutés
   (confiance de l'origine, ADR 0046 § 6, #299). Le coût des empreintes de cinq artefacts de plus au
   premier démarrage et la taille du magasin restent à mesurer en CI : aucune mesure n'est donc
   inscrite ici.

## Le premier démarrage à froid dans la coquille (#444, 30/12/2026)

Exécutant GitHub de 4 processeurs virtuels et 16 Gio, Chromium, 100 Mbit/s, profil neuf, dix essais
après échauffement, du clic « Démarrer l'application » à la première page affichée. Protocole,
décomposition et relevés bruts :
[`mesures/2026-12-30-premier-demarrage.md`](mesures/2026-12-30-premier-demarrage.md) ;
[run 52744793199](https://github.com/pinfada/railsbox-vault/actions/runs/52744793199).

| Application (processeur) |     p50 |     p95 | Chargement de Rails (p50) |
| ------------------------ | ------: | ------: | ------------------------: |
| Référence (EPYC 7763)    | 171,3 s | 171,9 s |                    98,1 s |
| `home-hq` (EPYC 9V74)    | 155,4 s | 162,6 s |                    91,7 s |

**La cible de 60 secondes n'est pas tenue à froid**, et le chargement de Rails pèse le plus : il
dépasse 60 secondes dans les vingt essais. Sur des machines différentes, les temps observés
diffèrent beaucoup, et les deux lignes ne comparent donc pas les deux applications. Le démarrage par
instantané distribué n'est pas mesuré ici.

Les campagnes de mutation sont réparties en six lots (#657), dont les lots 3 et 6 installent Ruby et
Rails pour les tranches d’hébergement. La CI de #658 a mesuré 346 s au lot 3 et 449 s au lot 6. La
PR #656 passe à cinq tranches d’hébergement, dont deux au lot 3 et trois au lot 6. La cible reste à
450 s par lot et le plafond à 15 min. Les nouvelles durées restent à mesurer. Voir
[la répartition des campagnes](testing.md#la-scission-des-campagnes-de-mutation-et-du-job-de-produit-328).
