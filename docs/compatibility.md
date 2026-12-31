# Politique de compatibilité

## Statuts

- **candidat** — prévu, non encore démontré ;
- **mesuré** — capacités unitaires vérifiées ;
- **supporté** — scénario E2E publié et maintenu en CI ou recette périodique ;
- **refusé** — détection préalable et diagnostic stable ;
- **expérimental** — fonctionne sans engagement de migration ni de support.

## Matrice des cibles

| Cible                 | Statut                         | Condition de promotion                          |
| --------------------- | ------------------------------ | ----------------------------------------------- |
| Chromium ordinateur   | mesuré                         | scénario bout en bout du jalon 1                |
| Firefox ordinateur    | mesuré                         | scénario bout en bout du jalon 1                |
| WebKit Playwright     | refusé (OPFS absent ou rejeté) | build WebKit dont `getDirectory()` aboutit      |
| Safari ordinateur     | candidat                       | sonde exécutée sur un vrai Safari, puis jalon 1 |
| Navigateurs mobiles   | expérimental                   | budgets mémoire, cycle Worker et récupération   |
| Node 22               | supporté pour développement    | contrôle obligatoire `Qualité et tests`         |
| PostgreSQL dans la VM | candidat                       | persistance #7 et image de référence dédiée     |
| SQLite dans la VM     | mesuré                         | scénario bout en bout du jalon 1                |

La frontière d'origine décidée par l'ADR 0002 a été mesurée séparément sur les trois mêmes moteurs
et n'y change aucun statut : elle tient partout. Voir « Frontière d'origine » plus bas.

Le backend de blocs OPFS de #6 a été exécuté sur les trois moteurs le **2026-08-23** et confirme
cette matrice sans la modifier. `tests/browser/opfs-block-backend.spec.mjs` n'interroge pas
seulement `typeof` : il OUVRE réellement un handle exclusif depuis un Worker dédié.

| Moteur       | Handle exclusif dans le Worker | Sonde de persistance complète       |
| ------------ | ------------------------------ | ----------------------------------- |
| Chromium 151 | ouvert                         | exécutée, empreinte de volume juste |
| Firefox 153  | ouvert                         | exécutée, même empreinte            |
| WebKit 26.5  | refusé                         | `VAULT_STORAGE_UNSUPPORTED`         |

Le refus de WebKit est **asserté**, pas ignoré : la suite exige le code typé. Un plantage non typé,
ou un succès inattendu, la ferait échouer. Le statut « refusé (OPFS absent) » de WebKit Playwright
est donc désormais adossé à une tentative réelle d'ouverture, et non seulement à la sonde de
capacités.

La détection porte sur les capacités effectives, pas seulement sur un numéro de navigateur. Une
extension optionnelle comme WebAuthn PRF doit confirmer son résultat à l'enregistrement et au
déverrouillage.

## Primitive disponible n'est pas parcours supporté

La sonde `src/compat/` mesure des **primitives**. Elle ne conclut jamais qu'un parcours Vault
fonctionne. La règle appliquée, implémentée par `computeVaultVerdict` et couverte par
`tests/unit/compat-contract.test.mjs`, est la suivante :

- toutes les capacités **obligatoires** valent `supported` → statut **mesuré** ;
- une capacité obligatoire vaut `unsupported` ou `denied` → statut **refusé** ;
- une capacité obligatoire vaut `error` ou manque au rapport → statut **candidat**, la mesure n'est
  pas concluante ;
- le statut **supporté** n'est jamais produit par la sonde : il exige le scénario bout en bout du
  jalon 1.

Les capacités facultatives sont mesurées pour information et n'entrent pas dans ce calcul.

## Matrice de capacités mesurée

Mesures produites par `npm run test:compat` le **2026-08-23**.

| Élément    | Valeur                                                       |
| ---------- | ------------------------------------------------------------ |
| Système    | Windows 11 Home, `win32` 10.0.26200                          |
| Node       | v24.14.0 en local, version de `.node-version` en CI          |
| Playwright | 1.62.1                                                       |
| Moteurs    | Chromium 151.0.7922.34, Firefox 153.0, WebKit 26.5           |
| Serveur    | `node tools/serve.mjs --cross-origin-isolated` (COOP/COEP)   |
| Contexte   | `isSecureContext` vrai et `crossOriginIsolated` vrai partout |

| Capacité                                        | Contexte | Obligatoire | Chromium  | Firefox     | WebKit      |
| ----------------------------------------------- | -------- | ----------- | --------- | ----------- | ----------- |
| Worker dédié de type module                     | page     | oui         | supported | supported   | supported   |
| WebCrypto AES-GCM sur vecteur connu             | page     | oui         | supported | supported   | supported   |
| WebCrypto HKDF-SHA-256 sur vecteur RFC 5869     | page     | oui         | supported | supported   | supported   |
| OPFS : `navigator.storage.getDirectory()`       | page     | oui         | supported | supported   | unsupported |
| `navigator.storage.estimate()`                  | page     | oui         | supported | supported   | unsupported |
| `navigator.storage.persist()` / `persisted()`   | page     | non         | denied    | denied\*    | unsupported |
| WebAssembly : instanciation d'un module minimal | page     | oui         | supported | supported   | supported   |
| SharedArrayBuffer                               | page     | non         | supported | supported   | supported   |
| Contexte isolé multi-origine                    | page     | non         | supported | supported   | supported   |
| BroadcastChannel                                | page     | oui         | supported | supported   | supported   |
| Web Locks (`navigator.locks`)                   | page     | oui         | supported | supported   | supported   |
| `PublicKeyCredential` exposé                    | page     | non         | supported | supported   | supported   |
| `isUserVerifyingPlatformAuthenticatorAvailable` | page     | non         | supported | supported   | supported   |
| `performance.memory` (spécifique Chromium)      | page     | non         | supported | unsupported | unsupported |
| WebCrypto AES-GCM dans le Worker                | worker   | oui         | supported | supported   | supported   |
| `FileSystemSyncAccessHandle` dans le Worker     | worker   | oui         | supported | supported   | unsupported |
| `Atomics.wait` dans le Worker                   | worker   | non         | supported | supported   | supported   |

\* Sous Firefox, `denied` est le verdict que la SONDE rend au bout de sa borne de quatre secondes :
le moteur, lui, ne répond pas du tout. Ce que la mesure du 9 septembre 2026 dit exactement est plus
bas, sous « Lecture des verdicts notables » ; le produit, lui, nomme cet état `pending` —
indéterminé — et ne le range jamais avec les refus.

Verdicts Vault correspondants :

| Moteur   | Verdict | Capacités obligatoires bloquantes                             |
| -------- | ------- | ------------------------------------------------------------- |
| Chromium | mesuré  | aucune                                                        |
| Firefox  | mesuré  | aucune                                                        |
| WebKit   | refusé  | `opfsGetDirectory`, `storageEstimate`, `opfsSyncAccessHandle` |

### AES-GCM-SIV : absent des trois moteurs, mesuré (#185, ADR 0033 décision 7)

Ce n'est pas une capacité de la matrice ci-dessus, et c'est délibéré : la sonde du produit mesure ce
dont le produit dépend, et il ne dépend pas de SIV. Cette ligne-ci répond à une question ouverte de
la spécification (§ 13, n° 1), et elle a sa propre sonde, `tests/compat/gcm-siv-probe.spec.mjs`,
exécutée par `npm run test:compat`.

Relevé du **2026-09-12**, dans la page **et** dans un Worker, sous trois formes de demande — nom
d'algorithme nu, objet d'algorithme, chiffrement de bout en bout :

| Moteur                 | AES-GCM-SIV | Ce que le moteur répond, tel quel                                                                   | AES-CTR sur un bloc isolé |
| ---------------------- | ----------- | --------------------------------------------------------------------------------------------------- | ------------------------- |
| Chromium 151.0.7922.34 | unsupported | `NotSupportedError : Failed to execute 'importKey' on 'SubtleCrypto': Algorithm: Unrecognized name` | supported                 |
| Firefox 153.0          | unsupported | `NotSupportedError : Operation is not supported`                                                    | supported                 |
| WebKit 26.5            | unsupported | `NotSupportedError : The operation is not supported.`                                               | supported                 |

**Le refus est de la bonne nature** : `NotSupportedError`, c'est-à-dire « cet algorithme n'existe
pas ici », et non un refus d'usage ou une clé mal formée. Il est identique dans la page et dans le
Worker sur les trois moteurs.

**Cette ligne AFFIRME une absence, ce que la matrice ci-dessus ne fait jamais.** Un moteur qui se
mettrait à exposer AES-GCM-SIV ferait **échouer** la sonde, et c'est voulu : la note datée du 12
septembre 2026 sous l'ADR 0033 nomme cette disponibilité comme la première condition qui rouvrirait
la question. Le signal est câblé plutôt que confié à une veille.

`AES-CTR` figure dans la même sonde parce qu'il n'est pas un ornement : c'est la seule primitive par
laquelle un AES-GCM-SIV conforme peut être composé **sans dépendance tierce**. Le spike l'a fait, et
a mesuré ce que cela coûte ; voir [`spikes/0185-aes-gcm-siv.md`](spikes/0185-aes-gcm-siv.md). La
réserve « WebKit Playwright n'est pas une qualification Safari », plus bas, vaut pour cette ligne
comme pour les autres.

