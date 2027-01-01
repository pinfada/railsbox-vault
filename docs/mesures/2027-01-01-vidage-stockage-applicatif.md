# Mesure #603 — peut-on vider le stockage applicatif avant d'ouvrir une autre application ?

Date : 1er janvier 2027. Ticket : [#603](https://github.com/pinfada/railsbox-vault/issues/603). Banc
: [`tools/mesure-vidage-applicatif/`](../../tools/mesure-vidage-applicatif/README.md). Relevé :
[deux séries complètes et les répétitions](2027-01-01-vidage-stockage-applicatif.json), condensé des
sorties brutes (les lectures « absent » et le détail des dépôts sont omis).

Cette page est une mesure et une proposition. Aucun fichier du produit n'a été modifié.

## Réponse

**Oui, sur les trois moteurs, à deux conditions.**

1. **Employer les deux voies ensemble.** L'en-tête `Clear-Site-Data` et le vidage par script
   laissent chacun quelque chose. Une page de vidage qui emploie les deux, puis relit, n'a rien
   laissé à l'application B : 60 essais sur 60 sous Chromium, 60 sur 60 sous Firefox, 60 sur 60 sous
   WebKit.
2. **Sous Chromium, interdire les Workers partagés à l'application.** Un Worker partagé « à durée
   prolongée » survit à A pendant cinq minutes et réécrit après le vidage. La relecture peut alors
   dire « vide » à tort. Le banc ferme ce trou dans le Service Worker du cadre, sans toucher au bac
   à sable.

**Firefox** : si l'application écrit dans un autre onglet pendant l'en-tête, tout ce qui vient de
l'adresse applicative se fige jusqu'au redémarrage du navigateur. La coquille reste utilisable et
affiche son refus avec l'isolation des sites d'un Firefox de bureau ; **sans cette isolation, elle
se fige aussi et sa borne ne se déclenche pas**. L'ordre normal du produit n'y conduit pas.

« Oui » porte sur les moteurs de Playwright. **Son WebKit n'est pas Safari** : Safari n'est pas
mesuré.

## Comment c'est mesuré

Chromium 156.0.8078.4, Firefox 157.0, WebKit 27.2 (Playwright 1.64.1, Linux x64), profils
persistants neufs.

- **Réel** : l'arbre publié par `tools/publier.mjs` et ses `_headers`, le courtier, le Service
  Worker du cadre et sa politique, le bac à sable du cadre, et les deux vrais noms,
  `railsbox-vault-coquille.pages.dev` et `railsbox-vault-app.pages.dev`, en HTTPS. Un mandataire
  local répond à la place d'Internet. Les noms comptent : `pages.dev` est un suffixe public (spike
  #45), donc les deux adresses sont deux sites distincts.
- **Joué** : la coquille, la machine virtuelle et les deux applications.
- **Témoin** : dans chaque cas, B relit d'abord ce que A a déposé, sans vidage.

**Playwright coupe le cloisonnement du stockage par site** dans Chromium
(`--disable-features=…,ThirdPartyStoragePartitioning`) et dans Firefox (`cookieBehavior` à 4, CHIPS
coupé). Le banc le remet. Sans cela, un onglet direct lisait tout ce que A avait déposé sous
Chromium, ce qui est faux dans un Chrome livré
([cloisonnement actif depuis Chrome 115](https://developer.chrome.com/docs/privacy-security/storage-partitioning)).

## Ce que B relit sans vidage (constaté)

| Mécanisme                                              | Chromium        | Firefox | WebKit     |
| ------------------------------------------------------ | --------------- | ------- | ---------- |
| `localStorage`, `sessionStorage`                       | lu              | lu      | lu (1)     |
| IndexedDB : énumération, contenu                       | lu              | lu      | lu         |
| Cache Storage : énumération, contenu                   | lu              | lu      | lu         |
| OPFS : fichier, répertoire                             | lu              | lu      | lu         |
| Cookie ordinaire                                       | refusé au dépôt | lu      | refusé (2) |
| Cookie `SameSite=None`, cookie `Partitioned`           | lu              | lu      | refusé (2) |
| Cookie posé sur un chemin choisi par A                 | lu              | lu      | refusé (2) |
| Compartiments (`navigator.storageBuckets`)             | lu              | absent  | absent     |
| Ancien système de fichiers (`webkitRequestFileSystem`) | lu              | absent  | absent     |
| Service Worker inscrit par A sur une portée à elle     | lu              | lu      | lu         |
| Verrou, diffusion, Worker partagé d'une A **vivante**  | lu (3)          | lu (4)  | lu         |

1. Dans WebKit, `localStorage` manquait parfois dans le témoin, et toujours après un redémarrage.
2. Dans WebKit, A ne peut poser aucun cookie depuis le cadre, sauf si l'adresse applicative a déjà
   été ouverte directement dans un onglet. B les lit alors.
3. Sous Chromium, un second document a créé un Worker partagé neuf au lieu de rejoindre celui de A.
4. Sous Firefox, l'interrogation des verrous est refusée dans le cadre : le verrou n'est pas mesuré.

A ne peut pas inscrire un Service Worker **écrit par elle** : les trois moteurs demandent le script
à l'hébergeur, qui ne l'a pas. Elle peut seulement réinscrire un fichier publié sous une autre
portée.

Deux des 17 sondes de l'ADR 0018 n'ont pas d'objet ici : la portée réclamée et l'interception
étaient déjà refusées sans vidage.

## Ce que chaque voie laisse derrière elle (constaté)

| Situation                                          | En-tête seul                                  | Script seul                                               | Les deux, puis relecture                     |
| -------------------------------------------------- | --------------------------------------------- | --------------------------------------------------------- | -------------------------------------------- |
| A disparue, page de vidage dans son cadre          | C, F : rien. **W : tout reste**               | **C, F : le cookie de chemin**. W : rien                  | **rien, sur les trois**                      |
| Après redémarrage du navigateur                    | non mesuré seul                               | non mesuré seul                                           | rien, sur les trois                          |
| A retirée à l'instant, réécrivant en boucle        | C : un cache, parfois. F : rien. **W : tout** | **C : un cache**. F : une base bloquée, parfois. W : rien | F, W : rien. **C : un cache, 1 fois sur 24** |
| A vivante dans un second onglet, connexion ouverte | rien                                          | **C, F : base IndexedDB bloquée**. W : parfois            | rien                                         |
| A vivante et réécrivant                            | tout revient ; **F se fige**                  | tout revient                                              | tout revient ; **F se fige, parfois**        |
| La même, une fois son onglet fermé                 | **C : un cache, parfois**. F : figé. W : rien | C, F : le cookie de chemin, parfois un cache (C)          | F, W : rien. **C : un cache, parfois**       |

C : Chromium. F : Firefox. W : WebKit.

- **L'en-tête, sous WebKit, n'agit pas sur la navigation d'un cadre.** Il agit quand la réponse
  vient d'un `fetch`, sauf parfois sur `localStorage`. La cause n'est pas établie.
- **Un script ne peut pas énumérer un cookie posé sur un chemin qu'il ignore.** La relecture ne le
  voit pas non plus : elle a dit « vide » alors que B, sur ce chemin, lisait encore le cookie. C'est
  l'en-tête qui l'efface.
- **Une promesse tenue n'est pas une preuve, et la relecture a une limite.** Elle a signalé les
  bases bloquées et la plupart des caches revenus. Elle ne dit rien d'un contexte de A encore vivant
  qui écrira plus tard.

### Le trou : un Worker partagé qui survit à A, sous Chromium

Chromium accepte [`extendedLifetime`](https://developer.chrome.com/release-notes/148) depuis la
version 148 : le Worker partagé reste en vie après sa dernière page. Après le retrait de A, le banc
l'a vu réécrire dans le cache **pendant 300 s, puis plus rien** (un seul essai long). Un vidage
l'arrête parfois, pas toujours : dans deux séries sur quatre, il écrivait encore 30 s après.

**La relecture s'y est trompée deux fois** : elle a dit « vide », puis B a lu le cache de A. C'était
une fois avec l'en-tête seul, une fois avec le script seul. Avec « les deux », chaque reste vu a été
signalé, mais rien ne garantit que ce soit toujours le cas. Un tel Worker pourrait aussi lire ce que
B écrit ; cela est supposé, pas mesuré.

Le fermer : quand le Service Worker du cadre répond 403 à toute requête de destination
`sharedworker`, A ne démarre aucun Worker partagé, sur les trois moteurs, et plus rien ne revient
après le vidage (8 essais sur 8 par moteur). Mesuré avec une variante du banc ; le produit n'a pas
cette garde. Ni Firefox ni WebKit ne prolongent ces Workers.

### Firefox se fige si A réécrit dans un autre onglet pendant l'en-tête

Essai dédié : trois onglets (la coquille qui vide, A qui réécrit, un témoin sans lien), chacun
envoyant son pouls au serveur du banc cinq fois par seconde. Playwright ne sert ni à observer, ni à
donner les ordres, car il se tait lui aussi pendant le blocage. La page de vidage est chargée
**avant** que A s'ouvre ; c'est la seule façon de l'atteindre.

**Le réglage de Playwright change la réponse.** Il met `fission.webContentIsolationStrategy` à 0 :
la coquille et le cadre partagent alors un processus. Firefox de bureau est livré avec la valeur 1,
un processus par site
([source de Firefox](https://github.com/mozilla-firefox/firefox/blob/main/modules/libpref/init/StaticPrefList.yaml)).
Les deux sont mesurés.

| Question                                                    | Isolation d'un Firefox de bureau | Réglage de Playwright, sans isolation |
| ----------------------------------------------------------- | -------------------------------- | ------------------------------------- |
| Le vidage se fige                                           | 12 sur 12                        | 5 sur 6                               |
| Les cadres de l'adresse applicative se figent (vidage et A) | 12 sur 12                        | 5 sur 6                               |
| **La page de la coquille se fige**                          | **0 sur 12**                     | **5 sur 6**                           |
| L'onglet témoin se fige                                     | 0 sur 12                         | 0 sur 6                               |
| La borne de la coquille se déclenche (réglée à 5 s)         | 12 sur 12                        | **0 sur les 5 blocages**              |
| Le refus s'affiche et reçoit un clic                        | 12 sur 12                        | 0 sur les 5 blocages                  |
| Un nouvel essai aboutit une fois l'onglet de A fermé        | **0 sur 12**                     | 0 sur les 5 blocages                  |
| Le navigateur se ferme en 10 s                              | 0 sur 12                         | 5 sur les 5 blocages                  |

1. **Ce qui se fige** : tout ce qui vient de l'adresse applicative, dans tous les onglets, pas le
   navigateur entier. Sans isolation des sites, la page de la coquille se fige aussi.
2. **La borne** se déclenche à temps et la coquille reste utilisable, avec l'isolation d'un Firefox
   de bureau. Sans isolation, elle ne se déclenche pas : rien ne s'affiche. Firefox pour Android
   règle cette isolation autrement (même source) ; qu'il se comporte comme le second cas est
   supposé, pas mesuré.
3. **Après la fermeture de l'autre onglet**, le nouvel essai échoue dans la même page, dans la page
   rechargée, dans un onglet neuf, et encore 15 s plus tard : 12 fois sur 12. Il faut relancer le
   navigateur. Exception : quand A n'écrit que dans `localStorage`, les 3 blocages sur 12 essais se
   sont levés à la fermeture de l'onglet.
4. **Le stockage est bien partagé** : le cadre de vidage a vu les dépôts de l'autre onglet à chaque
   essai (18 sur 18). Il faut deux conditions ensemble : l'en-tête, et une application vivante qui
   écrit dans `localStorage`.

| Ce qui change                                                   | Blocages  |
| --------------------------------------------------------------- | --------- |
| A écrit partout                                                 | 12 sur 12 |
| A écrit partout **sauf** dans `localStorage`                    | 0 sur 12  |
| A n'écrit que dans `localStorage`                               | 3 sur 14  |
| A n'écrit que dans un autre mécanisme (cinq essayés, deux fois) | 0 sur 10  |
| A est ouverte mais n'écrit pas                                  | 0 sur 6   |
| A écrit partout, vidage par script sans en-tête                 | 0 sur 6   |

Pourquoi Firefox ne s'en relève pas : **cause non établie**. Supposé : `localStorage` est le seul de
ces stockages à bloquer la page pendant qu'il attend, et il attendrait ici un effacement qui attend
la page.

**Dans l'ordre normal, le blocage n'arrive pas.** Quand A est déjà ouverte dans un autre onglet, la
page de vidage n'est pas atteinte (`CADRE_CHEMIN_RESERVE`), donc l'en-tête n'est jamais demandé : 6
essais sur 6 sans blocage, borne déclenchée, et nouvel essai réussi après la fermeture de l'onglet.
Le risque est une course : A s'ouvre dans un autre onglet après le chargement de la page de vidage.
Le produit refuse déjà un volume tenu par un autre onglet (`VAULT_STORAGE_BUSY`, lu dans le code) :
vider **en tenant le volume** devrait fermer cette course. À éprouver à l'étape 2.

### Un défaut du banc, trouvé et corrigé

Sous Firefox, environ 3 % des ouvertures de B restaient sans réponse. Ce n'était ni le vidage ni
Firefox : la page se chargeait, mais Playwright perdait la main sur un cadre imbriqué qui vient de
naviguer (le dépôt connaît un défaut voisin, #178). La page dit maintenant elle-même ce qu'elle lit,
par le relais du produit : 240 ouvertures, aucun échec. Les séries publiées sont postérieures à
cette correction ; l'essai long du Worker, sous Chromium, la précède.

## L'ordre du produit compte (constaté)

Le produit crée le cadre et donne son port au courtier **avant** le déverrouillage, donc avant de
savoir quelle application contient le coffre (`public/coquille/cycle-de-la-page.mjs`).

- **Une page de vidage n'est pas atteinte tant qu'un courtier tient un port**, dans cet onglet ou un
  autre : le Service Worker refuse ce chemin (`CADRE_CHEMIN_RESERVE`). Aucune réponse, sur les trois
  moteurs. C'est un bon échec : la coquille n'ouvre pas.
- **Vider par l'en-tête depuis le courtier en place le casse** : son Service Worker est désinscrit
  et B n'est plus servie, sur les trois moteurs, jusqu'au rechargement.
- **Vider avant de créer le courtier marche** : B est servie ensuite, sur les trois moteurs.

## Ce qu'un onglet ouvert directement sur l'adresse applicative atteint (constaté)

- **Chromium** : un seul élément, le cookie `SameSite=None` non partitionné. Il passe dans les deux
  sens, et la page de vidage l'efface.
- **Firefox** : rien, dans aucun sens.
- **WebKit** : rien de ce que A dépose. Dans l'autre sens, B lit les cookies et le plus souvent le
  `localStorage` posés dans l'onglet ; la page de vidage les efface.

Mesuré huit fois de plus par moteur : après le vidage, B n'a rien lu de A, 24 fois sur 24.

Le reste du stockage de l'onglet direct n'est ni lu par B, ni effacé par le vidage. Ce n'est pas une
fuite entre applications : aucune ne s'exécute dans cet onglet, qui ne sert que des fichiers
publiés.

## Ce que chaque voie demande à la publication

L'adresse applicative est un site de fichiers Cloudflare Pages. Aucune des deux voies ne demande de
fonction serveur.

- **En-tête** : un fichier neuf, et un bloc de plus dans `_headers` qui porte `Clear-Site-Data` sur
  ce seul chemin. Pages accepte un en-tête par chemin
  ([documentation](https://developers.cloudflare.com/pages/configuration/headers/)). Le dépôt, lui,
  refuse aujourd'hui toute dimension non uniforme autre que `Cache-Control`, et demande un ADR pour
  tout en-tête ajouté (`tools/publier-en-tetes.mjs`).
- **Script** : une page et un module de plus dans l'arbre applicatif, sous `/cadre/`, déjà publié.
- **Les deux** : republier les deux arbres, puisque la coquille doit ouvrir la page et attendre sa
  réponse.

Non vérifié : que Cloudflare transmette bien `Clear-Site-Data` tel quel. À contrôler sur une
publication de préversion.

## Sources

- [`Clear-Site-Data`](https://www.w3.org/TR/clear-site-data/) (W3C) : la réponse à un `fetch` est
  admise, et la spécification veut qu'un document actif ne puisse pas contourner le vidage. Les
  moteurs mesurés n'atteignent pas ce but.
- [Chrome](https://developer.chrome.com/docs/privacy-security/storage-partitioning) : l'en-tête
  n'efface que sa partition.
- [Firefox, bug 1685355](https://bugzilla.mozilla.org/show_bug.cgi?id=1685355), corrigé : l'en-tête
  atteint le stockage partitionné.
- [WebKit, bug 251094](https://bugs.webkit.org/show_bug.cgi?id=251094), corrigé : l'en-tête respecte
  la partition.

## Ce qui n'est pas mesuré

- **Safari**, et tout navigateur mobile, dont Firefox pour Android.
- La coquille réelle avec un coffre et une machine virtuelle : la fausse coquille tient leur place.
- Le cache HTTP, les abonnements aux notifications, la synchronisation en arrière-plan.
- Ce que « Effacer les données du site » retire dans les réglages du navigateur : Playwright ne
  pilote pas ce geste.

## Proposition de conception (étape 2, en attente de feu vert)

**Quand vider.** À la création et à la restauration d'un coffre, toujours. À l'ouverture, seulement
si l'application n'est pas celle du dernier passage. L'ordre : déverrouiller, connaître
l'application, vider, relire, puis seulement créer le cadre et démarrer. La création du cadre recule
donc du chargement de la page au démarrage de l'application. Le port reste accordé une seule fois.

**Ce qui identifie « une autre application ».** Le numéro du dépôt GitHub et le fichier de
fabrication, lus dans l'épinglage scellé du coffre ; `app.id` pour un coffre sans épinglage.
`app.id` seul ne suffit pas : chaque auteur choisit le sien. L'identifiant du coffre ne convient pas
non plus : il est constant. La coquille garde cette identité **de son côté**, hors de portée de
l'application, et l'écrit après une relecture vide. Absente ou illisible, elle vaut « autre
application » : on vide.

**Si le vidage échoue.** Pas de réponse à temps, ou relecture non vide : l'application n'est pas
ouverte, rien n'est démarré, le coffre reste intact. L'écran le dit et demande de fermer les autres
onglets du coffre, puis de réessayer. Si le second essai échoue aussi, il demande de relancer le
navigateur : sous Firefox, un blocage ne se lève pas autrement. Le vidage se fait volume tenu, pour
qu'aucun autre onglet n'ouvre l'application pendant ce temps.

**Le Worker partagé : question posée au propriétaire.** Le Service Worker du cadre refuse la
destination `sharedworker`. Sans cette garde, la décision du propriétaire n'est pas tenue sous
Chromium. Coût : une application qui emploie un Worker partagé perd cette fonction dans le coffre.
Je la recommande.

**Fichiers à modifier**, et la PR qui tient déjà chacun :

| Fichier                                                                     | Tenu par   |
| --------------------------------------------------------------------------- | ---------- |
| `public/coquille/frontiere-applicative.mjs`                                 | #569       |
| `src/coquille/refus-de-coquille.mjs`, `src/coquille/textes-du-parcours.mjs` | #583, #585 |
| `SECURITY.md`, ADR 0028 (ordre de création du cadre)                        | #594       |
| `docs/format-de-volume-v3.md` (registre des refus)                          | #583, #585 |
| `public/coquille/cycle-de-la-page.mjs`, `src/coquille/gestes-du-cycle.mjs`  | libre      |
| `public/service-worker-du-cadre.mjs`, `src/coquille/routage-du-cadre.mjs`   | libre      |
| `public/cadre/` : page et module de vidage, neufs                           | libre      |
| `tools/publier-en-tetes.mjs`, `tools/serve-headers.mjs`                     | libre      |
| ADR neuf (en-tête par chemin, règle du vidage), note à l'ADR 0018           | libre      |

Les épreuves qui exigent le cadre avant le déverrouillage changent aussi (`coquille-cycle-de-vie`,
`reprise-coquille-boot-froid`).
