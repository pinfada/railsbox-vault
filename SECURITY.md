# Modèle de menace initial

Ce document décrit les frontières visées. Il ne constitue pas encore une garantie de sécurité :
RailsBox Vault est au stade expérimental et ne doit contenir aucune donnée réelle.

## Serveur local de développement

`tools/serve.mjs` ne sert que des fichiers ordinaires sous `public/`, `src/`, `vendor/` et
`artifacts/`, par `GET` ou `HEAD`. Les liens symboliques et jonctions qui changent le chemin réel
sous ces racines sont refusés, même vers un autre fichier interne : un alias ne doit pas changer la
politique CSP appliquée au document. Les URL invalides, les chemins ambigus et les syntaxes de flux
NTFS sont refusés sans arrêter le serveur. Les réponses d'erreur portent `no-store` et `nosniff`,
sans chemin local ni détail d'exception.

Ces règles sont éprouvées par `tests/unit/serve-securite.test.mjs`, sur un serveur HTTP réel. Elles
supposent un système de fichiers local de confiance : elles ne protègent pas contre un processus
local qui remplace les fichiers ou les répertoires pendant leur ouverture, ni contre les liens
physiques. Elles ne qualifient pas la configuration d'un hébergeur de production.

## Actifs à protéger

- le volume applicatif et ses sauvegardes ;
- les pièces jointes et les bases SQLite ou PostgreSQL ;
- les clés de chiffrement et moyens de récupération ;
- les données en clair pendant une session déverrouillée ;
- l'intégrité et la version du runtime chargé par le navigateur.

## Adversaires considérés

- copie ou inspection du profil navigateur lorsque le coffre est verrouillé ;
- altération, rejeu ou remplacement de blocs persistés ;
- relais de stockage ou de synchronisation curieux ou compromis ;
- publication compromise d'une nouvelle version de l'application ;
- code applicatif ou dépendance exécutant du JavaScript hostile ;
- perte d'un appareil, d'une passkey ou d'une origine web.

## Frontières de confiance

Depuis l'[ADR 0002](docs/decisions/0002-topologie-origine-de-confiance.md), cette frontière est une
frontière d'**origine web** : la coquille et son Worker vivent sur l'origine de confiance, le
document applicatif sur une origine distincte, encadré par
`sandbox="allow-scripts allow-same-origin allow-forms"` — le troisième jeton depuis #192 (ADR 0038,
décision 4 bis), qui n'ajoute que la soumission d'un formulaire : ni popup, ni navigation du sommet,
ni modale, ni téléchargement.

| Composant               | Origine     | Autorité maximale admise                                           |
| ----------------------- | ----------- | ------------------------------------------------------------------ |
| Coquille Vault          | confiance   | courtage du canal, déverrouillage et consentement utilisateur      |
| Worker runtime          | confiance   | clé de volume en session et E/S authentifiées                      |
| Port restreint accordé  | frontière   | requêtes de la liste d'admission ; jamais une clé ni un handle     |
| VM et application Rails | applicative | données nécessaires à l'usage, et le stockage de SA propre origine |
| Hébergement statique    | les deux    | distribution d'artefacts publics vérifiables                       |
| Relais optionnel        | —           | transport de ciphertext et métadonnées minimales                   |

Pour la bêta, la Pages Function de la coquille possède une liaison vers le bucket R2 privé qui porte
les gros artefacts publics. Elle ne sert que les URL et les clés prévues par la publication. Le
bucket est dédié à ces artefacts. La liaison ne transporte aucune donnée de coffre vers R2 et
l'accès depuis le navigateur reste sur l'origine de la coquille.

La partition d'origine sépare OPFS, IndexedDB, Web Locks, `BroadcastChannel`, stockage clé-valeur,
cookies et portée des Service Workers. C'est ce que le spike #35 a mesuré : en même origine, onze
tentatives sur dix-neuf aboutissent, dont la lecture de l'OPFS de la coquille, la capture d'un jeton
par remplacement de `MessagePort.prototype.postMessage` et l'interception du réseau de la coquille
par un Service Worker applicatif. Sur une origine distincte, aucune n'aboutit.

Le durcissement du realm — capture des intrinsèques, `Reflect.apply` — reste utile en défense en
profondeur. Il ne remplace pas la frontière : il n'atteint ni le stockage, ni les verrous, ni la
portée des Service Workers.

Le code applicatif, les dépendances Rails, l'hébergement et le relais restent des entrées
potentiellement hostiles. La coquille et son Worker forment la base de confiance minimale à réduire
et tester.

### Ce que la coquille de PRODUIT défend, et ce qu'elle ne défend pas (#161, ADR 0028)

Depuis #161, cette base de confiance existe dans le produit et non plus seulement dans un banc :
`public/index.html` et `public/main.mjs` sont la coquille, `public/runtime-worker.mjs` est le Worker
de confiance, et le contrat qui les relie est versionné (`src/coquille/`). Les deux moitiés du
modèle de menace s'écrivent au même niveau.

