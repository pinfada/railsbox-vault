# Les limites de cette version, avec leurs chiffres et leurs sources

Cette page détaille les sept limites que l'écran d'entrée de RailsBox Vault dit à la personne (« Ce
que cette version ne promet pas », `src/coquille/limites-de-cette-version.mjs`). Elle **déclare** :
elle ne corrige rien, et ne redéfinit aucun palier. Le palier « usage sur données non sensibles »
est celui de la [feuille de route](roadmap.md), de
l'[ADR 0066](decisions/0066-la-page-du-coffre-n-est-pas-authentifiee.md) et de
[`SECURITY.md`](../SECURITY.md) (§ « Gates d'utilisation »), qui font foi.

Un chiffre dit à l'écran doit se retrouver ici : une épreuve
(`tests/unit/coquille-limites-de-l-entree.test.mjs`) le vérifie. L'écran écrit « Mo » et « Go » pour
la personne ; les mesures sont en mébioctets (Mio) et gibioctets (Gio), et l'écart (environ 5 %)
n'ôte rien à l'ordre de grandeur.

## 1. Chrome ou Edge seulement

- **Ce qui est dit** : Chrome ou Edge récents, sur ordinateur ; Firefox, l'application ne démarre
  pas ; Safari non pris en charge.
- **Fondement** : sous Firefox, la machine virtuelle tourne environ six fois plus lentement que sous
  Chromium et Rails n'y a jamais répondu (ADR 0038 ; `docs/quality-attributes.md`, § « L'ÉCART : la
  mesure Firefox n'existe pas »). WebKit est refusé : `getDirectory()` y est rejeté ou absent
  (`docs/compatibility.md`). Safari n'a jamais été éprouvé en vrai : le statut est « candidat ».
- **Non prouvé** : les navigateurs mobiles sont « expérimentaux » (`docs/compatibility.md`) ; aucun
  téléphone n'a été mesuré.

## 2. Un premier démarrage d'environ une minute

- **Ce qui est dit** : de 47 à 51 secondes à 50 Mbit/s, et environ 180 secondes à 10 Mbit/s, sur nos
  tests.
- **Mesures actuelles** (coquille publique `https://railsbox-vault-coquille.pages.dev` sur
  `2c9aa0f9`, distribution signée `v1.1.0`, `198,5 Mio` transférés cache vide, Chromium headless en
  bac à sable Cloudroom, 15/12/2026) :

  | Mesure                                                          | Valeur                                  | Environnement                                              | Date       |
  | --------------------------------------------------------------- | --------------------------------------- | ---------------------------------------------------------- | ---------- |
  | Premier démarrage à 50 Mbit/s, 3 essais cache vide              | 47,2 à 50,7 s (iframe 47,4 à 50,8 s)    | coquille publique Cloudflare Pages + GitHub Pages `v1.1.0` | 15/12/2026 |
  | Premier démarrage à 10 Mbit/s, 1 essai cache vide               | 179,3 s (environ 180 s, iframe 179,5 s) | coquille publique Cloudflare Pages + GitHub Pages `v1.1.0` | 15/12/2026 |
  | Premier démarrage sans limitation de débit, 3 essais cache vide | 46,3 à 47,1 s (réouverture 5,3 à 5,4 s) | coquille publique Cloudflare Pages + GitHub Pages `v1.1.0` | 15/12/2026 |

- **Mesures historiques avant instantané distribué** (`docs/quality-attributes.md`) :

  | Mesure                                         | Valeur                   | Environnement                                                                                                                 | Date       |
  | ---------------------------------------------- | ------------------------ | ----------------------------------------------------------------------------------------------------------------------------- | ---------- |
  | Premier démarrage dans Chromium, installation  | 116,6 s et 82,0 s        | banc de bout en bout `parcours-page-rails.spec.mjs`, Chromium                                                                 | 13/09/2026 |
  | Boot à froid jusqu'à `/vault/health`, 4 essais | 90 à 119 s (p50 91 s)    | Windows 11, 28 threads logiques, 32 Gio, Node, disque en mémoire                                                              | 23/08/2026 |
  | Boot à froid, environnement de référence       | p50 124,1 s, p95 125,9 s | exécutant GitHub `ubuntu-latest`, 4 vCPU, 16 Gio, Node 22.23.2, harnais Node, dix essais après échauffement (run 33894145816) | 04/09/2026 |

- **Non prouvé** : un portable modeste, un appareil occupé ou un téléphone. Les mesures prises en
  bac à sable partagé restent indicatives et doivent être confirmées sur machine calme.
- **Ce qui change après** : la réouverture depuis l'adresse nue reprend l'instantané privé en
  environ 5 à 6 secondes (données vérifiées intactes).

## 3. Un gros téléchargement

- **Ce qui est dit** : environ 200 Mo au premier démarrage.
- **Mesure** : **206,9 Mio** transférés au premier démarrage (rootfs, paquet, noyau, initrd et BIOS,
  en gzip), recette QA du 19/09/2026, Chrome installé, octets de chaque artefact relevés au réseau
  (`docs/quality-attributes.md`, § « Ce que les morceaux GZIP et la mise à jour coûtent »).
- **Non prouvé** : ce que les démarrages suivants transfèrent depuis le magasin d'artefacts (#247)
  et la réserve hors connexion n'est pas mesuré (« non mesuré », `docs/quality-attributes.md`, § «
  Mesures de sortie du lot D1 »). Le parcours annonce lui-même « environ 200 Mo » pour une mise à
  jour.

