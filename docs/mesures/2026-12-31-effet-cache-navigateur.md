# Effet du cache dans le navigateur — #125

## Protocole

Depuis la racine du dépôt :

```sh
npx playwright test tests/browser/reserve-effet-cache.spec.mjs --project reserve-chromium --project reserve-firefox --project reserve-webkit --workers=1
```

Le banc de la réserve sert une coquille publiée et ses en-têtes. Un relais local ajoute un ETag
stable et répond 304 aux requêtes conditionnelles : les serveurs du dépôt ne produisent pas
eux-mêmes de validateur ou de 304. L'artefact v86 et la réponse applicative sont des octets témoins,
servis respectivement sous le préfixe de cache long et avec `no-store`. Ce ne sont pas une VM ni une
réponse Rails. Le navigateur visite deux pages distinctes dans le même contexte persistant avec un
profil temporaire, séparées d’une seconde. Ce délai sépare les visites sans prétendre mesurer la
durée de fraîcheur : les politiques testées ne dépendent pas d’une attente de 50 secondes. Le
journal du relais distingue les requêtes réellement reçues des réponses livrées à la page.

Le témoin négatif force ensuite `cache: "reload"` pour chaque chemin et exige une requête par
chemin. Une réponse `no-store` est aussi déposée dans Cache Storage puis relue. Les Service Workers
sont bloqués pour isoler le cache HTTP. Les résultats ne mesurent ni la persistance après fermeture
du navigateur, ni le comportement d'un hébergeur réel, ni une durée d'un jour ou d'un an.

## Relevé

Le 31/12/2026, sous Linux arm64 avec Playwright 1.64.1 et un profil persistant neuf, les trois
moteurs rendent le même résultat : première visite, trois 200 ; seconde visite, coquille 304 avec
ETag, aucune requête pour l'artefact et application 200 sans condition. Le témoin forcé atteint les
trois chemins et `cache.put()` puis `match()` rendent la réponse `no-store`.

- **Chromium 156** : résultat ci-dessus, un passage avec profil persistant.
- **Firefox 157** : résultat ci-dessus, un passage avec profil persistant.
- **WebKit 27.2** : résultat ci-dessus, deux passages avec profil persistant.

Auparavant, dans le contexte éphémère de la CI (run 53028527630), Chromium et Firefox passaient,
mais WebKit redemandait les trois chemins en 200 sans condition. Le profil persistant permet de
mesurer le cache dans ce banc ; cette différence de contexte ne démontre pas un défaut de la
politique HTTP. WebKit de Playwright sur Linux ne représente pas Safari.

Les journaux de l'épreuve donnent les statuts, les validateurs et les requêtes du témoin négatif.

La borne de 86 400 s pour la mise à jour du script d'un Service Worker n'est pas mesurable par ce
harnais : il ne contrôle ni l'âge interne de la dernière vérification du navigateur ni son horloge.
Vieillir une réponse HTTP ou changer l'horloge JavaScript ne démontrerait pas cette limite.

## Depuis l'issue

Le Service Worker de la coquille existe maintenant : il sert les fichiers de sa réserve après
vérification de leur empreinte et télécharge les entrées manquantes avec `cache: "no-store"`. Le
Service Worker applicatif relaie le trafic du guest. Une absence de requête à l'origine dans le
parcours contrôlé ne prouve donc pas à elle seule une réutilisation du cache HTTP. L'OPFS conserve
par ailleurs les artefacts vérifiés ; le cache HTTP concerne notamment le premier téléchargement.

La présence d’un validateur sur l’hébergement réel est à vérifier dans **#555**.