**Ce qu'elle défend.** Le code applicatif hostile servi par Rails, avec ses dépendances, son
hébergement et son relais. Concrètement : une application servie par l'origine applicative n'obtient
qu'un `MessagePort` transféré **une fois**, après vérification de l'ordre, du type, de l'origine et
de la fenêtre émettrice ; ce port n'accepte qu'un geste (l'état du volume) et refuse les dix gestes
de la liste de #24 par un code **typé**, jamais par un silence — chaque requête admise porte un
identifiant de corrélation, si bien que N requêtes en vol reçoivent N réponses appariées ; il ne
transporte, **dans aucun sens**, ni clé, ni handle, ni descripteur, ni capacité transférable ; le
canal privilégié coquille ↔ Worker n'est atteignable par aucun message, **même en présentant le
jeton du harnais** — qui est public, que la fixture lit chez elle, et qu'elle tente ensuite
d'employer par tous les chemins qu'elle a ; et l'origine EST l'identité — aucun champ du contrat ne
nomme une application (ADR 0018 § 4).

Pour un arbre publié, le couple d'origines déclaré à la construction détermine la CSP et l'origine
du cadre. La réserve épingle ce couple dans le module de page. La coquille vérifie qu'elle se trouve
elle-même sur l'origine déclarée avant de créer le cadre, puis compare l'origine de l'annonce et sa
fenêtre au cadre attendu. [ADR 0063](docs/decisions/0063-origines-applicatives-de-la-publication.md)

**Ce qu'elle ne défend pas**, et qui compte autant :

- **une publication compromise de la coquille elle-même** (`SEC-UPDATE-001`, #347). La frontière
  suppose que la coquille servie est celle qu'on a écrite. **Rien ne le vérifie, ni à la première
  visite, ni ensuite.** En mots simples : la page du coffre vient du site. Si ce site est piraté,
  une fausse page peut prendre la phrase secrète et lire le coffre, sans que la personne le
  remarque. Le site piraté peut aussi effacer le coffre. Un site web ordinaire ne peut pas refuser
  une page non signée : c'est le navigateur qui la remplace, sans demander l'avis de l'ancienne
  ([#571](docs/mesures/2027-01-01-coquille-authentifiee-voie-1.md)). La signature de la distribution
  (ADR 0059) protège l'application, pas la coquille. **Le propriétaire accepte ce risque pour des
  données réelles non sensibles, et pour elles seules**
  ([ADR 0066](docs/decisions/0066-la-page-du-coffre-n-est-pas-authentifiee.md)) ;
- **un navigateur ou une extension compromis.** Tout ce qui précède s'appuie sur la partition
  d'origine du moteur ;
- **l'adversaire qui ÉCRIT dans l'OPFS de l'origine de confiance** — celui de l'ADR 0019 § 6.9, qui
  peut déjà détruire le volume, et que la limite 7 de l'ADR 0027 retrouve avec la page d'archive
  installée à la place de la page vivante. C'est un DÉNI, pas une exposition ;
- **l'épaule qui lit le code de récupération à l'écran**, et plus généralement ce qui sort de
  l'appareil par un chemin que le produit ne maîtrise pas ;
- **deux applications partageant l'origine applicative** : mesuré par #46 (quatorze sondes sur
  dix-sept aboutissent, effacement des données et désinscription du Service Worker compris), accepté
  tant qu'une seule application est publiée (ADR 0018 décision 3). L'une APRÈS l'autre, elles ne se
  lisent plus : aucun coffre ne naît, créé ou restauré, avant que le stockage de l'adresse
  applicative ait été effacé puis relu vide
  ([ADR 0069](docs/decisions/0069-vider-avant-la-naissance-d-un-coffre.md)). Éprouvé sous Chromium
  et Firefox ; pas dans Safari. Un onglet resté ouvert efface sa propre session avant d'afficher
  l'application d'un autre coffre. Avec une protection des cookies relâchée dans Firefox, un cookie
  cloisonné posé sur un chemin connu de la seule application précédente survit. **Un coffre créé
  avant ce changement n'est pas vidé** : son application peut encore lire ce qu'une application
  antérieure a laissé dans ce navigateur. Ni le volume, ni les clés, ni la session Rails n'y sont.
  La réponse qui efface est publique : un autre site peut, sous Chromium, faire disparaître les
  cookies non cloisonnés de l'application, mais ni ses autres brouillons, ni le coffre ;
- **un Worker partagé lancé avant la mise à jour qui les refuse** (#616,
  [ADR 0068](docs/decisions/0068-refuser-les-workers-partages.md)). Aucun nouveau Worker partagé ne
  démarre dans un cadre sous le nouveau contrôleur. Mais sous Chromium, celui qu'une application
  avait prolongé exprès (`extendedLifetime`) avant la mise à jour ne peut pas être arrêté : il peut
  réécrire dans le stockage de l'adresse applicative pendant environ cinq minutes après la
  disparition de sa dernière page. S'il le fait après le vidage, le coffre suivant lit ce qu'il a
  réécrit ([ADR 0069](docs/decisions/0069-vider-avant-la-naissance-d-un-coffre.md)). Il n'atteint ni
  le volume, ni les clés, ni l'adresse de la coquille ;
- **le TEMPS de la coquille.** Un document applicatif hostile peut poster autant de messages qu'il
  veut, et chacun est décodé et compté : le fil d'exécution que la coquille partage avec lui n'est
  pas défendu, et ne peut pas l'être — un document encadré occupe de toute façon le processus qui
  l'héberge. Ce que la coquille borne est sa MÉMOIRE, et cette moitié-là est fermée et éprouvée : le
  relevé ne recopie rien du guest, la file d'appariement a une borne nommée, et un type au-delà de
  128 caractères est refusé au décodage (revue de sécurité de la PR #166, ADR 0028).

**Sauvegarder, restaurer, révoquer depuis la coquille (#207, ADR 0039).** Ce sont trois gestes du
canal privilégié, et **l'archive ne quitte jamais l'origine de confiance vers le document
applicatif** : le Worker de confiance la rend à la PAGE sous la forme d'un `File` — la seule
dérogation d'archive du contrat, bornée à deux types privilégiés —, la page la remet au navigateur
par un téléchargement, et le port restreint refuse les trois types par
`VAULT_COQUILLE_PORT_PRIVILEGIE_REFUSE` (trois sondes de la fixture hostile). La restauration n'agit
que sur un emplacement vide et vérifie l'archive entière avant d'écrire ; la **révocation
d'urgence** retire depuis la coquille tout ce qui ouvre le coffre sauf l'emplacement qui vient de
l'ouvrir (ADR 0026) — **copies comprises** : aucune copie de sauvegarde ne survit dans l'OPFS au
geste qui l'a créée, une copie résiduelle laissée par une coupure est retirée avant l'acquittement,
et la page ferme le lien de la sauvegarde qu'elle offrait. Une archive déjà enregistrée hors de
l'origine est une copie « déjà prise » que rien ne révoque (ADR 0026). La révocation ne publie que
des noms de moyens et des nombres. **Depuis le 13 septembre 2026**, un coffre créé par une version
de développement antérieure est refusé (`VAULT_COQUILLE_COFFRE_ANTERIEUR`), jamais migré ni écrasé.

**La promesse de persistance est bornée (#209).** Ce qui est garanti : aucune écriture n'est
annoncée durable au guest avant le flush OPFS (`SEC-DURABLE-001`), et une écriture qui a franchi
cette barrière survit au verrouillage, à la sauvegarde et au boot à froid. **Persistance d'une
écriture acquittée (#209)** : une écriture que Rails a acquittée — ligne SQLite et pièce jointe
ActiveStorage de l'application de référence — est durable dès l'acquittement : le commit
(`synchronous = extra`) et le téléversement (`DurableDisk`) ne rendent la main qu'après des
barrières validées dans l'OPFS, sur un disque applicatif ext4 journalisé, cohérent à chaque barrière
(ADR 0004, note du 13/09/2026). Mesuré le 13/09/2026 (coquille réelle, Chromium, local) : une note
et sa pièce, « Verrouiller » après _d_ secondes, puis un boot à froid — relues 9 fois sur 9 à _d_ =
0, 5 et 30 s, et le disque rouvert accepte chaque fois l'écriture suivante ; la sauvegarde part dès
l'acquittement, sans attente. Non couverts : les écritures d'une application tierce hors de SQLite
et d'ActiveStorage (#210), une coupure entre le commit et le téléversement (une ligne sans fichier,
le 303 n'étant pas parti), Firefox et WebKit, non mesurés.

**Aucun cookie.** La coquille n'en pose aucun, et c'est une propriété éprouvée plutôt qu'une
abstention : après un cycle complet, le bocal du contexte est vide, `document.cookie` est vide sur
les deux origines, et aucune réponse servie ne porte `Set-Cookie`. Le motif est celui de l'ADR 0018
§ 5 : sur un domaine propre les deux origines de l'ADR 0002 sont le même **site** (ADR 0017 fait 1),
et **`SameSite` ne sépare pas deux sous-domaines d'un même site**. Si un cookie devenait un jour
nécessaire, l'ADR 0028 fixe la forme — préfixe `__Host-`, rien sur le domaine parent.

Cette mesure utilise un profil vierge : elle ne promet pas que des cookies déposés par d'autres
services seront absents d'un profil partagé. Les cookies ne sont pas isolés par port. En local, la
coquille utilise `127.0.0.1`, l'application `localhost`, et le serveur refuse les autres valeurs de
`Host` (VULN-03), hormis un alias déclaré à son lancement par `--alias`, que seules les épreuves
automatiques posent (WebAuthn exige un nom de domaine, la portabilité un second hôte). Un service
tiers sur le même hôte partage encore ses cookies : réserver un profil de navigateur au
développement du coffre. En production, réserver les hôtes, interdire les cookies de domaine parent
et, si des cookies sont nécessaires côté application, employer `__Host-`, `Secure`, `Path=/`, sans
`Domain`, avec `SameSite` adapté et `HttpOnly` pour les sessions. Voir la
[portée des cookies](https://developer.mozilla.org/en-US/docs/Web/HTTP/Guides/Cookies).

**Création par phrase (VULN-02).** Le produit exige 12 points de code Unicode hors espaces de bord,
refuse les répétitions courtes et quelques suites évidentes, et donne un retour local pendant la
saisie. Ce retour est un contrôle de longueur et de motifs, pas un estimateur d'entropie ni zxcvbn :
une citation ou une phrase courante peut encore passer. Utiliser des mots tirés indépendamment ou un
gestionnaire de mots de passe. Le contrôle intervient dans l'interface et avant la préparation de la
dérivation. Il ne modifie jamais la phrase donnée à Argon2id et ne s'applique pas aux coffres
existants, afin de préserver leur accès. Le Worker de confiance reçoit une KEK : il ne peut pas
déduire la robustesse de la phrase qui l'a produite. Aucun verrouillage d'essais côté client ne
protège une copie attaquée hors ligne. C'est un contrôle D'ERGONOMIE, pas une barrière
d'authentification : un appel qui atteindrait directement le Worker de dérivation (hors de
l'interface) le contournerait, sans affaiblir Argon2id ni la KEK qui en sort.

**En-têtes (VULN-05 et VULN-06).** `X-Frame-Options: DENY` complète `frame-ancestors 'none'` sur la
coquille et dans les artefacts publiés, sans interdire son cadre applicatif. COEP reste absent
conformément à l'ADR 0010 : `require-corp` impose aussi des contraintes aux cadres imbriqués
([documentation COEP](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Cross-Origin-Embedder-Policy)).
L'isolation cross-origin complète n'est donc pas promise. HSTS reste une obligation du déploiement
HTTPS, décrite dans `docs/release-policy.md`, et n'est pas ajouté au serveur HTTP local.
`wasm-unsafe-eval` reste nécessaire à v86 et Argon2id ; `unsafe-eval`, les scripts inline et les
Workers `blob:` restent interdits par la politique de service (ADR 0013).

## Invariants vérifiables

- `SEC-ORIGIN-001` — un script applicatif ne peut acquérir le canal privilégié ou lire une clé de
  volume. La topologie qui le garantit est arrêtée par l'ADR 0002 ; la preuve de frontière est
  `tests/browser/origin-topology.spec.mjs`, rattachée à `npm run check`. **Depuis #161, cette preuve
  a une jumelle sur le chemin du PRODUIT** : `tests/browser/coquille-frontiere.spec.mjs` rejoue la
  même question sur les ports réels de la coquille de produit, contre une application malveillante
  servie par l'origine applicative, sur les trois moteurs. Les deux statuts sont distingués dans la
  table plus bas, parce qu'ils ne portent pas sur la même coquille. Elle comporte un témoin positif
  qui exige que les mêmes tentatives ABOUTISSENT en même origine, sans quoi un relevé tout vert ne
  prouverait rien. Depuis #6 la frontière porte aussi sur le stockage local : le handle OPFS
  exclusif ne s'ouvre que dans un Worker dédié, la page reçoit `VAULT_STORAGE_UNSUPPORTED`, et
  `tests/browser/opfs-block-backend.spec.mjs` vérifie qu'aucun objet du système de fichiers n'est
  atteignable depuis le backend ni depuis l'adaptateur v86 rendu à l'émulateur. Depuis #12, la
  restauration inter-origine ajoute **une exception étroite et délibérée**, décrite par
  l'[ADR 0009](docs/decisions/0009-restauration-inter-origine.md) : pour qu'une archive puisse
  quitter l'origine par un téléchargement, le Worker remet à la coquille un `File` en **lecture
  seule**, adossé au support, portant l'**archive** — jamais le volume, jamais une clé, jamais le
  handle exclusif, qui reste dans le Worker. Cette borne est tenue **par le code, non par une
  convention de nom** : le Worker lit les huit premiers octets du fichier demandé et exige le
  marqueur d'archive `RBVAULT1` (ADR 0008) avant de remettre quoi que ce soit ; demander le fichier
  d'un VOLUME est refusé par `VAULT_ARCHIVE_MALFORMED`, ce qu'un témoin négatif de
  `tests/e2e/restauration-inter-origine.spec.mjs` éprouve — scénario suspendu par la tranche (a) de
  #18, **rétabli par #101** : le `File` remis porte désormais un volume CHIFFRÉ, et la borne du
  marqueur `RBVAULT1` est inchangée. Dans l'autre sens, une archive n'entre dans une origine que par
  un champ de fichier ouvert par l'utilisateur : aucun canal inter-origines n'est ajouté et aucune
  directive de CSP n'est assouplie — le cloisonnement OPFS par origine reste ce qui rend la
  restauration significative, et le même scénario le vérifie avant d'importer. **Depuis #21 la
  frontière porte aussi sur l'ENVELOPPE DE CLÉ**, et de deux côtés : une vingtième sonde du spike
  #35 tente de lire un appât `vault-volume.cles` déposé dans l'OPFS de la coquille — elle ABOUTIT en
  même origine (le témoin l'exige) et échoue sur la topologie retenue —, et
  `tests/browser/enveloppe-frontiere.spec.mjs` fait tourner l'enveloppe sur l'OPFS RÉEL dans un
  Worker dédié sur les **trois moteurs**, en vérifiant que la page n'obtient aucun handle sur
  `<volume>.cles` et surtout que **rien de ce que le Worker rend par `postMessage` ne contient une
  clé** : tout le relevé des réponses est FOUILLÉ, en hexadécimal et en tableau d'octets, à la
  recherche des clés de TEST. Une frontière qui protégerait les octets chiffrés sans protéger la clé
  qui les ouvre ne protégerait rien. **Depuis #22 la frontière porte aussi sur le SECRET
  D'UTILISATEUR** — le premier que ce dépôt manipule —, et elle est mesurée dans les deux sens du
  port : `tests/browser/deverrouillage-frontiere.spec.mjs` fouille, sur les trois moteurs,
  `localStorage`, `sessionStorage`, les cookies, IndexedDB, Cache Storage, l'**OPFS entier** (en
  texte et en hexadécimal) et le relevé complet des messages, à la recherche de la phrase employée.
  La fouille commence par déposer un APPÂT dans chaque stockage et EXIGE de le retrouver : une
  fouille qui ne trouve jamais rien pourrait n'être qu'une fouille cassée. Deux frontières internes
  sont assumées et écrites plutôt que découvertes : la phrase franchit le port page → Worker —
  l'origine de CONFIANCE, pas celle que cet invariant sépare — parce qu'Argon2id calibré gèlerait
  l'interface s'il tournait sur le fil de la page, et la dérivation WebAuthn a lieu **dans le
  document** parce que `navigator.credentials` n'existe pas dans un Worker, auquel cas seule la
  `CryptoKey` non extractible franchit le port et jamais la sortie PRF ;
- `SEC-KEY-001` — une clé de déverrouillage enveloppe une DEK aléatoire sans servir directement au
  chiffrement des blocs. **La hiérarchie compte un étage de plus depuis le 11 septembre 2026**, et
  c'est la revue externe du 10 septembre qui a montré qu'il manquait
  ([#182](https://github.com/pinfada/railsbox-vault/issues/182), HIGH, **corrigé le 11 septembre
  2026**). La DEK est une clé MAÎTRESSE : elle est importée en matériau HKDF, et
  `crypto.subtle.encrypt` la REJETTE par la spécification WebCrypto — ce n'est pas une discipline,
  c'est la plate-forme qui refuse. **Les SIX domaines** en descendent par HKDF-SHA-256, propres au
  domaine, au volume et à la version de format : `volume`, `journal`, `instantane`, `enveloppe`,
  `archive` et `recuperation`. Deux volumes sous la même DEK ne partagent aucune clé, et le compteur
  d'une clé compte toutes les invocations sous elle — sur les TROIS chemins hors transaction comme
  sur les sessions transactionnelles. **C'est MESURÉ, et non affirmé** :
  `tests/unit/vm-budget-par-domaine.test.mjs` étiquette chaque `CryptoKey` par sa provenance et
  compte les invocations de `encrypt` par clé sur une session complète du produit — zéro sous la clé
  de volume, jamais deux sous une clé à usage unique. Un CLIQUET d'inspection de source
  (`tests/unit/vm-cliquet-anti-dek.test.mjs`) refuse par ailleurs qu'un chemin de production du
  format v4 construise une clé AES-GCM depuis une clé de volume, et il MORD : dix-huit mutants,
  dix-huit tués — dont QUATRE qui portent chacun sur un motif du cliquet pris séparément. **CE QUI
  RESTE, et il est écrit partout de la même phrase** : ouvrir un volume **v3** — pour le migrer, ou
  pour l'EXPORTER avant de le migrer — fait écrire au magasin une racine v3 et rescelle la charge
  acquittée, c'est-à-dire **3 + N scellements** sous la clé de volume elle-même — l'empreinte de
  région, la racine de clôture et le témoin, plus un par secteur rejoué de la charge acquittée. Ce
  nombre est MESURÉ et non arrondi : `tests/unit/vm-migration-source-v3.test.mjs` compte 3 sans rien
  à rejouer, 4 avec une écriture acquittée restée au journal, et vérifie que la racine v3 publie
  exactement ce qu'elle a consommé. N n'est pas borné par ce document : il l'est par le contenu du
  journal validé. C'est le régime que la v4 remplace, c'est l'unique exception du cliquet, et ne pas
  ouvrir perdrait une écriture acquittée. Décisions :
  l'[ADR 0033](docs/decisions/0033-hierarchie-de-cles-derivees-par-domaine.md) (la hiérarchie),
  l'[ADR 0035](docs/decisions/0035-format-de-volume-v4-et-migration.md) (le format v4) et
  l'[ADR 0036](docs/decisions/0036-page-d-enveloppe-v2-et-budgets-exhaustifs.md) (la page
  d'enveloppe v2, la clôture du troisième chemin, le budget mesuré). **Depuis #169, la DURÉE de vie
  de cette clé dans le Worker de confiance est une propriété ÉPROUVÉE et non plus une promesse** :
  un geste « Verrouiller » et un délai d'inactivité de dix minutes tuent le Worker qui la détient,
  après la fermeture propre des volumes. **Ce qui est mesuré, et où** : le GESTE et le verrouillage
  REFUSÉ sur les trois moteurs, le DÉLAI en temps réel sur Chromium et Firefox — WebKit n'ouvre
  rien, donc n'arme rien, et la suite le DÉCLARE
  ([ADR 0031](docs/decisions/0031-verrouiller-le-worker-meurt-l-instantane-survit.md)). Ce que cela
  ne dit pas est écrit avec : ni la mémoire du processus, ni le fichier d'échange ne sont couverts.
  **Depuis #22 un humain obtient réellement sa clé**, et la réserve que #21 portait ici est levée :
  deux dérivateurs ([ADR 0021](docs/decisions/0021-derivation-des-cles-de-deverrouillage.md))
  rendent une KEK `CryptoKey` **non extractible**, dont les octets ne sont atteignables par aucun
  code de cette origine. `phrase` étire la phrase par **Argon2id (RFC 9106)** calculé par un
  artefact WebAssembly VENDU dans le dépôt — implémentation de référence `phc-winner-argon2`,
  version épinglée, empreinte SHA-256 recalculée **avant instanciation** dans le navigateur et
  vérifiée une seconde fois sur l'arbre publié par `publier:check` ; les vecteurs de la RFC sont
  rejoués sur les trois moteurs par le binaire réellement servi. Le **plancher de coût est celui de
  la RFC** — 64 Mio, trois passes, quatre voies — et il est vérifié à l'écriture ET à la lecture des
  paramètres, parce que l'affaiblissement de ces octets par un adversaire qui garde une copie du
  volume est exactement l'attaque que l'ADR 0020 avait nommée en les authentifiant. `webauthn-prf`
  évalue l'extension `prf` sur un sel de trente-deux octets propre à l'emplacement, exige
  `residentKey` et `userVerification`, et **ne lit pas `signCount`** (facultatif en CTAP2, ADR
  0015). Les deux passent par HKDF-SHA-256 dont l'info lie identifiant de volume, identifiant
  d'emplacement et version — sans quoi une passkey enregistrée pour un emplacement ouvrirait le
  voisin, sur un autre volume. **Ce qui est décidé et mesuré quand la plate-forme ne peut pas** :
  PRF absent à l'enregistrement, extension ignorée à l'assertion, annulation — trois codes
  distincts, aucun repli automatique, **aucun compteur d'échec persisté**, et un type d'emplacement
  qu'aucun dérivateur ne sert refusé sans qu'un octet du fichier ne bouge. **Ce que JavaScript ne
  garantit pas est écrit** : les tampons de matériau sont mis à zéro dès que la clé existe, du côté
  JavaScript comme dans le tas WebAssembly — fenêtre refermée, pas garantie, puisque le moteur a pu
  les copier —, la chaîne PHC d'Argon2, qui porterait le matériau en base64, n'est **pas demandée du
  tout** plutôt que demandée puis effacée, et une phrase est une `string`, donc impossible à effacer
  ; aucun code JavaScript ne verrouille non plus une page en mémoire contre un fichier d'échange. Le
  coût est borné des DEUX côtés : sous le plancher un volume volé serait cassable, au-delà du
  plafond un adversaire qui écrit le fichier ferait calculer le Worker de confiance pendant des
  heures à chaque tentative. Vingt-trois gardes ont été RÉELLEMENT mutées, vingt-trois tuées, dont
  cinq seulement après l'écriture de l'épreuve qui manquait — l'une d'elles a révélé que le plancher
  de coût n'était éprouvé qu'à l'écriture. La disposition de l'enveloppe est
  l'[ADR 0020](docs/decisions/0020-enveloppe-de-cle.md) : un quatrième voisin de volume
  `<volume>.cles` dans l'origine de CONFIANCE, hors du fichier de volume et hors du manifeste, deux
  pages de 8192 octets alternées, jusqu'à huit emplacements portant chacun l'identifiant
  d'emplacement, le type de clé, les paramètres publics du dérivateur et la **DEK enveloppée par
  AES-256-GCM** dont les données associées lient identifiant de volume, identifiant d'emplacement,
  version de format, type et paramètres — **jamais `AES-KW`**, qui n'authentifie aucune donnée
  associée et laisserait donc déplacer une DEK d'un emplacement ou d'un volume à l'autre. Le fichier
  entier porte une **racine authentifiée sous la DEK** — étiquette sur la liste ORDONNÉE des
  emplacements, compteur de version monotone — vérifiée AVANT que la clé de volume n'atteigne quoi
  que ce soit d'autre que la vérification. Ce que le produit tient, mesuré et non affirmé : ajouter,
  remplacer ou révoquer une clé laisse le fichier de volume **identique à l'octet** (empreinte avant
  et après) ; une coupure à chaque rang de chaque opération, sous quatre sinistres — avant l'effet,
  après l'effet, et deux points de déchirure —, laisse l'ancien état ou le nouveau, jamais ni l'un
  ni l'autre ; une clé RÉVOQUÉE et une clé INCONNUE rendent le **même** refus
  (`VAULT_ENVELOPPE_CLE_REFUSEE`), avec le même message, le même contexte et le même nombre
  d'invocations AEAD — ce qui est mesuré est ce nombre, **pas le temps d'horloge**, que ce dépôt ne
  maîtrise pas et ne promet pas ; un volume sans enveloppe est refusé par un code DISTINCT
  (`VAULT_ENVELOPPE_ABSENTE`), parce que « clé invalide » enverrait chercher une clé qui n'existe
  pas. Les vecteurs figés `tests/vectors/enveloppe-v1.json` sont reproduits OCTET POUR OCTET par le
  chemin de production, et l'outil qui les fige pose les octets lui-même au lieu d'appeler
  l'encodeur du produit. Treize gardes ont été RÉELLEMENT mutées, treize tuées — dont une qui a
  d'abord survécu et a corrigé le raisonnement de l'ADR plutôt que le code. **Ce que l'enveloppe ne
  couvre pas** : le retour arrière complet du SUPPORT n'est pas détecté. Le retour arrière du seul
  FICHIER d'enveloppes, lui, l'est **depuis #149** — effacer la page courante fait retomber sur la
  précédente, donc ressuscite une clé révoquée, et `versionMinimale` refuse désormais cette page par
  `VAULT_ENVELOPPE_REJEU` **sous la version que l'utilisateur note sur sa feuille de récupération**
  à chaque révocation. L'aveu est éprouvé à la ligne suivante de la même épreuve : **sans la
  feuille, la page antérieure est acceptée** et la clé révoquée ouvre. Décision :
  [ADR 0027](docs/decisions/0027-archive-et-ancre-de-version.md), et un chemin de production — le
  Worker de confiance — l'alimente enfin. **L'archive emporte désormais une enveloppe de
  RÉCUPÉRATION SEULE** : la décision 6 de l'ADR 0020 est révisée, l'archive porte une page ne
  portant que des emplacements de type 4, jamais une phrase, jamais une passkey, **jamais le code**
  ;
- `SEC-BLOCK-001` — un bloc est authentifié avec volume, adresse, format, génération **et magasin**.
  **Ces quatre champs séparent des IDENTITÉS LOGIQUES, et depuis le 11 septembre 2026 les CLÉS sont
  séparées AUSSI** — la revue externe du 10 septembre disait pourquoi la différence compte
  ([#182](https://github.com/pinfada/railsbox-vault/issues/182), HIGH, corrigé le 11 septembre 2026)
  : « les données associées séparent les domaines logiques, mais ne protègent pas AES-GCM contre la
  réutilisation du même couple clé/nonce ». Le format v4 donne à chaque domaine de chaque volume sa
  propre clé dérivée : le RAYON d'une collision de nonce est un (domaine × volume), au lieu de tout
  ce qui vivait sous la DEK. Séparer les clés ne rend pas une collision moins fatale là où elle
  survient ; cela borne ce qu'elle emporte. Le dernier mot du premier paragraphe est une correction,
  pas une précision : jusqu'au format de journal 4, un enregistrement du journal et un secteur du
  volume à la même adresse sous la même génération partageaient leur étiquette de domaine, si bien
  que le sceau de l'un s'ouvrait à la place de l'autre — constat HIGH
  [#143](https://github.com/pinfada/railsbox-vault/issues/143), corrigé par la
  [PR #146](https://github.com/pinfada/railsbox-vault/pull/146), et ce que la correction laisse
  ouvert pour les journaux déjà écrits est nommé au § 9.6 de
  [`docs/format-de-volume-v3.md`](docs/format-de-volume-v3.md). **Depuis #18 le PRODUIT l'exerce**,
  et il faut dire aussitôt sous quelle réserve : le format de volume v3 scelle chaque secteur,
  chaque enregistrement de journal et chaque racine, mais la clé de volume n'est aujourd'hui
  distribuée que par le HARNAIS, sous jeton — aucun chemin du produit n'en fabrique ni n'en
  persiste, et un volume v3 présenté sans clé est refusé par `VAULT_STORAGE_CLE_REQUISE` avant toute
  lecture. L'invariant est donc tenu par le FORMAT et éprouvé de bout en bout, sous une clé de TEST
  ; la confidentialité en exploitation attend #21. La disposition sur disque est
  l'[ADR 0016](docs/decisions/0016-format-de-volume-v3-dispositions.md) : en-tête v3 d'un secteur,
  région d'authentification portant 34 octets par secteur logique — nonce 12, étiquette 16,
  génération 6 —, charge chiffrée, racine de 202 octets sans CRC-32 (136 au format de journal 2 ;
  voir le § 6.7 de la spécification, qui fait foi). Les vecteurs figés de #17 sont reproduits OCTET
  POUR OCTET par le chemin de production (`tests/unit/vm-volume-chiffre.test.mjs`), et sept refus y
  sont éprouvés sur ce même chemin : modification, déplacement d'adresse, autre volume, autre
  format, autre génération, secteur en clair, racine altérée — plus le refus sans clé. Deux défauts
  du modèle de référence ont été trouvés PAR EXÉCUTION en l'implémentant, et l'ADR 0016 les porte :
  le rescellement du point de contrôle n'avait pas de porte d'injection de nonce, donc échappait aux
  vecteurs ; et l'encodage canonique des entrées débordait la pile d'appel au plafond de charge de
  l'ADR 0014. **Un troisième constat porte sur l'ARCHIVE, et il est de sécurité** : le chemin
  d'export lisait le volume par la lecture autorisée, qui déchiffre. Exporter un volume v3 par ce
  chemin aurait produit une archive **en clair** — le chiffrement au repos annulé dès que le fichier
  quitte l'appareil, par omission et sans message. La tranche (a) l'a REFUSÉ plutôt que rendu ;
  **depuis #101, l'export passe par un accès BRUT au fichier** (`src/vm/opfs-volume-brut.mjs`), qui
  n'a ni clé ni géométrie logique et ne rend donc que du chiffré. Une épreuve le montre au lieu de
  l'affirmer : le clair d'un secteur connu n'apparaît nulle part dans le fichier exporté. **Une
  archive v3 se restaure sans clé et ne s'OUVRE pas sans elle** : la sauvegarde d'un volume chiffré
  est la sauvegarde de deux choses, et ce dépôt n'en gère qu'une avant #21 — perdre la clé, c'est
  perdre l'archive, et il faut le dire à l'utilisateur plutôt que le lui laisser découvrir.
  L'[ADR 0015](docs/decisions/0015-proprietes-cryptographiques-du-format.md) le définit ainsi : un
  bloc est scellé par AES-256-GCM (étiquette de 128 bits) dont les **données associées portent
  l'identité logique complète** — identifiant de volume, adresse logique, version de format,
  génération, rang de l'entrée, longueur, nom de l'algorithme —, encodée de façon injective (chaque
  champ de largeur fixe ou préfixé de sa longueur). Le nonce de 96 bits est **tiré de
  `crypto.getRandomValues`** et conservé avec chaque objet scellé. Il l'est depuis une révision de
  l'ADR, et le motif vaut d'être retenu : une revue a réfuté PAR EXÉCUTION la version précédente, où
  il était dérivé de (génération, rang). Le chemin de reprise de `generation-store.mjs` le
  réémettait — la génération ne progresse qu'à la validation, la récupération la remet à celle de la
  racine, et une fermeture PROPRE avec un dépôt non validé suffisait à réémettre un nonce. Sous GCM,
  cela livre le XOR des clairs et la clé d'authentification. La leçon est plus large que le défaut :
  dans un système conçu pour survivre aux coupures et exposé au retour arrière du support, tout
  nonce dérivé d'un état DURABLE est réémis dès que cet état recule. Ce que la propriété ne garantit
  pas est écrit dans l'ADR et non résumé ici : rien contre un détenteur de la clé, rien sur la
  taille du volume ni le motif d'accès, rien sur le **retour arrière d'un secteur** — un secteur
  ramené à une version antérieure authentique n'est pas détecté, parce que le lecteur lit sa
  génération dans la région d'authentification voisine, c'est-à-dire au même endroit que le sceau.
  Modification et déplacement partagent d'ailleurs un seul code de refus
  (`VAULT_CRYPTO_SCEAU_REFUSE`) : ils sont cryptographiquement indiscernables, et le modèle refuse
  sans prétendre les distinguer. Le budget de scellements par clé est fixé à **2^31**, la moitié du
  plafond du § 8.3 de NIST SP 800-38D, parce que le compteur qui le suit vit dans la racine et
  RECULE avec un retour arrière du support. **Depuis le format v4, il y a DEUX compteurs et non un**
  — celui du domaine `volume` et celui du domaine `journal` —, tous deux publiés dans l'en-tête
  authentifié de la racine, et chacun compte bien toutes les invocations sous SA clé. Ce que la
  séparation ne corrige pas est écrit avec elle : ils vivent toujours dans la racine, donc ils
  reculent avec elle. Preuves : `tests/unit/vm-format-chiffre-*.test.mjs` — dont
  `vm-format-chiffre-reprise.test.mjs`, qui rejoue la réfutation ci-dessus sur le magasin RÉEL de
  l'ADR 0014 — et les vecteurs figés `tests/vectors/format-chiffre-v1.json`, que #18 devra
  reproduire octet pour octet. La borne de forgerie est calculée, pas qualifiée : ≈ 2^-122,6 par
  tentative ;
- **Installation, note du 7 décembre 2026 (#408)** : la coquille garde le même handle OPFS exclusif
  de la création au manifeste, versement et datation compris. La capacité de datation appartient à
  cette naissance et se consomme une seule fois. La barrière du volume précède le retrait du journal
  de naissance ; la même session de scellement publie ses compteurs dans la nouvelle racine. Aucune
  fenêtre de substitution n'est ouverte pour économiser les empreintes. Le chemin historique qui
  ferme et rouvre conserve ses deux contrôles d'empreinte ; celui qui tient le handle conserve le
  contrôle SHA-256 de la graine et les barrières de durabilité. Voir le
  [complément de l'ADR 0034](docs/decisions/0034-archive-authentifiee-et-racine-initiale.md) et
  `tests/unit/coquille-installation-exclusive.test.mjs`.
- `SEC-GEN-001` — rejeu, troncature et mélange de générations sont refusés, **y compris sur un
  volume RESTAURÉ depuis une archive, depuis le 10 septembre 2026**
  ([#181](https://github.com/pinfada/railsbox-vault/issues/181), CRITICAL corrigé,
  [PR #184](https://github.com/pinfada/railsbox-vault/pull/184),
  [ADR 0034](docs/decisions/0034-archive-authentifiee-et-racine-initiale.md)). La revue externe
  avait montré le contraire : la restauration retire journal et témoin, l'ouverture suivante
  acceptait l'absence de racine comme une première ouverture, et l'archive n'était authentifiée que
  par un SHA-256 recalculable — un mélange de secteurs authentiques venus de deux états du même
  volume, un état **jamais produit**, se restaurait, s'ouvrait et se lisait en clair, sans refus.
  Une archive v3 porte désormais un **engagement** scellé sous une clé du domaine `archive` ; la
  première ouverture le vérifie AVANT tout clair, écrit la racine initiale, puis vide le voisin ; et
  **aucun volume légitime n'est sans racine**, ce qui rend le retrait du voisin refusable plutôt
  qu'exploitable. **Ce qui reste hors de portée est nommé** : le rejeu d'une archive ENTIÈRE et
  cohérente, c'est-à-dire le retour arrière complet du support — § 9.1 du dossier, ancrage monotone
  renvoyé à [#23](https://github.com/pinfada/railsbox-vault/issues/23). **Et une limite de plus,
  écrite le 11 septembre 2026 après la revue de sécurité de la PR #184** : le refus d'un engagement
  rend toujours le même CODE et le même MESSAGE, quelle qu'en soit la cause, mais **pas la même
  DURÉE**. L'identité et la géométrie déclarées par le voisin sont confrontées avant que l'empreinte
  du fichier ne soit calculée ; un observateur qui chronomètre apprend donc si ce qu'il a altéré est
  l'identité du volume ou son étiquette — 0,4 ms contre ~20 ms sur 2 Mio, mesuré. L'ordre est
  conservé délibérément : l'inverser offrirait un déni de service à plusieurs secondes par tentative
  pour fermer un oracle qui n'apprend rien à qui a forgé le voisin lui-même. L'indistinction promise
  porte sur le code et le message, jamais sur la durée (§ 7.3 et § 9.4 du dossier). **EXERCÉ par le
  produit depuis #19** ([ADR 0019](docs/decisions/0019-fraicheur-du-volume.md)), pour ce qui peut
  l'être — et ce qui ne le peut pas est nommé plus bas, pas masqué. #18 en avait posé la moitié
  matérielle : la racine v3 authentifie séquence, génération, nombre d'entrées, longueur de charge
  et empreinte de la suite ordonnée. Ce qui manquait était l'autre moitié, et elle manquait en
  silence — les contrôles de SÉQUENCE n'étaient présentés par AUCUN chemin, `generationMinimale` et
  `sequenceMinimale` valant `null` partout, si bien que les refus de rejeu étaient du code mort. #19
  les arme. Quatre propriétés, chacune avec son refus typé :

  **Rejeu, en session.** L'ouvreur unique lit la dernière racine validée et PRÉSENTE le plancher de
  séquence à chaque vérification de racine, ainsi qu'un plancher de génération à chaque
  enregistrement relu. Une racine ou un enregistrement authentiques mais antérieurs sont refusés
  (`VAULT_CRYPTO_REJEU`), après vérification de l'étiquette, donc sur des valeurs authentiques.
  Aucun chemin de production ne passe plus `null` pour une racine ni pour un enregistrement ; le
  seul `null` restant — l'ouverture du témoin lui-même — est justifié dans l'ADR 0019 plutôt que
  remplacé par un contrôle décoratif. Preuve : `tests/unit/vm-generation-sequence.test.mjs`, avec
  témoin positif et mutation de chaque garde.

  **Troncature et augmentation.** L'en-tête authentifié porte le nombre d'entrées et la longueur de
  charge, dérivés des entrées au moment de sceller ; une génération incomplète — ou augmentée — est
  refusée (`VAULT_CRYPTO_TRONCATURE`), et le refus traverse la couche de stockage avec sa cause.

  **Mélange.** La racine scelle l'empreinte SHA-256 de la **suite ordonnée** de ses entrées
  (adresse, longueur, rang, étiquette du bloc), si bien qu'une entrée authentique d'une autre
  génération, ou un simple réordonnancement, est refusé (`VAULT_CRYPTO_MELANGE`).

  **Fraîcheur de la région d'authentification.** La racine scelle en outre, depuis #19, une
  empreinte de la région d'authentification du volume, rescellée sous sa propre génération à chaque
  écriture de racine. À l'ouverture, la région relue est confrontée à cette empreinte **avant toute
  lecture de secteur**. Un secteur ramené à une version antérieure — quadruplet complet remis en
  place, donc authentique, ce que l'ADR 0015 nommait comme non détecté — est désormais refusé.
  Preuve : `tests/unit/vm-generation-fraicheur.test.mjs`, qui montre les deux moitiés du fait — le
  secteur s'ouvre encore par le chemin non transactionnel, et l'ouverture transactionnelle le
  refuse.

  **Ce qui reste NON DÉTECTÉ, et qu'aucune formulation ne doit laisser croire couvert :**

  - le **retour arrière complet du support** entre deux sessions. Un témoin de dernière séquence vue
    vit à côté du volume (`<volume>.temoin`, scellé, écrit après la racine et sa barrière) et refuse
    un volume dont la séquence est inférieure : cela ferme le retour arrière **partiel**, celui qui
    ne l'emporte pas. Le témoin est dans la MÊME ORIGINE que le volume ; il ne renforce pas la
    frontière de l'ADR 0002, il rend visibles les reculs partiels. **L'effort n'est pas symétrique,
    et il faut le dire** : reculer le volume AU-DELÀ d'une génération suppose d'en détenir une copie
    antérieure cohérente avec son journal, alors que neutraliser le témoin ne suppose rien — **le
    supprimer ou le tronquer suffit, sans la clé**. Reculer d'**une** génération ne suppose rien non
    plus, et ce dossier l'a longtemps nié
    ([#144](https://github.com/pinfada/railsbox-vault/issues/144), corrigé par la
    [PR #153](https://github.com/pinfada/railsbox-vault/pull/153)) : l'alternance des racines garde
    `s − 1` lisible sur le support. **Le témoin tranche ce recul-là, SAUF contre un adversaire qui
    en détient une copie antérieure** — celui de
    [#142](https://github.com/pinfada/railsbox-vault/issues/142) : contre qui **neutralise** le
    témoin, le recul est refusé (`VAULT_STORAGE_GENERATION_ROOT_CORRUPT`,
    `docs/format-de-volume-v3.md` § 6.9) ; contre qui le **rejoue**, il ne l'est pas. Le **rejeu**
    d'un témoin authentique reste possible et n'est pas détecté — le sceau achète la non-forgerie,
    pas la non-fongibilité (#142, accepté, ADR 0019 amendé le 5 septembre 2026) —, et **en
    composition avec #144 il fait perdre des octets** : un témoin de `s − 1` archivé à l'avance (62
    octets), la racine `s` abîmée, la copie remise, et les écritures **acquittées** de la génération
    `s` disparaissent sous un rapport déclarant la fraîcheur `verifiee`, **sans qu'aucun refus ne
    soit levé**. C'est le retour arrière complet de ce paragraphe, obtenu à moindre coût. Seul, le
    rejeu ne fait perdre aucun octet : il fabrique un refus permanent d'un volume sain, et le
    message de ce refus nomme le geste qui en sort avec sa condition. Épreuve :
    `tests/unit/vm-recul-generation.test.mjs`. Un fichier absent, vide ou trop court n'est pas un
    témoin, l'ouverture repart sur « première ouverture », et la fenêtre du retour arrière complet
    est **réarmée** pour qui détient déjà une copie antérieure de volume + journal. Le comportement
    est délibéré et n'est pas changé — refuser tout volume sans témoin rendrait irouvrable un volume
    neuf, restauré, ou dont le témoin a été perdu par un incident de support. Ce qui manque est une
    **ancre monotone hors du support**, renvoyée nommément à **#23** ; d'ici là, le recul complet
    reste couvert par le seul partitionnement d'origine de l'ADR 0002. Cette limite est **exécutée**
    par la dernière assertion de `tests/unit/vm-generation-fraicheur.test.mjs` : le volume, son
    journal et son témoin reculent ensemble, et le volume rouvre ;
  - le contenu du volume **entre deux points de contrôle** : la région ne change qu'au rangement, et
    l'empreinte date cet état-là ;
  - la **version du journal** n'est pas dans les données associées de la racine. Un octet retourné y
    ferait passer une racine porteuse d'empreinte pour une racine d'avant #19 ; le décodeur refuse
    ce cas par cohérence (réserve non vierge sous un format qui la dit vide) et le témoin ferme le
    reste, mais c'est une garde, pas une authentification ;
  - un volume scellé par #18 s'ouvre **une fois** sans fraîcheur, le temps que sa première racine
    neuve la pose. Le rapport d'ouverture publie cet état (`fraicheurRegion: "migree"`) au lieu de
    le taire ;

- `SEC-DURABLE-001` — aucune écriture n'est annoncée durable avant le flush effectif. Le spike #4 a
  établi que l'émulateur amont rend cet invariant **inatteignable** : son disque n'annonce pas de
  cache d'écriture, le guest n'émet donc jamais de barrière, et la commande FLUSH CACHE serait de
  toute façon acquittée sans atteindre le stockage.
  L'[ADR 0003](docs/decisions/0003-backend-de-blocs-v86.md) pose le pont qui rétablit la barrière ;
  l'ordre écriture → flush → acquittement est prouvé par `tests/vm/durability-barrier.spec.mjs`,
  avec son témoin négatif. Depuis #6 le support n'est plus la mémoire : le backend OPFS déclare
  `durable: true` et son acquittement de barrière suit un `FileSystemSyncAccessHandle.flush()` réel,
  ce que prouvent `tests/browser/opfs-block-backend.spec.mjs` et
  `tests/vm/opfs-persistence.spec.mjs` — un guest écrit, l'hôte ferme le handle, rouvre et retrouve
  les octets. #14 ferme enfin la barrière de bout en bout : le backend **attend** le
  `FileSystemSyncAccessHandle.flush()` avant d'enregistrer l'acquittement, si bien qu'aucune
  écriture n'est annoncée durable au guest avant que le flush OPFS ait rendu la main. Le contrat
  complet figure dans [`docs/architecture.md`](docs/architecture.md) (§ « Contrat de barrière de
  durabilité »), et ses cinq propriétés — ordre causal, flush retardé sans succès anticipé, échec ou
  fermeture pendant le flush, deux barrières à vide, RPO 0 après acquittement — sont prouvées de
  façon déterministe par `tests/unit/vm-durability-barrier.test.mjs` (chaîne complète moins
  l'émulateur, avec son témoin de barrière retardée) et rejouées sur le vrai support par
  `tests/vm/opfs-barrier.spec.mjs`. **#16 change ce que « durable » recouvre : ce n'est plus une
  écriture isolée, c'est une GÉNÉRATION.** L'ensemble des écritures comprises entre deux barrières
  acquittées est déposé dans un journal voisin `<volume>.gen` et n'atteint le volume qu'ENTIER ; la
  barrière valide la génération en scellant sa charge par une racine d'un seul secteur
  ([ADR 0014](docs/decisions/0014-generation-transactionnelle.md)). L'acquittement au guest reste ce
  qu'il était — il suit un flush réel du support —, mais il porte désormais sur un état complet :
  une coupure laisse **une génération validée, jamais un mélange**. La récupération d'ouverture
  écarte une génération non validée (`VAULT_STORAGE_GENERATION_DISCARDED`, publié et jamais tu),
  rejoue une génération validée, et REFUSE plutôt que de deviner dans deux cas — une charge scellée
  devenue incohérente (`VAULT_STORAGE_GENERATION_CORRUPT`) et un journal dont aucune racine n'est
  lisible alors qu'au moins une est abîmée (`VAULT_STORAGE_GENERATION_ROOT_CORRUPT`), où ce qui a
  été validé est inconnu. **La formulation exacte compte** : le volume porte la dernière génération
  validée qu'un CHEMIN D'ÉCRITURE TRANSACTIONNEL a produite ; la préparation d'image et la
  restauration écrivent un volume entier sans génération, et écartent explicitement le journal du
  volume écrasé, après avoir révoqué son manifeste (ADR 0014).

  **La mesure, et ce qu'elle a coûté.** Le taux de coupures laissant une génération validée passe de
  12,5 % (#15) à 100 % sur trois graines, sur OPFS réel (`tests/vm/resilience-arrets.spec.mjs`),
  avec zéro bloc déchiré et zéro bloc non rattachable. La cadence mesurée est celle de #15 —
  vingt-quatre blocs distincts, une barrière tous les huit — et la matrice de coupures est identique
  point pour point. Ce qui a changé pour rendre la comparaison honnête, c'est **l'oracle** : il
  connaît désormais la suite des générations attendues du scénario et n'accepte un volume que si les
  blocs publiés en forment EXACTEMENT une, ce qui le rend strictement plus discriminant que celui de
  #15. Une première version de cette tranche avait appauvri la charge mesurée au lieu d'étendre le
  juge ; une mutation a montré que la mesure ne mesurait alors plus rien, et
  `tests/unit/vm-crash-mutation.test.mjs` conserve le contre-exemple.

  **#18 change ce que la barrière rend durable : des octets CHIFFRÉS.** Le journal de génération
  scelle chaque enregistrement, la racine porte une étiquette au lieu d'un CRC-32, et le point de
  contrôle rescelle chaque secteur du volume sous un nonce neuf (ADR 0016). L'invariant lui-même
  n'est pas modifié — l'ordre écriture → flush → acquittement, la validation par racine et la
  récupération d'ouverture sont ceux de #16 —, et la mesure le confirme : la matrice de coupures de
  #15 rejouée sur le format v3, sur OPFS réel, rend **100 %** sur trois graines, sans bloc déchiré
  ni bloc non rattachable (`tests/vm/resilience-arrets.spec.mjs`). L'oracle de #15 n'a pas bougé
  d'une ligne, et c'est délibéré : il compare l'ancien et le nouveau contenu d'un secteur sur le
  CLAIR obtenu par le chemin autorisé, jamais sur les octets du support — un oracle qui comparerait
  du chiffré classerait « autre » chaque réécriture d'un même contenu, puisque le nonce change, et
  mesurerait le nonce au lieu de la reprise. Ce que #18 ajoute au registre des refus : une écriture
  DÉCHIRÉE laisse désormais un chiffré tronqué, donc un secteur REFUSÉ à la relecture
  (`VAULT_STORAGE_SCEAU_REFUSE`) là où la v2 y laissait des octets clairs plausibles.

  Reste hors de cet invariant la perte d'un cache d'écriture VOLATIL — mort du processus du
  navigateur, coupure de courant : `Worker.terminate()` ne la produit pas, aucun des deux supports
  éprouvés ne la produit, et #16 ne la mesure donc pas. Reste également hors périmètre la reprise
  complète après fermeture (#7) ;

  **#91 abaisse le plafond de charge d'une génération de 64 à 16 Mio, et cet invariant n'en est pas
  affaibli.** Un guest qui écrirait plus de 16 Mio sans jamais franchir de barrière reçoit
  `VAULT_STORAGE_GENERATION_OVERFLOW`, qui devient une erreur d'E/S ATA : un REFUS, bruyant et typé.
  C'est le contraire d'une promesse non tenue — `SEC-DURABLE-001` interdit d'annoncer durable ce qui
  ne l'est pas, et une écriture refusée n'est annoncée durable à personne. Ce qui change est la
  SURFACE du refus, pas la promesse ; le plafond est désormais calibré sur le budget de récupération
  de `docs/quality-attributes.md` et confronté à ce que l'image de référence demande réellement
  (amendement du 2026-08-27 de l'ADR 0014) ;

- `SEC-UPDATE-001` — runtime et application sont identifiés et vérifiés avant d'ouvrir le volume en
  écriture. #10 en a écrit la règle — `assertVolumeWritable` refuse un volume sans manifeste
  identifiable (`VAULT_MANIFEST_UNIDENTIFIED`) — mais aucun chemin de production ne l'appelait :
  l'invariant était énoncé, pas exercé. Depuis #12 il l'est, et voici exactement dans quelle mesure.
  Un volume **identifié** ne s'ouvre en écriture que par `openVolumeForWrite`
  (`src/vm/opfs-volume-open.mjs`), qui lit le manifeste posé à côté du volume, le soumet à
  `assertVolumeWritable` et n'ouvre qu'ensuite ; **le boot y passe**, et un volume sans manifeste y
  est refusé avant même la construction de v86. Un volume **anonyme** n'est ouvrable que par le
  chemin qui va l'identifier — préparation depuis l'image de référence, restauration — et reste
  refusé au boot tant que son manifeste n'est pas inscrit. Les bancs #4/#6/#14 et les phases de
  mesure n'ouvrent aucun volume applicatif. Les deux moitiés de l'invariant existent donc enfin : la
  restauration (et toute création de volume) **écrit** le manifeste, en dernier geste et après avoir
  relu le volume entier, et le boot **l'exige**. Il n'existe **aucune période de transition** : un
  volume sans manifeste est refusé, jamais complété par une identité devinée. **Depuis #18 et #101,
  cette identité n'est plus seulement déclarée : elle est OPPOSABLE.** Le manifeste v3 porte
  `volume.id`, un identifiant opaque tiré à la création — ou à la migration, puisqu'un v2 n'en a pas
  —, immuable ensuite ; l'ouvreur le confronte à celui que l'en-tête du fichier porte et refuse
  l'écart par `VAULT_STORAGE_IDENTITE_VOLUME`. Et il entre dans les **données associées** de chaque
  secteur : présenter un autre fichier sous le même manifeste ne produit donc pas une lecture
  plausible, mais un sceau refusé. Avant v3, deux volumes de la même application n'étaient séparés
  par rien. La portée du contrôle, elle, ne change pas : l'en-tête n'est **pas** authentifié — c'est
  un localisateur —, et ce qui est opposable est le sceau, pas l'en-tête. **Portée exacte du
  contrôle** : `openOpfsVolume` reste appelable directement, et treize sites de production le font
  encore (énumérés et justifiés dans
  [l'ADR 0009](docs/decisions/0009-restauration-inter-origine.md)). Rien dans l'outillage n'empêche
  un nouveau chemin d'en ajouter un sans passer par l'ouvreur : c'est une **discipline de revue, pas
  une contrainte du code**. Fermer `openOpfsVolume` derrière un module privé reste du travail
  découvert. Preuves : `tests/unit/vm-opfs-volume-open.test.mjs` (le refus précède l'ouverture) et
  un témoin Bout en bout où le manifeste d'un volume restauré est retiré, puis le boot refusé
  (`tests/e2e/restauration-inter-origine.spec.mjs`, rétabli par #101). **Depuis #13**, un troisième
  état est couvert par le même contrôle : un volume dont la **migration de format** a été
  interrompue. La migration révoque le manifeste avant de muter et ne le réinscrit qu'après l'avoir
  relu depuis le support ; entre les deux, le volume est **non identifié** et le boot le refuse par
  `VAULT_MANIFEST_UNIDENTIFIED` avant même que v86 ne soit construit — une migration inachevée ne
  peut pas se faire passer pour un volume valide. Le **journal de reprise** `<volume>.migration`,
  nouveau voisin persistant, porte le manifeste source et la preuve de sauvegarde retenue ; il n'est
  **ni chiffré ni authentifié** (jalon 4, comme le manifeste), si bien qu'un support hostile
  pourrait faire reprendre une migration depuis une identité forgée : la confiance repose ici encore
  sur le partitionnement OPFS par origine (ADR 0002). Son suffixe est **réservé** — aucun volume ne
  peut le porter — pour que migrer un volume ne puisse jamais détruire un volume légitime homonyme.
  Preuves : `tests/unit/vm-volume-migration.test.mjs` (cinq points de rupture, volume jamais valide
  à moitié) et un témoin Bout en bout où la migration est coupée après la révocation, puis le boot
  refusé (`tests/e2e/migration-volume-versionne.spec.mjs`, rétabli par #101, qui fournit la
  migration v2 → v3 dont la tranche (a) n'avait déclaré que le chemin). Décision :
  [ADR 0011](docs/decisions/0011-migration-de-format-et-reprise.md). **Depuis #16**, un TROISIÈME
  voisin persistant existe : le **journal de génération** `<volume>.gen`, qui porte les écritures
  d'une génération en cours et la racine qui la valide. Il n'est **ni chiffré ni authentifié** — sa
  somme de contrôle est un CRC-32, qui détecte la déchirure et l'octet retourné mais qu'un
  altérateur ayant accès à OPFS recalculerait sans difficulté. Le remède est celui du jalon 4
  (`SEC-BLOCK-001`, `SEC-GEN-001`) ; jusque-là, la confiance repose ici encore sur le
  partitionnement OPFS par origine (ADR 0002). Son suffixe est **réservé**, et il est retiré avec le
  volume qu'il décrit : un journal survivant ferait rejouer, sur un volume homonyme, une génération
  qui ne lui appartient pas. Décision :
  [ADR 0014](docs/decisions/0014-generation-transactionnelle.md) ; Depuis **#21**, un QUATRIÈME
  voisin persistant existe : l'**enveloppe de clé** `<volume>.cles`, qui porte les DEK enveloppées.
  Elle est chiffrée et authentifiée, elle — c'est tout son objet — mais elle est aussi le seul
  chemin vers le volume : **sa perte vaut la perte des données**, et sa somme de contrôle de page ne
  protège contre AUCUN adversaire (elle sépare l'accident de l'écriture complète, pas plus). Son
  suffixe est **réservé**, et il est retiré avec le volume qu'il décrit. Décision :
  [ADR 0020](docs/decisions/0020-enveloppe-de-cle.md). **Depuis #147**, un MÉCANISME existe pour que
  la perte des clés ne soit plus la perte du volume — un code de récupération, s'il a été créé
  AVANT, ouvre encore. **Depuis #162
  ([ADR 0029](docs/decisions/0029-deverrouillage-dans-la-coquille.md)), la coquille de produit OFFRE
  ce code** : un geste le crée, il est rendu une fois avec la version d'enveloppe, et il rouvre le
  coffre depuis la même coquille. Une réserve demeure, et ce n'en est pas une petite : un volume
  dont le propriétaire n'a jamais créé de moyen de récupération se perd toujours avec ses clés — le
  produit l'AVERTIT dès qu'un coffre ouvert n'en porte aucun, il ne le crée pas à sa place. **Depuis
  #149 (tranche 3 de #23), l'archive emporte la capacité d'ouvrir** : un volume chiffré restauré sur
  un autre appareil s'ouvre par le code, et le code n'entre jamais dans l'archive. La perte du
  FICHIER reste la perte du volume ;
- `SEC-RECOVERY-001` — chaque moyen de récupération annoncé possède un test de succès, de révocation
  et de perte définitive. **Le mécanisme est exercé, et ce que la récupération RESTAURE l'est
  désormais aussi** ([#181](https://github.com/pinfada/railsbox-vault/issues/181), CRITICAL corrigé
  le 10 septembre 2026, [PR #184](https://github.com/pinfada/railsbox-vault/pull/184)). Une archive
  restaurée rend la capacité d'ouvrir, ET son engagement atteste que ce qu'elle porte est un état
  que le volume a réellement produit : la première ouverture le vérifie avant tout clair. La réserve
  qui pesait sur cette ligne est levée ; celle du § 9.1 — une archive entière et cohérente rejouée —
  ne l'est pas, et elle ne prétend pas l'être. **EXERCÉ depuis #162 ; il l'était SOUS RÉSERVE depuis
  #147.** #21 en avait posé la moitié mécanique — révoquer un emplacement est éprouvé, et révoquer
  le DERNIER est refusé, parce qu'un volume sans issue n'est pas un état acceptable — mais aucun
  moyen de RÉCUPÉRATION n'existait : perdre toutes ses clés de déverrouillage revenait à perdre le
  volume. #147 (tranche 1 de #23) pose le premier : un **code de récupération GÉNÉRÉ par le
  produit**, cent vingt-huit bits tirés de `crypto.getRandomValues`, rendu en vingt-huit symboles
  base 32 de Crockford avec une somme de contrôle, **rendu une seule fois** et persisté nulle part.
  Décision : [ADR 0025](docs/decisions/0025-moyen-de-recuperation.md). Les trois épreuves que
  l'invariant exige sont nommées : succès, révocation et perte définitive dans
  `tests/unit/vm-derivation-recuperation.test.mjs`, et le cycle complet sur l'OPFS réel des trois
  moteurs dans `tests/browser/deverrouillage-frontiere.spec.mjs`. **Depuis #148, la RÉVOCATION
  D'URGENCE est éprouvée elle aussi** : « retirer tous les emplacements sauf celui que la clé
  présentée ouvre » tient en une version et une barrière, la matrice de coupures le classe à chaque
  rang (tous les emplacements, ou le seul retenu, jamais un sous-ensemble), et plus AUCUN octet d'un
  emplacement retiré ne subsiste dans les 16 384 du fichier —
  `tests/unit/vm-enveloppe-revocation-urgence.test.mjs`,
  `tests/unit/vm-enveloppe-coupures.test.mjs`, et le geste sur l'OPFS réel dans
  `tests/browser/enveloppe-frontiere.spec.mjs`. Ce que cela ne rattrape pas est l'entrée 12 de la
  liste « non couvert » : révoquer ne rechiffre pas. **Depuis #149, la tranche 3 ferme le
  transport** : une archive emporte une enveloppe de RÉCUPÉRATION SEULE, et un volume chiffré
  restauré sur une autre origine **s'ouvre par le code** — le cycle est mesuré au niveau unitaire
  (`tests/unit/vm-restauration-recuperation.test.mjs`) et joué de bout en bout, deux origines
  réelles et boot Rails compris, par `tests/e2e/archive-recuperation-inter-origine.spec.mjs`.
  Décision : [ADR 0027](docs/decisions/0027-archive-et-ancre-de-version.md). **La réserve écrite ici
  est LEVÉE depuis #162** ([ADR 0029](docs/decisions/0029-deverrouillage-dans-la-coquille.md)) : la
  coquille de produit OFFRE le moyen de récupération à un utilisateur — un geste le crée, le code
  est rendu une fois avec la version d'enveloppe, et il rouvre le coffre depuis la même coquille,
  saisi sous sa forme humaine. Le Worker des bancs n'est plus le seul appelant hors épreuves.

  **Un coffre peut porter PLUSIEURS feuilles, et toutes ouvrent** (#214, 16 septembre 2026). Le
  format ne l'a jamais interdit — l'ADR 0025, limite 10, écrit « rien n'empêche d'en créer plusieurs
  », et une archive les emporte toutes. Ce qui manquait est que l'OUVERTURE en choisissait une : le
  Worker de confiance dérivait sous le PREMIER emplacement de type 4, si bien qu'un second code —
  rendu par le produit après un rechargement de page — était refusé. L'ouverture dérive désormais
  une KEK par emplacement de type 4 et les essaie TOUTES, **sans court-circuit, quel que soit le
  refus rencontré** : aucun refus ne sort de la boucle — ni un `REJEU`, qui n'arrive qu'avec la
  bonne clé, ni la dérivation refusée d'un emplacement écrit par un produit plus récent —, si bien
  qu'une ouverture, réussie ou refusée, coûte le même nombre d'appels AEAD quel que soit le rang de
  la feuille employée (revue de sécurité de la PR #219, constats 1 et 2). Les refus sont tranchés
  après la boucle : un refus du fichier l'emporte même sur un succès, dont la clé de volume est
  alors effacée ; un code mal recopié est refusé avant toute dérivation. Trois conséquences, écrites
  plutôt qu'arrondies : N feuilles ouvrent le coffre tant qu'aucune n'est retirée ; le CONTREPOIDS
  est la révocation d'urgence de l'étape 9, qui retire TOUS les autres moyens — phrase, passkey,
  autres feuilles — sauf celui employé ; retirer la seule feuille perdue est #218 ; et le temps d'un
  refus est celui de N tentatives entières, non court-circuitées — ce que le dépôt mesure est le
  nombre d'appels, jamais le temps d'horloge (ADR 0025, limite 9). Sur une page v2, un succès coûte
  exactement UN appel de plus qu'un refus, l'ouverture de la racine, que seul un succès atteint ; la
  première ouverture d'une page v1 y ajoute sa migration et sa relecture (mesuré : 11 decrypt au
  succès, 6 au refus, une seule migration quel que soit le rang).

  **Retirer les autres feuilles sans détruire la phrase ni la passkey** (#218, 4 décembre 2026,
  [ADR 0061](docs/decisions/0061-retirer-les-codes-que-l-on-n-a-plus.md)). L'opération
  `revoquerCodesSauf` conserve tous les emplacements non-type-4 (phrase, passkey…) et l'unique code
  de récupération prouvé par la saisie, en une version, une barrière et l'effacement entier de la
  page libérée (quatre gestes, matrice de coupures dans
  `tests/unit/vm-enveloppe-coupures.test.mjs`). Une séance ouverte par un code de récupération ne
  peut garder que ce même code (aucune autorité nouvelle sur un onglet ouvert) ; une copie
  résiduelle `coquille-sauvegarde` et un lien `blob:` ouvert sur la page sont retirés ; une copie
  d'archive prise avant le retrait reste ouvrable par les codes qu'elle emportait (ADR 0026 d.3).

  Ce qui n'est PAS couvert, et n'est pas une réserve de l'invariant : la RÉVOCATION depuis la
  coquille appartient au cycle de vie assemblé (#163) ; retirer UN code nommément, sans toucher aux
  autres moyens, n'existe pas encore (#218). L'impression de la feuille sort par un chemin que le
  produit ne maîtrise pas — pilote, file d'attente, parfois un PDF sur le disque. La coquille
  affiche ; elle n'imprime pas, et ne le promet pas.

  **La révocation d'urgence est une AIDE à la personne, pas une garde (#265, ADR 0039 § 5, ADR
  0049).** Elle est irréversible : elle se demande en deux temps (« Révoquer… » ouvre une
  confirmation qui redit ce qui part et ce qui reste, au compte exact des feuilles ; « Oui, révoquer
  les autres moyens » envoie), « Terminer sans révoquer » précède « Révoquer… » dans le DOM — donc à
  l'écran et à la tabulation —, et « Révoquer… » n'est jamais le bouton principal. Ce que la page
  AFFIRME du coffre est une projection de l'état du magasin (`src/coquille/`), écrite par un rendeur
  unique dans un conteneur masqué par la feuille de style tant qu'aucune estampille n'a été posée :
  une page dont le script ne s'exécute plus n'affirme rien. Le constat de la feuille et les moyens
  du coffre ne sont donnés à la page que par deux portes (`lirePublic`, `lireLeConstat`), et le
  canal n'écrit plus aucun miroir. **Le masquage est vérifié AVANT tout envoi** : si l'affichage ne
  peut pas être masqué, ni la révocation, ni l'ajout d'un code, ni la restauration ne partent (zéro
  message sur le canal, mesuré sur trois moteurs). Après un envoi dont l'issue est inconnue (réponse
  malformée, refus, mort du Worker), la page dit « peut-être » — jamais « refusée » — et n'offre
  plus de révocation avant la vérification. Après un rechargement, l'indice persisté n'ouvre que «
  aucun geste de révocation n'a été fait dans cette séance » : il ne fait JAMAIS dire « révoqué ».
  **Ce qui n'est PAS prouvé** : l'annonce par un lecteur d'écran réel (seuls le rôle, le nom
  accessible et l'ordre de tabulation le sont) ; un navigateur gravement défaillant peut laisser un
  nœud visible, ce qui n'autorise jamais un envoi ni une modification (L11″) ; la glue de `public/`
  n'est mutée par aucune campagne (ADR 0049, C2-L2) ; l'ordre d'écriture de `parcours.json` entre
  deux documents (L13′) — aucun de ses champs ne ferme ni n'ouvre un geste de récupération.

  **Le parcours guidé (#193, ADR 0040) exige que la feuille soit ÉPROUVÉE avant d'avancer**
  (amendement du 18/09/2026, #239) : après « J'ai recopié mon code », la personne VERROUILLE son
  coffre — la page se recharge, et le code part avec le document —, puis le rouvre avec le code lu
  sur sa feuille. La page ne compare plus rien : c'est le Worker de confiance qui CONSTATE que ce
  code ouvre, et qui l'inscrit au secteur 1 scellé du volume `coquille` (identifiant de
  l'emplacement, jamais le code). Ce que l'épreuve ne prouve pas : que le papier sera gardé, ni
  qu'il est lisible dans un an.

  **L'ordre est tenu par une progression PERSISTÉE, et il ne protège que la personne** (revue
  d'intégration de la PR #213, constats 1 à 3). Le fichier `parcours.json` de l'OPFS de l'origine de
  confiance porte l'étape atteinte et trois indications sur le code — rendu, sa version, confirmé —,
  jamais le code ni la phrase (`ecrireProgression` ne recopie que ces champs). Une étape demandée
  par l'URL au-delà de l'étape atteinte est ramenée ; travail, sauvegarde et révocation exigent un
  code confirmé. L'écran de récupération peut servir à apporter cette confirmation. Après un
  rechargement, les indications relues sur le code sont ignorées (VULN-04). Depuis le 18/09/2026
  (#239), la garde des étapes 4 à 9 n'est plus aucun champ de ce fichier : c'est `feuilleEprouvee`,
  le constat du Worker (un identifiant inscrit au secteur 1 est encore un emplacement de
  récupération de l'enveloppe), publié dans la réponse d'ouverture et relevé par la coquille. Le
  fichier garde deux INDICES — la feuille déjà éprouvée, la visite finie — qui choisissent le
  premier formulaire d'un coffre verrouillé et la présentation de l'étape 4, jamais un écran de
  travail : falsifiés, ils coûtent un détour d'un écran, puis le constat du Worker les corrige. Un
  code existant se VÉRIFIE en ouvrant le coffre par ce code, UNE fois par appareil, et la personne
  qui n'a plus sa feuille en demande une NOUVELLE depuis le même écran. Aucun texte de la page ne
  garde un code en clair après un geste qui le consomme. Ce que l'ordre ne protège PAS : quelqu'un
  qui exécute du code de même origine modifie la mémoire ou appelle les gestes par la vue complète
  des épreuves ; les gardes de sécurité restent dans les gestes du Worker de confiance, inchangées.

### Ce que la coquille RETIENT pendant qu'un coffre est ouvert

Le Worker de confiance garde, pour la durée de la session ouverte, la **clé de déverrouillage**
(KEK) qui a servi à ouvrir. Ce n'est pas un effet de bord : ajouter un emplacement — créer un moyen
de récupération — exige de détenir une clé qui ouvre déjà (ADR 0020), et sans rétention la coquille
devrait redemander la phrase, donc la faire vivre une seconde fois et payer une seconde dérivation,
pour un geste que l'utilisateur vient de rendre possible.

Elle vit du même côté de la frontière que la clé de volume développée, ne franchit aucun port, et
disparaît avec l'onglet. C'est un endroit de plus où un secret existe — et **cette durée est
désormais BORNÉE**, depuis #169
([ADR 0031](docs/decisions/0031-verrouiller-le-worker-meurt-l-instantane-survit.md)) : deux
déclencheurs la ferment, un geste « Verrouiller » et un **délai d'inactivité de dix minutes**, tenu
entre une minute et une heure par le code et rangé nulle part sur l'appareil. Le verrouillage arrête
la VM, capture l'instantané, ferme les volumes (`close()`), **puis** termine le Worker de confiance,
et la coquille se recharge : le cadre applicatif disparaît, la coquille revient `verrouille`, et
rien n'est dérivé sans un nouveau geste.

**Fermer l'onglet n'est pas verrouiller, et depuis #170 la coquille en fait quand même quelque
chose** ([ADR 0032](docs/decisions/0032-les-fins-d-onglet-ce-que-le-moteur-livre.md)) : sur
`pagehide`, elle termine le Worker de confiance tout de suite, sans capture ni `close()` — aucune
tâche asynchrone n'est garantie là. Elle le termine **dès qu'il vit**, et non « si le coffre est
ouvert » : le Worker reçoit la clé de déverrouillage AVANT que l'état publié devienne `ouvert`, et
une garde qui aurait lu cet état aurait laissé vivre un Worker qui tenait déjà les clés (constat 1
de la revue de sécurité de la PR #177). L'avance ainsi gagnée sur une mort que la fermeture obtient
de toute façon se paie : ce qui n'était pas acquitté est perdu, comme à toute coupure
([ADR 0014](docs/decisions/0014-generation-transactionnelle.md)), et la réouverture est un boot à
froid si aucun instantané cohérent n'existe. Le bouton « Verrouiller » reste le chemin qui paie une
seconde au lieu de cent. **Aucun de ces écouteurs n'est une garantie** : la garantie est que rien
n'est écrit nulle part, et c'est elle qu'une épreuve mesure sur les trois moteurs — l'onglet fermé
sans aucun verrouillage, un document neuf du même profil lit `verrouille`, et la fouille des six
stockages n'y retrouve pas la phrase.

Ce qui se dit, et ce qui ne se dit pas : **le Worker qui détenait les clés est mort**. « Les clés
sont effacées » ne s'écrit pas — effacer une `string` est impossible en JavaScript
([ADR 0021](docs/decisions/0021-derivation-des-cles-de-deverrouillage.md), décision 7), et
`interne.kek = null` reste une hygiène, pas une promesse. Ce que le verrouillage **ne défend pas**
est écrit au même niveau : la mémoire du processus et le fichier d'échange, un navigateur ou une
extension compromis, l'adversaire qui écrit dans l'OPFS de l'origine de confiance, l'épaule, et la
copie du volume DÉJÀ prise — **verrouiller ne rechiffre pas**, pas plus que révoquer. Voir
l'[ADR 0029](docs/decisions/0029-deverrouillage-dans-la-coquille.md), limite 2 (note datée du 8
septembre 2026).

### Ce que le moyen de récupération COUVRE, et ce qu'il ne couvre pas

Les deux listes sont au même niveau, et la seconde n'est pas une liste de travaux à venir : c'est ce
que le produit ne promet pas. `tests/unit/dossier-de-revue.test.mjs` relit leurs huit entrées.

**Couvert.**

1. **Passkey perdue** — l'appareil qui portait la créance a disparu, l'emplacement `webauthn-prf`
   n'ouvre plus rien. Le code ouvre, et un emplacement neuf se recrée sous lui.
2. **Appareil perdu, avec l'archive et le code** — l'archive restaure les données, **et le code
   rouvre l'enveloppe**. **VRAI depuis #149**
   ([ADR 0027](docs/decisions/0027-archive-et-ancre-de-version.md)) : l'archive emporte une page
   d'enveloppe ne portant que des emplacements de type 4, la restauration écrit `<volume>.cles` à
   partir d'elle, et le volume restauré s'ouvre par le code sur un appareil qui n'a jamais vu la
   moindre autre clé. La réserve qui figurait ici — « l'archive n'emporte PAS `<volume>.cles` »,
   décision 6 de [l'ADR 0020](docs/decisions/0020-enveloppe-de-cle.md) — est LEVÉE, et cette
   décision-là est révisée.

   **Ce que ce service coûte, et il est dit ici plutôt que découvert** : une archive volée offre au
   code une cible hors ligne — l'adversaire essaie des codes contre la DEK enveloppée sans qu'aucun
   système ne compte ses essais. Ce qui rend ce profil acceptable est que le code porte **128 bits
   TIRÉS** et n'est le choix de personne. C'est pourquoi une **phrase secrète ne voyage jamais** :
   elle porte l'entropie qu'un humain a bien voulu lui donner.

3. **Phrase oubliée** — le code ouvre, et une phrase neuve se recrée sous lui. C'est exactement le
   cycle que le bout en bout des trois moteurs joue.
4. **Emplacement compromis** — il se **révoque**, et un adversaire qui en tenait la clé retrouve le
   refus d'une clé inconnue, indiscernable. **Depuis #148**, le geste composé existe : « révoquer
   tout sauf celui que je tiens » retire tous les emplacements en UNE version et UNE barrière, et
   l'emplacement conservé est celui que la clé présentée OUVRE — jamais un identifiant fourni, qu'un
   inventaire public livre à qui le demande. Décision :
   [ADR 0026](docs/decisions/0026-revocation-d-urgence-et-page-libre.md). **Réserve, et elle porte
   sur toutes les révocations** : révoquer NE RECHIFFRE PAS — voir l'entrée 12.

5. **Une archive porte l'enveloppe de récupération** — qui détient **l'archive ET le code** ouvre le
   volume, où qu'il soit ; **l'archive seule n'ouvre rien**, et le code seul n'ouvre rien non plus
   puisqu'il n'y a pas de données. C'est le service que #149 rend, et sa contrepartie est l'entrée 2
   ci-dessus. L'archive ne porte **jamais** un emplacement `phrase` ni `webauthn-prf`, et **jamais**
   le code : `tests/unit/vm-archive-recuperation.test.mjs` décode la page embarquée et vérifie les
   types, et cherche le code sous ses trois formes.

**Non couvert.**

6. **Tous les moyens perdus, code compris** — le volume est PERDU, définitivement. Il n'existe
   **aucun séquestre**, aucune copie de secours, aucun moyen pour l'éditeur de rouvrir un coffre, et
   **c'est délibéré** : un séquestre serait une clé de plus, chez quelqu'un d'autre.
7. **Archive perdue** — le code ouvre une enveloppe, pas un volume disparu. La sauvegarde reste
   l'affaire de l'exploitant.
8. **Copie du code prise avant la révocation** — qui a photographié la feuille tient la clé jusqu'à
   la révocation, et rien ne dit qu'une copie a été prise. La révocation est le seul remède, et elle
   n'est pas rétroactive.
9. **La SUBSTITUTION de la page embarquée d'une archive à l'enveloppe vivante, à version ÉGALE** —
   depuis #149, chaque archive porte une page d'enveloppe AUTHENTIQUE du volume, signée sous sa clé
   et portant sa version du jour de l'export. Un adversaire qui peut ÉCRIRE dans l'OPFS de l'origine
   de confiance — le même que celui de l'ADR 0019 § 6.9, qui détruit déjà le volume s'il le veut —
   peut l'installer à la place de `<volume>.cles`. Les phrases et les passkeys cessent alors
   d'ouvrir, sans qu'aucune révocation ait eu lieu.

   **L'effet est un DÉNI, pas une exposition** : rien n'est lu, rien n'est perdu, et le code ouvre
   encore — c'est même la seule chose qui ouvre. **`versionMinimale` ne le voit pas, par
   construction** : la page substituée porte la MÊME version que la vivante, et une ancre qui
   compare des versions ne distingue pas deux pages authentiques de même rang. Ce que #149 change
   n'est pas la capacité de l'adversaire mais la PROVENANCE de la page : elle ne réside plus
   seulement sur l'appareil, elle est dans chaque archive.

   Ce qui le fermerait est nommé, et **non décidé** : une marque « page d'archive » dans les données
   associées de la racine, refusée comme page vivante. Elle n'empêcherait pas l'installation — elle
   n'achèterait qu'un diagnostic —, et elle invaliderait les vecteurs figés
   `tests/vectors/enveloppe-v1.json`. Le prix dépasse le gain tant qu'aucune mesure ne montre le
   contraire.

10. **Retour arrière COMPLET du support** — remettre en place une copie entière et cohérente du
    volume et de son enveloppe ramène un emplacement révoqué. C'est la limite que
    [l'ADR 0020](docs/decisions/0020-enveloppe-de-cle.md) nomme, et le code de récupération ne la
    ferme pas.
11. **Ce que le SUPPORT garde de l'emplacement retiré, entre les deux barrières d'une révocation** —
    `<volume>.cles` porte DEUX pages en alternance, et une révocation n'en réécrivait qu'une : les
    octets de l'emplacement retiré — identifiant, paramètres publics, sel, **DEK enveloppée et
    étiquette** — subsistaient dans l'autre jusqu'au geste d'enveloppe suivant. C'est le constat
    [#156](https://github.com/pinfada/railsbox-vault/issues/156), et **#148 le corrige** : toute
    mutation qui RETIRE une clé écrit 8192 zéros sur la page libérée, après la barrière qui publie
    ([ADR 0026](docs/decisions/0026-revocation-d-urgence-et-page-libre.md)).

    **La promesse exacte, et elle est bornée en deux endroits.** La page libre est effacée après
    chaque retrait ; **si une coupure survient entre la barrière qui publie et la seconde, la page
    ancienne reste lisible JUSQU'À LA MUTATION SUIVANTE, qui la réécrit ; aucune réparation n'est
    jouée à l'ouverture** — ouvrir une enveloppe est une lecture, et un ouvreur qui écrirait
    déplacerait la fenêtre sans la fermer, puisque la réparation elle-même peut être coupée. Ce que
    la coupure ne touche pas est la SERRURE : aucune clé retirée n'ouvre, et c'est mesuré.

    **Et le support, dans tous les cas.** La promesse porte sur le FICHIER tel que le produit le
    relit, jamais sur les blocs sous-jacents : un système de fichiers à copie sur écriture, un SSD
    qui remappe, un instantané pris entre les deux barrières peuvent conserver les anciens octets,
    et le produit ne peut ni l'empêcher ni l'observer. C'est un « fait, non garanti », dans les
    termes de la décision 7 de
    [l'ADR 0021](docs/decisions/0021-derivation-des-cles-de-deverrouillage.md).

12. **Toute copie prise AVANT une révocation, code ou fichier** — **révoquer ne RECHIFFRE PAS.** Une
    révocation retire une clé de déverrouillage ; elle ne change pas la clé de volume. Qui détient
    `<volume>` et une page ANTÉRIEURE de `<volume>.cles` développe toujours la même DEK et lit
    toujours le volume tel qu'il était. La révocation protège le fichier À VENIR, pas la copie déjà
    prise. La seule parade est la **rotation de la clé de volume**, hors périmètre : rechiffrer 512
    Mio coûte 87,6 s ([ADR 0015](docs/decisions/0015-proprietes-cryptographiques-du-format.md),
    [ADR 0016](docs/decisions/0016-format-de-volume-v3-dispositions.md)), et aucun chemin du produit
    ne l'offre.

13. **Ce que la révocation garantit face à un déverrouillage concurrent (#311, C5).** Une clé
    révoquée ne finit plus « ouverte » : le Worker de confiance rouvre l'enveloppe SOUS le handle
    exclusif du volume, et exige le même emplacement et la même clé de volume avant de publier «
    ouvert ». Le refus est celui d'une clé inconnue, le handle est rendu, la clé effacée
    ([ADR 0029](docs/decisions/0029-deverrouillage-dans-la-coquille.md), limite 12). Mesuré sur le
    Worker de produit, deux onglets réels, Chromium et Firefox ; la même séquence rend « ouvert »
    sans le correctif (commit rouge `e9fb17c`).

    **La création et la restauration prennent le même verrou** (revue de la PR #314, constats 1 ;
    [#313](https://github.com/pinfada/railsbox-vault/issues/313)) : le handle exclusif du volume
    `coquille`, pris AVANT d'écrire `coquille.cles`, puis le **constat COMPLET de l'emplacement
    refait sous ce verrou** — le même que celui du début du geste, avec les mêmes refus typés —
    avant toute écriture, et le verrou tenu jusqu'après l'écriture. Ce que cela établit, exactement
    :
    - _restauration_ : refusée si l'emplacement n'est plus vide (`VAULT_COQUILLE_EMPLACEMENT_OCCUPE`
      ou le refus du constat) ; l'enveloppe d'un coffre créé pendant sa suspension — phrase et
      récupération — reste intacte ;
    - _création_ : refusée si le constat refait sous le verrou refuse l'emplacement — restauration
      interrompue après le disque, disque d'un autre coffre, coffre antérieur — sous son refus typé,
      **ou si l'emplacement a changé depuis le constat qui a décidé de créer**
      (`VAULT_COQUILLE_EMPLACEMENT_OCCUPE`), y compris quand un autre onglet a créé son coffre entre
      les deux. Elle ne réinterprète pas un état que cette décision avait admis (un manifeste sans
      enveloppe, par exemple : ce cas existait déjà et n'est pas changé) ; si une enveloppe est déjà
      là, `creerEnveloppe` la refuse (`VAULT_ENVELOPPE_PRESENTE`). Un autre détenteur du volume les
      fait refuser `VAULT_STORAGE_BUSY`. La clé de volume tirée est effacée sur tout échec, y
      compris une prise de handle rejetée.

    Mesuré sur le Worker de produit, deux onglets réels, **Chromium et Firefox**, avec une enveloppe
    de récupération antérieure ; le constat refait est mesuré sur le banc du vrai Worker
    (restauration interrompue, disque d'un autre coffre, état changé pendant l'attente) et, pour la
    restauration interrompue, dans le navigateur.

    **Ce qui reste, dit sans détour.** (a) **Un détenteur antérieur de la clé de volume la garde** :
    s'il avait exécuté l'ouverture de l'enveloppe avant la révocation, il lit le volume (limite 12)
    ; la rotation de la clé de volume reste hors périmètre. (b) **Le verrou lie le code qui le
    prend** : les bancs gardent l’ancien ordre ; le produit ne les emprunte pas. (c) **Une
    restauration n'est pas atomique** : une coupure pendant l'import laisse une restauration
    interrompue, que le même geste répare. (d) **Non mesurés** : la suspension réelle d'un onglet
    d'arrière-plan ; WebKit (pas d'OPFS synchrone dans un Worker, refus typé exigé).

**Ce qui sort de l'appareil sort du périmètre.** Un code imprimé passe par un spouleur, parfois par
un fichier PDF intermédiaire, parfois par le disque d'une imprimante réseau. Vault ne maîtrise aucun
de ces chemins, ne les observe pas, et ne promet rien à leur sujet.

Chaque invariant devra être relié à un test automatisé ou, pour une revue externe, à un constat
public et sa disposition.

### Table des statuts, au 6 septembre 2026

Le vocabulaire est FERMÉ — **exercé**, **exercé sous réserve**, **non exercé** — et il porte sur le
CODE du jour, pas sur l'intention. « Exercé sous réserve » veut dire : un chemin de production
l'exerce, et une condition écrite en limite la portée. Aucun invariant « à venir » n'est présenté
comme tenu. La table est relue par `tests/unit/dossier-de-revue.test.mjs`, qui exige une ligne par
invariant, un statut du vocabulaire, et une épreuve qui existe.

**`SEC-ORIGIN-001` porte DEUX lignes depuis #161, et c'est une décision.** Il était « exercé »
contre la coquille du SPIKE — une page de banc, écrite « compétente, PAS durcie », qui plante des
appâts délibérés et dont le secret est `SHELL_SECRET`. Un statut unique aurait donc couvert une
coquille que personne n'avait écrite. Les deux lignes disent ce qui est prouvé de laquelle : le banc
reste le témoin des quatre topologies de l'ADR 0002, et la coquille de produit a désormais sa propre
épreuve, sur ses ports réels, contre une application malveillante servie par l'origine applicative.

**La ligne de la coquille de PRODUIT passe « exercé » avec #163**, et il faut dire sur quoi. La
partition d'origine est démontrée par la topologie — pas par COOP, pas par COEP (ADR 0010) —, et
elle l'était déjà depuis #161. Ce qui manquait était le CYCLE : la frontière était éprouvée sur une
coquille qui n'ouvrait aucun volume applicatif et ne bootait aucune machine. Elle l'est désormais
sur une coquille qui installe une application, ouvre son volume sous la clé développée de son
enveloppe, boote Rails dans son Worker de confiance, se referme proprement et rouvre — pendant que
le document applicatif encadré, sur l'autre origine, n'obtient qu'un état et un compte de barrières.
Les réserves qui restent ne portent plus sur la partition, et elles sont nommées dans la colonne.

**#192 ajoute un geste, et pas une réserve** (ADR 0038). Le document encadré est désormais SERVI par
le guest : il demande un chemin HTTP, et la coquille lui rend ce que Rails a répondu. Ce que la
frontière y gagne se dit en une phrase — **le document ne voit toujours que des réponses HTTP** —,
et ce qu'elle n'y perd pas se dit en trois :

- **les dix refus sont INCHANGÉS**, et l'application malveillante les rejoue dans le même relevé que
  les huit tentatives contre le chemin neuf (`tests/browser/coquille-service-applicatif.spec.mjs`,
  trois moteurs) ;
- **le canal privilégié ne gagne aucun type.** Le relais a son propre canal, établi dans la MÊME
  poignée de main, avec son propre vocabulaire ; un type de relais posé sur le port restreint est
  refusé sous `VAULT_COQUILLE_CANAL_DE_RELAIS_REFUSE`, et un type privilégié posé sur le canal de
  relais sous `VAULT_COQUILLE_PORT_PRIVILEGIE_REFUSE` ;
- **le cookie de session Rails ne franchit pas la frontière.** Le bocal vit dans le Worker de
  confiance et meurt avec lui ; `document.cookie` est vide dans la coquille, dans le courtier et
  dans la page servie, et le bocal du contexte du navigateur est vide lui aussi.

**Ce que le routage GARANTIT depuis les revues de la PR #203** : aucune requête n'est servie par le
courtier d'un AUTRE coffre — un courtier est un client qui dit détenir un port restreint, une
sous-ressource suit la liaison de son client, une navigation n'est servie que s'il existe un seul
courtier, et un onglet de premier rang n'est jamais relayé (`src/coquille/routage-du-cadre.mjs`,
mesuré sur deux coquilles réelles par `tests/browser/coquille-deux-coffres.spec.mjs`). Le prix en
est déclaré : un seul coffre servi à la fois.

**Ce que le relais NE garantit PAS, et qu'il faut lire avec le reste** : il ne relaie ni WebSocket
ni `EventSource` ; son bocal ignore l'expiration et les attributs d'un cookie, si bien qu'une
application qui s'appuierait sur l'expiration pour déconnecter ne le serait pas ; il n'a été mesuré
de bout en bout que sous CHROMIUM, Rails n'ayant jamais répondu dans le guest sous Firefox (v86 y
tourne six fois moins vite : un boot Rails y demande environ dix minutes, et le silence du pont
observé à quinze minutes reste inexpliqué) ; et rien n'est su de ce qu'il fait d'une application
Rails autre que celle de référence. **Aucun autre Service Worker que celui de la réserve sur
l'origine de confiance** : le refus de l'ADR 0030 décision 4 est RÉVISÉ par
l'[ADR 0048](docs/decisions/0048-le-service-worker-de-la-coquille-sert-la-reserve-hors-connexion.md),
en vigueur depuis D1h-b (#299) — un seul Service Worker, généré et épinglé, sert la réserve hors
connexion : voir § « Aucun Service Worker sur l'origine de confiance ». Celui de la coquille de
cadre vit sur l'origine APPLICATIVE, où l'ADR 0002 l'autorise nommément — il n'ouvre aucune voie
vers la coquille que le port restreint n'ouvre déjà.

| Invariant                              | Statut                  | Réserve, quand il y en a une                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | Épreuve                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| -------------------------------------- | ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SEC-ORIGIN-001` — coquille du SPIKE   | **exercé**              | —                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | `tests/browser/origin-topology.spec.mjs`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `SEC-ORIGIN-001` — coquille de PRODUIT | **exercé**              | la frontière est éprouvée sur les ports RÉELS de la coquille de produit ; le geste de DÉVERROUILLAGE est celui d'un UTILISATEUR depuis #162 ; le CYCLE DE VIE est assemblé depuis #163 — l'ordre des huit étapes est daté, publié et tenu par une garde, et un scénario de bout en bout boote Rails DANS la coquille sur deux origines réelles ; le VERROUILLAGE est livré depuis #169 — un geste (trois moteurs) et un délai d'inactivité de dix minutes (Chromium et Firefox, en temps réel) tuent le Worker de confiance après la fermeture propre, la coquille recharge, un verrouillage REFUSÉ tue et retire le cadre plutôt que de laisser un coffre ouvert, et les dix refus restent identiques — code ET message — sur un coffre ouvert comme sur un coffre verrouillé. le document encadré est SERVI par le guest depuis #192 (ADR 0038) — il demande un chemin HTTP par le port restreint, et ne voit jamais autre chose que des réponses : ni cookie de session (le bocal meurt avec le Worker), ni hôte du guest (une `Location` absolue est réécrite en chemin), ni en-tête non nommé. Ce qui n'est pas couvert n'est pas une réserve sur la partition : le relais n'a été mesuré de bout en bout que sous Chromium (Rails ne répond pas dans le guest sous Firefox : v86 y tourne six fois moins vite, et le silence du pont à quinze minutes reste inexpliqué), il ne relaie ni WebSocket ni `EventSource`, et les fins d'onglet mesurées par moteur sont #170                                                                                                                                                                                                                                                                | `tests/browser/coquille-frontiere.spec.mjs` (application malveillante, dix gestes refusés, témoin positif en même origine, les dix refus identiques dans trois états du coffre, trois moteurs), `tests/browser/coquille-deverrouillage.spec.mjs` (les trois moyens depuis la coquille, la sonde d'exfiltration rejouée APRÈS un verrouillage, trois moteurs), `tests/browser/coquille-cycle-de-vie.spec.mjs` (l'ordre des huit étapes, le refus d'un boot avant le backend, la mort du Worker sur ses trois causes, le verrouillage par geste et par délai d'inactivité réel, le rechargement, trois moteurs), `tests/e2e/reprise-coquille-boot-froid.spec.mjs` (deux origines réelles, boot Rails dans la coquille, verrouillage, instantané constaté sur l'OPFS réel, réouverture par instantané), `tests/browser/coquille-service-applicatif.spec.mjs` (le chemin SERVI : l'épreuve rouge, les six façons d'écrire mal une requête relayée, le canal de relais refusé depuis le port restreint, les dix refus inchangés dans le même relevé, trois moteurs), `tests/e2e/parcours-page-rails.spec.mjs` (une page Rails réelle rendue dans le cadre, cliquée, soumise, relue après un boot à froid ; aucun cookie visible nulle part), `tests/unit/coquille-relais-http.test.mjs`, `tests/unit/coquille-admission.test.mjs`, `tests/unit/coquille-contrat.test.mjs`, `tests/unit/coquille-cycle-de-vie.test.mjs`, `tests/unit/coquille-verrouillage.test.mjs` |
| `SEC-KEY-001`                          | **exercé sous réserve** | RÉSERVE RÉDUITE le 11 septembre 2026 (#182, tranches T2a et T2b) : la DEK est une clé maîtresse importée en matériau HKDF, que WebCrypto refuse de passer à AES-GCM, et les SIX domaines en descendent — `volume`, `journal`, `instantane`, `enveloppe`, `archive`, `recuperation`. Deux volumes sous la même DEK ne partagent aucune clé, les TROIS chemins hors transaction closent par une racine — la racine SUIT le secteur dans la même séquence d'écriture, de sorte qu'une session tuée par `pagehide` n'ait jamais rien de non publié —, le VERSEMENT initial déclare que sa clôture sera la DATATION (invariant tenu par l'appelant, « fait, non garanti »), et le budget est MESURÉ par clé sur une session complète : zéro invocation sous la clé de volume, jamais deux sous une clé à usage unique. Un CLIQUET d'inspection de source le garde, et il mord (dix-huit mutants, dix-huit tués, dont quatre sur ses propres motifs). CE QUI RESTE, et c'est nommé plutôt qu'arrondi : ouvrir un volume **v3** — pour le migrer, ou pour l'exporter avant de le migrer — scelle **3 + N fois** sous la clé de volume elle-même (l'empreinte de région, la racine de clôture, le témoin, plus un par secteur rejoué), et les 3 + N sont comptés dans la racine v3 ; c'est le régime que la v4 remplace, et l'unique exception du cliquet. La RÉSERVE elle-même tient à la clé du chemin de BOOT, qui vient encore du harnais sous jeton. La DURÉE de rétention de la KEK dans le Worker de confiance est BORNÉE depuis #169 (geste « Verrouiller » et délai d'inactivité de dix minutes), et elle est mesurée ; ce que le verrouillage ne couvre pas est écrit avec lui — mémoire du processus, fichier d'échange, copie déjà prise | `tests/unit/vm-budget-par-domaine.test.mjs` (le compte par clé sur une session complète), `tests/unit/vm-cliquet-anti-dek.test.mjs` (le cliquet), `tests/browser/enveloppe-frontiere.spec.mjs`, `tests/browser/coquille-cycle-de-vie.spec.mjs` (le verrouillage par geste et par délai, trois moteurs), `tests/unit/coquille-verrouillage.test.mjs` (l'état, la règle et les bornes du délai)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `SEC-BLOCK-001`                        | **exercé sous réserve** | le format scelle tout, de bout en bout — mais la clé du chemin de BOOT vient encore du harnais, sous jeton. Le constat du 10 septembre 2026 (#182) sur les données associées est CORRIGÉ depuis le 11 septembre : chaque domaine de chaque volume scelle sous sa propre clé dérivée, les six domaines compris. Le budget annoncé est celui que le mécanisme tient, et il est mesuré à l'ÉGALITÉ par le nombre d'invocations réelles ; UNE sous-estimation subsiste, écrite au § 4.5 de la spécification, et elle a une BORNE : une migration reprise peut rescéller une suite deux fois, au plus 512 secteurs par coupure                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | `tests/unit/vm-volume-chiffre.test.mjs`, `tests/unit/vm-budget-par-domaine.test.mjs`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `SEC-GEN-001`                          | **exercé sous réserve** | rejeu, troncature, mélange et retour arrière d'un secteur sont refusés, **sur un volume restauré compris depuis la PR #184** (#181, CRITICAL corrigé le 10 septembre 2026 : engagement d'archive scellé, et aucun volume légitime sans racine) ; le retour arrière COMPLET du support, lui, n'est toujours pas refusé, et c'est la réserve qui subsiste                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | `tests/unit/vm-generation-sequence.test.mjs` (rejeu, troncature), `tests/unit/vm-format-chiffre-modele.test.mjs` (troncature, mélange), `tests/unit/vm-generation-fraicheur.test.mjs` (retour arrière d'un secteur, témoin)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `SEC-DURABLE-001`                      | **exercé**              | hors périmètre : la perte d'un cache d'écriture VOLATIL, qu'aucun support éprouvé ne produit                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | `tests/vm/opfs-barrier.spec.mjs`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `SEC-UPDATE-001`                       | **exercé sous réserve** | l'ouvreur unique est une discipline de revue, pas une contrainte du code : l'ouverture de bas niveau reste appelable                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | `tests/unit/vm-opfs-volume-open.test.mjs`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `SEC-RECOVERY-001`                     | **exercé sous réserve** | la réserve ouverte le 10 septembre 2026 (#181, CRITICAL) est LEVÉE le jour même par la PR #184 : une archive v3 porte un engagement scellé, et la première ouverture le vérifie avant tout clair. La réserve qui subsiste est celle du § 9.1 — une archive entière et cohérente rejouée. Le mécanisme est éprouvé de bout en bout, **transport de la capacité d'ouvrir compris depuis #149**, et **offert à un UTILISATEUR par la coquille de produit depuis #162** (ADR 0029)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | `tests/browser/coquille-deverrouillage.spec.mjs` (le code créé, rendu une fois avec sa version, repris sous sa forme humaine, depuis le chemin de produit, trois moteurs), `tests/unit/vm-derivation-recuperation.test.mjs` (succès, révocation, perte définitive), `tests/browser/deverrouillage-frontiere.spec.mjs` (le cycle complet sur l'OPFS réel des trois moteurs), `tests/unit/vm-enveloppe-operations.test.mjs` (révoquer le DERNIER est refusé), `tests/unit/vm-enveloppe-revocation-urgence.test.mjs` et `tests/unit/vm-enveloppe-coupures.test.mjs` (la révocation d'urgence de #148), `tests/browser/enveloppe-frontiere.spec.mjs` (le geste sur l'OPFS réel des trois moteurs), `tests/unit/vm-archive-recuperation.test.mjs` et `tests/unit/vm-restauration-recuperation.test.mjs` (l'archive v2 et le cycle export → restauration → ouverture par le code), `tests/unit/vm-enveloppe-ancre-version.test.mjs` (l'ancre de version et son aveu), `tests/e2e/archive-recuperation-inter-origine.spec.mjs` (deux origines réelles, boot Rails)                                                                                                                                                                                                                                                                                                                                                                                                    |

Les « sous réserve » du format de volume, la conduite de chaque refus et ce que le format ne protège
pas sont détaillés dans [`docs/format-de-volume-v3.md`](docs/format-de-volume-v3.md), la
spécification autonome soumise à la revue externe (#20).

**La revue externe a été REÇUE le 10 septembre 2026, et elle rend un CRITICAL et un HIGH.** Le
registre ([`docs/revue-externe/registre.md`](docs/revue-externe/registre.md)) porte désormais six
lignes, et **les deux constats sont corrigés** : le CRITICAL
[#181](https://github.com/pinfada/railsbox-vault/issues/181) le jour même par la
[PR #184](https://github.com/pinfada/railsbox-vault/pull/184), le HIGH
[#182](https://github.com/pinfada/railsbox-vault/issues/182) le 11 septembre 2026 en deux tranches,
par la [PR #186](https://github.com/pinfada/railsbox-vault/pull/186) et la
[PR #187](https://github.com/pinfada/railsbox-vault/pull/187). Le texte reçu est versé au dépôt en
[`docs/revue-externe/revue-2026-09-10.md`](docs/revue-externe/revue-2026-09-10.md). Le verdict du
relecteur est écrit tel quel : **le gate « données sensibles » ne doit pas être ouvert.** Il reste
FERMÉ.

**La nature du relecteur, sans arrondi.** Une revue **adverse assistée par un agent d'IA distinct
des agents du dépôt**, ni tiers humain ni cabinet indépendant ; identité tenue hors dépôt par le
mainteneur, à sa demande ; branche `main`, empreinte relue `aa6be826ad0e14162a9e06e5`.

**Décision du mainteneur, 12 septembre 2026.** Cette revue satisfait la condition « tiers » de #20 :
le relecteur est distinct des auteurs, n'a pas participé à l'écriture du format, a travaillé en mode
adverse et a rendu un CRITICAL et un HIGH que le dépôt n'avait pas identifiés. Cette indépendance de
fait suffit au résultat attendu de #20. Elle ne transforme pas la revue en audit humain ou en audit
de cabinet, et le dépôt ne la présente jamais ainsi. Les deux constats ont été corrigés avant la
fermeture de #20. Cette décision clôt la condition de revue ; elle ne lève à elle seule aucun gate.

## Ce que le chiffrement au repos ne résout pas

Le chiffrement d'un volume ne protège pas les données déjà déverrouillées contre du code exécuté
dans la même autorité web. La séparation d'origine entre la coquille de confiance et l'application
est décidée (ADR 0002), sa frontière est éprouvée sur les quatre topologies comparées, et elle est
**implémentée dans le produit depuis #161** (ADR 0028) : une coquille, un Worker de confiance, un
port restreint mis à l'épreuve par une application malveillante sur les trois moteurs. Le
**verrouillage après inactivité est livré depuis #169** (ADR 0031) : un geste « Verrouiller » et un
délai de dix minutes tuent le Worker de confiance après la fermeture propre des volumes, et la
coquille se recharge. Un verrouillage REFUSÉ ne laisse pas non plus le coffre ouvert : le Worker est
terminé, le cadre applicatif retiré, le refus publié — et la coquille ne recharge pas, pour que cela
se lise. Le gate « données sensibles » ci-dessous reste néanmoins **fermé**, pour une raison qui
n'est plus une brique manquante : la revue externe (#20) a eu lieu le 10 septembre 2026, elle rend
un CRITICAL et un HIGH, et **les deux sont corrigés** — le CRITICAL (#181) par la
[PR #184](https://github.com/pinfada/railsbox-vault/pull/184), le HIGH (#182) par la
[PR #186](https://github.com/pinfada/railsbox-vault/pull/186) et la
[PR #187](https://github.com/pinfada/railsbox-vault/pull/187). Le mainteneur compte cette revue
comme la revue tierce exigée par #20 depuis le 12 septembre 2026, pour les raisons d'indépendance
factuelle écrites plus haut. Le gate reste néanmoins **fermé** : le verdict reçu demandait de ne pas
l'ouvrir, les réserves `SEC-*` ci-dessous subsistent, et **une correction ne lève jamais seule un
gate**.

Ce que la frontière d'origine ne couvre pas :

- une publication compromise de la coquille elle-même (`SEC-UPDATE-001`, #347) : **aucune défense**,
  et un risque accepté pour des données non sensibles seulement (voir plus haut, et
  l'[ADR 0066](docs/decisions/0066-la-page-du-coffre-n-est-pas-authentifiee.md)) ;
- deux applications partageant l'origine applicative **au même moment**, qui se lisent — et
  s'effacent — mutuellement (l'une après l'autre, le coffre vide entre les deux : ADR 0069). Le
  point est désormais **mesuré et tranché** par
  l'[ADR 0018](docs/decisions/0018-isolation-entre-applications.md) : sur une même origine, quatorze
  sondes sur dix-sept aboutissent d'une application à l'autre sur les trois moteurs, y compris
  l'effacement du répertoire OPFS et la désinscription du Service Worker. Aucun partitionnement par
  chemin, par nom de répertoire OPFS ou par nom de base IndexedDB n'y change quoi que ce soit : **le
  navigateur ne cloisonne que par origine**. La règle décidée est donc **une origine par
  application** — un sous-domaine, jamais un port ni un chemin — et le MVP accepte explicitement la
  limite parce qu'il ne publie **qu'une** application, donc sans victime possible. **Condition de
  réouverture : une seconde application publiée.** La seule borne réelle par chemin est la portée
  d'un Service Worker, elle ne couvre que le réseau, et elle ne doit jamais être citée comme une
  isolation de stockage ;
- le port restreint une fois transféré : il est joignable par tout script du document applicatif, et
  sa liste d'admission doit rester minimale.

L'authentification indépendante de chaque bloc ne protège pas à elle seule contre le rejeu d'un
ancien bloc, le déplacement d'un bloc valide, la troncature ou la restauration complète d'une
ancienne génération. Le format de volume devra fournir une intégrité transactionnelle globale.

Depuis #17, cette phrase a une suite chiffrée plutôt qu'une intention.
L'[ADR 0015](docs/decisions/0015-proprietes-cryptographiques-du-format.md) montre que la liaison de
l'identité logique au bloc (`SEC-BLOCK-001`) et l'authentification de la racine d'une génération
(`SEC-GEN-001`) couvrent **quatre** des cinq menaces et **une partie** de la cinquième — et il nomme
ce qui reste dehors au lieu de le laisser deviner :

- **le retour arrière d'un SECTEUR** du volume — un secteur authentique ramené à une version
  antérieure, à la bonne adresse, dans le bon volume — n'est **pas** détecté. Le remède connu est un
  arbre de Merkle sur les 2^20 secteurs du volume applicatif, chiffré dans l'ADR à 20 hachages par
  écriture et 64 Mio d'état. Il n'est pas fourni, et c'est une question posée à la revue externe ;
- **hors transaction, la fraîcheur n'est pas CONFRONTÉE à l'ouverture.** Les trois chemins hors
  transaction closent par une racine, et cette racine RÉTABLIT la fraîcheur pour l'ouvreur
  transactionnel qui suivra ; elle ne la confronte pas, et le volume de coquille ne porte donc
  aucune garde de l'[ADR 0019](docs/decisions/0019-fraicheur-du-volume.md). La garde a existé le
  temps d'un commit de la tranche T2b, et le banc de navigateur l'a réfutée par exécution : un
  Worker de confiance peut être TUÉ sans avoir clos — le cas ordinaire d'un onglet fermé —, et la
  garde refusait alors le coffre à l'ouverture suivante pour un verrouillage parfaitement ordinaire.
  Ce que la confrontation aurait refusé à l'OUVERTURE reste refusé, mais au SECTEUR et par son sceau
  : `VAULT_STORAGE_SCEAU_REFUSE` à la LECTURE, et non `VAULT_STORAGE_GENERATION_CORRUPT` à
  l'ouverture. **Aucun clair d'un secteur rejoué n'est rendu** dans l'un ni dans l'autre régime, et
  `tests/unit/vm-cloture-par-racine.test.mjs` MESURE les deux refus. Le retrait DÉPLACE un refus, il
  n'en perd aucun : une ouverture-fermeture hors transaction suffit désormais à faire tomber le
  refus de la barrière au secteur pour un ouvreur transactionnel ultérieur ;
- **le retour arrière COMPLET du support** entre deux sessions — volume, journal, racine et
  manifeste ramenés ensemble à un état antérieur cohérent — n'est pas détectable par un format. Il
  exigerait un ancrage monotone hors de portée de l'attaquant. Le seul candidat qu'une API de
  navigateur expose est `authenticatorData.signCount` de WebAuthn, et il ne suffit pas : CTAP2 le
  rend facultatif, la plupart des authentificateurs de plateforme rendent zéro, et son emploi
  supposerait une décision de #21. Une piste best-effort contre le retour arrière PARTIEL est nommée
  dans l'ADR — garder la dernière séquence connue hors du fichier de volume — sans être exigée. Le
  retour arrière complet reste donc couvert par le seul partitionnement OPFS par origine de
  l'ADR 0002.

Ces deux résidus sont **assumés et écrits**, pas résolus. Le gate « données sensibles » reste fermé,
et le gate « qualification produit » exige de toute façon la revue externe (#20), à laquelle l'ADR
0015 fournit ses neuf questions — REÇUE le 10 septembre 2026, et rendant deux constats ouverts.

**Un troisième résidu s'y était ajouté depuis cette revue, et il est SOLDÉ.** Le retour arrière d'un
secteur est refusé sur un volume ouvert, et un volume RESTAURÉ depuis une archive acceptait un
mélange de secteurs venus de deux états, sans refus et en clair
([#181](https://github.com/pinfada/railsbox-vault/issues/181), CRITICAL). Ce n'était pas le retour
arrière complet du support, qui est assumé : c'était un état **jamais produit**, que le format
prétend refuser. La [PR #184](https://github.com/pinfada/railsbox-vault/pull/184) l'a fermé —
archive authentifiée, et aucun volume légitime sans racine. **Les deux premiers résidus, eux,
restent assumés et écrits.**

## Propriétés exigées avant une version utilisable

- aucune clé maîtresse persistée en clair ;
- hiérarchie séparant clé de déverrouillage et clé aléatoire du volume ;
- récupération documentée et testée ;
- export portable, authentifié et restaurable ;
- résistance aux écritures partielles et arrêts brutaux ;
- liaison vérifiable entre volume, application et runtime ;
- politique explicite de mise à jour et de retour à une version antérieure ;
- tests de séparation d'origine et d'exfiltration ;
- audit externe du format cryptographique avant toute promesse de production.

## Aucun Service Worker sur l'origine de confiance

> **État depuis la fusion de D1h-b (#299).** Cette section porte **deux rédactions**. La **règle EN
> VIGUEUR** est la rédaction **révisée du 18/11/2026**, ci-dessous : **aucun autre Service Worker
> que celui de la réserve n'existe sur l'origine de confiance**. Le mainteneur a décidé le
> 18/11/2026 ([#299](https://github.com/pinfada/railsbox-vault/issues/299), option (b)) qu'**un
> seul** Service Worker de la coquille sert la réserve hors connexion ;
> l'[ADR 0048](docs/decisions/0048-le-service-worker-de-la-coquille-sert-la-reserve-hors-connexion.md)
> la décrit et **révise** la décision 4 de l'ADR 0030. La rédaction du 07/09/2026 (« aucun Service
> Worker ») est conservée plus bas **en historique** : elle n'est plus la règle.
> `tests/unit/coquille-sans-service-worker.test.mjs` est une **liste blanche**.

### HISTORIQUE — rédaction du 07/09/2026 (remplacée par la rédaction révisée ci-dessous, en vigueur depuis D1h-b)

C'est une décision, pas une abstention (#163,
[ADR 0030](docs/decisions/0030-cycle-de-vie-assemble-dans-la-coquille.md), décision 4). La question
était ouverte : l'ADR 0010 la posait nommément — « #24 doit dire si un Service Worker injectant COOP
est admissible DANS la frontière » —, parce qu'un hébergeur sans en-têtes laisserait cette porte
comme seule façon de servir la politique.

Le refus tient en trois points :

- un Service Worker sur l'origine de confiance interpose du code **privilégié** entre l'hébergeur et
  la coquille. Il voit passer chaque requête, survit à la fermeture de l'onglet, et se met à jour
  par un chemin distinct de celui du reste. La partition de l'ADR 0002 sépare deux **origines** ;
  elle ne dit rien d'un tiers installé **dans** l'une d'elles ;
- l'hébergeur à en-têtes est de toute façon **exigé des deux côtés** (ADR 0017 § 3 bis) : le Service
  Worker ne résoudrait rien qu'un hébergeur ne résolve, et ajouterait un composant privilégié ;
- un `<meta>` ne porte ni COOP ni `frame-ancestors` (ADR 0017, fait 1) : il n'y a pas de troisième
  voie.

L'absence est **surveillée** plutôt qu'affirmée : `tests/unit/coquille-sans-service-worker.test.mjs`
rougit si un appel d'enregistrement apparaît dans ce que l'origine de confiance sert. Le territoire
**applicatif** en porte un dans le banc du spike #35, et c'est son droit : ce que le guest sert lui
appartient.

`Cross-Origin-Opener-Policy: same-origin` est, lui, **servi** sur l'origine de confiance depuis
#163, et attesté par `window.opener === null` sur les trois moteurs. Il ferme une relation de
**fenêtres** ; il ne cloisonne aucun stockage, et `SEC-ORIGIN-001` reste démontré par la partition
d'origine.

### Règle EN VIGUEUR — « Aucun autre Service Worker que celui de la réserve » (rédaction révisée du 18/11/2026, ADR 0048 ; en vigueur depuis D1h-b)

Le refus d'un Service Worker **quelconque** devient le refus de **tout Service Worker autre qu'un
seul**, `/sw-coquille.mjs`, classique, sans `import`, à la racine, **généré et épinglé dans la
publication**. Les motifs de l'ADR 0030 sont repris un à un par l'ADR 0048 § 15 : le code privilégié
interposé est **accepté** (un seul, épinglé, éprouvé, qui ne voit aucune clé) ; la survie à la
fermeture de l'onglet est **la fonction** ; la mise à jour par un chemin distinct est **encadrée**
(version = contenu, jamais en cours de session) ; « l'hébergeur à en-têtes rend le SW inutile » est
**faux pour le hors connexion et pour la liaison** des octets exécutés, qu'aucun en-tête n'apporte.
Le SW n'est **pas** une substitution à l'hébergeur à en-têtes (ADR 0017 § 3 bis) : il rejoue
`securityHeaders()`, il ne les invente pas. `worker-src 'self'` est inchangé, **`blob:` n'entre
pas** (ADR 0013).

**Ce qu'il protège** (mesuré sur le banc `tools/spike-sw-coquille/`, trois moteurs, 18/11/2026) :
l'accident (cache à côté d'une autre version, octet retourné, installation interrompue, éviction
partielle) ; une **origine qui répond autrement selon la requête**, après l'installation : les
octets exécutés sont ceux de la réserve vérifiée ; un écrivain de même origine dans le `Cache`
(détecté à chaque service) ; le **mélange de versions** en session (une mise à jour ne s'applique
qu'à la disparition de **tous** les clients de l'ancienne version) ; la disponibilité hors
connexion, après fermeture du navigateur.

**Ce qu'il ne protège PAS** :

- **une origine hostile qui sert un Service Worker hostile.** La liste d'empreintes est dans le
  script que l'origine contrôle ; un SW altéré s'installe comme une mise à jour. **Rien n'y répond
  aujourd'hui.** Ce document renvoyait à « la signature des paquets (jalon 6) » : aucune issue ne la
  portait (#26 est l'enveloppe des échanges entre coffres, #27 et #28 l'export et GenealogyApp, #45
  ne la citait que comme travail futur). #347 suit ce risque ; l'exploration #571 a montré qu'un
  Service Worker installé ne peut pas refuser son remplaçant, signé ou non. Le risque est accepté
  pour des données non sensibles
  ([ADR 0066](docs/decisions/0066-la-page-du-coffre-n-est-pas-authentifiee.md)). Scénario :
  l'hébergeur, son compte ou la CI de publication est compromis APRÈS la création du coffre ; une
  coquille piégée est publiée, et elle reçoit la phrase au prochain déverrouillage. La liaison est
  _relative_ à la liste du SW ;
- la **première visite** et toute page **sans contrôleur** : confiance à la première utilisation, le
  bootstrap (`index.html`, `main.mjs` et ses imports) n'est pas vérifié ; la garantie commence au
  premier client **contrôlé** ;
- le **gel de version** et le **retour arrière** : une réserve ancienne reste servie hors connexion,
  indéfiniment si l'origine disparaît ; une origine peut publier une version plus ancienne (elle est
  **dite**, pas empêchée) ; aucune durée maximale hors connexion ;
- **la persistance d'un SW altéré** : il reste actif jusqu'à ce que le navigateur voie un script
  différent (une navigation le redemande ici ; les 24 h de la spécification contournent le cache
  HTTP, elles ne sont pas une minuterie ; le comportement n'est pas garanti : mesuré variable sur
  Chromium). Il peut servir du code hostile pendant l'intervalle ;
- une **fenêtre ouverte depuis longtemps**, qui reste sur sa version : elle l'affiche, avec son
  statut de vérification ;
- `v86.wasm` et ce que porte `/artifacts/` : liés par le magasin d'artefacts (ADR 0044/0046), pas
  par le SW.

**Le plancher de révocation n'est pas une protection.** Il est **non signé** : c'est un signal de
révocation **connue**, rien de plus — ni contre une origine hostile (qui peut le refuser ou publier
plus ancien), ni contre le gel, ni contre le retour arrière, **sans promesse de fraîcheur**. Hors
connexion, une révocation est invisible. Les sept états de fraîcheur (vérification en cours,
échouée, version courante non vérifiable, mise à jour prête, révocation connue, attente muette non
vérifiable, version en attente différente ou plus ancienne) disent **ce qui a été observé**, jamais
« à jour » ; seule une révocation **connue** refuse le déverrouillage. Cet état est **monotone** (il
ne recule jamais pendant la vie de la page), partagé par l'observateur et par tous les portails, et
relu **dans le même tour**, sans `await`, juste avant la création du Worker de confiance : une
révocation observée pendant une vérification suspendue n'est pas contournée. Une révocation **non
encore observée** reste hors de portée.

**Le Worker en attente n'est pas vérifié, et il ne révoque plus (#347, ADR 0059 § 5, tranche 1 du
04/12/2026).** Révocation connue, attente muette, mise à jour prête et version différente viennent
de ce que DÉCLARE le Worker en attente : sa séquence, son plancher, son retrait. L'hébergeur le
sert, et rien ne l'authentifie. Le bandeau dit que l'annonce n'est pas vérifiée, n'invite pas à
adopter la version en attente, et **ne refuse plus le déverrouillage** ni n'écrit l'état monotone
partagé (`tests/unit/reserve-portail.test.mjs`, « CORRECTIF #347 »). Seul un **contrôleur actif**
qui est un script de retrait ou qui porte lui-même un plancher supérieur refuse encore
(`VAULT_COQUILLE_RESERVE_PERIMEE`). La tranche 1 de l'ADR 0059 livre également le noyau pur de
politique d'identité stricte et de plancher signé (`src/coquille/identite-editeur.mjs`) ainsi que
l'épinglage scellé sous clé du coffre (`src/coquille/epinglage-editeur.mjs`).

**Le vérificateur cryptographique de la distribution signée (#347, ADR 0059, tranche 2 du
07/12/2026).** `src/coquille/verificateur-sigstore.mjs` vérifie hors connexion un bundle Sigstore
sans clé — chaîne Fulcio, SCT, entrée Rekor (SET **et** preuve d'inclusion exigés), signature DSSE —
contre la racine embarquée `vendor/sigstore/trusted_root.json`, avec un module vendu
(`vendor/sigstore/`, reconstruit et épinglé par empreinte). `src/coquille/distribution-signee.mjs`
le compose avec l'identité stricte, le sujet lié aux octets reçus et le plancher signé monotone ;
une racine qui ne connaît pas l'AC ou le journal rend `RACINE_DE_CONFIANCE_DEPASSEE`, distinct d'une
signature invalide. **Branché par la tranche 3 (07/12/2026), pour un coffre à éditeur épinglé
seulement** : `application.json` et son bundle `application.json.sigstore.json` sont vérifiés
**avant** la décision de déphasage (donc avant toute admission, installation ou migration), au
démarrage, à la mise à jour et hors connexion (le bundle est rangé avec le descripteur scellé) ;
l'épinglage est un fichier scellé du magasin (`epinglage.scelle`), et un fichier d'épinglage abîmé
**refuse** au lieu de valer « non épinglé » ; le plancher signé est persisté et ne recule jamais ;
`image:manifest --plancher` le publie. **Tranche 4 (07/12/2026)** : schéma d'URL à grammaire fermée
`#ouvrir=github.com/<owner>/<repo>[&tag=vX.Y.Z]` (effacé de l'URL après lecture, `latest.json` non
signé si `&tag` omis, compatibilité `#ouvrir=<id>` préservée), relais de même origine
`/distributions/github.com/<owner>/<repo>/…` sans changement de CSP
(`pages-distributions-route.mjs`, `_routes.json`, garde SW identique à `/artifacts/**`, refus strict
des redirections et origines tierces), vérification Sigstore avant création avec affichage de
l'identité vérifiée (`idDepot` OID 1.15 et note TOFU sur l'origine de la coquille) et scellement
d'`epinglage.scelle` à la création. **Ce qui ne l'est pas encore** : la CI ne signe pas encore la
publication (`.github/workflows/`), le rafraîchissement TUF en CI et la migration des coffres
anciens non épinglés restent à livrer, et **l'absence du fichier d'épinglage vaut « non épinglé »**
— qui supprime ce fichier de l'OPFS de l'origine défait l'épinglage. **La coquille elle-même reste
non authentifiée** : le vérificateur, la racine et l'épinglage sont servis par l'hébergeur qu'ils
doivent surveiller (ADR 0059, « Ce que cet ADR ne résout PAS »). **La racine est un fait daté** (TUF
du 06/12/2026, `root` expire le 22/04/2027) : une coquille plus ancienne qu'une rotation Sigstore
refuse l'installation (`RACINE_DE_CONFIANCE_DEPASSEE`) et garde la version installée. Dépendances
ajoutées, toutes de développement et à version exacte : `@sigstore/verify`, `@noble/curves`,
`@noble/hashes`, `buffer`, `esbuild` (construction seulement).

**Le refus sans Service Worker est un coût d'accès, assumé.** Sans l'API, sans contrôleur ou sans
réserve installable (navigation privée de certains navigateurs, modes ou politiques qui désactivent
les SW, quota), la coquille **refuse de démarrer** (`VAULT_COQUILLE_RESERVE_ABSENTE`) : un seul
chemin de code, la liaison inconditionnelle. Aucun mode « en ligne, sans réserve ».

**Surveillance.** L'absence devient une **liste blanche**
(`tests/unit/coquille-sans-service-worker.test.mjs`) : exactement un appelant d'enregistrement
(`src/coquille/reserve-installation.mjs`) dans l'arbre `coquille`, exactement un script SW publié,
**généré** à la publication (`tools/publier-reserve.mjs`) ; côté `application`, uniquement
`service-worker-du-cadre.mjs`. Le Service Worker applicatif (ADR 0038) reste sur **son** origine :
le SW de la coquille n'y voit aucune requête, et le cadre applicatif ne peut pas enregistrer de SW
sur l'origine de la coquille.

**Retrait.** Un script de retrait publié à la **même URL** (un 404 ou un 410 ne retire rien) ; il
suit la règle d'activation commune (tous les clients disparus) ; un geste de la personne retire la
copie. Le retrait est **borné à l'inscription de la coquille et aux caches `reserve-*`**. L'URL et
le préfixe de cache sont **stables, pas irréversibles** ; la procédure d'évolution est écrite (ADR
0048 § 11) et **non éprouvée**.

**Ce que D1h-b livre, et comment c'est éprouvé.** Le portail typé (cinq codes
`VAULT_COQUILLE_RESERVE_*`), l'enregistrement par la page (uniquement dans l'arbre publié : le dépôt
vivant porte un stub `null`), la liste générée à la publication, l'observateur de fraîcheur
permanent et l'état de révocation monotone. Éprouvés : le script du SW **exécuté dans un `vm`** et
le portail avec un `navigator.serviceWorker` factice (`tests/unit/reserve-*.test.mjs`) ; l'**arbre
publié** sous les en-têtes de production dans trois moteurs (`tests/browser/reserve-*.spec.mjs`,
projets `reserve-*`, « réseau coupé » = arrêt du serveur) ; l'**E2E**
(`tests/e2e/hors-ligne.spec.mjs`) : première visite, boot Rails, origine arrêtée, nouvelle
navigation, boot depuis la réserve, **sans harnais** (le harnais `--harnais-e2e-hors-ligne` et
`lireDuCacheHttp` de #298 sont retirés) ; la campagne de mutation **`reserve`**
(`npm run check:mutations`) rejoue les 34 gardes de l'annexe A sur le source : **zéro survivant**,
aucun mutant déclaré équivalent.

**Non prouvé, et écrit comme tel** : Safari macOS/iOS réel, éviction réelle, règle des 7 jours
d'ITP, navigation privée réelle, hébergeur réel (`_headers`), boot Rails sous Firefox (baseline du
dépôt), déverrouillage et boot sous WebKit (OPFS absent du build de test), rechargement forcé,
bfcache, quota réel hors Chromium, installation sous un vrai réseau lent. **Limites propres à cette
livraison** : `tests/browser/reserve-messages.spec.mjs` est ignorée sous Chromium (« mesuré :
Chromium n'expose pas `navigator.serviceWorker` aux Workers dédiés », exception déclarée par projet)
; le boot hors connexion n'est prouvé que sous Chromium ; l'origine **applicative** n'est pas dans
la réserve (ADR 0038, hors périmètre), donc l'application **ne s'affiche pas** sans connexion : la
page masque le cadre et le dit avant le démarrage (#640) ; la **séquence** de publication est, par
défaut, le nombre de commits de l'historique (un dépôt superficiel ou une publication de production
sans `--sequence <n>` retombe sur 1 avec un avertissement : une séquence trop basse est annoncée «
version différente ou plus ancienne ») ; **TOFU / origine hostile, sans défense aujourd'hui** : le
bootstrap n'est pas vérifié, et aucune signature des versions de la coquille n'existe (#347 ; risque
accepté pour des données non sensibles,
[ADR 0066](docs/decisions/0066-la-page-du-coffre-n-est-pas-authentifiee.md)).

## Gates d'utilisation

1. **Données synthétiques uniquement** jusqu'à la persistance transactionnelle,
   l'export/restauration et le refus d'incompatibilité.
2. **Données sensibles interdites** jusqu'à l'implémentation de la séparation d'origine, du
   verrouillage, de la récupération et du format chiffré. **Où en sont les quatre, au 7 septembre
   2026** : le format chiffré est livré (#18, ADR 0015 et 0016) ; la séparation d'origine est
   **implémentée depuis #161** — une coquille de produit, un Worker de confiance, un port restreint
   éprouvé contre une application malveillante sur les trois moteurs ; la récupération est **OFFERTE
   depuis #162** — la coquille crée le moyen, rend le code une fois avec la version d'enveloppe, et
   le reprend sous sa forme humaine ; le **verrouillage est livré depuis #169**
   ([ADR 0031](docs/decisions/0031-verrouiller-le-worker-meurt-l-instantane-survit.md)) — un geste «
   Verrouiller » et un délai d'inactivité de dix minutes tuent le Worker de confiance après la
   fermeture propre des volumes, la coquille se recharge, et un nouveau geste seul rouvre. **Quatre
   des quatre sont donc livrés — et le gate reste FERMÉ.** Ce n'est pas une précaution rhétorique :
   c'est ce que ses propres conditions disent. Les quatre briques sont un COMPTE, pas une
   autorisation — c'était déjà vrai à trois, cela reste vrai à quatre —, et **une démonstration
   réussie ne lève jamais seule un gate**.

   **La revue externe a été REÇUE le 10 septembre 2026, et le gate reste FERMÉ — pour une raison qui
   n'est plus une absence, mais un verdict.** Le relecteur écrit lui-même que « le gate "données
   sensibles" ne doit pas être ouvert », et il rend un CRITICAL et un HIGH :
   [#181](https://github.com/pinfada/railsbox-vault/issues/181) — une archive accepte un mélange de
   secteurs provenant de plusieurs états, et la première ouverture restaurée le rend en clair —, et
   [#182](https://github.com/pinfada/railsbox-vault/issues/182) — le budget AES-GCM n'est pas global
   à la clé. Le premier est **corrigé** le jour même
   ([PR #184](https://github.com/pinfada/railsbox-vault/pull/184),
   [ADR 0034](docs/decisions/0034-archive-authentifiee-et-racine-initiale.md)) ; le second est
   **corrigé le 11 septembre 2026**, en deux tranches
   ([PR #186](https://github.com/pinfada/railsbox-vault/pull/186),
   [PR #187](https://github.com/pinfada/railsbox-vault/pull/187),
   [ADR 0035](docs/decisions/0035-format-de-volume-v4-et-migration.md) et
   [ADR 0036](docs/decisions/0036-page-d-enveloppe-v2-et-budgets-exhaustifs.md)).

   **Le gate reste FERMÉ.** Le mainteneur reconnaît depuis le 12 septembre cette revue adverse comme
   la revue tierce exigée par #20, sans la qualifier d'audit humain ou de cabinet. Cette décision
   ferme #20 ; elle ne contredit ni le verdict reçu — ne pas ouvrir ce gate — ni les réserves
   `SEC-*` qui subsistent. **Une correction ne lève jamais seule un gate.**

   **Une raison de plus de le garder fermé, écrite le 1er janvier 2027**
   ([ADR 0066](docs/decisions/0066-la-page-du-coffre-n-est-pas-authentifiee.md)). La page du coffre
   n'est authentifiée par rien, et un site web ordinaire ne peut pas y remédier. Ce risque est
   accepté pour des données réelles non sensibles. Il ne l'est pas pour des données sensibles. Après
   le MVP, la cible est une coquille installée, qui ne viendrait plus du site.

3. **Qualification produit interdite** jusqu'à la revue externe, la résolution des constats
   critiques et élevés et la publication de la matrice navigateur. **Au 12 septembre 2026, DEUX des
   trois conditions sont remplies** : le mainteneur reconnaît la revue adverse comme tierce pour
   #20, et ses deux constats sont corrigés (#181 le 10, #182 le 11). La matrice navigateur n'est pas
   publiée ; la qualification produit reste donc interdite.

Une démonstration réussie ne lève jamais seule un gate.

## Chaîne d'approvisionnement

Les dépendances sont verrouillées. Les workflows ont des permissions minimales et leurs actions sont
**épinglées par SHA de commit** depuis #105 : une étiquette `vN` est déplaçable par son
propriétaire, un SHA nomme un contenu. L'exécutant qui rend cet épinglage nécessaire est celui de
`.github/workflows/publication.yml`, qui calcule et affiche l'empreinte de racine de l'arborescence
publiée — une action amont substituée y publierait l'arbre de son choix ET l'empreinte qui va avec,
si bien que la comparaison hors bande de l'ADR 0017 confirmerait l'altération au lieu de la révéler.
Chaque `uses:` porte l'étiquette figée en commentaire, ce qui donne son mécanisme de mise à jour
(`.github/dependabot.yml`, lot hebdomadaire relu comme une PR ordinaire) ;
`tests/unit/workflows-actions-epinglees.test.mjs` refuse toute action qui perdrait l'une des deux
moitiés. Dependabot couvre également les verrous npm et Bundler. Le workflow `security.yml` contrôle
chaque PR, `main` et les avis hebdomadaires dans deux jobs indépendants. `npm audit` échoue sur un
constat élevé ou critique ; `bundler-audit` actualise sa base et contrôle
`apps/reference/Gemfile.lock`. Dans `ci.yml`, le contrôle déjà requis `Qualité et tests` attend
désormais les tests, la couverture et les audits, et refuse aussi les résultats sautés ou annulés.
Ce raccordement local reste à valider sur GitHub après livraison ; les règles de branche ne sont pas
modifiées. La publication attend elle aussi les audits de la révision demandée. L'inventaire
CycloneDX npm décrit le verrou, toutes catégories de dépendances incluses, et reste généré après un
échec d'audit npm. Cet inventaire partiel n'est pas le SBOM de la distribution : les images VM
publiées devront encore fournir empreinte, provenance de build et SBOM complet. Aucun secret de
signature ne réside dans un artefact servi au navigateur.

Le réemploi de l'image de référence (#403) traite l'inventaire public comme un index. Le job compare
cet inventaire à l'archive GitHub séparée d'une publication réussie sur `main`, contrôle l'empreinte
des entrées de fabrication et vérifie les octets servis avant toute reprise. Un écart dans la
coquille archivée bloque la publication. Le job de préparation reçoit le jeton GitHub en lecture
`contents` et `actions`. La garde de production puis la taille et le SHA-256 des objets R2 sont
contrôlés à nouveau avant l'envoi. Voir l'[ADR 0017](docs/decisions/0017-chaine-de-publication.md).

Les artefacts de la machine virtuelle ne sont pas versionnés mais **épinglés** :
`vendor/v86/MANIFEST.json` fixe pour chacun son nom, sa taille, son empreinte SHA-256, sa licence et
son URL source, avec le commit amont exact. `npm run vm:check` échoue si un fichier manque ou
diffère. Deux limites subsistent, inscrites comme risques dans l'ADR 0003 : l'image de guest
provient d'un hôte tiers qui ne publie pas d'empreinte de son côté — la nôtre protège de
l'altération, pas de la disparition — et aucune de ces sources ne fournit encore de provenance de
build vérifiable.

**Depuis #22 un second artefact tiers est vendu, et il est traité plus sévèrement que le premier.**
`vendor/argon2/argon2.wasm` — l'implémentation de référence d'Argon2 (`phc-winner-argon2`) compilée
en WebAssembly, publiée par `argon2-browser@1.18.0` — est **versionné dans le dépôt**, contrairement
aux artefacts v86 : il fait vingt-cinq kilo-octets et il est chargé à chaque déverrouillage par
phrase, si bien qu'un artefact récupéré à la construction ferait dépendre l'ouverture d'un coffre
d'une étape de construction, et un artefact récupéré à l'exécution serait un CDN, que l'ADR 0013
interdit. `vendor/argon2/MANIFEST.json` en fixe la taille, l'empreinte SHA-256, l'empreinte du
tarball npm, le commit amont, les licences et jusqu'aux noms minifiés de ses exportations.

Son empreinte est confrontée **deux fois, à deux moments, et aucune ne remplace l'autre** : par
`publier:check` sur l'arbre publié avant qu'il ne parte, et par `src/vm/derivation/argon2-vendu.mjs`
dans le navigateur, sur les octets réellement reçus, **avant d'instancier le module**. La raison de
cette sévérité tient en une phrase : ce binaire étire un secret d'utilisateur, et un binaire
substitué en chemin pourrait rendre une étiquette prévisible sans que rien ne le dise — la phrase de
chacun ouvrirait alors un coffre que l'adversaire ouvre aussi.

**Aucune ligne de la colle Emscripten publiée avec ce binaire n'est importée** : le module exige
deux importations, elles tiennent en quinze lignes écrites ici, et l'artefact tiers se réduit donc à
un binaire vérifiable par empreinte plutôt qu'à cent pages de code. **Ce qui reste non établi, et
qui doit être dit** : personne dans ce dépôt n'a recompilé ce binaire depuis ses sources. Ce qui est
prouvé est qu'il reproduit deux des trois vecteurs de la RFC 9106 à l'octet, sur les trois moteurs ;
ce n'est pas la même chose qu'un audit de son code. Le troisième vecteur (Argon2i) n'est pas rejoué
parce que cette variante, juste dans ce binaire, y est **mesurée cinq ordres de grandeur trop
lente** — elle n'est donc pas servie, et le produit n'emploie qu'Argon2id.

## La CSP de la coquille est une frontière

La CSP servie à la coquille de confiance n'est pas un durcissement décoratif : elle tient une
propriété d'**intégrité du code**, distincte de la partition d'origine. Le seul JavaScript qui
s'exécute sur l'origine de confiance est celui que cette origine a **servi**.

Politique servie, inchangée par #52 et arrêtée par
l'[ADR 0013](docs/decisions/0013-csp-de-la-coquille-et-boucle-de-v86.md) :

```text
default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self'; img-src 'self';
connect-src 'self'; worker-src 'self'; frame-src 'self' <origine applicative>;
frame-ancestors 'none'; base-uri 'none'; form-action 'none'; object-src 'none'
```

`'wasm-unsafe-eval'` est là depuis l'ADR 0003 parce que le runtime instancie un module WebAssembly.
C'est le jeton le plus étroit qui l'autorise : il n'ouvre ni `eval` ni `new Function`, à la
différence de `'unsafe-eval'`, qui reste interdit avec `'unsafe-inline'`.

**Ce que #52 change** n'est pas la politique mais sa **preuve**, et le diagnostic de son refus.
Jusqu'ici, seul `tests/unit/origin-topology.test.mjs` vérifiait la chaîne servie : retirer
`'wasm-unsafe-eval'` ne faisait rougir aucun test. Depuis, `tests/browser/csp-frontiere.spec.mjs`
mesure l'**effet** de la politique sur les trois moteurs de la matrice, à chaque `npm run check`,
dans les deux sens :

- **admis** — `WebAssembly.instantiate` réussit ; un Worker servi par l'origine vit. Ce sont les
  témoins positifs, sans lesquels un relevé « tout refusé » ne prouverait qu'un banc cassé ;
- **refusé** — un script `blob:`, un script `data:` et un script inline ne s'exécutent pas ; un
  Worker créé depuis une URL `blob:` ne donne pas signe de vie ; et sous une politique additionnelle
  `script-src 'self'`, l'instanciation WebAssembly est refusée sur les trois moteurs, ce qui rend le
  jeton falsifiable.

`blob:` n'entre **ni** dans `script-src`, **ni** dans `worker-src`. L'ADR 0013 a pesé l'ajout de
`blob:` à `worker-src` — v86 en aurait besoin pour sa boucle d'ordonnancement de secours — et l'a
refusé : la mesure montre qu'une boucle fournie par Vault couvre les trois moteurs sans élargir la
politique. Ce que l'élargissement aurait retiré est précisé dans l'ADR : il ne rouvre aucune brèche
fermée par #35 — l'adversaire de `SEC-ORIGIN-001` vit sur une autre origine et n'y crée aucun
`blob:` — mais il aurait permis à une injection **sur la coquille elle-même** (#45,
`SEC-UPDATE-001`) d'exécuter du code arbitraire dans le Worker qui détient le handle OPFS exclusif
et détiendra la clé de volume.

Un contexte qui ne peut pas exécuter le runtime le **dit** désormais, dans un délai borné et avec un
code stable de la série `VAULT_RUNTIME_*` (`src/vm/runtime-errors.mjs`) : WebAssembly refusé, Worker
imbriqué refusé, aucune boucle d'ordonnancement, aucun tour de boucle. Le contrôle **observe** avant
d'accuser — il sonde un Worker `blob:` réel plutôt que de postuler le refus —, ce qui l'empêche de
mentir sur la politique servie. La limite est nommée dans l'ADR : quand le thread du Worker cesse
entièrement de rendre la main, aucune minuterie de ce Worker ne s'exécute et aucun code n'est émis ;
c'est alors la garde de l'appelant qui borne l'attente. **Cette limite demeure**, et #74 en a
déplacé la frontière dans les deux sens :

- le cas connu de thread entièrement monopolisé — l'ordonnanceur natif de Firefox — n'est plus sur
  le chemin : la boucle d'ordonnancement de v86 est fournie par Vault (`src/vm/scheduling-loop.mjs`)
  et non plus par le moteur ;
- **un cas voisin a été mesuré et traité** : sous WebKit, une boucle serrée de messages de canal
  affame les minuteries du Worker — `setInterval` et `setTimeout` ne s'exécutent pas tant qu'elle
  dure, alors que les messages venus de la page passent
  (`tests/browser/ordonnancement-famine.spec.mjs`, les trois moteurs). Un chien de garde posé sur
  une minuterie seule n'aurait donc pas pu expirer pendant la plage qu'il borne. Le chien de garde
  du premier tour et les délais de garde des sessions de guest se cadencent désormais **aussi sur
  les battements de la boucle**, si bien qu'ils tranchent que la boucle tourne ou non ;
- ce qui reste non couvert est le cas où le thread ne rend la main à **personne** : ni minuterie, ni
  message de canal. Aucun code `VAULT_RUNTIME_*` n'est alors émis, et c'est la garde de l'appelant
  qui borne l'attente.

La barrière durable elle-même n'est pas touchée par ces changements — elle reste prouvée par les
mêmes suites, exécutées à nouveau.

Enfin, `tools/serve.mjs` porte un drapeau de MESURE `--worker-src-blob` qui sert la politique
élargie. Trois propriétés le tiennent, et chacune est vérifiée plutôt qu'affirmée : il n'est
déclenchable que par un argument de ligne de commande, jamais par une URL ni par une variable seule
; il est **refusé au démarrage** si le processus ne porte pas `VAULT_HARNAIS_CSP=mesure-worker-src`,
que seul `playwright.csp.config.mjs` pose — un `npm start -- --worker-src-blob` échoue donc
bruyamment au lieu de servir la politique élargie en silence, et une épreuve unitaire fige ce refus
; et deux épreuves — une unitaire sur la chaîne produite, une de navigateur sur l'en-tête réellement
servi — vérifient que la politique par défaut ne contient aucune occurrence de `blob:`.

## Le durcissement générique de la coquille, et ce qu'il n'est pas (#104)

L'[ADR 0022](docs/decisions/0022-entetes-de-durcissement.md) ajoute deux en-têtes à ce que
`tools/serve-headers.mjs` sert aux documents de la **coquille**, et en écarte un troisième. La
décision est prise **par rôle**, et la raison tient en une phrase : `frame-ancestors` est une
propriété de l'hébergement — qui a le droit d'encadrer ce document —, alors que `Referrer-Policy` et
`Permissions-Policy` gouvernent ce que le document **émet** et ce qu'il **peut**. Ce sont des
politiques de contenu, et le contenu du territoire applicatif vient du guest (ADR 0002).

- **`Referrer-Policy: no-referrer`** ferme une fuite réelle, relevée et non déduite : la seule
  requête inter-origine que la CSP ci-dessus laisse sortir est le **cadre** du territoire
  applicatif, et sous la politique par défaut des moteurs elle portait l'origine de la coquille
  jusqu'à une origine dont le contenu vient du guest. `tests/browser/entetes-durcissement.spec.mjs`
  le mesure, avec son témoin négatif — la même manipulation depuis un document du rôle `app`, où le
  `Referer` survit. **Mesuré sous Chromium seulement** dans la tranche qui l'a livré ;
- **`Permissions-Policy: camera=(), microphone=(), geolocation=()`** refuse trois capacités que
  personne n'appelle dans ce dépôt, à liste d'autorisation vide — `()` ne désigne personne, pas même
  `self`. Elle est délibérément **courte** : un refus en bloc fermerait des capacités jamais
  mesurées, et la panne serait silencieuse et dans le guest. Ce qui est éprouvé est qu'elle est
  **servie** ; son effet sur un moteur ne l'est pas, et l'ADR le dit ;
- **`Strict-Transport-Security` est écarté du code**, et gardé absent par des épreuves sur les deux
  rôles et les deux arbres. Tout ce que ce dépôt sait servir est en `http:`, où RFC 6797 § 7.2 exige
  du navigateur qu'il l'ignore ; et HSTS engage un **domaine**, y compris le sous-domaine applicatif
  si `includeSubDomains` est posé sur un domaine propre. C'est une obligation d'exploitant, inscrite
  dans [`docs/release-policy.md`](docs/release-policy.md) — donc tenue par un humain, pas par un
  cliquet.

Aucune de ces trois décisions n'est posée sur l'origine applicative : `tools/publier-temoin.mjs`
relève leur **absence** sur cette origine, comme il relève leur présence sur la coquille.

## Le cadre applicatif ne peut rien envoyer hors de son origine (#341, ADR 0052)

| Menace                                                   | Mesure                                                                                                                                                                                                                                                                                                                    |
| -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Application (tierce ou compromise) → exfiltration réseau | Le Service Worker du cadre pose `POLITIQUE_DU_CADRE` sur **tout** ce qu'il sert (`default-src`, `connect-src`, `form-action`, `base-uri` sur `'self'` ; images et polices `data:`/`blob:` en plus). Aucune liste blanche, aucun canal assumé — à la différence de RailsBox, qui laisse `img-src *`.                       |
| CSP permissive posée par Rails                           | Non rendue au cadre (`ENTETES_DE_REPONSE_RENDUES`), et remplacée si elle l'était ; un `<meta>` de Rails ne peut que restreindre.                                                                                                                                                                                          |
| Le courtier de même origine comme porte dérobée          | Le courtier porte `POLITIQUE_DU_COURTIER` par `<meta>` : `parent.fetch`, une image insérée dans son document et la navigation du cadre imbriqué (jugée par **son** `frame-src`) sont fermés.                                                                                                                              |
| Fenêtre surgissante, navigation du sommet                | Fermées par la sandbox de la coquille, pas par la politique.                                                                                                                                                                                                                                                              |
| **Résiduel, non couvert et non prouvé**                  | Pré-résolution DNS (`dns-prefetch`, `preconnect`), WebRTC (aucun moteur n'applique `webrtc`). La désinscription du Service Worker suivie d'un cadre sur un fichier de l'hébergeur est fermée par `frame-src 'none'` ; sa variante par la navigation du cadre lui-même est une hypothèse non éprouvée (ADR 0052, limites). |

Preuve : `tests/browser/coquille-sorties-du-cadre.spec.mjs` (trois moteurs, témoin positif et
contre-témoin) et `tests/unit/coquille-politique-du-cadre.test.mjs` (campagne de mutation
`coquille`).

## La politique de cache est décidée par nature d'artefact (#103)

L'[ADR 0023](docs/decisions/0023-politique-de-cache-par-nature-d-artefact.md) remplace le
`Cache-Control: no-store` uniforme par trois politiques, décidées dans `tools/serve-headers.mjs` et
dérivées par la publication. Deux points touchent le modèle de menace, et un troisième une propriété
de mise à jour.

- **Les octets de la coquille deviennent conservables sur le disque de l'utilisateur.** `no-cache`
  autorise le stockage et impose la revalidation ; `no-store` l'interdisait. Ce qui est ainsi
  conservé est du **logiciel public** — la coquille, ses modules, l'émulateur épinglé —, jamais un
  volume, jamais une clé : le volume vit dans OPFS et l'enveloppe de clé hors du volume (ADR 0020),
  ni l'un ni l'autre ne passant par le cache HTTP. L'adversaire qui lit le cache HTTP d'un poste
  partagé y apprend que Vault a été ouvert, ce que l'historique de navigation lui disait déjà ;
- **`no-store` est CONSERVÉ sur l'origine applicative, et c'est maintenant une décision.** Ce que
  cette origine sert en production porte les cookies de session Rails et vient du guest : ni la
  place tenante ni un document de session n'ont à s'attarder dans un cache partagé. Le corollaire
  est la ligne de l'ADR 0002 : ce que le **guest** sert de sa propre origine reste gouverné par ses
  propres en-têtes, et cette décision ne prétend pas le gouverner ;
- **`immutable` est SERVI, et ce qui l'autorise est l'adresse (#123).** Chaque artefact v86 est
  publié à une URL qui NOMME son empreinte — `libv86-<empreinte>.mjs` —, si bien qu'un ré-épinglage
  le DÉPLACE : un navigateur qui garderait l'ancienne adresse pour toujours ne la demanderait plus
  jamais, et une mise à jour de **sécurité** du runtime n'est plus retardée par le cache. La
  politique est `public, max-age=31536000, immutable` sur `/vendor/v86/artefacts/*`, et sur ce
  préfixe seulement. Ce n'est pas une intention : `verifierEpinglageV86` le mesure sur l'arbre
  publié avant qu'il ne parte — chaque adresse dérivée est servie, chaque octet servi est déclaré,
  chaque empreinte est recalculée sur les octets — et refuse en code 5 sinon ;
- **le MANIFESTE n'est pas immuable, et c'est la condition de tout le reste.** Il reste `no-cache`,
  hors du préfixe épinglé, parce qu'il est l'**indirection** par laquelle un chargeur apprend les
  adresses : une copie périmée en désignerait qui ne sont plus servies. Le coût d'une montée de
  version est un aller-retour de cinq kibioctets par visite, au lieu des 9,9 Mio qu'il décrit ;
- **les octets reçus sont confrontés aux 256 bits du manifeste AU CHARGEMENT.** L'adresse n'en nomme
  que seize caractères hexadécimaux. `src/v86-adresses.mjs` est publié et lu par les chargeurs du
  dépôt ; il refuse par une erreur typée (`VAULT_V86_EMPREINTE`) des octets dont l'empreinte pleine
  ne correspond pas. Ce que cette vérification attrape est l'**accident** — un cache qui garde un
  artefact à côté d'un manifeste d'une autre version, un dépôt partiel, un octet retourné en chemin
  —, que le cache d'un an rend plus probable et non moins. Ce qu'elle n'attrape pas est une origine
  qui ment aux deux du même geste : cette défense-là est la vérification de publication, sur l'arbre
  construit à partir d'un commit ;
- **la classe de cache longue est accordée par EMPLACEMENT, et la publication borne cet
  emplacement.** Tout ce qui relève de `/vendor/v86/artefacts/` reçoit un an de cache **partagé** et
  non revalidable ; or ce répertoire est ignoré par git et peuplé par `npm run vm:fetch`. Un fichier
  qui y traînerait sur le poste qui publie serait donc distribué sous cette politique, sans
  empreinte épinglée et sans révocation. `verifierEpinglageV86` confronte le manifeste et le disque
  dans les **deux** sens : un fichier présent que `vendor/v86/MANIFEST.json` ne déclare pas est un
  écart d'épinglage, et la publication est refusée (code 5) ;
- **une ABSENCE n'est jamais cachable.** `Cache-Control` gouverne une réponse ; le format `_headers`
  associe des en-têtes à un CHEMIN. Sous le préfixe immuable, une adresse qui n'existe pas encore
  relève donc de la règle d'un an comme si elle existait, et un 404 est stockable par défaut. Les
  serveurs de ce dépôt rendent toute absence en `no-store`, sur tous les chemins. Chez un hébergeur
  réel, cela reste une **obligation d'exploitant** : dépôt atomique, ou artefacts déposés AVANT le
  manifeste qui les nomme. Non mesuré ici (#124).

Une seule dimension d'en-tête varie selon le chemin, et le cliquet de publication refuse qu'une
seconde s'y ajoute : une divergence de CSP, de COOP, de `Referrer-Policy` ou de `Permissions-Policy`
entre deux chemins d'un même arbre reste refusée comme elle l'était avant #103.

## Injecteur d'arrêts et d'écritures partielles (#15)

L'issue #15 ajoute au dépôt un instrument qui FABRIQUE des pannes de stockage : handle perdu,
écriture tronquée, barrière qui n'aboutit pas. Il vit dans `src/vm/crash-plan.mjs`, donc dans du
code servi à l'origine de la coquille. Trois faits, et leurs limites :

- **il ne s'arme que par une porte, et cette porte est gardée.** `armerInjecteur` appelle
  `exigerHarnaisResilience` (`src/vm/crash-harness.mjs`) avant de rendre le moindre plan de fautes.
  Sous Node, le processus doit porter `VAULT_HARNAIS_RESILIENCE=mesure-arrets` ; le refus hors
  harnais est figé par `tests/unit/vm-crash-harnais.test.mjs`, qui s'exécute dans son propre
  processus et ne pose jamais la variable ;
- **dans un Worker de navigateur, il n'y a pas d'environnement de processus.** La garde exige alors
  le JETON exact du harnais, que seul `public/vm/resilience-banc.mjs` transmet — et seulement au
  Worker qui coupe, jamais à celui qui prépare l'ancien état ni à celui qui relit. Aucun chemin du
  produit ne le FABRIQUE : ni `public/vm/banc.mjs`, ni les scénarios `barrier`, `filesystem`,
  `opfs-persistence` et `opfs-barrier` du Worker runtime. Le Worker runtime, lui, RELAIE le jeton
  que son appelant lui présente — c'est le sens exact de la garde, et la page de résilience du
  harnais est la seule à le présenter. Cette phrase est **tenue par une inspection des sources**
  (`tests/unit/vm-crash-armement.test.mjs`, qui balaye tout `src/` et `public/`) : le jeton n'est
  nommé que par la garde et par le banc de résilience, `armerInjecteur` n'est appelé que par la
  machine jetable et par `public/vm/resilience-scenarios.mjs`, et `runtime-worker.mjs` ne nomme
  l'injecteur nulle part. Une inspection de sources **interdit la dérive accidentelle** ; elle ne
  résiste pas à un contournement délibéré — un nom construit à l'exécution y échapperait —, et ce
  cas relève de la frontière d'origine de l'ADR 0002 ;
- **cette seconde garde est plus faible que la première, et elle est donnée pour ce qu'elle est.**
  Un appelant déjà présent dans le Worker peut nommer le jeton, qui est une constante de source.
  Elle interdit l'armement ACCIDENTEL et rend l'intention explicite ; elle ne prétend pas résister à
  du code hostile qui exécuterait déjà dans le Worker de la coquille — ce cas est traité par la
  frontière d'origine de l'ADR 0002, pas par un jeton.

**Le volume de résilience est figé, et c'est une dette qu'il faut nommer.** `runResiliencePreparer`
commence par EFFACER son volume, et cette suppression est en amont de tout armement : elle ne
présente aucun jeton. Le nom du volume est donc une constante du module (`VOLUME_RESILIENCE`),
jamais une valeur reçue par `postMessage`, et une épreuve d'inspection le fige. Deux portes
PRÉEXISTANTES restent ouvertes à côté : les scénarios `opfs-persistence` et `opfs-barrier` du Worker
runtime acceptent, eux, un nom de volume de leur appelant et l'effacent (`removeOpfsVolume`) avant
de l'ouvrir. Elles datent de #6 et #14, cette tranche ne les élargit pas, et elles restent bornées
par la frontière d'origine de l'ADR 0002 — seul du code de l'origine coquille peut adresser ce
Worker. Les refermer relève d'une tranche à elle, avec sa propre preuve.

`SEC-DURABLE-001` n'est pas modifié par cette tranche : aucune promesse de durabilité ne change, le
backend acquitte ses barrières exactement comme depuis #14, et les volumes de résilience sont
jetables et nommés à part. L'instrument MESURE le budget « coupures injectées » de
`docs/quality-attributes.md` ; il ne le déplace pas. Il en surveille même le respect à l'envers : un
bloc acquitté, franchi par une barrière et pourtant absent du support serait classé `corrompu`, et
un témoin négatif vérifie que cette règle sait se déclencher.

## Ce qu'un PAQUET APPLICATIF garantit, et ce qu'il ne garantit pas (#236, ADR 0041)

Depuis #236, le code d'une application est un **paquet** : une image ext4 servie sous son empreinte,
rangée en partition 2 du disque système que la coquille compose, et montée sur `/app`. Les données
vivent seules sur `/dev/sdb`, monté sur `/app/var`, avec les options de durabilité de #209.

**Ce qui est garanti**

- Le paquet et le rootfs sont **confrontés à leur empreinte** avant que le guest ne batte : un octet
  qui ne correspond pas au descripteur refuse le boot, et rien n'est monté.
- La **graine** est confrontée à son empreinte **pendant** l'installation, avant la barrière et
  avant la datation : un écart laisse le volume ANONYME, donc non ouvrable en écriture, et
  l'installation s'arrête.
- Un **instantané** pris sous un autre paquet est écarté par le motif typé de l'ADR 0024 :
  l'empreinte d'image d'une liaison couvre désormais le code de l'application.

**Ce qui n'est PAS garanti**

- **Les écritures hors de `/app/var` sont éphémères, et perdues au boot à froid SANS erreur.** Le
  paquet est monté en lecture-écriture pour que Bootsnap, `tmp/` et les fichiers de travail d'une
  application tierce fonctionnent ; ces écritures vivent dans le delta en RAM du disque système. Une
  application qui doit conserver quelque chose l'écrit sous `/app/var`. C'est une **exigence de
  compatibilité du paquet** (#210), et non une propriété de sécurité : rien ne l'impose au guest
  aujourd'hui, et un montage en lecture seule — qui ferait échouer franchement — casserait Bootsnap
  et `tmp/` de la plupart des applications.
- **Le paquet n'est pas signé par son auteur, et aucune issue ne porte cette signature.** Ce
  document la disait « du jalon 6 (#26–#28) » : #26 est l'enveloppe des échanges entre coffres, #27
  et #28 l'export et GenealogyApp. La coquille, qui installe et vérifie le paquet, n'est pas signée
  non plus, et ne le sera pas tant qu'elle vient d'un site
  ([ADR 0066](docs/decisions/0066-la-page-du-coffre-n-est-pas-authentifiee.md)). **Aujourd'hui, la
  seule garantie est l'empreinte servie par l'origine de confiance**, et rien ne défend contre une
  origine compromise : qui contrôle l'origine contrôle ce que la coquille installe et boote. Le
  descripteur v2 ne rend pas cette origine moins critique ; il rend seulement détectable un artefact
  altéré APRÈS que l'origine l'a décrit.
- **Un paquet n'isole pas l'application du volume.** Le code du paquet s'exécute avec un accès plein
  aux données montées sur `/app/var` : le paquet décide ce que le coffre contient.

### Les données d'une application ordinaire, durables sans la modifier (#351, ADR 0055)

Une application Rails conventionnelle range ses bases SQLite (`storage/production.sqlite3`, et les
bases `cache`, `queue` et `cable` de Rails 8) et les fichiers d'ActiveStorage `Disk` sous
`storage/`. Sous `/app`, ils étaient perdus au boot à froid, sans erreur.

**Ce qui est garanti, et par quoi**

- **L'emplacement.** Dans le paquet, `storage` est un lien vers `var/storage` : le disque de
  DONNÉES, chiffré, monté sur `/app/var`. Les bases naissent dans la graine, et leurs journaux et
  fichiers `-wal` naissent à côté d'elles, donc sur le même disque.
- **La barrière.** `durabilite-rails.rb`, chargé par `RUBYOPT` dans tout processus Ruby du guest,
  pose `PRAGMA synchronous = EXTRA` sur chaque connexion SQLite, après les pragmas de Rails, et
  synchronise ce qu'ActiveStorage `Disk` téléverse (fichier et répertoires créés). C'est la garantie
  que la référence pose elle-même (ADR 0004, note du 13/09/2026, #209). L'application n'est pas
  touchée : le module complète deux classes de Rails à leur ouverture.
- **Le constat.** `verifier-durabilite.rb` est joué à la fabrication : chaque base SQLite de
  l'environnement doit vivre sous `/app/var` avec `synchronous = 3`, et le service `Disk` aussi. Un
  écart REFUSE la fabrication.

**Ce qui n'est PAS garanti**

- Une écriture hors des bases SQLite et du service `Disk` — un fichier écrit à la main sous
  `public/`, `tmp/` ou ailleurs dans `/app` — reste ÉPHÉMÈRE. Rien ne l'empêche ni ne le signale.
- Un autre adaptateur de base (PostgreSQL, #343) ou un autre service de stockage n'est pas couvert
  par `durabilite-rails.rb`.
- La garantie repose sur deux points internes de Rails (`SQLite3Adapter#configure_connection` et
  `DiskService#upload`). Une version de Rails qui les renommerait la ferait tomber : le constat de
  la fabrication le verrait pour la barrière SQLite, pas pour `Disk`.
- Le contrat de l'ADR 0004 (journal `delete`) n'est pas imposé : Rails pose `journal_mode = WAL`, et
  `synchronous = EXTRA` y vaut `FULL` — chaque commit est synchronisé avant d'être acquitté.

### Le `secret_key_base` fourni par le coffre (#351, ADR 0055)

Une application Rails conventionnelle lit son `secret_key_base` dans `SECRET_KEY_BASE` ou dans ses
credentials. Le paquet n'apporte jamais la clé maîtresse, et un `credentials.yml.enc` sans elle est
**exclu** du paquet : rien ne l'ouvrirait. Le **coffre** fournit donc la valeur, sans rien changer à
l'application.

- **Comment.** Au premier démarrage du coffre, `secret-du-coffre.sh` tire 64 octets de
  `/dev/urandom` dans le guest, les écrit en mode `600` dans `/app/var/.vault-secret-key-base`, et
  `guest-init.sh` les exporte dans `SECRET_KEY_BASE` avant la migration et Puma. La même valeur est
  relue à chaque boot suivant. La construction, elle, emploie `SECRET_KEY_BASE_DUMMY` de Rails : une
  valeur jetable, retirée de l'image avant sa publication.
- **Ce qu'il protège.** Les cookies signés et chiffrés, la session, les identifiants signés et les
  URL signées d'Active Storage **contre qui ne détient pas le coffre ouvert**. La valeur n'est pas
  dans l'image publique : connaître le paquet ne permet pas de forger une session. Elle est propre à
  chaque coffre, et chiffrée au repos avec le volume de données.
- **Ce qu'il ne protège pas.** Il ne protège rien contre qui a **ouvert** le coffre : la valeur est
  dans le volume de données, avec les données qu'elle signe, et dans la mémoire du guest. Elle
  voyage avec une **sauvegarde** du coffre, comme ces données. Si le disque de données refuse
  l'écriture (`errors=remount-ro`), une valeur ÉPHÉMÈRE est employée et le journal de l'application
  le dit : les sessions ne survivent alors pas au boot suivant. Il ne remplace pas les autres clés
  qu'une application peut exiger. Les paramètres métier peuvent faire l'objet d'une déclaration
  applicative v4.
- **Une application qui fixe sa propre valeur** (`config.secret_key_base = …`, sans lire
  `SECRET_KEY_BASE`) la garde : le coffre ne l'écrase pas. L'application de référence dérive sa
  valeur de `ENV.fetch("SECRET_KEY_BASE")` : elle prend donc désormais celle du coffre, et sa chaîne
  publique ne sert plus que de repli hors du guest.

### Paramètres applicatifs des paquets v4 (ADR 0060)

La déclaration appartient au descripteur admis du paquet que le Worker démarre. Les saisies
facultatives passent par le port privilégié et les paramètres générés restent dans le Worker et le
guest. Le document applicatif ne reçoit aucune trame de ce canal. Le code Rails de confiance reçoit
les variables déclarées dans son environnement et peut donc les lire.

Le Worker vérifie le backend OPFS chiffré branché sur `/dev/sdb`. Le guest vérifie son montage sur
`/app/var` et le mode série brut sans écho avant l'échange. Il synchronise le registre des
paramètres sur ce volume avant de lancer Rails. L'instantané public est fabriqué avant l'échange. En
reprise, l'injection est effectuée après la barrière de durabilité du delta et le réensemencement,
alors que les deux barrières de requêtes sont encore posées. Le registre ne transite vers la page ni
lors du démarrage ni lors de la restauration d’une archive.

## La MISE À JOUR d'une application : ce qui est décidé avant le boot (#236 T2, ADR 0042)

**Ce qui est garanti**

- **Aucun code ne s'exécute sur des données qui ne sont pas les siennes sans que la coquille l'ait
  décidé AVANT le boot.** Après le déverrouillage, le Worker de confiance lit le manifeste du volume
  et le confronte au descripteur servi : une autre application
  (`VAULT_COQUILLE_APPLICATION_ETRANGERE`), une version servie inférieure — même à schéma égal,
  l'attaque par retour arrière de TUF —, un schéma servi inférieur à celui des données
  (`_ANTERIEURE`), un schéma inconnu (`SCHEMA_DU_COFFRE_INCONNU`) sont REFUSÉS : ni boot, ni
  migration, aucun octet du volume écrit. Le démarrage redécide de lui-même ; ce que la page affiche
  n'autorise rien.
- **Une migration n'est jouée que sous le geste « Mettre à jour l'application ».** Sans lui, une
  version plus récente ouvre le coffre sur SA version par le paquet précédent (rétention 1), ou
  refuse.
- **Une migration interrompue ne se rouvre pas avec l'ancien code.** L'intention est inscrite au
  manifeste avant le boot qui migre, et au disque de données (`.vault-migration`, synchronisé) avant
  la première migration : seule la REPRISE est proposée, et le guest refuse de lancer Rails sous un
  paquet dont le schéma est inférieur à l'intention (épreuve :
  `tests/vm/migration-coupee.test.mjs`).
- **Le guest confronte ses marqueurs avant Rails** : des données plus récentes que le paquet booté,
  ou qui ne disent pas ce que le manifeste attend, arrêtent le boot (`SCHEMA_DIVERGENT`), sans
  migration.
- **Ce que le guest refuse de lui-même, avant Rails** (revue de sécurité de la PR #249) : un
  marqueur de schéma qui n'est pas un entier de quatorze chiffres au plus (rien n'est migré ni
  réécrit), un paramètre `vault.*` présent deux fois — l'espace est réservé au Worker, et la ligne
  servie qui en porte un est refusée à la forme —, et une migration que le Worker n'a pas autorisée
  (`vault.migrer=1`, posé sous le seul geste). Une reprise n'est admise que par une version
  STRICTEMENT plus récente que celle du coffre, d'un schéma au moins égal à la cible.
- **Les morceaux compressés sont bornés** : la taille transférée est exigée à l'octet, la
  décompression est arrêtée à la taille de l'image annoncée, et l'empreinte reste celle de l'image
  DÉCOMPRESSÉE. Ils sont servis sans `Content-Encoding` : le navigateur ne décompresse rien à la
  place de la coquille.

**Ce qui n'est PAS garanti**

- **La version et le schéma sont ceux que l'origine DÉCLARE.** Sans signature de l'auteur (aucune
  n'existe, voir plus haut ; l'ADR 0042 la voulait conforme à TUF 1.0.x : version monotone,
  `expires`, rôles), qui contrôle l'origine peut servir un paquet qui ment sur son schéma. La
  précédence refuse un retour arrière déclaré ; elle ne détecte pas un paquet ancien re-publié sous
  un numéro plus grand. Aucun champ `expires` n'est posé avant la signature : non signé, il ne
  protégerait de rien.
- **Une migration peut échouer ou être incorrecte** : c'est le code de l'auteur du paquet. La
  sauvegarde proposée avant la mise à jour est le seul retour arrière des DONNÉES ; elle se restaure
  sur une origine qui sert l'ancien paquet.
- **Des morceaux de deux publications réunis sous un même descripteur** (le rootfs de l'une, le
  paquet d'une autre) sont acceptés si leurs empreintes sont celles que le descripteur déclare :
  l'origine est crue sur la COMPOSITION comme sur le reste, et rien n'y répond aujourd'hui (#347).
- **Le manifeste est un fichier voisin réécrit en place** : une coupure pendant sa réécriture le
  laisse illisible, et le coffre est alors refusé (`VOLUME_APPLICATIF_SANS_MANIFESTE`) sans que les
  données soient perdues.

## Note du 07/12/2026 — Paquet lu à la demande (#238)

La source OPFS du paquet est immuable pour le lecteur. La racine de tranches épinglée authentifie la
liste ; chaque tranche de 8 Mio est vérifiée par SHA-256 avant remise au guest. Le cache privé
retient au plus deux tranches vérifiées, et les plages livrées sont copiées. Une erreur de lecture
ou d'intégrité condamne le lecteur, arrête la VM et interdit la capture : aucun octet partiellement
vérifié n'est livré, aucun repli réseau n'est tenté en cours de session.

Les écritures de `/dev/sda2` restent éphémères, dans un delta RAM de pages de 4 Kio plafonné à 32
Mio, conformément à l'ADR 0041 § 2. Elles n'écrivent jamais l'artefact OPFS ni le volume de données
chiffré. Une page partiellement écrite est hydratée depuis la source vérifiée ; le delta est inclus
dans l'instantané. La capture attend les E/S HDA et les callbacks IDE après arrêt de v86, car une
lecture IDE pendante ne peut pas être restaurée. Un dépassement de budget arrête la session sans
acquittement ni éviction silencieuse des écritures.

La capture d'une session qui lit le paquet dans OPFS conserve le magasin. Si l'espace disponible ne
suffit pas, le compte rendu indique le refus de capture et la session au repos reprend. Une
suppression externe du cache peut encore interrompre la session au prochain chargement de tranche.
Le lecteur exige toujours la vérification avant remise au guest. Les limites de confiance du
descripteur et de l'origine restent celles décrites ci-dessous.

## Le magasin d'artefacts : ce qu'il protège, et ce qu'il ne protège pas (#247, ADR 0044)

L'[ADR 0044](docs/decisions/0044-le-magasin-d-artefacts.md) range le rootfs et les paquets dans
`vault-artefacts/` de l'OPFS de l'origine de confiance, sous leur empreinte.

**Ce qu'il protège.**

- Aucun octet n'est servi avant d'avoir été vérifié : chaque tranche de 8 Mio est confrontée à la
  **racine portée par le descripteur**, jamais à la liste de tranches rangée dans l'OPFS. Une
  tranche ou une liste altérée dans l'OPFS rend « absent », et le démarrage retélécharge.
- Aucun partiel n'est servi : l'admission écrit sous un nom provisoire puis renomme.
- Le magasin cède toujours au volume : il n'admet rien qui entamerait la marge de 256 Mio laissée au
  volume, et il est purgé avant toute réservation du volume qui manquerait de place.

**Ce qu'il ne protège pas.**

- **Un descripteur sans racine** : l'artefact est alors vérifié en entier contre son empreinte —
  même garantie, chemin lent.
- **Le hors-ligne gèle la version** : quand l'origine est injoignable, le dernier descripteur
  vérifié fait foi. Une révocation publiée pendant la coupure n'est pas vue avant le retour du
  réseau (gel de version au sens de TUF, accepté par l'amendement du 04/10 de l'ADR 0042 tant que
  les paquets ne sont pas signés). **Il n'y a aucune durée maximale**, et aucune signature n'est en
  cours (#347, à décider) : une date d'expiration non signée ne protège de rien. La date de la
  dernière vérification est dite à la personne (« Hors connexion, version du <date>. ») ; elle ne
  borne rien.
- **Un adversaire qui écrit dans l'OPFS ET contrôle l'origine** : il peut servir un descripteur dont
  la racine désigne ses propres tranches. Le magasin n'ajoute rien à la confiance faite à l'origine
  (ADR 0042) ; rien n'y répond aujourd'hui (#347).

### Le démarrage hors connexion : le descripteur scellé (#247, D1g, ADR 0046)

- **(a) Historique, levé par D1h-b (#323, ADR 0048) : démarrage hors connexion avec les en-têtes de
  production, il ne fonctionnait pas.** Le code de la coquille est servi `no-cache` (ADR 0023) ; un
  Worker neuf créé réseau coupé ne peut pas importer ses modules, et le démarrage échoue en
  `VAULT_COQUILLE_GESTE_ROMPU` avant de lire la réserve. Le lot 5 vert ne l'éprouve que sous un
  harnais qui met le code en cache. Décision prise (option b de #299 : un Service Worker de la
  coquille) ; livraison par la tranche D1h, pas par #298 ; suivi #299.
- **(b) WebKit ignore `only-if-cached`.** Une requête réseau part ; la lecture de `libv86` n'est «
  hors réseau » que si le réseau est réellement coupé — la requête échoue alors, et le refus typé
  est le même. Chromium et Firefox ne touchent pas au réseau. Suivi #299/D1h.
- **(c) Les octets de `libv86` exécutés ne sont pas liés aux octets hachés.** `libv86` a la
  confiance de l'origine, comme tout le code de la coquille ; la confrontation au manifeste ne
  protège que de l'accident. Le Service Worker de D1h est la voie décidée pour les lier ; il n'est
  pas livré. Suivi #299/D1h.
- **(d) L'atteinte de chaque mutant par le chemin de production n'est pas prouvée**, sauf pour
  `reserveTientTout` (preuve ciblée, qui traverse `loadRuntime`). Les 72 + 32 mutants tués montrent
  que les épreuves rougissent, pas que chaque garde est exécutée en production. Suivi #299/D1h : à
  reprendre avec cette tranche, sans que sa livraison la lève d'elle-même.

Quand l'origine est injoignable, le coffre démarre sur le **descripteur rangé au magasin**. L'OPFS
n'authentifie rien : ce descripteur est donc **scellé** (HMAC-SHA-256) sous une clé qui descend de
la clé du coffre par HKDF, dans un domaine dédié (`descripteur`), non extractible, jamais la clé du
coffre elle-même. Le démarrage a lieu après le déverrouillage : la clé est là.

**Ce que le scellement protège.**

- Un adversaire qui écrit dans l'OPFS **sans la clé du coffre** ne peut ni fabriquer ni modifier un
  descripteur accepté : le sceau couvre la magie (donc la version du format), la date, la longueur
  et la charge. Un descripteur altéré, fabriqué, d'un autre coffre, non scellé ou d'une autre
  version du format est **refusé**, avec un code typé
  (`VAULT_COQUILLE_HORS_LIGNE_DESCRIPTEUR_REFUSE`) et sans repli ; le démarrage en ligne suivant le
  remplace.
- **« Injoignable » est uniquement un `TypeError` levé par `fetch`.** Un délai, une réponse HTTP
  (5xx comprise), un descripteur différent, du HTML de portail captif ou **une redirection**
  n'ouvrent PAS le repli : l'origine fait foi (ADR 0042), et le descripteur rangé n'est ni lu ni
  cru. Le descripteur est demandé en `redirect: "manual"` : une boucle de 302 (qui lèverait un
  `TypeError` indiscernable d'un réseau coupé), un 301 vers une autre origine ou une redirection
  opaque sont des réponses de l'origine, jamais suivies.
- **Anti-retour** : le descripteur rangé repasse par la décision de déphasage ; une version
  antérieure à celle déjà migrée dans le volume est refusée (`APPLICATION_ANTERIEURE`). Sans volume,
  pas de hors ligne (`HORS_LIGNE_SANS_COFFRE`).
- Le descripteur n'est rangé qu'après une acquisition complète que la réserve tient tout entière ;
  sinon le précédent est oublié. Wasm, BIOS, VGA BIOS, noyau, initrd, rootfs et paquet sont lus du
  magasin, chacun vérifié contre son empreinte épinglée ; hors connexion, rien de ceux-là n'est
  téléchargé. **Aucun octet de boot n'atteint le guest sans empreinte épinglée** : `boot.empreintes`
  est obligatoire dans le descripteur servi (un descripteur sans lui, ou scellé avant cette règle,
  est refusé avant tout boot), `image:manifest` le produit toujours, et l'acquisition refuse une
  épingle absente avant tout téléchargement.
- **L'annulation est tenue après chaque attente, À UNE EXCEPTION** : une opération du magasin
  abandonnée à l'échéance (20 s) ne part plus écrire, renommer ni supprimer d'entrée — pas de
  renommage qui remplace un descripteur plus récent. **Exception : elle supprime encore SON
  partiel** (`<sha256>.partiel`, `descripteur.scelle.partiel`) ; ce nom est partagé entre sessions
  et peut appartenir à une opération plus récente, dont l'admission échoue alors. Risque de
  disponibilité (un téléchargement de plus), pas d'intégrité : `servir` revérifie tout. Un appel
  déjà lancé va à son terme (non annulable). ADR 0046 § 8.

**Ce que le scellement ne protège pas.**

- **Le gel de version** et l'**absence de durée maximale** (ci-dessus), sans échéance (#347).
- **Le rejeu d'un ancien descripteur scellé valide** : accepté s'il n'est pas antérieur à la version
  du volume ; sa date est authentifiée, pas garantie fraîche.
- **Le retour arrière complet de l'OPFS ET du volume ensemble** : l'anti-retour perd sa référence
  (l'ancrage monotone est la question n° 3 de l'ADR 0033, #23).
- **L'origine qui ment de façon cohérente** et **l'adversaire qui détient la clé du coffre**.
- **`libv86` : la liaison existe depuis D1h-b, et elle est RELATIVE à la liste du Service Worker.**
  Avant D1h-b (ADR 0046 § 6, **historique**), `import()` refaisait sa requête et rien ne liait les
  octets confrontés au manifeste à ceux qui s'exécutent : aucun mécanisme n'existe, dans un Worker
  sous la CSP (`script-src 'self'`, ni `blob:`), qui les lie (`tools/spike-liaison-libv86.mjs`,
  trois moteurs). Le Service Worker de la coquille (ADR 0048) est ce mécanisme : `libv86` est dans
  sa réserve, il en relit et **re-hache** les octets à chaque service, et la `Response` qu'il
  construit depuis des octets vérifiés est ce que `import()` exécute. **Dans l'arbre publié**, la
  lecture de `libv86` et son `import()` sont donc servis par la réserve, hors connexion comme en
  ligne, **sans cache HTTP** (`lireDuCacheHttp` et `only-if-cached`, qui n'étaient pas tenus sous
  WebKit, sont retirés). La confrontation au manifeste v86 scellé est conservée comme recoupement «
  `libv86` de la réserve ↔ `v86.wasm` rangé au magasin ». La liaison est **relative** : la liste est
  dans le script que l'origine sert, donc une origine hostile qui sert un SW hostile n'est arrêtée
  par rien aujourd'hui (#347) ; et **hors de l'arbre publié** (dépôt vivant, `tools/serve.mjs`),
  `libv86` garde la confiance de l'origine, comme tout le code de la coquille. **En production, le
  démarrage hors connexion fonctionne** sous les en-têtes de production, prouvé par l'E2E sur
  l'arbre publié (`tests/e2e/hors-ligne.spec.mjs`, Chromium). Ce démarrage est celui de Rails ; son
  affichage demande l'origine applicative, donc une connexion (#640).

## Le catalogue d'applications sur l'origine du coffre (`#ouvrir=<id>`, #368)

La coquille lit par défaut `/artifacts/application.json`. Pour ouvrir une application précise du
catalogue servi par **la même origine**, le fragment `#ouvrir=<id>` sélectionne
`/artifacts/<id>/application.json` (`adresseDuDescripteur`,
`src/coquille/descripteur-applicatif.mjs`).

- **Identifiant clos** : `<id>` suit la règle exacte du segment de `PREFIXE_SERVI`
  (`^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$`, sans `..`). Aucune URL complète, aucune autre origine,
  aucune barre oblique, aucun encodage pourcent et aucune remontée de chemin ne sont admis ; tout
  fragment absent, autre ou hors règle retombe sur `/artifacts/application.json`.
- **Liaison stricte du préfixe** : un descripteur chargé par `#ouvrir=<id>` est **refusé** par
  `formeDuDescripteur` (et sur le repli hors connexion) si son `prefixeDesArtefacts` n'est pas
  exactement `/artifacts/<id>/`. Un descripteur servi sous `<id>` ne peut donc pas faire charger des
  artefacts d'un autre sous-répertoire.
- **Un coffre n'est jamais basculé d'application** : ouvrir un coffre contenant l'application `A`
  avec `#ouvrir=B` déclenche le refus existant `VAULT_COQUILLE_APPLICATION_ETRANGERE` avant toute
  installation, migration ou écriture sur le volume ; la conduite indique comment rouvrir `A`
  (`#ouvrir=A`) uniquement si l'identifiant du coffre passe la règle du catalogue.
- **Fragment conservé, jamais en query string** : la page transmet `location.hash` au Worker sur le
  canal privilégié à son établissement ; le Worker le parse lui-même. Le fragment survit aux
  rechargements (`location.reload()`) et aux réécritures d'étape (`history.replaceState`) et n'est
  jamais déplacé dans une query string. La CSP (`connect-src 'self'`) et l'absence de fetch
  inter-origine ne changent pas.

## Le modèle d'état de la révocation d'urgence : ce qu'il garantit, ce qu'il ne garantit pas (#310, ADR 0049)

La révocation d'urgence (« retirer tout sauf l'emplacement qui vient d'ouvrir », ADR 0026) est
irréversible. Son **état** — repos, confirmation ouverte, demande partie, acquittée, incertaine, à
relire — était implicite, réparti entre la page, le composant de confirmation et le parcours ; la PR
#308 en a trouvé quatorze cas limites en six relectures. Il est désormais une **machine d'état
explicite et pure** (`src/coquille/*-de-la-revocation.mjs`), dont la table de 384 cellules est dans
l'[ADR 0049](docs/decisions/0049-le-modele-d-etat-de-la-revocation.md) et rejouée cellule par
cellule. Cette tranche (C1) ne câble aucune page : les garanties ci-dessous sont celles du MODÈLE.

**Ce que le modèle garantit** (éprouvé, mutants tués) : un seul envoi par instance ; l'état est posé
avant l'envoi ; aucune MODIFICATION D'ENVELOPPE (révocation, ajout de moyen, restauration, retrait
de code) n'est lancée si le masquage de l'affichage n'est pas vérifié ; « révoqué » n'est dicible
que dans cette instance et après l'acquit du Worker, jamais d'après l'indice persisté ; aucune
affirmation négative après un envoi ; aucune donnée (moyens, nombre de codes, constat de feuille)
n'est lisible hors des états où elle a été relue, et les portes ne prennent aucune source ; un
succès dont la forme ne respecte pas le contrat du Worker (un seul emplacement conservé, comptes
cohérents) laisse la révocation INCERTAINE ; un exécuteur qui rappelle le magasin pendant une
transition (même en avalant le refus) n'en laisse partir aucun lanceur d'enveloppe ; les exécuteurs
sont copiés à la création (un accesseur ou une propriété héritée est refusé, l'objet de l'appelant
n'est plus relu) ; les ensembles de phases ne sont pas muables par un appelant ; un échec de lecture
ne défait pas un succès acquitté et ne l'invente pas.

**Ce que le modèle ne garantit pas** (limites écrites, ADR 0049) :

- **Le doute n'est pas persisté.** Rechargement, verrouillage ou mort de l'onglet pendant ou après
  l'envoi perdent l'état « en cours » ou « incertaine ». L'écran ne ment pas (il ne dit jamais «
  rien n'a été révoqué »), et l'inventaire relu montre les moyens réels.
- **L'indice persisté n'est pas une preuve.** `parcours.json` est réécrit en entier ; l'ordre
  d'écriture entre deux documents n'est pas maîtrisé et une écriture tardive peut réinstaller tous
  ses champs. Il ne ferme ni n'ouvre aucun geste de récupération (VULN-04).
- **Une session « ouverte » ne prouve pas que sa clé est encore valable** : un appel qui a lu
  l'enveloppe avant la barrière de la révocation peut finir après elle et ouvrir le volume (course
  démontrée par un spike, pas au naturel : 0 sur 164 ; tranche C5, #311). Cela n'ajoute rien à qui
  détenait déjà la clé de volume (limite 12 : révoquer ne rechiffre pas). **« Clé révoquée = clé
  inconnue » vaut à l'ouverture de l'enveloppe, après la barrière de publication — pas au-delà.**
- **Rien de l'affichage n'est prouvé** par cette tranche : la tenue du CSS, le focus, les lecteurs
  d'écran, les trois moteurs, et le fait que toute écriture d'enveloppe passe par le pré-vol
  relèvent de C2, qui en a les critères bloquants.
- **La confirmation reste une aide à la personne, pas une garde de sécurité** : un script de même
  origine envoie le message sans elle (ADR 0039 § 5, ADR 0043).
- **Un navigateur gravement défaillant peut laisser un nœud visible** : ce n'est jamais une
  autorisation d'envoyer ni de modifier l'enveloppe.

## L'instantané de reprise contient la RAM invitée (#65)

L'[ADR 0024](docs/decisions/0024-instantane-de-reprise.md) ajoute un sixième voisin de volume,
`<volume>.instantane`, et il faut dire sans détour ce qu'il porte : **l'état v86 complet, donc la
mémoire du guest** — des pages de la base SQLite en cache, des tampons de Puma, et potentiellement
du matériel de session. C'est l'objet le plus sensible que ce dépôt écrive après le volume lui-même,
et les quatre règles qui suivent découlent de ce seul fait.

- **Il est CHIFFRÉ sous une clé à usage unique du domaine `instantane`**, dérivée par HKDF de la DEK
  maîtresse développée par l'enveloppe de l'ADR 0020. La clé de volume et celle de la capture sont
  donc distinctes. Un instantané en clair à côté d'un volume chiffré serait un contournement complet
  du jalon 4 : il suffirait de le lire pour lire le volume. Un seul scellement AES-256-GCM par
  capture, dont les données associées sont la liaison entière — identifiant de volume, séquence,
  génération, empreinte de région, empreinte d'image, longueur.
- **Il ne sort JAMAIS de l'origine de confiance.** Il n'entre dans aucune archive d'export (ADR
  0008, ADR 0024 § 1) : l'archive reste sans clé et sans état mémoire. Il ne traverse aucun port,
  aucun `postMessage` et aucune frontière d'origine ; seul le Worker runtime le lit et l'écrit, par
  la même porte OPFS que le volume.
- **Il est RETIRÉ dès qu'il ne décrit plus l'état présent** : suppression du volume, restauration
  (#12), migration (#13), et toute ouverture qui l'écarte. **Le verrouillage, lui, ne le retire
  PAS** — la position par défaut écrite pour #25 a été rouverte avec un argument et RÉVISÉE le 8
  septembre 2026
  ([ADR 0031](docs/decisions/0031-verrouiller-le-worker-meurt-l-instantane-survit.md), décision 3 ;
  note datée dans l'[ADR 0024](docs/decisions/0024-instantane-de-reprise.md), décision 8).
  L'instantané est scellé sous sa clé dérivée du domaine `instantane` ; le volume reste lui aussi
  chiffré sur l'appareil ; et un verrouillage qui coûterait un boot à froid de 125,9 s par
  réouverture est un verrouillage dont l'utilisateur allonge le délai jusqu'à ne plus l'avoir.
  **L'asymétrie qui reste est écrite comme limite** : l'instantané porte la RAM invitée, donc du
  clair que le volume n'a jamais reçu, protégé par une clé distincte mais issue de la même clé
  maîtresse.
- **`SEC-DURABLE-001` est INCHANGÉ.** L'instantané n'est jamais une source de vérité et ne porte
  aucune promesse de durabilité : celle-ci est tenue par le journal de génération, comme depuis #14.
  Un instantané perdu, refusé ou retiré ne perd aucune donnée — il coûte un boot à froid. La
  quiescence de l'adaptateur va dans le même sens : pendant une capture, aucune E/S n'est acquittée,
  parce qu'un acquittement pendant une capture serait exactement le mensonge que cet invariant
  interdit.

**Le TRANSCRIT SÉRIE sort du Worker, et c'est le seul canal par lequel du contenu du guest le
fait.** Quand un boot dépasse son délai de garde, l'erreur emporte la fin du journal série — quatre
mille caractères — pour que la panne soit diagnosticable : sans elle, un boot qui n'aboutit pas
arrive en CI réduit à « délai dépassé ». Ce transcrit est la sortie console du guest, donc
potentiellement des lignes de journal de l'application. Trois bornes l'encadrent : il ne part que
sur un ÉCHEC, il est tronqué, et il ne quitte jamais l'origine — il va au banc, qui l'attache à un
artefact de test. Il n'entre dans aucun instantané, dans aucune archive et dans aucune télémétrie,
puisqu'il n'y en a pas. Une conduite produit qui exposerait ce transcrit à un utilisateur devrait le
décider explicitement ; ce dépôt ne le fait qu'en banc.

**Ce que l'instantané NE protège pas, et il faut l'écrire.** Son en-tête est en clair : il révèle
l'identifiant du volume, la séquence, la génération et deux empreintes. C'est le canal auxiliaire
que l'ADR 0015 assume déjà pour la racine, à ceci près que la séquence d'un instantané date la
dernière FERMETURE. Et un retour arrière complet du support — volume, journal, témoin et instantané
ensemble — reste hors de portée exactement comme l'ADR 0019 l'écrit : la liaison de l'instantané est
dérivée du même support, elle n'ajoute ni ne retire rien à cette limite.

## Analyse de secrets

Chaque pull request est analysée par GuardRails (statut de commit `guardrails/scan`). L'analyse
couvre les secrets codés en dur, les bibliothèques vulnérables et les motifs de code dangereux.

Un constat a été résolu à la racine, sans suppression, et un second est exclu parce qu'il porte des
valeurs **publiques et déterministes** qu'un moteur d'entropie confond avec des secrets :

**Ce que #162 a levé** ([ADR 0029](docs/decisions/0029-deverrouillage-dans-la-coquille.md)) : la
réserve écrite était « aucun chemin de production ne l'offre à un UTILISATEUR (#24) ». La coquille
de produit l'offre désormais, et les trois épreuves que l'ADR 0025 demandait sont atteintes par ce
chemin-là : le code est CRÉÉ depuis la coquille et rendu UNE fois avec la version d'enveloppe
(`tests/browser/coquille-deverrouillage.spec.mjs`), un second geste rend
`VAULT_DERIVATION_CODE_DEJA_RENDU`, et le code saisi sous une forme HUMAINE — minuscules, espaces,
replis de Crockford — rouvre le coffre. La sonde de non-persistance est étendue à ce chemin : six
stockages, l'OPFS en texte et en hexadécimal, et les DEUX SENS du port privilégié comme du port
restreint, pour la phrase, le code sous ses deux formes, ses seize octets et son matériau HKDF — sur
les trois moteurs.

**Ce qui reste vrai et n'est pas une réserve de l'invariant** : la RÉVOCATION depuis la coquille
appartient au cycle de vie assemblé (#163), et l'impression de la feuille sort par un chemin que le
produit ne maîtrise pas — pilote, file d'attente, parfois un PDF sur le disque. La coquille affiche
; elle n'imprime pas, et ne le promet pas.

- `apps/reference/config/application.rb` — constat « Secret Keyword ». La constante s'appelait
  `VAULT_SYNTHETIC_SECRET_SOURCE` ; le mot « SECRET » dans son nom déclenchait la règle alors que la
  valeur n'est pas un secret mais l'entrée publique d'une dérivation, publiée dans
  `apps/reference/vault-invariant.json` (`secretKeyBase.derivation`). Elle est **renommée**
  `VAULT_SYNTHETIC_SIGNING_SOURCE` : un nom exact, qui n'induit en erreur ni un lecteur ni un
  analyseur. Aucune suppression n'est employée ici — la suppression inline de GuardRails n'est de
  toute façon pas honorée par le moteur de secrets. `config.secret_key_base` reste analysé, et un
  vrai secret y serait détecté.
- `tools/build-reference-image/manifest.json` — constat « Hex High Entropy String », écarté par une
  entrée nommée dans `.guardrails/ignore`. Le format JSON n'admet pas de commentaire, donc pas de
  suppression à la ligne. Ce fichier est généré par `tools/build-reference-image/manifest.mjs` et ne
  contient que des noms d'artefacts, des tailles, des licences, des origines et les empreintes
  SHA-256 d'une construction reproductible.

Ces exclusions sont **étroites par construction** : une ligne d'un côté, un fichier généré de
l'autre. Aucune règle n'est désactivée, aucun répertoire n'est exclu. Un vrai secret introduit
ailleurs — dans `apps/`, `src/`, `tools/`, `tests/` ou `.github/` — reste détecté. Le premier gate
d'utilisation interdit de toute façon d'en placer un avant la fermeture des gates de sécurité, et
`apps/reference/test/lib/no_secret_test.rb` échoue si un fichier de credentials ou une clé maîtresse
apparaît dans l'application de référence.

Élargir cette liste exige la même justification écrite qu'une nouvelle dépendance, dans la pull
request qui l'introduit.

Les constats de **bibliothèque vulnérable** ne sont jamais écartés de cette façon : ils se corrigent
par une montée de version dans `Gemfile`/`Gemfile.lock` ou `package.json`/`package-lock.json`. C'est
ce qui a été fait pour Puma, monté de 6.6.1 à 8.0.2 (CVE-2026-47736 et CVE-2026-47737, analyseur
PROXY protocol v1), puis à 8.0.3 (sept avis relevés par l'audit du verrou Ruby le 17/11/2026, voir
le commentaire du `Gemfile`), et pour msgpack, monté de 1.8.5 à 1.8.7 (CVE-2026-126366).

## Signaler une vulnérabilité

Tant qu'aucun canal privé propre à RailsBox Vault n'est publié, utilisez les avis de sécurité privés
du dépôt GitHub. N'ouvrez pas d'issue publique contenant une procédure d'exploitation ou des données
personnelles.