## 4. Beaucoup de mémoire

- **Ce qui est dit** : l'application réserve 512 Mo ; le navigateur a dépassé 1,5 Go au plus fort du
  démarrage, au-delà de la cible de 1,2 Go.
- **Mesures** (`docs/quality-attributes.md`) :
  - la machine virtuelle de la fixture a **512 Mio** de mémoire invitée ;
  - pic de mémoire du processus hôte Node : **940 Mio** (premier essai), jusqu'à 1 227 Mio aux
    essais suivants — sur Node, pas sur un navigateur (23/08/2026) ;
  - pic **Chromium**, `node tools/mesurer-memoire.mjs --essais=1`, 18/09/2026 : **1 550 Mio** au
    boot à chaud, **1 596 Mio** à la reprise ; privé jusqu'à 1 925 Mio. La cible de **1,2 Gio**
    (#67) est dépassée : l'issue **#238** est ouverte (« Lecture à la demande du paquet applicatif
    »).
- **Non prouvé** : le comportement sur un appareil à peu de mémoire. Ce que fait le navigateur quand
  il manque de mémoire n'a pas été mesuré.

## 5. Données non sensibles seulement

- **Ce qui est dit** : aucune donnée réelle ni sensible ; cette version sert à essayer.
- **Fondement** : `SECURITY.md`, § « Gates d'utilisation » : le gate « données sensibles » est
  **fermé**, et « une démonstration réussie ne lève jamais seule un gate ». Le parcours le dit aussi
  à l'écran de création : « utilisez uniquement des données d'essai ».
- **Ce qui est décidé pour la fin du MVP**
  ([ADR 0066](decisions/0066-la-page-du-coffre-n-est-pas-authentifiee.md)) : des données réelles
  **non sensibles**. Jamais de mots de passe, de papiers d'identité, de données bancaires ou
  médicales. Jusque-là, l'écran a raison : des données d'essai. Ses textes seront à reprendre quand
  ce palier s'ouvrira (#593).

## 6. Signature de l'application et de la coquille

- **Ce qui est dit** :
  - depuis un lien de distribution signée (`#ouvrir=github.com/<owner>/<repo>`), l'application est
    signée par son dépôt et sa signature est vérifiée (Sigstore, ADR 0059, #347), mais la coquille
    elle-même n'est pas encore signée ;
  - sans lien de distribution signée, rien ne prouve que le code reçu vient bien de son auteur.
- **Fondement** : la distribution officielle `v1.1.0` (`pinfada/railsbox-vault`) est publiée et
  vérifiée hors ligne contre la racine Sigstore embarquée (#347, ADR 0059). La coquille servie par
  l'hébergeur reste non signée (`docs/release-policy.md`, `SECURITY.md`).
- **Ce que cela veut dire pour vous** : la page du coffre vient du site, à la première visite comme
  ensuite. **Si ce site est piraté, une fausse page peut prendre votre phrase secrète et lire votre
  coffre, sans que vous le remarquiez.** Le site piraté peut aussi effacer votre coffre : gardez une
  sauvegarde à jour. L'adresse du site ne change pas, elle ne vous préviendra donc pas.
- **Pourquoi ce n'est pas empêché** : un site web ordinaire ne peut pas refuser une page non signée,
  car c'est le navigateur qui la remplace
  ([essais du 01/01/2027](mesures/2027-01-01-coquille-authentifiee-voie-1.md)). Le risque est
  accepté pour des données non sensibles seulement
  ([ADR 0066](decisions/0066-la-page-du-coffre-n-est-pas-authentifiee.md)).
- **Ce que l'écran ne dit pas** : ce risque précis, par décision du propriétaire pour le MVP. Il est
  écrit ici et dans [`SECURITY.md`](../SECURITY.md).

## 7. Une connexion pour ouvrir l'application

- **Ce qui est dit** : il faut Internet au premier démarrage, puis à chaque réouverture de
  l'application ; sans connexion, le coffre s'ouvre, mais l'application ne s'affiche pas.
- **Pourquoi** : l'adresse applicative, qui sert le document du cadre, n'est pas dans la réserve
  (ADR 0038). Rails démarre sans connexion, mais rien ne peut l'afficher. La page le constate,
  masque le cadre et le dit avant le démarrage (#640, `public/coquille/presence-du-courtier.mjs`).
- **Ce qui marche** : une coupure pendant l'usage ne change rien
  (`tests/browser/coquille-cadre-injoignable.spec.mjs`).
- **Fondement** : ADR 0046 et ADR 0048 ; scénario `tests/e2e/hors-ligne.spec.mjs` joué en CI sur
  l'arbre publié (#323). Hors connexion, un retrait de version est **invisible** (ADR 0048), et il
  n'y a aucune durée maximale, sans échéance (#347).
- **Non prouvé** : le coût en octets et la taille du magasin hors connexion ne sont pas mesurés
  (`docs/quality-attributes.md`, § « Mesures de sortie du lot D1 »).