**Le verdict que cette ligne sert**, pour qu'on n'ait pas à ouvrir trois documents : la réponse du
dépôt est **non — pas maintenant**, sur trois bases et trois seulement — (1) SIV est absent de
WebCrypto sur les trois moteurs, c'est la ligne ci-dessus ; (2) la voie sans dépendance coûte de 43
à 56 fois le scellement natif sous Chromium, sans fermer de budget ; (3) le résidu que SIV
couvrirait est nul sur quatre domaines sur six et borné sur les deux autres. Les conditions de
réouverture sont dans la note datée sous la décision 7 de
l'[ADR 0033](decisions/0033-hierarchie-de-cles-derivees-par-domaine.md), et la première d'entre
elles est précisément que cette ligne change.

### Ce que le moteur fait du HANDLE EXCLUSIF à la mort du Worker (#169, ADR 0031)

Ce n'est pas une capacité — c'est un **comportement**, et il a fallu le mesurer parce que le dossier
affirmait le contraire de ce que les moteurs font. De #163 à la première rédaction de #169, quatre
endroits écrivaient que terminer un Worker sans avoir appelé `close()` laisserait le handle exclusif
« tenu par un objet que plus personne ne référence », si bien que l'ouverture suivante rendrait
`VAULT_STORAGE_BUSY`. La revue de sécurité de la PR #174 a mesuré l'inverse, et
`tests/browser/opfs-block-backend.spec.mjs` › « le moteur rend l'exclusivité du handle à la MORT du
Worker qui le tenait » en fait un fait du dépôt, avec son **témoin positif d'abord** : tant que le
détenteur vit, un second demandeur est refusé.

Mesure du **2026-09-08**, un Worker détenteur tué par `terminate()` sans aucun `close()`, l'autre
Worker retentant l'ouverture par tours de 100 ms :

| Moteur   | Refus pendant que le détenteur VIT | Ouverture après `terminate()` sans `close()` | Tours attendus |
| -------- | ---------------------------------- | -------------------------------------------- | -------------- |
| Chromium | `VAULT_STORAGE_BUSY`               | **réussie**                                  | 0 — immédiate  |
| Firefox  | `VAULT_STORAGE_BUSY`               | **réussie**                                  | 0 — immédiate  |
| WebKit   | non mesurable                      | non mesurable                                | —              |

WebKit n'offre pas `FileSystemSyncAccessHandle` au Worker (ligne de la matrice ci-dessus) : il n'y a
aucune exclusivité à rendre, et l'épreuve le DÉCLARE au lieu de s'ignorer.

