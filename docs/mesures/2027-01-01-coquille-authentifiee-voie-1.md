# Ce que la coquille installée peut vérifier de sa propre mise à jour (#571)

Exploration préalable à l'ADR de la voie 1 (#347), accordée par le propriétaire le 01/01/2027. Aucun
changement du produit. Le banc d'essai, jetable, vit sous
[`tools/spike-coquille-authentifiee/`](../../tools/spike-coquille-authentifiee/) ; il ne touche ni
`public/coquille/`, ni `tools/reserve/`, ni `src/coquille/`.

## Ce que « voie 1 » veut dire

Le propriétaire a retenu, le 01/01/2027 (décision en commentaire sur #347) : confiance à la première
visite (TOFU), puis mises à jour de la coquille **signées et vérifiées**, une version non signée
étant **refusée** pour un coffre à éditeur épinglé. La signature réutiliserait l'identité sans clé
déjà en place pour la distribution (ADR 0059). Ce document établit ce que cette voie protège
réellement dans un navigateur, et ce qu'elle ne protège pas.

## Comment lire ce document

Pour **chaque** question, trois rubriques, et rien n'est mélangé :

- **Prouvé** : une épreuve a été jouée dans un vrai Chromium (et, quand c'est noté, Firefox et
  WebKit de Playwright), avec un témoin — une version signée passe, une version non signée est vue
  ou refusée. L'identifiant de l'épreuve (`A3`, `G1`…) renvoie à
  `tools/spike-coquille-authentifiee/`.
- **Déduit** : tiré d'une norme ou d'un code lu, avec la référence. Pas joué.
- **Non établi** : ni prouvé, ni déductible avec certitude.

Une réponse négative est un résultat, pas un échec.

## Épreuves et moteurs

- Moteurs : Chromium, Firefox et WebKit **de Playwright** (builds `chromium-1248`, `firefox-1555`,
  `webkit-2370`), pas Safari ni les navigateurs réels. Relevés bruts dans
  `tools/spike-coquille-authentifiee/` (rejeu : voir le README). Toutes les épreuves hors `G8`
  tiennent en moins de deux minutes par moteur.
- Le banc parle au Service Worker par `navigator.serviceWorker.ready`, **jamais** par
  `getRegistration`, pour contourner #558 (sous WebKit, `getRegistration` peut répondre à tort
  qu'aucune inscription n'existe). Voir la note sur #558 à la fin.
- La « coquille » du banc est une maquette : une page, un Service Worker aux règles du produit
  (octets re-hachés à chaque service, garde fermée, ni `skipWaiting` ni `clients.claim`), un Worker
  de confiance qui dérive une clé et ouvre un coffre-jouet chiffré (AES-GCM) rangé dans IndexedDB.
  La signature du banc est une paire ECDSA jetable ; elle tient la place de la signature sans clé de
  l'ADR 0059, dont la cryptographie est déjà éprouvée ailleurs (ADR 0059, tranche 2).

## L'attaquant

Un hébergeur compromis **après** la création du coffre : son compte, sa CI de publication, ou
l'hébergeur lui-même. Il sert ce qu'il veut, et peut répondre autrement selon la personne. Il peut :

- servir un **nouveau script de Service Worker** ;
- servir une **page d'accueil différente** (même apparence, autre code) ;
- servir d'**autres en-têtes**, dont `Clear-Site-Data` ;
- choisir sa cible par un cookie, une adresse, un agent.

Il ne connaît pas la phrase, et ne peut pas lire l'OPFS ou IndexedDB d'une autre origine. Tout le
reste du code de la coquille, lui, vient de cet hébergeur.

---

## Question 1 — la coquille installée peut-elle empêcher son propre remplacement ?

**Réponse courte : non.** Le navigateur installe un nouveau script sans consulter le Service Worker
actif, et une coquille déjà piégée a tous les moyens d'une page web ordinaire.

### Prouvé (Chromium, sauf mention ; plusieurs rejouées sur Firefox et WebKit)

- **Le script du SW ne passe pas par le SW actif.** Une navigation ordinaire fait relire `/sw.mjs` à
  l'hébergeur ; la requête porte `Service-Worker: script` et `Sec-Fetch-Dest: serviceworker`.
  L'hébergeur la reconnaît donc et peut répondre autrement que pour la page (`A5`, `G2`).
