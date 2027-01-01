# Ce que la coquille installée peut vérifier de sa propre mise à jour (#571)

**Refuser une mise à jour non signée de la coquille n'est pas faisable quand la coquille vient d'un
site web ordinaire : c'est le navigateur qui installe la nouvelle version, et il ne demande l'avis
ni de l'ancienne, ni de la page, ni du coffre.** Or c'est ce que demande la voie 1, décidée le
01/01/2027 sur #347. La décision est donc à reprendre : les choix possibles sont dans la
[page pour le propriétaire](#page-pour-le-propriétaire-sans-jargon), à la fin.

Ce document est une exploration, préalable à l'ADR de la voie 1. Le produit n'a pas changé. Le banc
d'essai est jetable et vit sous
[`tools/spike-coquille-authentifiee/`](../../tools/spike-coquille-authentifiee/) ; son README donne
la commande de rejeu et la carte des épreuves.

## Deux choses à ne pas confondre

- **La voie 1** (#347) : les mises à jour **de la coquille** sont signées et vérifiées ; une version
  non signée est refusée. La coquille, c'est la page, le Service Worker et le Worker de confiance :
  le code qui reçoit la phrase. **Rien ne la signe aujourd'hui.**
- **L'ADR 0059** : la **distribution** est signée, c'est-à-dire le descripteur et les images de
  l'application. Un coffre à éditeur épinglé refuse une distribution non signée. C'est utile, mais
  **ce n'est pas la voie 1**. L'ADR 0059 le dit lui-même : « Le scénario de #347 reste entier. »

## Comment lire ce document

Chaque question a trois rubriques :

- **Prouvé** : une épreuve a été jouée dans un vrai moteur de navigateur, avec un témoin. Son nom
  (`A3`, `G1`…) renvoie au banc.
- **Déduit** : tiré d'une norme, d'une documentation ou d'un code lu, avec la référence. Pas joué.
- **Non établi** : ni l'un, ni l'autre.

**Moteurs.** Chromium 156, Firefox 157 et WebKit 27.2, fournis par Playwright 1.64.1. Ce ne sont pas
les navigateurs du commerce, et WebKit n'est pas Safari. Sauf mention contraire, une épreuve passe
sur les trois.

**Relevés bruts**, dans ce dossier : [Chromium](2027-01-01-coquille-authentifiee-chromium.json),
[Firefox et WebKit](2027-01-01-coquille-authentifiee-firefox-webkit.json),
[épreuves longues](2027-01-01-coquille-authentifiee-longues-chromium.json) (`G8` et `H3`).

**La cible est une maquette**, pas la coquille publiée. Elle reprend les règles du Service Worker du
produit : octets re-hachés à chaque service, garde fermée, ni `skipWaiting` ni `clients.claim`. Une
paire de clés jetable tient la place de la signature sans clé de l'ADR 0059. Les conclusions portent
sur ce que le navigateur permet ; le produit lui-même n'a pas été attaqué ici.

## L'attaquant

L'hébergeur est compromis **après** la création du coffre : son compte, sa CI de publication ou
lui-même. Il sert ce qu'il veut (script, page, en-têtes) et peut répondre autrement selon la
personne. Il ne connaît pas la phrase.

---

## Question 1 — la coquille installée peut-elle empêcher son propre remplacement ?

**Non.**

### Prouvé

- **Le navigateur relit le script chez l'hébergeur sans passer par le Service Worker actif.** Une
  simple navigation suffit (`A5`). La requête porte `Service-Worker: script` : l'hébergeur la
  reconnaît et peut y répondre autrement qu'aux autres (`A5`, `G2`).
- **Un script piégé patient** s'installe comme une version signée et s'applique dès que les onglets
  sont fermés (`A3`, `P2`) ou le navigateur relancé (`A7`). La page piégée reçoit alors la phrase.
- **Un script piégé impatient** remplace la page **déjà ouverte**, sans aucun geste, en une seconde
  environ. La phrase tapée part, puis le coffre s'ouvre normalement : rien ne se voit (`A4`, `A5`).
- **Le script s'exécute dès son installation, même s'il échoue exprès** et n'est jamais activé
  (`A6`). Il lit le coffre **chiffré** et l'envoie. L'ancienne coquille reste active et ne voit
  rien.
  - **Coffre verrouillé** : le script peut aussi effacer les fichiers du coffre.
  - **Coffre ouvert** : le fichier est tenu par une poignée exclusive, et l'effacement est refusé.
    La lecture reste possible : les octets chiffrés partent quand même (`A9`, Chromium et Firefox).
- **Un rechargement forcé** affiche la page de l'hébergeur, sans passer par la coquille (`A2`,
  Chromium seul).
- **`Clear-Site-Data: "storage"`** sur une donnée relayée (à l'image de `/artifacts/`) **efface le
  coffre sur les trois moteurs** (`A8`). La coquille installée disparaît aussi sous Chromium et
  Firefox ; elle reste sous WebKit. Posé sur la réponse du script, l'en-tête efface le coffre sous
  Chromium et WebKit, pas sous Firefox.

### Prouvé : les gardes essayées, et pourquoi elles ne tiennent pas

- **Vérifier dans le Worker actif et prévenir la page** (`G1`). Il voit qu'une version n'est pas
  signée, mais elle s'installe quand même. Cela signale un accident de publication, pas un
  attaquant.
- **Retenir le remplaçant** par un événement toujours en cours (`G4`). Chromium l'active de force
  après cinq minutes (`G8`). C'est un sursis.
- **Se désinscrire au premier signe** (`G5`). La page ouverte reste honnête, mais l'onglet suivant
  vient directement de l'hébergeur.
- **Retenir la sortie de la page** avec `beforeunload` (`G6`, Chromium seul). Si la personne n'a
  encore touché à rien, aucune question n'apparaît et la page est remplacée. Après un geste, le
  navigateur pose une question, et « rester » garde la page.
- **Occuper le Worker actif sans cesse** (`G7`). Le navigateur relit le script quand même.
- **Un cache long** : `updateViaCache: "all"`, un an de `max-age` et jamais d'`update()` (`H2`,
  `H3`, Chromium seul). Une visite dans les 24 heures ne voit pas la version piégée. Mais :
  - l'hébergeur vide le cache quand il veut, avec `Clear-Site-Data: "cache"` sur une donnée relayée,
    et la visite suivante installe le piège (`H2`) ;
  - passé 24 heures, la visite suivante relit le script malgré le `max-age` (`H3`) ;
  - le rechargement forcé (`A2`) ne dépend pas de ce cache ;
  - les corrections de sécurité honnêtes sont retardées d'autant.
- **Un nom de script qui porte son empreinte**, `/sw-<empreinte>.mjs` (`H4`). Le navigateur relit
  cette adresse et installe les octets qu'il y trouve, sans les comparer au nom. `A2` et `A8`
  restent ouverts aussi.

### Déduit

- **La norme ne prévoit aucun refus.** `updatefound` informe, il n'autorise pas. La demande est
  ouverte depuis 2016 ([w3c/ServiceWorker#822](https://github.com/w3c/ServiceWorker/issues/822)). Un
  éditeur de la norme pose une condition : un tel refus ne doit pas permettre à un script
  malveillant d'empêcher sa propre mise à jour
  ([#761](https://github.com/w3c/ServiceWorker/issues/761)).
- **Les 24 heures ne sont pas une minuterie.** Dans
  [la norme](https://w3c.github.io/ServiceWorker/#service-worker-registration-stale), une
  inscription est « périmée » quand sa dernière vérification date de plus de 86 400 secondes. Passé
  ce délai, la vérification contourne le cache HTTP, même sous `updateViaCache: "all"`. Mais il faut
  un déclencheur : une navigation, un `update()`, un événement (`push`, `sync`) ou, si l'inscription
  est périmée, une simple sous-ressource. Rien de ce que j'ai lu n'impose de relire le script d'un
  site que personne n'ouvre et qu'aucun événement ne réveille. La norme laisse toutefois le
  navigateur vérifier aussi souvent qu'il le veut.
- **Ce que Chrome 68 a changé** : par défaut, la vérification du script principal **ignore** le
  cache HTTP. La limite de 24 heures existait déjà avant
  ([Chrome, « Fresher service workers »](https://developer.chrome.com/blog/fresher-sw),
  [annonce d'origine](https://groups.google.com/a/chromium.org/g/blink-dev/c/RwjXGTAbuuA)). Le
  produit pose `updateViaCache: "none"` : chaque vérification va au réseau (`H1`).
- **Les cinq minutes** de `G8` sont le plafond `kMaxLameDuckTime` de Chromium
  ([code lu, version 132](https://chromium.googlesource.com/chromium/src/+/refs/tags/132.0.6823.1/content/browser/service_worker/service_worker_registration.cc)).

### Non établi

- La durée maximale du sursis sous Firefox et WebKit, où seul un sursis de 8 secondes a été mesuré.
- L'effet réel des 24 heures sous Firefox et WebKit.
- Une page rendue depuis le cache de navigation (bfcache), la navigation privée, Safari réel.

---

## Question 2 — où placer la vérification pour qu'une coquille piégée ne la saute pas

**Nulle part dans ce que l'hébergeur sert.** Une coquille piégée ne contient pas la vérification, ou
la contient et ment.

### Prouvé

- **Dans le Worker actif** : l'hébergeur montre une version signée à la vérification et fait
  installer le piège au navigateur (`G2`). Les octets vérifiés ne sont pas ceux qui s'installent.
- **Dans la page** : la page gardée ferme bien sa saisie. Sous Chromium et Firefox, c'est le
  changement de contrôleur qui la ferme, avant même le verdict du Worker actif. Puis la page est
  remplacée par une page sans garde, qui reçoit la phrase (`G3`).
- **Dans le Worker de confiance** : il garde son code et sa clé en mémoire. Mais un module importé
  **après** la prise de contrôle vient du piège, et le contenu en clair part (`C1`, `P3`). Un module
  importé avant reste honnête (`C2`).

### Déduit

- Le produit importe lui aussi des modules après le déverrouillage :
  `src/coquille/boot-du-paquet.mjs`, `src/vm/acquisition-des-artefacts.mjs` (`libv86`) et
  `src/coquille/verificateur-sigstore.mjs`. `C1` s'y applique donc. Les importer plus tôt ne
  fermerait rien tant que `A4` reste ouvert : c'est le même scénario que #347, pas un défaut séparé.
- Une vérification ne tient que **hors de l'hébergeur** : dans le navigateur ou un magasin (question
  5), ou chez un tiers (question 4).

### Non établi

- Le même essai contre la coquille publiée du produit, et sur Safari réel.

---

## Question 3 — que peut vérifier le coffre lui-même ?

**Lier l'ouverture du coffre à l'identité de la coquille arrête une erreur, pas un attaquant.**

### Prouvé (`C3`)

- Une autre coquille, qui annonce son vrai nom, n'ouvre pas le coffre, même avec la bonne phrase.
- Une coquille piégée qui **annonce le nom attendu** ouvre le coffre et reçoit la phrase. La liaison
  vérifie ce que la coquille dit, pas ce qu'elle est.

### Ce que cela vaut, dit franchement

Une coquille piégée qui reçoit la phrase a tout ce qu'il faut : elle recopie le nom attendu, calcule
la clé et lit le coffre. Lier l'ouverture à l'identité de la **coquille** protège donc d'une
confusion entre deux coquilles honnêtes, et de rien d'autre. La présenter à la personne comme une
protection serait trompeur.

Ce n'est pas la même chose que l'**éditeur de l'application**, épinglé par l'ADR 0059. Cet épinglage
garde sa valeur tant que la coquille est honnête : il arrête une application publiée par quelqu'un
d'autre.

### Déduit

- L'éditeur épinglé est scellé sous la clé du coffre (ADR 0059 § 2) : l'hébergeur ne peut pas le
  réécrire sans la phrase. Une coquille piégée qui a reçu la phrase le peut.

### Non établi

- La même liaison dans le vrai format du coffre. La maquette range un coffre-jouet dans IndexedDB.

---

## Question 4 — la première visite et un journal public des empreintes

**Un journal public montre après coup une coquille piégée servie à tout le monde. Il n'empêche rien,
ne voit pas une attaque contre une seule personne, et ne couvre pas la première visite.**

### Prouvé (`J1`)

- Un témoin extérieur, qui compare la coquille servie au journal, voit un piège servi à tous.
- Il ne voit rien quand l'hébergeur sert le piège à une seule personne et la version honnête à tous
  les autres, témoin compris.

### Déduit

- **Qui détecte** : un tiers qui surveille le site. Ni la personne visée, ni sa coquille.
- C'est la partie « journal » de
  [Code Verify](https://blog.cloudflare.com/cloudflare-verifies-code-whatsapp-web-serves-users/)
  (Meta et Cloudflare) et de
  [WAICT](https://hacks.mozilla.org/2026/05/trustworthy-javascript-for-the-open-web/) (Mozilla et
  d'autres). Dans les deux, c'est l'extension ou le navigateur de la personne qui compare, ce qui
  couvre aussi l'attaque ciblée. Un journal seul n'a pas cette force.

### Non établi

- L'effet réel : il dépend de qui surveille, et à quelle fréquence. Personne n'est désigné
  aujourd'hui.

---

## Question 5 — la coquille hors de l'hébergeur

**Tout ce qui suit est lu, rien n'est éprouvé.**

### Une extension signée qui **embarque** la coquille

C'est différent d'une extension qui vérifie un site. Ici, la page, le Worker de confiance et le
reste du code **sont dans l'extension**. Le site ne fournit plus le code qui reçoit la phrase.

**Ce que cela enlèverait à l'attaquant.** Le site ne peut plus remplacer la page ni son code, ni
lire ou effacer le stockage de l'extension : les attaques `A2` à `A9` et `J1` n'ont plus de prise
**par le site**. La première visite ne dépend plus du site, mais du magasin.

**Ce que cela n'enlèverait pas.**

- **La confiance se déplace, elle ne disparaît pas.** Le magasin met l'extension à jour tout seul.
  Qui peut publier sous notre nom peut pousser une version piégée.
- Chrome permet de n'accepter que des envois signés par notre clé, ce qui protège d'un compte de
  développeur volé ([« Verified uploads »](https://developer.chrome.com/blog/verified-uploads-cws)).
  Le prix est **une clé privée à garder**, ce que la décision du 01/01 voulait éviter. Je n'ai pas
  cherché d'équivalent chez Mozilla et Apple.
- **Le cadre de l'application** vient aujourd'hui d'une seconde adresse web (ADR 0002 et 0052). S'il
  y reste, un site compromis ne reçoit plus la phrase, mais peut encore viser ce que l'application
  **affiche**. Le mettre dans l'extension n'est pas simple : une page isolée d'extension a une
  [origine opaque](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/manifest.json/sandbox),
  sans stockage ni Service Worker, ce que l'ADR 0002 a écarté.

**Les obstacles à éprouver d'abord.**

1. **Les règles des magasins, le plus risqué.** Le Chrome Web Store cite parmi les infractions
   courantes le fait de « construire un interpréteur pour exécuter des commandes complexes venues
   d'une source distante, même récupérées comme des données »
   ([règles Manifest V3](https://developer.chrome.com/docs/webstore/program-policies/mv3-requirements)).
   Un émulateur qui démarre une image téléchargée peut y tomber. Les contextes isolés ont une
   exemption sous conditions ; rien ne dit qu'elle couvre notre cas. Mozilla exige aussi une
   extension
   [autonome, sans code distant](https://extensionworkshop.com/documentation/publish/add-on-policies/).
   Il faut poser la question aux magasins avant d'écrire du code.
2. **Les passkeys.** Le coffre utilise l'extension PRF de WebAuthn avec le nom du site comme `rpId`
   (`src/coquille/derivation-dans-la-page.mjs`).
   - Chrome 122 et Firefox 150 permettent à une extension de réclamer le nom d'un site
     ([MDN](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/Use_the_web_authn_api)).
     Mais le site compromis pourrait alors solliciter la même passkey.
   - Chrome permet aussi à l'extension d'utiliser
     [son propre identifiant](https://chromium.googlesource.com/chromium/src/+/refs/heads/main/content/browser/webauth/origins.md).
     Pour Firefox, la
     [demande est encore ouverte](https://bugzilla.mozilla.org/show_bug.cgi?id=1693562).
   - WebKit refuse les passkeys aux pages d'extension, selon
     [un correctif de DuckDuckGo de décembre 2026](https://github.com/duckduckgo/apple-browsers/pull/8951).
   - PRF depuis une extension n'a pas été essayé ici. Une passkey est liée à son `rpId` : les
     passkeys existantes ne suivraient pas un changement.
3. **L'isolation** (`SharedArrayBuffer`) :
   [possible sous Chrome](https://developer.chrome.com/docs/extensions/develop/concepts/cross-origin-isolation),
   seulement [proposée pour Firefox et Safari](https://github.com/w3c/webextensions/issues/1039).
   L'ADR 0002 note que l'émulateur marche sans.
4. **Les mobiles.** Chrome pour Android
   [n'accepte pas d'extension](https://extensionwise.com/guides/chrome-extensions-on-android/)
   (décembre 2026) ; Firefox pour Android et Safari sur iOS en acceptent. Aucun essai.
5. **Plusieurs magasins.** Mozilla
   [signe toute extension](https://extensionworkshop.com/documentation/publish/signing-and-distribution-overview/)
   avant installation dans Firefox. Safari demande un
   [empaquetage propre à Apple](https://developer.apple.com/documentation/safariservices/safari-web-extensions).
   Ce sont autant de comptes, de revues et de délais.
6. **Les coffres existants.** Le stockage est lié à l'adresse : il faudrait passer par une
   sauvegarde, puis une restauration.
7. **L'usage.** Il faut installer l'extension avant d'ouvrir une application. Le simple lien «
   Ouvrir dans un coffre » ne suffit plus.

### Les autres pistes

- **Une extension qui vérifie le site** (Code Verify). Elle compare la page servie à une empreinte
  publiée ailleurs. Elle alerte plus qu'elle n'empêche : dans Chrome, bloquer une requête au cas par
  cas est
  [réservé aux extensions installées par une entreprise](https://developer.chrome.com/docs/extensions/reference/api/webRequest).
- **Une application web isolée (IWA)**. Son identité est une clé, pas une adresse : c'est le modèle
  visé. Mais en janvier 2027 elle ne tourne que sur **ChromeOS**, sous gestion d'entreprise ou
  autorisation de l'administrateur
  ([présentation](https://developer.chrome.com/docs/iwa/introduction),
  [liste autorisée](https://developer.chrome.com/docs/iwa/allowlist),
  [synthèse de septembre 2026](https://progressivewebapps.com/platforms/isolated-web-apps/)).
  Chromium y réserve en outre WebAuthn au
  [bureau à distance](https://chromium.googlesource.com/chromium/src/+/refs/heads/main/content/browser/webauth/origins.md)
  : nos passkeys n'y marcheraient pas.
- **WAICT**. Le navigateur compare lui-même la page à un journal public, sans rien installer. C'est
  la meilleure piste pour garder un simple lien, mais ce n'est qu'un prototype dans Firefox Nightly.
- **Une application de bureau ou de téléphone** qui contient la coquille. Elle échappe aux règles
  des extensions, pas au besoin de signer et de distribuer. Je ne l'ai pas étudiée.

### Deux mécanismes différents, souvent confondus

Aucun des deux n'aide contre un hébergeur compromis : il sert la page **et** la règle qu'elle
impose.

- **`Integrity-Policy`** est un en-tête. Il bloque les scripts chargés **sans empreinte**. Chrome
  138, Firefox 145 (complet en 149), Safari 26 avec une réserve sur les modules
  ([MDN](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Integrity-Policy),
  [données de compatibilité](https://github.com/mdn/browser-compat-data/blob/main/http/headers/Integrity-Policy.json)).
- **L'intégrité par signature** est une valeur de l'attribut `integrity`. Elle exige qu'un script
  soit signé par une **clé** donnée. Chrome et Edge 141 seulement ; ni Firefox, ni Safari
  ([web-features](https://web-platform-dx.github.io/web-features-explorer/features/signature-based-resource-integrity/)).

---

## Note sur #558 (WebKit)

Le banc lit l'inscription par `navigator.serviceWorker.ready`, à cause de #558. Dans le cas simple
d'un seul onglet, `getRegistration` répond juste aussi, sur les trois moteurs (`P1`) : **#558 n'a
pas été reproduit ici**. Par prudence, une garde de la page ne devrait pas conclure « aucune
coquille installée » sur la seule foi de `getRegistration`.

---

## Bilan

Une personne a déjà un coffre. L'hébergeur est compromis.

| Ce que l'attaquant fait                      | Sur un site ordinaire                                    | Avec l'ADR 0059                                                | Coquille embarquée dans une extension (déduit)                 |
| -------------------------------------------- | -------------------------------------------------------- | -------------------------------------------------------------- | -------------------------------------------------------------- |
| Publier une coquille piégée                  | installée, reçoit la phrase (`A3`, `A7`)                 | inchangé                                                       | impossible par le site ; possible par le compte de publication |
| Remplacer la page ouverte                    | fait, sans geste (`A4`, `A5`)                            | inchangé                                                       | impossible par le site                                         |
| Voler le coffre chiffré                      | fait, sans trace (`A6`, `A9`) ; illisible sans la phrase | inchangé                                                       | impossible par le site                                         |
| Effacer le coffre                            | fait (`A8` ; `A6` si le coffre est verrouillé)           | inchangé                                                       | impossible par le site                                         |
| Lire ce que l'application affiche            | possible dès que la page est piégée                      | inchangé                                                       | possible si le cadre reste servi par le site                   |
| Servir une fausse **application** non signée | acceptée                                                 | **refusée** par une coquille honnête, si l'éditeur est épinglé | comme l'ADR 0059, avec une coquille que le site ne change plus |
| Resservir une ancienne application signée    | acceptée                                                 | **refusée** sous le plancher de version                        | comme l'ADR 0059                                               |

L'ADR 0059 oblige l'attaquant à modifier la coquille au lieu de simples données. C'est un acte plus
visible. Ce n'est pas un empêchement.

---

## Page pour le propriétaire (sans jargon)

**La conclusion.** Vous aviez décidé : les mises à jour de la coquille sont signées, et une version
non signée est refusée. **Sur un site web ordinaire, ce n'est pas possible.** La coquille est la
page qui reçoit la phrase secrète. C'est le navigateur qui la remplace, sans demander l'avis de
l'ancienne. Un site piraté peut donc présenter une fausse page, prendre la phrase et lire le coffre.
Nous l'avons fait sur une maquette, dans trois moteurs de navigateur, sans que rien ne se voie.

**Ce qui est déjà protégé.** Quand le coffre connaît l'éditeur de l'application, il refuse une
application que cet éditeur n'a pas signée. Cela arrête un site qui ne modifierait que
l'application. Cela n'arrête pas un site qui modifie la page du coffre.

**Ce que personne ne peut promettre aujourd'hui.** Que la page du coffre est la bonne, à la première
visite comme aux suivantes.

### Vos choix

**(a) Finir le MVP avec ce qui existe.** L'application est signée quand son éditeur est connu ; la
page du coffre ne l'est pas. Données non sensibles seulement, et le risque est écrit à l'écran.

- Coût : presque rien, le texte de l'écran de création.
- Limite : le risque de #347 reste entier.

**(b) Y ajouter un journal public des empreintes de la page du coffre.** Chacun peut comparer ce que
le site sert à ce que nous avons publié.

- Coût : faible à construire, mais il faut quelqu'un qui surveille vraiment.
- Limite : on découvre après coup, et seulement si le piège est servi à tous. Une attaque contre une
  seule personne passe.

**(c) Avancer la coquille installée avant la fin du MVP.** Une extension signée, ou une application
installée, contient la page du coffre. Le site ne peut plus la changer.

- Coût : élevé. Plusieurs magasins, une clé ou un compte de publication à protéger, une installation
  avant la première ouverture, rien sur Chrome pour Android.
- Limite : il faut faire confiance au magasin et à notre compte. Les règles des magasins pourraient
  refuser notre émulateur. Rien n'a encore été essayé.

**(d) Viser cette coquille installée après le MVP.** Le même travail, plus tard.

- Coût : aucun aujourd'hui. Les coffres créés d'ici là devront passer par une sauvegarde et une
  restauration.
- Limite : jusque-là, on reste dans (a), donc aux données non sensibles.

**Ma recommandation : (a) maintenant, puis (d), en commençant par demander aux magasins s'ils
acceptent notre émulateur.** Seule la coquille installée empêcherait l'attaque, mais rien n'y est
éprouvé ; (b) n'empêche rien et peut s'ajouter plus tard.

### Ce que vous avez à décider

1. **Lequel de ces choix ?** Ma recommandation est juste au-dessus. L'ADR attend votre réponse.
2. **Retirer « version non signée refusée » pour la page du coffre ?** Oui, tant qu'elle vient d'un
   site. Gardez ce refus pour l'application, où il fonctionne.
3. **Lier l'ouverture du coffre au nom de la coquille ?** Non. Une fausse page recopie ce nom. Cela
   donnerait une impression de sécurité sans la sécurité.
4. **Le texte ci-dessous convient-il à l'écran de création ?** Je recommande de le garder entier.
   Chaque phrase y dit un fait établi ou une consigne.

### Le texte à montrer à la création du coffre

La phrase essentielle :

> **La page de ce coffre vient du site {adresse}, aujourd'hui et à chaque ouverture : si ce site est
> piraté, une fausse page peut prendre votre phrase secrète et lire tout le coffre, sans que vous le
> remarquiez.**

Juste en dessous :

> Nous ne pouvons pas encore l'empêcher. Mettez-y donc seulement ce que vous accepteriez de voir lu
> par quelqu'un d'autre.
>
> **Convient :** un inventaire, une collection, des recettes, une liste de lectures, des notes sans
> secret.
>
> **Ne convient pas encore :** mots de passe, papiers d'identité, données bancaires ou médicales,
> informations privées sur d'autres personnes.

Puis une ligne sur l'application, selon le cas :

> _Éditeur connu :_ L'application vient de {éditeur}. Ce coffre vérifie que ses mises à jour sont
> signées par cet éditeur. Il ne vérifie ni ce que fait l'application, ni la page du coffre.
>
> _Éditeur non vérifié :_ L'éditeur de cette application n'est pas vérifié. Ce coffre fait confiance
> au site {adresse} pour l'application aussi.

Pourquoi ce texte :

- **Deux acteurs, deux phrases** : le site fournit la page du coffre, l'éditeur fournit
  l'application.
- Il ne dit pas « vérifiez l'adresse » : un site piraté garde la même adresse.
- Il ne dit pas que personne ne peut glisser une fausse application : un éditeur piraté le peut.
- La généalogie n'est pas citée : elle contient souvent des données sur des personnes vivantes.

---

## Ce que l'ADR devra contenir, une fois le choix fait

Aucun numéro n'est réservé, aucun titre n'est proposé, et rien ne s'écrit avant la réponse du
propriétaire.

- **Quel que soit le choix** : la conclusion de la première phrase de ce document ; la différence
  entre la coquille et la distribution ; les gardes écartées, avec leur épreuve (`G1` à `G8`, `H2` à
  `H4`, `C1`, `C3`) ; le texte de l'écran de création ; le gate « données sensibles » qui reste
  fermé.
- **Si (a)** : la partie « refusée » de la décision du 01/01 est retirée pour la coquille, et le
  risque est accepté par écrit.
- **Si (b)** : qui publie le journal, qui le surveille, et ce qui se passe quand une empreinte ne
  correspond pas.
- **Si (c) ou (d)** : d'abord un essai court, dans cet ordre : réponse des magasins, cadre de
  l'application, passkeys, mobiles, passage des coffres existants.

## Ce qui n'est pas établi

- Le produit publié n'a pas été attaqué : la cible est une maquette.
- Safari réel, la navigation privée, le bfcache, les fichiers du coffre (OPFS) sous WebKit.
- La durée maximale du sursis et les 24 heures sous Firefox et WebKit.
- Tout ce qui concerne l'extension : magasins, passkeys, isolation, mobiles, cadre de l'application.
- L'efficacité d'un journal public contre une attaque ciblée.

## Ce que la relecture a changé

La première version de ce document a été refusée. Ont été corrigés :

- **la conclusion**, cachée sous un changement de sens de « voie 1 » ; la recommandation d'écrire
  l'ADR « telle quelle » est retirée ;
- **le texte de création**, qui promettait trop et confondait le site et l'éditeur ;
- **les 24 heures**, décrites à tort comme une minuterie ; `H3` les éprouve désormais ;
- **`Integrity-Policy`**, confondue avec l'intégrité par signature.

Trois erreurs trouvées en reprenant le banc, que la relecture n'avait pas signalées :

- `A4` était annoncée sur trois moteurs et n'avait été jouée que sous Chromium. Elle l'est
  maintenant sur les trois.
- L'échec de `C3` sous WebKit était attribué à #558. C'était un défaut de l'épreuve : elle fermait
  l'onglet pendant l'installation, qui recommençait sans fin. `C3` passe sur les trois moteurs.
- `A8` n'avait été jouée que sous Chromium. L'effet diffère selon le moteur ; il est détaillé plus
  haut.