**Ce que ce fait ne change pas** : l'ordre `close()` puis `terminate()` reste le contrat de
l'étape 7. Son motif n'a simplement jamais été celui-là — `close()` attend les E/S déjà ACCEPTÉES
(#132) et laisse le volume dans l'état que la capture vient de décrire ; terminer avant lui perd les
écritures en vol et rend l'instantané incohérent avec le volume, donc écarté à la réouverture, donc
un boot à froid. C'est une propriété de durabilité et de reprise, pas d'exclusivité.

### Ce que les moteurs livrent aux FINS D'ONGLET (#170, ADR 0032)

Comme la ligne du handle exclusif ci-dessus, ce n'est pas une capacité : c'est un **comportement**,
et il a fallu le mesurer parce que rien, dans aucune norme, ne dit qu'un moteur livre `pagehide` à
la fermeture d'un onglet, ni qu'un `freeze` existe, ni qu'un document donné soit restauré.

Mesures du **2026-09-09**, `npm run test:fins-d-onglet`
(`tests/fins-d-onglet/fins-d-onglet.spec.mjs`), sur le même exécutant que la matrice ci-dessus.
Relevés bruts : `reports/fins-d-onglet/<moteur>.json`, dossier ignoré par git et archivable en
artefact de CI.

**Le harnais est nommé, parce qu'il fausserait la mesure sans le dire.** Playwright lance Chromium
avec `--disable-back-forward-cache` : une mesure « jamais restauré » prise sous cet argument
mesurerait l'outil. `playwright.fins-d-onglet.config.mjs` le retire, et là seulement. Firefox et
WebKit : **aucun argument retiré**, ce qui est un relevé et non un silence.

**Le CANAL d'observation fait partie de la mesure.** Un événement livré à un document qui meurt ne
se lit pas depuis ce document : trois canaux sont posés ensemble — un document TÉMOIN de la même
origine joint par `BroadcastChannel`, `page.on("console")`, et le document lui-même —, et la ligne
dit lequel a vu quoi.

| Situation                        | Canal           | Chromium                                              | Firefox                                                        | WebKit                                                  |
| -------------------------------- | --------------- | ----------------------------------------------------- | -------------------------------------------------------------- | ------------------------------------------------------- |
| chargement du document           | témoin, console | `pageshow` (`persisted` faux)                         | `pageshow` (`persisted` faux)                                  | `pageshow` (`persisted` faux)                           |
| `page.close()`                   | **témoin**      | `pagehide` (`persisted` faux), `visibilitychange`     | rien de la fermeture — le message émis dans `pagehide` se perd | `pagehide` (`persisted` faux), `visibilitychange`       |
| `page.close()`                   | **console**     | `pagehide`, `visibilitychange`                        | `pagehide`, `visibilitychange`                                 | rien de la fermeture — la console se perd avec l'onglet |
| navigation sortante              | document vivant | `pagehide` (`persisted` faux) + `visibilitychange`    | idem                                                           | idem                                                    |
| retour arrière, **sans fenêtre** | document vivant | `pageshow`, `persisted` **faux**                      | `pageshow`, `persisted` **faux**                               | `pageshow`, `persisted` **faux**                        |
| retour arrière, **fenêtré**      | document vivant | `pagehide` puis `pageshow`, `persisted` **VRAI**      | `persisted` faux                                               | `persisted` faux                                        |
| `freeze` / `resume`              | document vivant | **non simulable** (voir ci-dessous)                   | non livré, **par conception** : absent du moteur               | non livré, **par conception**                           |
| onglet réellement CACHÉ          | document vivant | **non simulable** : `visibilityState` reste `visible` | non simulable, idem                                            | non simulable, idem                                     |

**Les trois moteurs livrent `pagehide` à la fermeture d'un onglet, et aucun canal seul ne suffit
pour le voir.** Firefox le livre — la console le montre — mais le message qu'un écouteur diffuse
pendant `pagehide` n'atteint pas un témoin de la même origine ; WebKit fait l'inverse. Un événement
qu'un canal ne rapporte pas n'est pas « non livré » : il est « **non observé par ce canal** ».

**Et le canal du témoin PORTE, sur les trois** : le `pageshow` que le sujet diffuse à son chargement
arrive au témoin sur Chromium, Firefox et WebKit. C'est le TÉMOIN POSITIF du canal, et c'est lui qui
autorise à lire la ligne Firefox comme « le message émis PENDANT `pagehide` se perd » plutôt que
comme « ce canal ne porte rien ».

#### Le bfcache : ce que le moteur restaure, et ce que l'exécutant permet d'en voir

**TROIS pièges de harnais, tous nommés** — la première rédaction de #170 est tombée dans les trois
et publiait « aucun document n'est jamais restauré », ce qui était FAUX (constat 2 de la revue de
sécurité de la PR #177) :

1. **`--disable-back-forward-cache`**, posé par Playwright sur Chromium, retiré par
   `playwright.fins-d-onglet.config.mjs` et là seulement. Nécessaire, pas suffisant ;
2. **le mode SANS FENÊTRE.** Sans fenêtre, Chromium ne restaure rien — pas même une page statique
   sans script — et rend `masked`, qui est un **refus de dire** et non une raison. Le projet
   `chromium-fenetre` rejoue donc les épreuves de bfcache avec une vraie fenêtre ; `ci.yml` lui
   donne un affichage par `xvfb-run --auto-servernum`, et sans affichage le projet n'est pas déclaré
   **et le dit sur la sortie standard** ;
3. **la sonde elle-même.** Un `BroadcastChannel` ouvert bloque le bfcache : fenêtré,
   `notRestoredReasons` rend `broadcastchannel-message` sur les documents que l'observatoire complet
   instrumente. Ces épreuves emploient donc un observateur LÉGER, dont le journal vit dans
   `sessionStorage` — le seul stockage qui survive au rechargement que le produit déclenche.

Relevé du **2026-09-09**, une fois les trois retirés. `notRestoredReasons` n'est exposé que par
Chromium ; `null` y signifie « restauré », mais aussi « cette navigation n'était pas un retour
arrière » — le signal qui fait foi est donc `pageshow.persisted`, et c'est lui que la colonne
publie.

| Document mesuré                          | Chromium FENÊTRÉ            | Chromium sans fenêtre | Firefox      | WebKit                               |
| ---------------------------------------- | --------------------------- | --------------------- | ------------ | ------------------------------------ |
| page NUE, sans instrumentation bloquante | **restauré**, 1 chargement  | non — raison `masked` | non restauré | non restauré                         |
| coquille, coffre VERROUILLÉ              | **restauré**, 2 chargements | non — `masked`        | non restauré | non restauré                         |
| coquille, coffre OUVERT                  | **restauré**, 2 chargements | non — `masked`        | non restauré | **indisponible** — rien ne s'y ouvre |
| avec un écouteur `beforeunload` armé     | **restauré**, 1 chargement  | non — `masked`        | non restauré | non restauré                         |

**Ce que ces lignes disent, et il faut les lire dans les deux sens.**

- **Chromium restaure la coquille**, y compris sous sa politique `no-cache` — mesuré : ce n'est pas
  l'en-tête qui décide ici. Le chemin `pageshow` restauré du produit est donc un **comportement
  mesuré**, et non une garde de principe : le document revient avec son cadre applicatif, la
  coquille RECHARGE, et elle revient `verrouille` en **deux chargements** sans qu'une dérivation
  soit partie. C'est l'épreuve maîtresse de la tranche ;
- **un écouteur de `beforeunload` n'a PAS rendu le document inéligible** sur ce Chromium. La
  croyance inverse est répandue ; elle est ici mesurée fausse, et c'est une raison de plus pour que
  la coquille ne DÉPENDE d'aucune inéligibilité ;
- **Firefox et WebKit ne restaurent rien sous ce harnais** et n'exposent pas `notRestoredReasons`.
  Ils ne sont mesurés que SANS fenêtre — le projet fenêtré est celui de Chromium —, si bien que la
  ligne dit « non restauré sur cet exécutant » et rien de plus. Ce qu'un vrai Firefox ou un vrai
  Safari font du bfcache reste hors de ce dossier.

Le témoin NÉGATIF, lui, tourne sur les trois moteurs : un `pageshow` non restauré ne déclenche
aucune boucle — la coquille se charge deux fois sur un aller-retour, et pas une de plus.

#### Le gel : demandé, accepté par le protocole, sans effet

Chromium, `Page.setWebLifecycleState({ state: "frozen" })` par une session CDP : la commande est
**acceptée sans erreur** et **ne gèle rien**.

| Grandeur                                                | Relevé                                |
| ------------------------------------------------------- | ------------------------------------- |
| refus du protocole                                      | aucun                                 |
| `freeze` / `resume` livrés                              | **non**                               |
| battements de 200 ms comptés pendant 6 s de gel demandé | **≈ 35** (35, puis 36 à la relecture) |
| plus grand trou entre deux battements                   | **≈ 200 ms** (206 ms, puis 216 ms)    |
| retard d'une minuterie de 2 s échue pendant le gel      | **quelques ms** (6 ms, puis 1 ms)     |
| `document.visibilityState` avant le gel                 | `visible`                             |

Ce sont des grandeurs d'EXÉCUTION, relevées deux fois le 9 septembre 2026 : ce qui se reproduit est
l'ordre de grandeur, jamais la décimale. Le battement est le **témoin positif** : la page exécutait
du code pendant toute la mesure, si bien que l'absence de `freeze` ne peut pas se lire « le canal
n'a rien vu ». La cause est mesurée elle aussi — un moteur ne gèle qu'un onglet CACHÉ, et **aucun
moteur n'en cache un sous Playwright** : `document.visibilityState` reste `visible` sur les trois, y
compris après `bringToFront()` d'un second onglet, en mode fenêtré comme en mode sans fenêtre, avec
`Emulation.setFocusEmulationEnabled` à faux, avec une fenêtre minimisée par
`Browser.setWindowBounds`, et dans un contexte persistant.

#### Ce que le harnais ne simule PAS, chaque ligne avec son motif

| Ce qui n'est pas simulé                      | Motif                                                                |
| -------------------------------------------- | -------------------------------------------------------------------- |
| la mise en veille du système                 | rien dans Playwright ne la provoque                                  |
| l'éviction ou le « discard » d'un onglet     | idem ; l'imiter par une fermeture mesurerait la fermeture            |
| un `freeze` livré SPONTANÉMENT par le moteur | le gel DEMANDÉ ne survient déjà pas (ci-dessus)                      |
| un onglet réellement caché                   | `document.hidden` reste faux sur les trois moteurs, quoi qu'on tente |
| une restauration hors Chromium fenêtré       | Firefox et WebKit ne restaurent rien sous ce harnais (ci-dessus)     |
| la mort du processus de rendu                | `Page.crash` n'est pas exposé par le harnais                         |

Aucune case n'est vide : ce qui n'est pas mesuré est **écrit comme tel**, et les chemins que cela
laisse hors d'atteinte sont tenus par `tests/unit/coquille-fins-d-onglet.test.mjs` et par les
quatorze mutants de `node tools/muter-gardes-fins-d-onglet.mjs`.

### Ce que la COQUILLE fait de cette matrice (#163, ADR 0030)

La sonde publie une matrice ; la coquille, elle, décide d'un démarrage. Depuis #163 elle mesure ses
capacités **dans son propre document, sous la CSP servie** — sans l'exemption dont la sonde jouit
(`tools/serve-headers.mjs`) —, et elle en tire deux verdicts distincts :

- **exigée** — WebCrypto, WebAssembly, Worker de module, `MessageChannel`, `structuredClone`. Leur
  absence arrête le démarrage, avec `VAULT_COQUILLE_CAPACITE_MANQUANTE` et le nom de ce qui manque ;
- **facultative** — `navigator.credentials` et `navigator.storage.getDirectory`. La ligne « OPFS :
  `navigator.storage.getDirectory()` » de la matrice ci-dessus est marquée **obligatoire** pour le
  PRODUIT, et la coquille la traite néanmoins comme facultative au DÉMARRAGE : son absence est déjà
  rendue comme l'état `indisponible` par le Worker de confiance. L'exiger deux fois ferait
  disparaître, sur WebKit, la frontière d'origine, les dix refus et l'interface que #161 et #162 y
  mesurent — c'est-à-dire tout ce qui reste mesurable sur ce moteur.

### Ce que SERVIR l'application demande aux moteurs (#192, ADR 0038)

Le chemin servi a deux moitiés, et elles n'exigent pas la même chose du moteur :

| Ce qui est mesuré                                                       | Chromium | Firefox                                               | WebKit                   |
| ----------------------------------------------------------------------- | -------- | ----------------------------------------------------- | ------------------------ |
| la FRONTIÈRE du relais (refus typés, dix refus inchangés, cadre retiré) | mesuré   | mesuré                                                | mesuré                   |
| un Service Worker de MODULE dans le cadre encadré                       | mesuré   | mesuré (sans machine virtuelle)                       | non mesuré               |
| le ROUTAGE : deux coffres, un onglet hors coffre, un leurre             | mesuré   | mesuré                                                | déclaré : aucun courtier |
| une page Rails RÉELLE servie dans le cadre                              | mesuré   | **impossible : Rails ne répond jamais dans le guest** | impossible : aucun OPFS  |

**Deux conduites de Firefox, mesurées par `tests/browser/coquille-deux-coffres.spec.mjs`** (13
septembre 2026), et le produit en tient compte : un SECOND courtier chargé après l'activation du
Service Worker n'est pas pris sous son contrôle de lui-même — son cadre ne s'ouvrait jamais —, et il
le DEMANDE désormais au Service Worker actif (`cadre.reclamer`) ; et le Service Worker enregistré
depuis le cadre est PARTITIONNÉ sous le site de la coquille, si bien qu'un onglet de premier rang
sur l'origine applicative n'en a aucun et va au réseau, là où Chromium le contrôle et refuse
(`CADRE_CLIENT_SANS_COURTIER`). Aucune des deux issues n'est « servi par le coffre ouvert ».

La première ligne est mesurée sur les trois moteurs, et c'est possible parce que le refus du relais
est calculé sur le TYPE reçu, **avant** que le moindre état soit consulté (ADR 0028) : un moteur
sans OPFS rend exactement les mêmes codes qu'un moteur qui en a.

Les deux autres sont liées, et l'écart est daté. Sous **Firefox**, Rails n'a jamais répondu à
`/vault/health` dans le guest : deux tentatives, deux budgets — à 300 s, « le pont a refusé la
requête : application-injoignable (code 7) » ; à 900 s, « aucune réponse à GET /vault/health en 5000
ms ». Le pont série RÉPOND d'abord — donc le guest tourne et son Python vit — puis se tait ; Puma
n'écoute jamais. **La cause de la première moitié est établie, et ce document la publiait déjà** :
Firefox paie six fois le prix de Chromium sur v86 (#74, reconfirmé le 12 septembre 2026 : invite du
guest à 3 852 ms sous Chromium, 22 982 ms sous Firefox, soit 5,97×) ; un boot Rails qui répond à
`/vault/health` en 106 s sous Chromium en demande donc environ 633 s — dix minutes — sous Firefox,
et le premier budget essayé, cinq minutes, était structurellement trop court. Ce qui reste
INEXPLIQUÉ est le silence du pont observé au second essai, à quinze minutes (« aucune réponse à GET
/vault/health en 5000 ms »). Tant qu'aucune page n'y est servie, ce que ce moteur ferait d'un
Service Worker de module dans un cadre encadré n'est pas mesuré non plus.

**Le parcours guidé (#193, ADR 0040) en tire sa conduite.** Sous Firefox, l'étape 4 du parcours
guidé n'aboutit pas dans cette version : la machine virtuelle y tourne environ six fois plus
lentement que sous Chromium, et Rails n'y a jamais répondu (ADR 0038) ; le parcours le dit avant
toute attente et propose Chrome ou Edge. Le moteur est lu par `moteurProbable`
(`src/coquille/attente-annoncee.mjs`) ; l'écran de l'étape 4 n'offre alors ni « Démarrer », ni
d'étape qui exige l'application, et aucune conduite n'envoie vers Firefox
(`tests/unit/coquille-parcours-conduites.test.mjs`). Les étapes 1 à 3 y sont jouées par
`tests/browser/coquille-parcours.spec.mjs`.

Sous **WebKit**, aucun volume ne s'ouvre (`VAULT_STORAGE_UNSUPPORTED`), donc aucun guest ne boote
sur un disque : la question ne s'y pose pas.

**Ce que la coquille fait d'un moteur qui refuse le Service Worker** : rien de fatal. Le courtier le
DIT dans son relevé (`coquilleDeCadre.serviceWorker: "refuse:…"`), et le document reste ce qu'il
était — il s'annonce, tient son port, demande l'état. Aucune page n'apparaît, et c'est un fait de
compatibilité, pas une panne.

### `Cross-Origin-Opener-Policy` : mesuré sur les trois moteurs

Servi seul (sans COEP) sur l'origine de confiance depuis #163, et son EFFET est relevé plutôt que
supposé — `tests/browser/entetes-durcissement.spec.mjs`, sur Chromium, Firefox et WebKit :

| Manipulation                                                                | Chromium | Firefox | WebKit  |
| --------------------------------------------------------------------------- | -------- | ------- | ------- |
| fenêtre **inter-origine** ouverte depuis la coquille : `window.opener`      | nul      | nul     | nul     |
| fenêtre **même origine**, même politique : `window.opener` (témoin positif) | présent  | présent | présent |
| fenêtre inter-origine ouverte **sans** l'en-tête (témoin négatif)           | présent  | présent | présent |

Les trois moteurs l'honorent donc de la même façon, et il n'y a rien à déclarer d'un moteur qui ne
l'appliquerait pas. La ligne du milieu n'est pas un défaut : COOP compare deux documents avant de
couper, et deux documents de la même origine portant la même politique restent liés — c'est ce que
la directive dit, et c'est ce qui montre que la sonde sait lire un opener quand il y en a un.

### Lecture des verdicts notables

- **`storagePersist` refusé sous Chromium et Firefox — mais pas pour la même raison.** Le verdict de
  la colonne est celui que la SONDE rend ; ce que chaque moteur fait, lui, est ci-dessous. Relevé du
  **9 septembre 2026** (#168), dix essais par configuration, Playwright 1.62.1 **sans fenêtre**,
  Windows 11, sur `/vm/budget.html` de l'origine de confiance :

  | Configuration                                                    | `persist()` rend | Délai       | `permissions.query("persistent-storage")` |
  | ---------------------------------------------------------------- | ---------------- | ----------- | ----------------------------------------- |
  | Chromium, nu                                                     | `false`          | 0–1 ms      | `prompt`                                  |
  | Firefox, nu                                                      | **rien**         | > 15 000 ms | `prompt`                                  |
  | Firefox, nu, **après un clic réel**                              | **rien**         | > 15 000 ms | `prompt`                                  |
  | Firefox, `dom.storageManager.prompt.testing` + `…allow` **vrai** | `true`           | 6–8 ms      | `prompt`                                  |
  | Firefox, `dom.storageManager.prompt.testing` + `…allow` **faux** | `false`          | 0–2 ms      | `prompt`                                  |
  | WebKit, nu                                                       | `TypeError`      | 0–11 ms     | non interrogeable                         |

  Trois conséquences. **Firefox n'attend pas un geste** : un clic réel précédant l'appel ne change
  rien ; il attend une RÉPONSE À SON INVITE, que rien ne peut donner sans fenêtre. La ligne « nu »
  n'est donc pas un refus mais une **indétermination**, et le produit la nomme ainsi : la couche
  budget (`src/vm/storage-budget.mjs`) oppose quatre secondes à `persist()` et rend l'état `pending`
  au-delà, que la conduite de l'[ADR 0006](decisions/0006-conduite-refus-persistance.md) traduit en
  `ATTENTE_RESOLUTION` / durabilité `INCONNUE`. La sonde de compatibilité, elle, a sa propre borne
  (quatre secondes également) et range cette indétermination sous `denied`, avec le détail « demande
  laissée en attente d'une interaction utilisateur » : c'est le vocabulaire d'un contrat de sonde à
  trois verdicts, qui ne connaît pas « indéterminé ». **Enfin, WebKit 26.5 n'exposait pas
  `persist()`** : c'était une absence, jamais un refus, et le produit rendait `unsupported`. WebKit
  27.2 l'expose et rend `false` : le produit rend `denied` (voir la section sur WebKit 26.6 et
  suivants).

  La capacité reste facultative : Vault doit fonctionner sans persistance accordée et savoir la
  demander plus tard. Ce que ce relevé ne dit pas : ce qu'un Firefox FENÊTRÉ fait de l'invite quand
  un humain peut y répondre.

- **`performance.memory` absent hors Chromium.** Verdict `unsupported`, sans erreur : l'API est une
  extension propriétaire et ne peut pas servir de base à un budget mémoire portable.
- **WebAuthn présent dans les trois moteurs, y compris WebKit.** Attention au piège de détection :
  WebKit expose `PublicKeyCredential` comme un **objet**, pas comme une fonction. Tester
  `typeof === "function"` publie un faux négatif. La sonde accepte donc une fonction ou un objet non
  nul pour un objet d'interface, et réserve `typeof === "function"` aux méthodes, qui doivent être
  appelables. Voir `src/compat/host-api.mjs`.
- **Toutes les mesures sont prises en contexte sécurisé et isolé.** `agent.isSecureContext` et
  `agent.crossOriginIsolated` figurent dans chaque rapport. C'est ce qui permet d'affirmer que
  l'absence de `navigator.storage` sous WebKit est bien une absence d'API, et non la conséquence
  d'un contexte non sécurisé.
- **SharedArrayBuffer et `Atomics.wait` disponibles partout, mais seulement en contexte isolé.** La
  sonde sert la page avec `Cross-Origin-Opener-Policy: same-origin` et
  `Cross-Origin-Embedder-Policy: require-corp`. Sans ces en-têtes, `SharedArrayBuffer` disparaît des
  trois moteurs. **Cela ne rend pas l'isolation obligatoire pour la distribution** : une version
  antérieure de cette page l'affirmait, sans mesure à l'appui. Le spike #41 a établi que personne
  n'utilise ces primitives — ni dans le dépôt, ni dans v86 épinglé, dont la mémoire WebAssembly
  n'est pas partagée — et l'[ADR 0010](decisions/0010-isolation-multi-origine.md) décide de ne pas
  poser l'isolation. La sonde continue de la poser parce qu'elle **mesure** ces primitives ; mesurer
  n'est pas dépendre.

## WebKit 26.6 et suivants : l'OPFS est exposé, mais REJETÉ en contexte éphémère (#231)

Relevés du **18/11/2026**, Linux x86_64, Node 22, contexte éphémère (`browser.newContext()`, le
contexte par défaut de Playwright) :

| Playwright | WebKit (build)  | `await navigator.storage.getDirectory()` | `persist()` |
| ---------- | --------------- | ---------------------------------------- | ----------- |
| 1.62.1     | 26.5 (2336)     | fonction **absente** (`undefined`)       | absent      |
| **1.63.0** | **26.6 (2359)** | **rejet `UnknownError`**                 | `false`     |
| 1.64.0     | 27.2 (2370)     | rejet `UnknownError`                     | `false`     |
| 1.65.0     | 27.2 (2388)     | rejet `UnknownError`                     | `false`     |

**Le rejet mesuré, mot pour mot :** nom `UnknownError`, message « The operation failed for an
unknown transient reason (e.g. out of memory). », rendu par la page comme par un Worker dédié. Le
message parle lui-même d'une raison **passagère** : le moteur ne dit pas si l'indisponibilité est
durable, et le produit ne le prétend pas. Les suites WebKit passent sous Playwright **1.64.0**, qui
est le verrou de la CI (voir « Firefox 159 », plus bas) ; la matrice « mesurée » plus haut date du
23/08/2026 (Playwright 1.62.1, WebKit 26.5) et n'est pas réécrite.

**Reproduction du critère de #231 (Playwright 1.63.0, WebKit 26.6 v2359), 18/11/2026, x86_64, Node
22.23.5.** `playwright test --project '*webkit*'` sur `main` (f619be5) : **76 rouges, 45 verts, 32
sautés** (39,7 min, 09:04–09:44 UTC) — même répartition que sous 1.65.0 : `data-coquille` attendu
`prete`, reçu `erreur` ; `#deverrouillage-moyens` vide ; `VAULT_STORAGE_SUPPORT_FAILURE` au lieu de
`VAULT_STORAGE_UNSUPPORTED` ; table de persistance ; sondes de banc. Avec le correctif (`c635323`,
mêmes conditions) : **122 verts, 0 rouge, 32 sautés** (2,6 min) ; fins d'onglet 11 verts, apparence
22, compat 3. Les 32 sautés sont ceux de `main`, aucun n'est nouveau. Non reproduit : rien — la
cause (rejet `UnknownError` en contexte éphémère) est la même qu'observée sous 1.65.0, la sonde
minimale le confirme sous 26.6 (rejet identique, `persist()` rend `false`).

Détail sous WebKit 27.2 (1.65.0), contexte éphémère contre contexte persistant
(`launchPersistentContext`) — **non mesuré sous 26.6** pour le contexte persistant :

| Question                                                  | WebKit 27.2, éphémère    | WebKit 27.2, persistant            |
| --------------------------------------------------------- | ------------------------ | ---------------------------------- |
| `typeof navigator.storage.getDirectory`                   | `function`               | `function`                         |
| `await navigator.storage.getDirectory()` (page ET Worker) | **rejet `UnknownError`** | aboutit                            |
| `createSyncAccessHandle()` dans un Worker                 | —                        | aboutit (`readwrite-unsafe` aussi) |
| `navigator.storage.estimate()`                            | quota 1000 Mio           | quota 1000 Mio                     |

**Ce que le produit en tire** (ADR
[0047](decisions/0047-un-rejet-transitoire-du-stockage-n-est-pas-une-absence.md), qui amende la
décision 6 de l'[ADR 0029](decisions/0029-deverrouillage-dans-la-coquille.md)) : un `typeof` ne dit
plus si le moteur offre l'OPFS, et **un `UnknownError` n'est pas une absence** — le message du
moteur parle d'une raison transitoire. Le Worker de confiance **appelle** `getDirectory()` au
démarrage (`src/vm/sonde-du-stockage.mjs`), **réessaie trois fois, à 100 ms d'intervalle**, puis
répond : l'état, l'inventaire et chaque geste attendent la conclusion de la sonde. Coût mesuré le
18/11/2026 sous WebKit 26.6 et 27.2 en contexte éphémère : chaque appel rend en 0 à 1 ms, le rejet
est constant (8 essais sur 8, étalés sur 800 ms) ; le coût est le seul délai, **200 ms** au
démarrage.

| Verdict de la sonde | Cause                                                     | État publié    | Refus d'un geste                          |
| ------------------- | --------------------------------------------------------- | -------------- | ----------------------------------------- |
| `atteignable`       | `getDirectory()` aboutit, à n'importe lequel des essais   | `verrouille`   | —                                         |
| `absente`           | fonction manquante ; `SecurityError`, `TypeMismatchError` | `indisponible` | `VAULT_STORAGE_UNSUPPORTED`               |
| **`indetermine`**   | `UnknownError` persistant après les essais                | `indetermine`  | **`VAULT_STORAGE_INDETERMINE`**           |
| `panne`             | tout autre rejet : quota, état invalide, erreur inconnue  | `indetermine`  | **son code précis**, jamais `UNSUPPORTED` |

`VAULT_STORAGE_INDETERMINE` dit « le stockage du navigateur est inaccessible pour l'instant, cause
non établie » : il **n'affirme aucune absence**, ne conseille pas d'emblée de changer de navigateur,
et est **réessayable** — un geste ou une demande d'inventaire présentés tant que l'état est
`indetermine` relancent la sonde, et si elle aboutit le coffre redevient `verrouille` sans
rechargement. L'**inventaire** est alors INCONNU, non vide : le parcours dit « le stockage ne répond
pas pour l'instant », n'offre ni création ni moyen d'ouverture, et propose « Réessayer » (ADR 0047).
Avant ce correctif la coquille passait en `data-coquille="erreur"` sur WebKit ≥ 26.6 (47 épreuves
rouges sous 1.63.0 en CI, 76 sous 1.65.0 en local). Un contexte persistant, lui, ouvre un volume :
si Safari se comporte ainsi, le refus du volume est une propriété de la SESSION et non du moteur.
**Cela n'a pas été mesuré sur un vrai Safari** (#40) ; l'assimilation « contexte éphémère de
Playwright = navigation privée de Safari » est une hypothèse, que le produit ne fait pas : il ne dit
rien du contexte, seulement ce qu'il a vu.

**La sonde de capacités ne suit pas encore.** Sous WebKit ≥ 26.6 éphémère, `opfsGetDirectory` et
`opfsSyncAccessHandle` valent `error` (`UnknownError`), non `unsupported` : le verdict Vault de la
sonde est `candidat` (« mesure non concluante », règle de `src/compat/`) et non `refusé`. Ce choix
de prudence de la sonde — un nom d'erreur inconnu n'est pas classé — n'est pas modifié ici ; il est
suivi par #306. Le produit, lui, ne tranche pas non plus : il dit « indéterminé ».

**Persistance** (note datée de l'[ADR 0006](decisions/0006-conduite-refus-persistance.md)) : WebKit
27.2 expose `persist()` et rend `false` ; le produit range ce verdict `denied`, non plus
`unsupported`. La table `tests/browser/persistance-attendue.mjs` suit, et l'affirmation « WebKit
n'expose pas `persist()` » de « Lecture des verdicts notables » vaut pour WebKit 26.5 seulement.

**Un `await` de premier niveau dans un Worker module perd les premiers messages — sur les TROIS
moteurs.** Mesuré le 18/11/2026 (Chromium 158, Firefox 159, WebKit 27.2) : un Worker module dont le
script attend (`await` d'une minuterie de 300 ms, ou de `getDirectory()`) avant de poser
`self.onmessage` ne répond à AUCUN message envoyé par la page juste après sa construction (aucune
réponse en 5 s) ; le même Worker sans `await` de premier niveau répond immédiatement. Ce n'est pas
propre à WebKit — une première lecture de cette PR l'avait cru. La conséquence pour le produit : la
sonde de l'OPFS du Worker de confiance (`public/runtime-worker.mjs`) est une promesse, attendue par
chaque réponse qui en dépend (`surMessagePrivilegie`, `publierLEtat`), jamais un `await` de module,
sans quoi la poignée de main de la coquille reste muette (`data-coquille` figé sur `demarrage`, puis
`worker-mort`).

**Observé, non éprouvé :** `PublicKeyCredential` se déclare `function` sous WebKit 27.2 (objet sous
26.5) ; la sonde le range `supported` dans les deux cas.

## Firefox 159 (Playwright 1.65.x) : le processus de contenu plante sous axe (#231)

Le verrou passe à **Playwright 1.66.1** (#309), qui livre Firefox 162.0.1 (build **1589**), Chromium
161.0.8219.4 (build **1260**) et WebKit 27.2 (build **2413**) sous Linux. L’exclusion de Playwright
1.65.x est retirée de Dependabot.

Le 31/12/2026, sur Linux x86_64 avec Node 24 et axe 4.14.0, la sonde ci-dessous a reproduit le
SIGSEGV trois fois sur trois avec Playwright 1.65.1 (build 1572). Avec Playwright 1.66.1 (build
1589), les trois analyses se sont terminées sans violation. Chaque passage utilise un navigateur
neuf et un contexte explicite.

Relevé du **18/11/2026**, Linux x86_64, Node 22, `@axe-core/playwright` 4.14.0 (axe-core 4.14) :

| Playwright              | Firefox (build)  | Apparence Firefox (`parcours.spec.mjs`)        |
| ----------------------- | ---------------- | ---------------------------------------------- |
| 1.64.0                  | 157.0 (**1555**) | verte (81 verts sur les trois moteurs)         |
| 1.65.0 et 1.65.1        | 159.0 (**1572**) | **10 rouges** : `frame.evaluate: Page crashed` |
| 1.66.0-alpha-2026-11-18 | (**1578**)       | pas de plantage (sonde minimale ci-dessous)    |

**Ce qui plante** : le processus de contenu de Firefox (SIGSEGV, `process … exited on signal 11`),
pendant `AxeBuilder.analyze()`, sur la page du parcours (`/index.html`, étape « Créer votre coffre
»). Les règles axe qui lisent le rôle ou le nom accessible (`aria-allowed-attr`,
`aria-conditional-attr`, `aria-prohibited-attr`, `label-content-name-mismatch`,
`nested-interactive`, `target-size`) sont celles qui plantent, une à une.

**Reproduction minimale** (sur la page du produit ; **pas autonome** : une page triviale — `<main>`,
un bouton, un `fieldset` — ne plante pas) : charger la page du parcours sous Firefox, attendre le
titre « Créer votre coffre », puis, dans un ordre ou dans l'autre, (1) une opération du moteur de
rôles de Playwright qui calcule des noms accessibles — `locator("#parcours").ariaSnapshot()` ou
`expect(getByRole("heading", { name: … })).toBeVisible()` — et (2)
`new AxeBuilder({ page }).analyze()`. Mesures : `ariaSnapshot()` puis axe plante ; axe puis
`ariaSnapshot()` plante ; axe seul, `ariaSnapshot()` seul, `getByRole(…).waitFor()` puis axe, et un
parcours entièrement à sélecteurs CSS puis axe ne plantent pas. Le plantage ne dépend ni de la durée
d'attente, ni de la trace, ni des préférences d'accessibilité de Firefox
(`accessibility.force_disabled` sans effet), ni du nombre d'ouvriers. L'inclusion axe de `#parcours`
seul plante ; chacun de ses enfants seul, non.

**Ce que ce n'est pas** : un défaut du produit (le produit n'est pas en cause : Firefox 157 et le
build 1578 passent la même page), ni de l'oracle d'accessibilité (`outils-d-apparence.mjs`, #290).
**Non établi** : la cause exacte dans Firefox, et si le build 1578 est corrigé ou ne fait que
déplacer le déclencheur (une seule sonde, sans les 81 épreuves d'apparence).

Contourner par des épreuves d'apparence à sélecteurs CSS a été essayé et écarté (8 des 10 épreuves
repassaient, deux restaient rouges, et chaque nouveau `getByRole` avant `verifier` aurait replanté).

## WebKit Playwright n'est pas une qualification Safari

**Le projet `webkit` de Playwright ne qualifie pas Safari.** C'est un build WebKit dédié aux tests,
compilé pour la plateforme hôte, dont la surface d'API diffère de celle du Safari livré par Apple.
La mesure du 2026-08-23 le montre directement : le build WebKit Playwright n'expose pas
`navigator.storage`, donc ni OPFS, ni `FileSystemSyncAccessHandle`, ni `estimate()`, alors que
Safari de bureau les fournit depuis plusieurs versions. L'absence est bien celle de l'API et non
celle d'un contexte sécurisé : `agent.isSecureContext` vaut `true` dans le rapport WebKit.

Ce n'est pas non plus un accident de plateforme : la CI Linux (`ubuntu-latest`, noyau 6.17, Node 22)
produit exactement les mêmes verdicts que la machine Windows de développement, pour les trois
moteurs.

`PublicKeyCredential`, en revanche, **est** exposé par WebKit Playwright — comme un objet et non
comme une fonction. Une première version de cette page l'annonçait absent : c'était un défaut de
détection de la sonde, corrigé depuis, et non une limite du moteur.

Conséquences retenues :

- la ligne « WebKit Playwright » de la matrice décrit **le moteur de test**, pas le produit Safari ;
- Safari reste **candidat** tant que la sonde n'a pas été exécutée sur un vrai Safari macOS ou iOS ;
- un verdict `refusé` sous WebKit Playwright n'autorise aucune annonce publique sur Safari, dans un
  sens comme dans l'autre.

## Reproduire les mesures

```sh
npm ci
npx playwright install chromium firefox webkit
npm run test:compat
# Les fins d'onglet (#170) ont leur propre harnais : il retire `--disable-back-forward-cache` du
# lanceur Chromium, ce qu'aucune autre suite ne doit faire.
npm run test:fins-d-onglet
```

Chaque exécution écrit `reports/compat/<moteur>.json`. Ce dossier est ignoré par git et archivé en
artefact de CI à chaque exécution, réussie ou non, sous le nom `rapports-compatibilite`. Les
verdicts ci-dessus ont été reproduits à l'identique par cet artefact sous `ubuntu-latest` et
Node 22. La fixture versionnée `tests/fixtures/compat/reference-report.json` sert uniquement de
rapport de référence pour valider le schéma ; elle n'engage aucun verdict, comme l'explique
`tests/fixtures/compat/README.md`.

## Déverrouillage : Argon2id et WebAuthn PRF (#22)

Mesures produites par `npm run test:deverrouillage` le **2026-08-28**, sur les trois mêmes moteurs
et la même machine. Elles portent sur ce dont le déverrouillage dépend, et **rien n'y est promis là
où rien n'est mesuré**.

| Élément mesuré                                                | Chromium 151 |     Firefox 153     |         WebKit 26.5          |
| ------------------------------------------------------------- | :----------: | :-----------------: | :--------------------------: |
| Artefact Argon2 servi depuis `/vendor/`, empreinte conforme   |   conforme   |      conforme       |           conforme           |
| Vecteurs RFC 9106 § 5.1 et § 5.3 rejoués par le binaire servi |    exacts    |       exacts        |            exacts            |
| Dérivation `phrase` → ouverture d'un volume réel              |   mesurée    |       mesurée       |     refusé (OPFS absent)     |
| `navigator.credentials` dans un Worker dédié                  |    absent    |       absent        |            absent            |
| Authentificateur virtuel PRF pilotable (CDP `hasPrf`)         |     oui      |         non         |             non              |
| (a) PRF indisponible à l'enregistrement → refus typé          |   mesurée    | mesurée (`ANNULEE`) | mesurée (`PRF_INDISPONIBLE`) |
| (b) extension ignorée à l'assertion → refus DISTINCT          |   mesurée    |     non mesurée     |         non mesurée          |
| (c) annulation → `VAULT_DERIVATION_ANNULEE`, sans compteur    |   mesurée    |     non mesurée     |         non mesurée          |
| Dérivation `phrase` calibrée, p50 (deux exécutions)           | 363 – 364 ms |  2 136 – 2 141 ms   |         324 – 329 ms         |

### Ce que cette matrice ne promet pas

- **PRF n'est mesuré de bout en bout que sous Chromium.** L'authentificateur virtuel se pilote par
  CDP, protocole propre à ce moteur. Sur Firefox et WebKit, le chemin du produit est exercé JUSQU'À
  L'APPEL — `navigator.credentials.create` est réellement invoqué — et c'est le **refus typé** qui
  est vérifié ; les conduites (b) et (c) y sont explicitement ignorées, motif écrit dans le relevé
  de l'épreuve. Les lignes « non mesurée » ne disent pas « ne fonctionne pas » : elles disent que ce
  dépôt n'en sait rien ;
- **aucun authentificateur RÉEL n'est mesuré.** Un authentificateur virtuel répond instantanément et
  accepte tout ; il ne dit rien de la disponibilité de `prf` sur un Touch ID, une clé USB ou un
  Android. La ligne « pilotable » mesure l'outillage de test, pas la plate-forme ;
- **les deux refus de la ligne (a) diffèrent, et c'est une mesure.** Sans authentificateur, Firefox
  rend `UnknownError` — traduit en `VAULT_DERIVATION_ANNULEE`, puisque le navigateur ne distingue
  pas « personne n'a répondu » de « l'utilisateur a refusé » — là où WebKit rend une créance
  dépourvue de résultat `prf`, donc `VAULT_DERIVATION_PRF_INDISPONIBLE`. Les deux sont typés, aucun
  n'est un plantage, et aucun n'est une dégradation silencieuse ;
- **WebKit refuse le volume, pas la dérivation.** Son absence d'OPFS synchrone dans un Worker
  (mesurée depuis #6) empêche l'ouverture d'un volume, pas le calcul d'Argon2id : les vecteurs y
  sont rejoués comme ailleurs, et le scénario de volume y EXIGE le refus typé
  `VAULT_STORAGE_UNSUPPORTED` ;
- **WebAuthn refuse une adresse IP comme `rpId`.** L'origine de confiance du banc est
  `http://127.0.0.1:4173` ; les trois épreuves PRF joignent donc le même serveur par le nom
  `localhost`. C'est une contrainte de la spécification WebAuthn, et non un choix de topologie — en
  production l'origine de confiance porte un vrai domaine.

### Argon2i, mesuré et non servi

L'artefact vendu calcule Argon2**i** JUSTE mais à un coût pathologique : **14,9 s pour m = 32 Kio, t
= 1, p = 1**, là où Argon2id coûte **2 ms** sur les mêmes paramètres. Le vecteur RFC 9106 § 5.2 ne
rend pas la main dans un budget d'épreuve. La variante est donc refusée par le produit — un chemin
qui paraît normal et gèle l'onglet vaut moins qu'un refus —, le vecteur reste dans le document figé
avec `rejoue: false` et son motif, et le déverrouillage n'emploie qu'Argon2id, que la RFC 9106
recommande par défaut.

## Frontière d'origine

Mesures produites par `npm run test:browser:moteurs -- chromium,firefox,webkit` le **2026-08-23**,
sur les mêmes moteurs et la même machine que la sonde de capacités. Le protocole complet est dans
`docs/spikes/0035-topologie-origine-de-confiance.md`.

| Constat                                                             | Chromium |       Firefox        |        WebKit         |
| ------------------------------------------------------------------- | :------: | :------------------: | :-------------------: |
| Origine distincte : les onze tentatives visant la coquille échouent |   oui    |         oui          |          oui          |
| Même origine sans sandbox : les mêmes tentatives aboutissent        |   oui    |         oui          | oui, hors sondes OPFS |
| CSP `frame-src` observable par `securitypolicyviolation`            |   oui    |         oui          |          oui          |
| Iframe inter-origine sans COEP refusée sous `require-corp`          |   oui    | oui, non instrumenté |          oui          |
| Iframe inter-origine avec COEP : hérite de l'isolation              | **non**  |   cadre non chargé   |        **oui**        |

Deux écarts méritent attention pour la suite :

- **héritage de `cross-origin-isolated` par l'iframe applicative.** Chromium le refuse — la
  fonctionnalité est pilotée par permission, liste par défaut `self` — ce qui prive utilement le
  code applicatif de `SharedArrayBuffer` ; WebKit l'accorde. La question « l'isolation est-elle
  obligatoire pour v86 ? » est tranchée par le spike #4 : **non**, le guest démarre et écrit sans
  isolation. La question « la distribution doit-elle l'imposer ? » l'est par le spike #41 et
  l'[ADR 0010](decisions/0010-isolation-multi-origine.md) : **non plus**. L'écart d'héritage ne se
  réalise donc pas ; il reste à surveiller pour une capacité qui exigerait l'isolation.
- **portée de la politique d'intégration.** Sous `require-corp`, WebKit a refusé le module importé
  par le Worker runtime tant que ce module ne portait pas lui-même la politique. La sonde de
  capacités ne rencontre pas le problème parce que son serveur pose COOP/COEP sur **toutes** ses
  réponses. Les deux mesures disent la même chose : la politique doit être portée par chaque
  artefact du runtime, pas seulement par la page.

La ligne WebKit reste celle du moteur de test, jamais celle de Safari.

## Machine virtuelle v86

Mesures du spike #4, le **2026-08-23**, sur la même machine que les relevés précédents — sauf la
première ligne, remesurée le **2026-08-26** par #74 et repérée par ✱. Émulateur `v86@0.5.432`, guest
Linux 4 / Buildroot i386, runtime dans un Worker dédié de type module.

| Constat                                                              | Chromium 151 | Firefox 153 | WebKit 26.5 |
| -------------------------------------------------------------------- | :----------: | :---------: | :---------: |
| ✱ Guest démarre et écrit depuis un Worker, backend Vault             |     oui      |   **oui**   |   **oui**   |
| Fonctionne sans isolation multi-origine (`crossOriginIsolated` faux) |     oui      |      —      |      —      |
| `scheduler.postTask` disponible en page                              |     oui      |     oui     |   **non**   |
| Worker imbriqué `blob:` sous `worker-src 'self'`                     |    refusé    |   refusé    |   refusé    |
| `WebAssembly.instantiate` sous `script-src 'self'` seul              |    refusé    |   refusé    |   refusé    |
| `WebAssembly.instantiate` sous `'wasm-unsafe-eval'`                  |    admis     |    admis    |    admis    |

La première ligne a changé deux fois. Le spike #4 la laissait « non mesuré » pour Firefox et WebKit
; #52 l'a mesurée à **non** sur les deux, pour deux causes distinctes et étrangères l'une à l'autre
; **#74 la porte à oui sur les trois**, en fournissant la boucle d'ordonnancement de v86 au lieu de
la prendre du moteur. Le relevé est plus bas, § « Démarrage du runtime livré ». Les deux dernières
lignes viennent de `tests/browser/csp-frontiere.spec.mjs`, rattachée à `npm run check`.

**Cette ligne ne promeut aucun statut de la matrice des cibles.** Démarrer l'émulateur n'est pas
persister un volume : WebKit Playwright reste **refusé** parce qu'il n'expose pas OPFS, et Safari
reste **candidat** parce qu'il n'a jamais été mesuré.

Quatre conséquences pour la matrice produit :

- **La CSP de la coquille doit nommer WebAssembly.** Sous `script-src 'self'` seul, les **trois**
  moteurs refusent `WebAssembly.instantiate` — le spike #4 ne l'avait mesuré que sous Chromium. Le
  jeton `'wasm-unsafe-eval'` est admis par les trois ; il n'autorise ni `eval` ni `new Function`
  (ADR 0003, confirmé par l'ADR 0013).
- **v86 a besoin d'un ordonnanceur qui ne soit pas un Worker `blob:`.** Il choisit
  `scheduler.postTask` lorsque l'URL de son contexte contient `use-scheduling-api`, sinon un Worker
  imbriqué créé depuis une URL `blob:` — que `worker-src 'self'` refuse sur les trois moteurs. Ce
  refus ne lève **aucune exception** : le constructeur rend un objet inerte, et l'émulateur ne bat
  jamais. Il reste observable — événement `securitypolicyviolation` sur le document, événement
  `error` sur le Worker —, mais aucun de ces deux canaux n'interrompt l'appelant. Depuis #52, le
  Worker runtime le **dit** : `VAULT_RUNTIME_WORKER_REFUSED` en quelques secondes, avec la raison
  exacte du repli.
- **WebKit n'expose pas `scheduler.postTask`, et démarre quand même depuis #74.** Sous la CSP
  servie, v86 n'y avait aucune boucle d'ordonnancement : ni `postTask`, ni Worker imbriqué `blob:`.
  La boucle fournie par Vault comble l'absence, et le guest atteint son invite en **6,2 s**. Le
  statut de WebKit Playwright reste **refusé** pour une raison indépendante et déjà mesurée : OPFS
  absent. **Ce que WebKit expose change alors de nature, et du code étranger doit le savoir** : dans
  un Worker runtime de Vault, il porte depuis #74 un `scheduler` **partiel** — `{ postTask }` seul,
  plus `yield` là où le moteur l'expose — au lieu d'aucun `scheduler`, si bien qu'y déduire les
  capacités du moteur de la seule présence de l'objet est désormais faux (#87).
- **Firefox démarre depuis #74, et la cause de son blocage est nommée.** C'était son implémentation
  **native** de `scheduler.postTask` qui monopolisait le thread du Worker dès que v86 démarrait —
  mesuré par l'[ADR 0013](decisions/0013-csp-de-la-coquille-et-boucle-de-v86.md), qui a aussi montré
  que la CSP n'y était pour rien. La boucle de Vault la remplace, et le guest atteint son invite en
  **22,4 s**.
- **Les 22 s de Firefox sont la vitesse du moteur sur ce guest, pas un défaut de la boucle.** Le
  fait qui le montre est indépendant de notre code : sous une politique qui admet `blob:`, le Worker
  imbriqué **de v86** met le même temps — 21,8 s, reproduit à 21,6 s (ADR 0013). Deux boucles
  différentes, le même ordre de grandeur, six fois Chromium. Ce qui n'est **pas** mesuré, et qu'il
  ne faut donc pas déduire : la cause interne de cet écart dans le moteur. Aucune conclusion du
  dépôt n'en dépend.
- **`SharedArrayBuffer` n'est pas requis** pour démarrer et écrire. L'écart d'héritage de
  `cross-origin-isolated` relevé plus haut ne bloque donc pas le runtime.

### CSP et boucle d'ordonnancement, mesuré sur les trois moteurs

Mesures du **2026-08-26** (`npm run test:csp`). Deux serveurs servent le même contenu, leur CSP ne
diffère que par `worker-src`. Tableau complet et décision :
[ADR 0013](decisions/0013-csp-de-la-coquille-et-boucle-de-v86.md).

| Configuration                                        |  Chromium 151   |     Firefox 153      |     WebKit 26.5     |
| ---------------------------------------------------- | :-------------: | :------------------: | :-----------------: |
| `worker-src 'self'` + `?use-scheduling-api` (servie) | invite en 3,5 s |  thread monopolisé   |     ne bat pas      |
| `worker-src 'self'` + boucle fournie par Vault       | invite en 3,6 s | **invite en 21,5 s** | **invite en 4,8 s** |
| `worker-src 'self' blob:` sans marqueur d'URL        | invite en 3,6 s | **invite en 21,8 s** | **invite en 5,2 s** |

La ligne du milieu est celle que l'ADR 0013 a retenue comme direction. Elle appartenait à #74, pas à
#52, parce qu'elle change le rythme de l'émulateur et se revalide par `npm run test:vm` et
`npm run test:e2e` — ce que la section suivante mesure.

### Démarrage du runtime livré, sur les trois moteurs (#74)

Mesures du **2026-08-26** par `npm run test:vm` (`tests/vm/boot-trois-moteurs.spec.mjs`), sous la
CSP servie et avec le **Worker runtime du produit**, contrôle préalable compris — non plus avec un
banc de mesure. Guest Linux 4 / Buildroot i386, volume de 16 Mio en mémoire, pont de durabilité
posé. Rapports bruts : `reports/vm/boot-trois-moteurs-<moteur>.json`.

| Moteur       | Invite du guest | Tours de boucle | Tours/s | Boucle en place    | Barrière acquittée |
| ------------ | --------------: | --------------: | ------: | ------------------ | :----------------: |
| Chromium 151 |        3 716 ms |           1 368 |     368 | `vault-sur-native` |        oui         |
| Firefox 153  |       22 415 ms |           2 047 |      91 | `vault-sur-native` |        oui         |
| WebKit 26.5  |        6 186 ms |           1 425 |     230 | `vault`            |        oui         |

Trois lectures, et une mise en garde :

- **v86 emprunte bien la boucle posée, et cela est observé, pas supposé.** Le nombre de tâches
  reçues par la boucle est égal, sur les trois moteurs, au compteur de tours de v86 (1 368, 2 047,
  1 425) : chaque tour de l'émulateur est une tâche que Vault a ordonnancée. Une boucle posée mais
  jamais empruntée — l'URL du Worker perdant son marqueur `use-scheduling-api` — se lirait comme
  zéro tâche pour un compteur qui avance ;
- **`vault` contre `vault-sur-native`** dit ce que la boucle a remplacé : une absence sous WebKit,
  l'implémentation du moteur sous Chromium et Firefox. C'est la décision « toujours posée » de l'ADR
  0013 § « Mise en œuvre par #74 ». Conséquence à connaître : **dans un Worker runtime de Vault,
  WebKit expose désormais un `scheduler`** — partiel, `{ postTask }` — là où il n'en exposait aucun.
  Du code qui déduirait des capacités de sa seule présence se tromperait — c'est dit plus haut,
  parmi les conséquences de la matrice produit (#87) ;
- **la boucle affame les minuteries sur un moteur.** Pendant qu'elle enchaîne les tours, WebKit
  n'exécute aucun `setInterval` ni `setTimeout` du Worker — mesuré, table ci-dessous. Les gardes du
  runtime se cadencent donc aussi sur les battements de la boucle ;
- **la barrière durable traverse le backend sur les trois moteurs**, dans l'ordre écriture → flush →
  acquittement. C'est le scénario `barrier` du spike #4, rejoué ici moteur par moteur ;
- **les tours par seconde ne mesurent PAS la vitesse d'émulation.** Un tour ne représente pas la
  même quantité de travail d'une boucle à l'autre : v86 choisit le délai de son prochain tour selon
  ce qu'il lui reste à faire. Sous Chromium, la boucle du moteur produisait 2 144 tours en 3 943 ms
  (544 tours/s) là où celle de Vault en produit 1 368 en 3 716 ms (368 tours/s) — **moins de tours,
  un boot légèrement plus court**. La grandeur comparable reste la durée ; les tours servent à
  distinguer « bat » de « ne bat pas », ce pour quoi ils ont été introduits.

### Ce que la boucle de Vault affame, et ce qu'elle laisse passer (#74)

Mesures du **2026-08-26** par `tests/browser/ordonnancement-famine.spec.mjs`, rattachée à
`npm run check` sur les trois moteurs (six secondes, aucun artefact v86). Une boucle serrée
`postTask({ delay: 0 })` auto-réamorcée tourne pendant cinq secondes, et l'on compte ce qui
traverse.

| Moteur       | Tâches en 5 s | `setInterval` 250 ms | `setTimeout` 500 ms | Messages de la page | Échéance cadencée par la boucle |
| ------------ | ------------: | -------------------: | ------------------- | ------------------: | ------------------------------: |
| Chromium 151 |     1 120 303 |                19/20 | tiré                |                 5/5 |                        1 250 ms |
| Firefox 153  |       594 263 |                19/20 | tiré                |                 5/5 |                        1 000 ms |
| WebKit 26.5  |        61 650 |             **0/20** | **jamais tiré**     |                 5/5 |                        1 000 ms |

Trois conséquences :

- **le port traverse partout.** Une coquille peut parler à un Worker occupé, sur les trois moteurs ;
- **les minuteries, non.** Sous WebKit, la priorité stricte donnée aux messages de port prive le
  Worker de ses minuteries tant que la boucle dure. Une garde posée sur `setTimeout` n'expirerait
  donc pas pendant la plage qu'elle borne — celle où v86 tourne à plein ;
- **une échéance cadencée par la boucle expire partout.** C'est ce dont dépendent, depuis #74, le
  chien de garde du premier tour et les délais de garde des sessions de guest.

Le protocole et les mesures complètes sont dans
[`docs/spikes/0004-backend-de-blocs-v86.md`](spikes/0004-backend-de-blocs-v86.md).

## Isolation multi-origine

Mesures du spike #41, le **2026-08-25**, sur la même machine. La même page et le même Worker runtime
sont servis par deux serveurs dont le seul écart est COOP/COEP, les essais étant entrelacés.

| Constat                                                          | Chromium 151 |  Firefox 153  |  WebKit 26.5  |
| ---------------------------------------------------------------- | :----------: | :-----------: | :-----------: |
| Isolation obtenue en page sous COOP/COEP                         |     oui      |      oui      |      oui      |
| Isolation obtenue dans le Worker sous COOP/COEP                  |     oui      |      oui      |      oui      |
| `SharedArrayBuffer` alloué dans le Worker isolé                  |     oui      |      oui      |      oui      |
| Guest démarre, écrit et franchit sa barrière **sans** isolation  |   **oui**    | non mesurable | non mesurable |
| Guest démarre, écrit et franchit sa barrière **avec** isolation  |   **oui**    | non mesurable | non mesurable |
| `measureUserAgentSpecificMemory` utilisable dans le Worker isolé |   **non**    |  non mesurée  |  non mesurée  |

Coût mesuré sous Chromium, quatre essais entrelacés par condition : **+0,6 %** sur le premier boot
(3 600 ms contre 3 621 ms) et **−0,5 %** sur le temps processeur du rendu. Les écarts par étape du
guest sont sous la résolution de l'instrument, qui scrute la console série toutes les 20 ms.

Les deux moteurs non mesurables le sont pour des raisons **étrangères** à l'isolation, et identiques
dans les deux conditions :

- **WebKit** n'expose pas `scheduler.postTask` : sous `worker-src 'self'`, v86 n'a aucune boucle
  d'ordonnancement (voir plus haut). #52 a tranché la question de CSP qu'il posait — la politique
  n'est pas élargie — et mesuré qu'une boucle fournie par Vault suffirait (ADR 0013) ;
- **Firefox** charge le Worker, l'isole et alloue un `SharedArrayBuffer` — puis son thread cesse
  entièrement de rendre la main dès que v86 démarre. Le pouls émis toutes les 250 ms par le Worker
  n'a produit **aucun battement en 180 s**, avec comme sans isolation. La case « non mesuré » de la
  ligne v86 ci-dessus a donc désormais un diagnostic.

Ces deux cases restent « non mesurable » **après #74**, et c'est délibéré : elles décrivent le
harnais du spike #41 (`npm run test:isolation`), dont le Worker est un banc propre à ce spike et ne
pose pas la boucle de Vault. L'empêchement qu'elles nomment a disparu du **produit** — le § «
Démarrage du runtime livré » le mesure sur les trois moteurs —, mais tant que ce harnais-là n'a pas
été réexécuté, écrire autre chose ici serait une déduction et non une mesure. Rejouer le coût de
l'isolation sur Firefox et WebKit est désormais possible ; ce n'est pas fait.

Le protocole complet est dans
[`docs/spikes/0041-isolation-coop-coep.md`](spikes/0041-isolation-coop-coep.md), la décision dans
l'[ADR 0010](decisions/0010-isolation-multi-origine.md).

## Base de données dans la VM

L'**ADR 0004** est la décision de priorité que la ligne « SQLite dans la VM » attendait : la fixture
de l'invariant durable (#5) utilise SQLite, avec `journal_mode = delete` et `synchronous = extra`
déclarés et vérifiés sur la connexion (`extra` depuis #209 : en `delete`, `full` ne synchronise pas
le répertoire après l'effacement du journal, et une écriture acquittée pouvait être annulée au boot
à froid — ADR 0004, note du 13/09/2026). PostgreSQL n'est pas écarté ; il n'entre pas dans cette
fixture, et sa promotion dépend désormais de #7 et d'une image de référence qui lui soit propre.

Le passage de SQLite à **mesuré** repose sur un fait vérifiable et rien d'autre :
`npm run test:vm:reference` boote l'image de référence à froid, sans instantané, et obtient de
`/vault/invariant` un verdict `conforming` dont le digest de pièce jointe est celui du manifeste.
Comme partout dans ce document, **mesuré** ne veut pas dire supporté : le statut **supporté** exige
le scénario bout en bout du jalon 1, qui couvre fermeture, reprise, export et restauration — aucun
de ces quatre parcours n'est exercé ici.

Ce qui n'est **pas** mesuré, et qu'il ne faut pas déduire de cette ligne :

- la durabilité après coupure réelle à ce niveau-ci. `synchronous = extra` est vérifié ; la preuve
  qu'une écriture acquittée survit au verrouillage immédiat et au boot à froid est portée par
  `tests/e2e/durabilite-du-commit.spec.mjs` (#209), et l'injection de coupures par #7 ;
- la durabilité des écritures d'une application tierce hors SQLite et hors ActiveStorage, que rien
  ne synchronise (#210) ;
- le comportement de PostgreSQL sous i386, jamais exécuté dans ce dépôt ;
- la tenue de SQLite au-dessus du backend de blocs OPFS, qui n'existe pas encore (#4, #6) : le test
  VM utilise le disque en mémoire de v86.

## Applications Rails

Vault ne promet pas encore la compatibilité universelle de RailsBox Live. Une application devient
supportée lorsqu'elle fournit :

- un build reproductible et sans secret ;
- un identifiant et une version immuables ;
- une politique de migration de son volume ;
- une recette E2E de création, fermeture, reprise, export et restauration ;
- un diagnostic des dépendances réseau ou système incompatibles.