- **Un script piégé patient s'installe comme une version signée**, passe par `installed`/en attente
  **sans que le Worker actif soit consulté**, et s'applique dès que tous les onglets de l'ancienne
  version sont fermés — **sur les trois moteurs** (`A3`, `P2`). Une fois affichée, la page piégée
  reçoit la phrase tapée.
- **Un script piégé impatient** (`skipWaiting` + `clients.claim` + `clients.navigate`) **remplace la
  page ouverte sans aucun geste de la personne**, en ≈ 1 s, sur les trois moteurs (`A4`, `P3`). La
  page piégée reçoit la phrase, puis ouvre le coffre normalement : rien ne se voit.
- **Le script piégé s'exécute dès son `install`, même s'il échoue exprès et n'est jamais activé**
  (`A6`). Depuis son `install`, il a lu le coffre chiffré de l'origine (IndexedDB et le fichier
  témoin de l'OPFS) et l'a envoyé à l'hébergeur, puis a effacé le fichier OPFS. L'ancienne coquille
  reste active, rien n'est en attente : **aucune trace**, et la page honnête ne voit aucun
  changement de contrôleur.
- **Le navigateur relancé applique la version en attente** (signée ou piégée) dès l'ouverture
  suivante (`A7`).
- **`Clear-Site-Data: "storage"`**, posé par l'hébergeur sur la réponse du script **ou sur une
  réponse de données relayée** (`/donnees/…`, à l'image de `/artifacts/`), **efface la coquille
  installée et le coffre** : plus de contrôleur, IndexedDB et OPFS vides (`A8`). La personne perd
  son coffre local.

### Ce que le Worker actif peut faire, et sa limite (prouvé, `G1`)

Le Worker actif **peut lire** le script candidat et sa signature, et **prévenir la page**. Mais
**refuser le remplacement n'est pas à sa portée** : le candidat s'installe quand même, passe en
attente, et s'applique à la réouverture, **sans sa signature**. Le Worker actif ne tient pas la main
au navigateur sur le remplacement d'un Worker.

### Retarder, se saborder : mesuré, et sans protection

- **Tenir la main** : tant qu'un événement du Worker actif est en cours (`event.waitUntil`), le
  navigateur retarde l'activation du remplaçant. Tenu 8 s, le remplacement attend 8 s puis a lieu
  (`G4`). Tenu **sans relâche**, le remplacement a lieu quand même après **301 s mesurées ≈ 5
  minutes** (`G8`) : c'est le plafond « lame duck » de Chromium. C'est un **sursis mesuré, pas un
  refus**.
- **Se saborder** (le Worker actif se désinscrit au premier signe de mise à jour, `G5`) : il bloque
  bien le remplaçant et garde honnête l'onglet déjà ouvert — mais la coquille est alors
  **désinscrite**, et l'onglet suivant est servi **directement par l'hébergeur**, donc piégé, sans
  aucun contrôleur. Aucune protection, juste une autre façon de perdre.

### Déduit (norme et code lus)

- **Le navigateur installe un script différent sans demander l'avis du Worker actif.** C'est la
  conception de Service Worker : un `updatefound` informe, il n'autorise pas. La spécification n'a
  **aucun** crochet pour refuser une mise à jour ; les demandes en ce sens sont ouvertes depuis 2016
  et non retenues ([w3c/ServiceWorker#822](https://github.com/w3c/ServiceWorker/issues/822),
  [#761](https://github.com/w3c/ServiceWorker/issues/761)). Jake Archibald (éditeur de la spéc) : un
  tel crochet doit surtout « ne pas pouvoir être utilisé par un SW malveillant pour empêcher sa
  propre mise à jour ».
- **Le plafond « lame duck » de Chromium** (`kMaxLameDuckTime`, 5 minutes) borne le sursis de «
  tenir la main » ; au-delà, le remplaçant est activé même avec des événements en cours
  ([service_worker_registration.cc](https://chromium.googlesource.com/chromium/src/+/refs/tags/132.0.6823.1/content/browser/service_worker/service_worker_registration.cc),
  [w3c/ServiceWorker#1295](https://github.com/w3c/ServiceWorker/issues/1295)). Firefox et WebKit ont
  leurs propres seuils, non mesurés.
- **La borne des 24 h** : même sans navigation ni `update()`, le navigateur force un contrôle du
  script au plus tard toutes les 24 h (spéc Service Worker ; Chrome depuis la version 68,
  [blink-dev « updateViaCache »](https://groups.google.com/a/chromium.org/g/blink-dev/c/RwjXGTAbuuA)).
  Avec `updateViaCache: "none"` (ce que le produit pose), **chaque** contrôle relit le script hors
  du cache HTTP : un `max-age` d'un an sur le script ne cache pas la nouvelle version (`H1`) ; avec
  `"all"`, le cache la cacherait jusqu'à la borne des 24 h (`H2`, témoin).

### Non établi

- La **durée réelle du sursis** sous Firefox et WebKit (seuls Chromium `G4`/`G8` sont mesurés).
- Le **bfcache**, les **modes sans Service Worker**, et le comportement réel de **Safari** (le
  WebKit de banc n'a pas d'OPFS ; le déverrouillage réel n'y est pas prouvable).
- L'expiration **réelle** des 24 h (non jouée : elle demanderait un vrai report d'horloge du
  navigateur ; déduite de la spéc et du code).

---

## Question 2 — où placer la vérification pour qu'une coquille piégée ne la saute pas

**Réponse courte : aucun emplacement servi par l'hébergeur ne tient.** Le Worker actif, la page
chargée et le Worker de confiance sont tous du code de l'hébergeur ; une coquille piégée ne contient
pas la vérification, ou la contient et ment.

### Prouvé

- **Dans le Worker actif** (`G1`, `G2`) : il lit bien le candidat, mais ne peut pas le refuser
  (question 1). Et l'hébergeur lui montre une version **signée** à la relecture
  (`Service-Worker: script`) tout en faisant installer au navigateur le **piège** : la garde
  accepte, le navigateur installe autre chose (`G2`). La garde vérifie des octets qui ne sont pas
  ceux qu'on installe.
- **Dans la page** (`G1`, `G3`) : une page honnête peut fermer sa saisie sur « version non signée »
  ou sur un changement de contrôleur. Mais la **page suivante** est servie par l'hébergeur : si elle
  est piégée, elle n'a aucune garde, et elle reçoit la phrase (`G3`, `A4`).
- **Dans le Worker de confiance** (`C1`) : il garde en mémoire son propre code et sa clé non
  extractible. Mais **un module importé tard** — comme le produit importe `boot-de-reference.mjs` et
  `libv86` **après** le déverrouillage — entre dans ce Worker et reçoit le code de l'hébergeur (donc
  du piège) (`C1`). Le contenu en clair part alors chez l'hébergeur. Témoin `C2` : le module importé
  **avant** la prise de contrôle reste celui de la coquille.

### Déduit

- La seule vérification qui tiendrait est **hors de l'hébergeur** : dans le navigateur (une
  application installée et signée, type IWA — voir question 5) ou chez un **tiers** (un journal
  public — voir question 4). C'est ce que conclut l'ADR 0059 (« Ce que cet ADR ne résout PAS ») et
  la discussion WAICT (voir question 4).

### Non établi

- Rien ici n'est « non établi » : le constat est net et convergent sur les trois moteurs.

---

## Question 3 — que peut vérifier le coffre lui-même ?

**Réponse courte : lier le déverrouillage à l'identité de la coquille arrête l'accident et le sosie
franc, mais pas une coquille piégée qui ment sur son identité.** Et une coquille piégée qui reçoit
la phrase peut de toute façon tout lire.

### Prouvé (`C3`, `C1`)

Le banc fait entrer l'identité que la coquille **déclare** dans la dérivation de la clé (HKDF
`info`). Résultat :

- Une coquille qui déclare une **autre** identité — même avec la bonne phrase — **n'ouvre pas** le
  coffre (`C3`). Cela couvre l'accident (mauvaise coquille) et le **sosie franc** (un dépôt
  `0wner/repo` qui publie sous son vrai nom).
- Une coquille **piégée qui déclare l'identité attendue** ouvre le coffre et reçoit la phrase
  (`C3`). La liaison ne vérifie que ce que la coquille **dit**, pas ce qu'elle **est**.

### Ce qu'une liaison à l'identité de la coquille changerait (dit franchement)

Lier le déverrouillage à l'identité épinglée (ADR 0059) **ne protège pas la phrase**. Une coquille
piégée qui reçoit la phrase peut :

- déclarer l'identité attendue (le code est chez l'attaquant ; l'identité n'est qu'une chaîne qu'il
  recopie) ;
- ou, plus simplement, **tout lire sans dériver aucune clé** : elle a la phrase, elle a le volume
  chiffré, elle fait le travail elle-même (`C1`).

La liaison **élève l'accident et le sosie franc en refus**, ce qui a une vraie valeur pour
l'épinglage (un coffre n'est ouvert que par la coquille attendue, **tant que cette coquille est
honnête**). Elle **ne ferme pas** le scénario de #347. Le dire à la personne comme une protection
serait trompeur.

### Déduit

- L'épinglage scellé sous la clé du coffre (ADR 0059 § 2, `epinglage-editeur.mjs`) empêche
  l'hébergeur de **réécrire** l'identité épinglée sans la phrase. Mais il n'empêche pas une coquille
  piégée, qui a la phrase, de l'ouvrir et de la lire.

La liaison elle-même ne dépend pas du moteur : `C1` et `C2` tiennent sur Chromium, Firefox et
WebKit. `C3` n'est rejouée que sur Chromium et Firefox : sa boucle « fermer tous les onglets,
rouvrir » n'aboutit pas sous le WebKit de Playwright, à cause du défaut multi-onglets de #558/#561
(l'onglet neuf ne voit pas la nouvelle inscription). C'est une limite du banc **et** un signe que le
parcours produit de réouverture après épinglage mériterait une épreuve WebKit dédiée.

### Non établi

- Le comportement sous OPFS réel (le WebKit de banc n'en a pas ; le banc range le coffre dans
  IndexedDB, que les trois moteurs offrent).

---

## Question 4 — la première visite et le journal public des empreintes

**Réponse courte : un journal public détecte une coquille piégée servie à tous, mais pas une
coquille piégée servie à une seule personne, et il ne protège pas la première visite.**

### Prouvé (`J1`)

Un témoin extérieur, qui lit la coquille servie et la compare à un journal d'empreintes publiées :

- **voit** une coquille piégée servie à tous (son empreinte n'est pas au journal) ;
- **ne voit rien** quand l'hébergeur sert le piège à une seule cible (reconnue à un cookie) et la
  coquille honnête à tous les autres, **le témoin compris** : au même instant, le témoin lit une
  empreinte conforme et la personne visée reçoit le piège (`J1`).

### Déduit

- C'est exactement le modèle de **Meta Code Verify** (Meta + Cloudflare, extension de navigateur) et
  de **WAICT** (Mozilla, Cloudflare, Freedom of the Press Foundation, Meta) : l'intégrité se compare
  à un manifeste, et la **transparence** vient d'un journal public indépendant. WAICT ajoute que, si
  le journal est **public et auditable**, une coquille servie à une personne mais **jamais publiée**
  devient « observable et attribuable » — mais la détection reste le fait d'un **tiers** et d'une
  publication, pas du coffre. Sources :
  [Cloudflare, « How Cloudflare verifies the code WhatsApp Web serves »](https://blog.cloudflare.com/cloudflare-verifies-code-whatsapp-web-serves-users/),
  [Mozilla Hacks, « Trustworthy JavaScript for the Open Web »](https://hacks.mozilla.org/2026/05/trustworthy-javascript-for-the-open-web/)
  (WAICT, prototype derrière un `pref` dans Firefox Nightly en 2026).
- **Qui détecte** : un tiers qui tient le journal et le compare (extension, service de
  surveillance), pas la personne ni la coquille. La personne visée, seule, ne peut rien voir : elle
  n'a que ce que l'hébergeur lui sert.
- **La première visite reste TOFU** : aucun journal ne la protège. À la première visite, tout le
  code vient de l'hébergeur, sans rien d'épinglé à comparer. L'ADR 0059 § 5 le dit déjà.

### Non établi

- L'effet réel d'un journal sur une attaque ciblée dépend de **qui** surveille et **à quelle
  fréquence** — hors de portée d'un banc.

---

## Question 5 — pour mémoire, la cible d'après le MVP

L'état, au 01/01/2027, des applications web signées et installées, et des canaux hors hébergeur.
Rien n'est à construire ; une page suffit. **Tout ci-dessous est déduit de documents lus**, daté, et
non mesuré.

### Applications web isolées (Isolated Web Apps, Chrome/Edge)

- Une IWA est un **Signed Web Bundle** (`.swbn`), d'origine `isolated-app://<clé>` : l'identité est
  une **clé** (Ed25519 ou ECDSA P-256), pas un domaine ; le code ne change pas sans une **nouvelle
  signature** ; CSP stricte, isolation d'origine croisée, installée et non visitée. C'est exactement
  le modèle « installé et signé » qui fermerait le scénario de #347, **première visite comprise**.
- **Mais la disponibilité est très restreinte.** Au 01/01/2027, les IWA ne tournent **que sur
  ChromeO, et sous gestion d'entreprise** : depuis Chrome 143 (ChromeOS), seules les applications
  d'une **liste blanche gérée par Google** sont installables. Depuis ChromeOS 150, un utilisateur
  peut en installer **si l'administrateur l'y autorise**. Le support **Windows** en Chrome géré est
  annoncé mais **repoussé** (d'abord Chrome 150, désormais Chrome 161 dans les « changements à venir
  »). **Aucun autre moteur** n'a annoncé de projet. Sources :
  [Chrome for Developers, « Isolated Web Apps »](https://developer.chrome.com/docs/iwa/introduction),
  [« IWA allowlist »](https://developer.chrome.com/docs/iwa/allowlist),
  [synthèse « Isolated Web Apps » (progressivewebapps.com, sept. 2026)](https://progressivewebapps.com/platforms/isolated-web-apps/).
- **Conséquence** : une IWA ne convient **pas** au MVP (elle exclurait presque tout le monde). Elle
  reste la cible d'après le MVP, à revoir quand le canal non géré et multi-plateforme s'ouvrira.

### Autres canaux hors hébergeur

- **Extension de navigateur signée** (Meta Code Verify) : elle traite la première visite, au prix
  d'une installation. Sa propre mise à jour passe par le magasin d'extensions.
- **Téléversements vérifiés du Chrome Web Store** (depuis mai 2025) : une extension peut exiger que
  toute mise à jour soit signée par une clé du développeur, ce qui protège même si le compte est
  compromis. Source :
  [« Verified uploads in the Chrome Web Store »](https://developer.chrome.com/blog/verified-uploads-cws).
- **WAICT** (voir question 4) : intégrité **et** transparence pour le web ouvert, sans installation,
  mais prototype seulement (Firefox Nightly, derrière un `pref`, 2026), et il déplace la confiance
  vers un **tiers** (le journal), il ne la supprime pas.
- **Signature de ressource par clé (`Integrity-Policy`, SRI par signature)** : disponible depuis
  2026 pour les scripts (Chromium, Firefox), elle épingle une **clé publique** dans la page et
  vérifie la signature de chaque script. Mais la page **et** la politique viennent de l'hébergeur :
  elle ne protège pas contre un hébergeur compromis, seulement contre un CDN tiers altéré. Sources :
  [MDN, « Integrity-Policy »](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Integrity-Policy),
  [web-features, « Signature-based resource integrity »](https://web-platform-dx.github.io/web-features-explorer/features/signature-based-resource-integrity/).

---

## Note sur #558 (WebKit)

Le banc parle au Service Worker par `navigator.serviceWorker.ready`, jamais par `getRegistration`,
parce que #558 montre que, sous WebKit, `getRegistration` peut répondre à tort qu'aucune inscription
n'existe. **Je n'ai pas reproduit #558 ici** : mon épreuve `P1` est un cas simple (un onglet), où
les trois moteurs rendent l'inscription correctement, par `ready` **et** par `getRegistration`. Le
défaut de #558 demande la séquence multi-onglets + `Cross-Origin-Opener-Policy` + réemploi de
processus décrite dans #558 et le commentaire de #347, que `P1` ne déclenche pas. Conséquence pour
la voie 1 : **toute garde de la page ou du portail doit lire l'inscription par `ready`** (ou un
chemin équivalent robuste à #558), jamais par `getRegistration` seul, sous peine de conclure à tort
« aucune coquille installée » et de retomber sur le réseau.

---

## Bilan : l'attaquant, et ce que chaque garde lui enlève

Point de départ : **une personne a déjà un coffre**. L'hébergeur est compromis.

| Ce que l'attaquant fait                                    | Sans aucune garde                                  | Ce que la voie 1 (distribution signée + refus à l'épinglage) lui enlève                                 |
| ---------------------------------------------------------- | -------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| Servir une page d'accueil piégée à la prochaine navigation | reçoit la phrase (`A2`, `A4`, `A5`)                | **rien** : la page n'est pas la distribution signée ; elle n'est pas vérifiée                           |
| Publier une coquille piégée comme « mise à jour »          | installée, appliquée à la réouverture (`A3`, `P2`) | **rien** sur la coquille : l'ADR 0059 signe la **distribution** (descripteur + images), pas la coquille |
| Remplacer la page ouverte sans geste (`skipWaiting`)       | remplacement en ≈ 1 s (`A4`, `P3`)                 | **rien**                                                                                                |
| Voler le coffre chiffré à l'`install` du script            | coffre chiffré exfiltré, OPFS effacé (`A6`)        | **rien** (mais le volume reste chiffré : sans la phrase, l'attaquant a des octets)                      |
| `Clear-Site-Data`                                          | coquille et coffre effacés (`A8`)                  | **rien**                                                                                                |
| Servir une distribution **d'application** non signée       | —                                                  | **refusée** à l'épinglage (ADR 0059 §§ 2-3, déjà au produit) : c'est le gain réel de la voie 1          |
| Rejouer une ancienne distribution signée                   | —                                                  | refusée sous le plancher signé (ADR 0059 § 4)                                                           |

**Ce que la voie 1 protège vraiment** : l'hébergeur ne peut plus tromper un coffre épinglé par les
seules **données** (descripteur, image). Il doit remplacer le **code de la coquille**, acte plus
visible et comparable hors bande (question 4). **Ce qu'elle ne protège pas** : tout ce qui touche la
coquille elle-même — page d'accueil, script du Service Worker, Worker de confiance, première visite.
Le scénario de #347 reste entier tant que la coquille n'est pas authentifiée hors de l'hébergeur
(question 5).

---

## Page pour le propriétaire (sans jargon)

**De quoi on parle.** « La coquille », c'est la page et le code qui reçoivent votre phrase secrète
et ouvrent votre coffre. Aujourd'hui, ce code vient du même site web à chaque ouverture.

**Ce que la voie 1 protège.** Si le site est piraté, il ne peut plus vous glisser une **fausse
application** (un descripteur ou une image trafiqués) dans un coffre déjà créé : le coffre exige une
version **signée** par l'éditeur, et refuse le reste. C'est une vraie protection, et elle est déjà
en grande partie en place.

**Ce que la voie 1 ne protège pas.** Elle ne protège pas **la coquille elle-même**. Un site piraté
peut vous servir une page d'accueil d'apparence identique qui **envoie votre phrase** ailleurs, ou
remplacer silencieusement le code installé. Nos épreuves le montrent sur Chrome, Firefox et WebKit :
la page piégée reçoit la phrase, parfois sans aucun geste de votre part. Le navigateur installe une
nouvelle version **sans demander l'avis** de la version déjà installée : celle-ci ne peut pas
refuser son remplacement. Lier l'ouverture à « l'identité de la coquille » ne ferme pas ce trou :
une coquille piégée qui a votre phrase peut tout lire.

**La phrase à dire à la personne, à la création du coffre.** Courte, et exacte :

> « Ce coffre fait confiance à ce site web pour fournir son application. Tant que le site n'est pas
> piraté, personne d'autre ne peut glisser une fausse application dans votre coffre. Mais si le site
> était un jour piraté, il pourrait vous présenter une fausse page et obtenir votre phrase secrète.
> N'ouvrez ce coffre que depuis une adresse que vous reconnaissez, et seulement pour des données non
> sensibles pour l'instant. »

**Décisions à prendre** (chacune, ma recommandation en deux lignes) :

1. **Écrire l'ADR de la voie 1 telle quelle ?** Oui. Elle est honnête sur son périmètre : elle
   protège la distribution, pas la coquille. Ne lui faites pas promettre plus.
2. **Lier le déverrouillage à l'identité de la coquille ?** Non, pas comme protection. Ça arrête
   l'accident et le sosie franc, mais pas une coquille piégée qui ment — et ça pourrait faire croire
   à une sécurité qui n'existe pas.
3. **Promettre un refus de la coquille non signée ?** Non. Une coquille piégée ne contient pas la
   vérification, ou ment. Ne promettez le refus que pour la **distribution de l'application**, ce
   qui est déjà le cas.
4. **Ouvrir un journal public des empreintes de la coquille ?** Utile, peu coûteux, mais à présenter
   comme de la **détection par un tiers**, jamais comme une prévention — et il ne voit pas une
   attaque ciblée.
5. **La coquille vraiment authentifiée (application installée et signée, type IWA) ?** C'est la
   seule vraie réponse, **première visite comprise**, mais pas pour le MVP : au 01/01/2027 les IWA
   ne tournent que sur ChromeOS géré. À garder comme cible d'après le MVP.
6. **Le niveau de données aujourd'hui.** Données **non sensibles** seulement, comme déjà décidé le
   01/01. Cette exploration le confirme : la voie 1 ne justifie pas l'ouverture du gate « données
   sensibles ».

---

## Contenu proposé pour l'ADR (aucun numéro réservé, rien d'écrit dans `docs/decisions/`)

À verser dans l'ADR de la voie 1 quand le propriétaire l'ouvrira. **Proposition, pas décision.**

- **Titre** : la coquille authentifiée par la distribution signée — ce qu'elle protège, et la phrase
  à la personne.
- **Décisions** : reprendre les réponses du 01/01 à #347 — confiance à la première visite ; mises à
  jour de la **distribution** signées et vérifiées ; version non signée **refusée** une fois
  l'éditeur épinglé ; plancher du Worker en attente réduit à une annonce (déjà livré, ADR 0059 § 5).
- **Périmètre, dit d'emblée** : l'ADR signe la **distribution**, pas la **coquille**. Reprendre la
  table « ce que chaque garde enlève » ci-dessus.
- **Ce qui est explicitement écarté, avec la preuve** : le refus du remplacement par le Worker actif
  (`G1`, `G2`) ; la vérification dans la page (`G1`, `G3`) ou le Worker de confiance (`C1`) ; la
  liaison du déverrouillage à l'identité comme protection de la phrase (`C3`) ; se saborder (`G5`).
- **Textes à la personne** : la phrase de création ci-dessus, relue au parcours (`docs/parcours/`).
- **Règle de lecture de l'inscription** : toujours par `navigator.serviceWorker.ready`, jamais par
  `getRegistration` seul (#558).
- **Suite, non décidée** : journal public (détection par un tiers) ; coquille installée et signée
  (IWA) comme cible d'après le MVP, à rouvrir quand le canal non géré s'ouvrira.
- **Questions ouvertes pour le propriétaire** : faut-il un journal public dès maintenant ? Faut-il
  lier le déverrouillage à l'identité **pour l'accident et le sosie franc seulement**, en le
  présentant comme tel et non comme une protection de la phrase ?

## Ce qui n'est pas établi, en un coup d'œil

- Safari réel, navigation privée réelle, bfcache, OPFS réel sous WebKit.
- Le sursis « tenir la main » sous Firefox et WebKit (seul Chromium mesuré).
- L'expiration **réelle** des 24 h (déduite de la spéc et du code, non jouée).
- La reproduction de #558 (cas simple non déclencheur).
- L'efficacité réelle d'un journal public contre une attaque ciblée (dépend du tiers).
