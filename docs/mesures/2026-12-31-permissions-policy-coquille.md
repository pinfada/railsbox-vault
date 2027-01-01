# #126 — L'effet de la `Permissions-Policy` de la coquille

## Réponse

**Une capacité refusée par la coquille peut-elle être redonnée au cadre applicatif par `allow=` ?**

Ces réponses valent avec les réglages par défaut des moteurs de Playwright.

- **Chromium : non.**
- **Firefox : oui.** L'en-tête n'y a aucun effet avec les réglages par défaut du Firefox de
  Playwright. Une [préférence](#firefox-et-sa-préférence), désactivée par défaut, change ce
  résultat.
- **WebKit : oui.** L'en-tête n'a aucun effet.

Sous ces réglages de Firefox et sous WebKit, la coquille elle-même obtient la caméra, le micro et la
géolocalisation malgré `camera=(), microphone=(), geolocation=()`. Sur les trois moteurs, un cadre
d'une autre origine **sans** `allow=` est refusé. C'est la configuration du produit.

## Protocole

L'épreuve est `tests/browser/permissions-policy-frontiere.spec.mjs`.

- Deux origines réelles : la coquille sur `127.0.0.1:4173`, l'application sur `localhost:4174`.
- Le cadre porte la sandbox du produit, `allow-scripts allow-same-origin allow-forms`.
- Le document de la coquille et le cadre demandent chacun les trois capacités.
- Le harnais accorde toutes les permissions. Un refus vient donc de la politique.
- Un succès n'est compté que s'il vient du faux périphérique.

| Moteur   | Faux périphériques                                                         | Permissions accordées                                      |
| -------- | -------------------------------------------------------------------------- | ---------------------------------------------------------- |
| Chromium | `--use-fake-device-for-media-stream`, `--use-fake-ui-for-media-stream`     | Playwright, les trois                                      |
| Firefox  | préférences `media.navigator.streams.fake` et `…permission.disabled`       | Playwright, géolocalisation ; la préférence, caméra, micro |
| WebKit   | périphériques simulés du moteur (`Mock video device`, `Mock audio device`) | Playwright, les trois                                      |

La géolocalisation n'a pas de périphérique : Playwright injecte une position fixe.

Les variantes d'en-tête sont servies par un relais local. Il recopie la réponse du vrai serveur de
la coquille et ne touche qu'à `Permissions-Policy`. Un premier essai avec `page.route` donnait un
faux témoin : sous Chromium, le cadre `localhost` d'un document réécrit par interception tombait sur
une page d'erreur, sans `navigator.mediaDevices`.

## Relevé du 2026-12-31

Playwright 1.64.1 sous Linux arm64 : Chromium 156.0.8078.4, Firefox 157.0, WebKit 27.2. Chaque case
donne `coquille / cadre`. Les trois capacités ont répondu de la même façon sur chaque ligne.

**Seul le premier cadre est reproduit**, celui que la coquille crée. Le second cadre du produit, que
le courtier crée pour l'application, n'est pas dans ce tableau.

| En-tête servi à la coquille                | `allow=` sur le cadre | Chromium            | Firefox             | WebKit              |
| ------------------------------------------ | --------------------- | ------------------- | ------------------- | ------------------- |
| servi (`…=()`)                             | les trois             | refusée / refusée   | accordée / accordée | accordée / accordée |
| servi                                      | les trois, avec `*`   | refusée / refusée   | accordée / accordée | accordée / accordée |
| servi (**le produit**)                     | aucun                 | refusée / refusée   | accordée / refusée  | accordée / refusée  |
| relais intact (contrôle du relais)         | les trois             | refusée / refusée   | accordée / accordée | accordée / accordée |
| retiré (**témoin positif**)                | les trois             | accordée / accordée | accordée / accordée | accordée / accordée |
| retiré                                     | aucun                 | accordée / refusée  | accordée / refusée  | accordée / refusée  |
| `…=(self "http://localhost:4174")`         | les trois             | accordée / accordée | accordée / accordée | accordée / accordée |
| `…=("http://localhost:4174")`, sans `self` | les trois             | refusée / refusée   | accordée / accordée | accordée / accordée |

Les huit cas passent en 18 secondes pour les trois moteurs, et quatre répétitions de suite sont
restées vertes (96 sur 96). Les huit cas de Chromium ont aussi été rejoués sur le Chromium complet
(`channel: "chromium"`), avec le même résultat.

**Preuve rouge.** L'épreuve a d'abord été écrite selon l'ADR 0022, qui supposait l'en-tête appliqué
partout. Elle échouait sous Firefox et WebKit : « coquille : camera — Expected: "refusee", Received:
"accordee" », et de même pour le cadre.

## Firefox et sa préférence

Firefox 157 a une préférence, `dom.security.featurePolicy.header.enabled`, qui vaut `false`
[dans sa source](https://github.com/mozilla-firefox/firefox/blob/fdd757a2e09c9471cddf383e64e631e4ce178499/modules/libpref/init/StaticPrefList.yaml#L4942-L4946).
La matrice des huit cas a été rejouée le 2026-12-31 avec cette seule préférence en plus, à `true` :

- sous `…=()`, la coquille et le cadre sont **refusés**, avec ou sans `allow=` ;
- le témoin positif et l'en-tête déléguant à `self` et à l'application restent accordés ;
- **un cas diffère de Chromium** : sous `…=("http://localhost:4174")`, sans `self`, la coquille est
  refusée mais le cadre qui porte `allow=` est **accordé**.

Pour rejouer : ajouter la préférence à `firefoxUserPrefs` dans l'épreuve et passer `appliqueLEnTete`
à `true` pour Firefox. Sept cas passent, le huitième échoue sur le cadre.

La
[source de Firefox 162.0](https://github.com/mozilla-firefox/firefox/blob/FIREFOX_162_0_RELEASE/modules/libpref/init/StaticPrefList.yaml)
nomme cette préférence `dom.security.permissionsPolicy.header.enabled`, toujours à `false`. Ce que
fait le Firefox publié n'est pas mesuré.

## Ce qui n'a pas été mesuré

- **Safari et Firefox publiés.** Les moteurs sont ceux de Playwright, avec des préférences
  d'automatisation. La
  [table de compatibilité de MDN](https://github.com/mdn/browser-compat-data/blob/main/http/headers/Permissions-Policy.json),
  consultée le 2026-12-31, dit aussi que ni Firefox ni Safari n'appliquent cet en-tête. C'est une
  concordance, pas une mesure.
- **L'invite de permission.** « Accordée » veut dire que la politique laisse passer la demande. Ce
  que le navigateur demande ensuite à la personne, et au nom de quel site, n'est pas relevé.
- **L'introspection.** `document.featurePolicy` n'existe que sous Chromium. Le relevé repose donc
  sur l'appel réel des API.
- **Le cadre imbriqué.** Le produit a deux étages : le courtier, puis l'application. Seul le premier
  cadre, celui de la coquille, est reproduit.
- **La préférence Firefox** n'est pas jouée par l'épreuve en CI. Le relevé ci-dessus est un passage
  unique.
- **Les autres capacités** que la caméra, le micro et la géolocalisation.
