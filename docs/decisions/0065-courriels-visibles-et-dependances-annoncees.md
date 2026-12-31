# ADR 0065 — Les courriels de l'application se lisent dans la coquille, et ses autres dépendances sont annoncées avant le démarrage

- Statut : **proposé**. Rien n'est codé. Le propriétaire décide d'abord (§ « En une page »).
- Date : 2027-01-01
- Issue : [#443](https://github.com/pinfada/railsbox-vault/issues/443) · lot
  `lot:applications-tierces` · bloque le MVP, fonctionnalité A
- **S'appuie** sur l'[ADR 0028](0028-coquille-de-produit-et-frontiere.md) (deux canaux, deux
  vocabulaires), l'[ADR 0052](0052-le-cadre-ne-peut-rien-envoyer-hors-de-son-origine.md) (le cadre
  ne sort pas de son origine) et l'[ADR 0058](0058-l-instantane-distribue-pre-demarre.md) (canal de
  contrôle du guest).
- **Amenderait**, une fois accepté, l'[ADR 0057](0057-le-coffre-est-l-hebergeur.md), décision 3 : le
  courrier ne va plus dans `/app/var/courrier`.
- Défauts trouvés en route : [#572](https://github.com/pinfada/railsbox-vault/issues/572) et
  [#573](https://github.com/pinfada/railsbox-vault/issues/573).

## Contexte

`joelgaff/home-hq` démarre dans un coffre, puis demande un code à six chiffres envoyé par courriel.
Le guest n'a pas de réseau. Le code n'arrive nulle part, et la personne reste devant la porte.

Le propriétaire a tranché le 1er janvier 2027. Les courriels sont **montrés** dans une boîte locale
visible depuis la coquille. Les autres dépendances évidentes (connexion par un autre site, paiement,
services en ligne) sont **annoncées** avant le démarrage. La fabrication ne refuse pas ces
applications.

## Ce qui a été essayé, et ce qui a seulement été lu

**Essayé, hors de la machine virtuelle.** L'essai emploie Ruby 3.3.12 et Rails 8.1.4.1, les versions
du guest, en `production`, sur une machine Linux amd64. La couche `environnement-vault.rb` du dépôt
est chargée telle quelle par `RUBYOPT`. L'application est celle de
`tests/fixtures/application-rails-new`, avec des courriels ajoutés.

| Ce que fait l'application                                           | Ce qui se passe                                                    |
| ------------------------------------------------------------------- | ------------------------------------------------------------------ |
| `:smtp` dans `production.rb`, puis `deliver_now`                    | Le courriel est retenu dans `/app/var/courrier`.                   |
| Le même, avec `deliver_later` et `queue_adapter = :solid_queue`     | Le job part sur `:async`. Le courriel est retenu.                  |
| `:smtp` dans `config/initializers/`, puis `deliver_now`             | `Socket::ResolutionError`. Rien n'est retenu.                      |
| Le même, avec `deliver_later`                                       | L'appel réussit, **le courriel est perdu sans erreur visible**.    |
| `:smtp` sur une classe ou sur un seul message, puis `deliver_now`   | `Socket::ResolutionError`. Rien n'est retenu.                      |
| `ActiveJob::Base.queue_adapter = :solid_queue` dans un initialiseur | `deliver_later` échoue : la table `solid_queue_jobs` n'existe pas. |
| `:test` dans un initialiseur                                        | L'envoi « réussit ». Rien n'est retenu.                            |
| `Mail.deliver` sans passer par Action Mailer                        | Connexion refusée sur le port 25. Rien n'est retenu.               |

Trois autres constats viennent du même essai :

- **Le fichier retenu n'est pas une boîte.** Il y a un fichier par destinataire, et non par message.
  Les messages s'y ajoutent bout à bout, sans borne. Une copie cachée a son propre fichier.
- **Le code est dans le journal.** `deliver_later` écrit les arguments du courriel au niveau `info`,
  code compris (#573). Au niveau `debug`, le courriel entier est écrit.
- **Le chemin complet fonctionne.** `home-hq` (`18a4536`), servie par Puma avec la couche du dépôt,
  a retenu le code. Ce code, lu dans le fichier et saisi dans la page, a ouvert la session. La cause
  de l'impasse est donc bien l'absence d'affichage.

**Essayé, comme maquette jetable.** Une surcharge de `ActionMailer::Base.wrap_delivery_behavior`
retient le courriel dans les trois cas qui échappent au coffre : initialiseur, classe, message. Un
dépôt en JSON, borné et sans HTML, coûte 0,36 ms par message sur cette machine.
`ActionMailer::MailDeliveryJob.log_arguments = false` et `ActionMailer::Base.logger = nil` retirent
le code du journal d'envoi, en `info` comme en `debug`.

**Lu dans le code, non essayé.** Le pont série, le canal de contrôle, le Worker, l'instantané et la
sauvegarde. **Aucun essai n'a eu lieu dans la machine virtuelle.** Le banc qui compte les courriers
retenus (`tools/vm/banc-environnement-hebergeur.mjs`) n'est pas joué par la CI, et son verdict
ignore ce compte.

## Les chemins possibles pour amener le courriel à la coquille

| Question                           | Chemin A : dossier du disque de données                                                                       | Chemin B : boîte en mémoire du guest                                                            |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| Où est-ce gardé ?                  | `/app/var/courrier`, comme aujourd'hui, un fichier par message                                                | `/run/vault-courrier`, un `tmpfs` : la mémoire de la machine virtuelle                          |
| Ce qui traverse la frontière       | Le même objet JSON de texte                                                                                   | Le même objet JSON de texte                                                                     |
| Nombre et taille maximum           | 20 messages, 16 Kio de texte chacun                                                                           | 20 messages, 16 Kio de texte chacun                                                             |
| Est-ce chiffré ?                   | Oui, avec le volume du coffre                                                                                 | Non pendant la séance, comme toute la mémoire de l'application. L'instantané, lui, est chiffré. |
| Cela part-il dans une sauvegarde ? | **Oui.** La sauvegarde prend tout le disque de données.                                                       | **Non.** La sauvegarde ne prend ni `/run` ni l'instantané (ADR 0024).                           |
| Quand est-ce effacé ?              | Quand la boîte dépasse 20 messages, ou sur un geste. Des octets effacés peuvent rester sur le disque virtuel. | Au même moment, **et** à chaque verrouillage ou fermeture.                                      |
| Ce qu'on y gagne                   | Un message non lu est encore là demain.                                                                       | Un code de connexion ne survit pas à la séance.                                                 |
| Ce qu'on y perd                    | Des codes et des liens de connexion voyagent dans les sauvegardes.                                            | Un message non lu est perdu au verrouillage. Il faut le redemander.                             |

**Chemin C, écarté : une page servie par l'application** (sur le modèle de `letter_opener_web`). Le
courriel passerait par le port restreint et s'afficherait dans le cadre. Le code de l'application
pourrait lire, modifier ou imiter la boîte. Son HTML s'exécuterait dans la même origine qu'elle.

**Recommandation : le chemin B.** Un code vit quelques minutes. Le garder dans une sauvegarde ajoute
un risque sans rendre service. Une boîte vide à chaque ouverture se comprend aussi en une phrase.

## Décision proposée 1 — Le trajet d'un courriel

1. **Rails dépose.** Le coffre remplace la livraison au dernier moment, dans
   `wrap_delivery_behavior`. Le réglage de l'application ne peut donc plus gagner par accident. Un
   test vérifie cette couture à chaque montée de Rails, car c'est une méthode interne.
   `Mail.deliver` hors d'Action Mailer n'est pas couvert, et la documentation le dit.
2. **Le guest réduit le message à du texte.** Il écrit un objet JSON fermé : expéditeur (320
   caractères), cinq destinataires au plus, objet (200 caractères), texte (16 Kio), « texte coupé »,
   « tiré du HTML », nombre de pièces jointes. Sans partie texte, le guest retire les balises et
   écrit l'adresse réelle après chaque lien. Le HTML, les images et les pièces jointes ne sortent
   jamais du guest. Le fichier est écrit sous un nom provisoire, puis renommé.
3. **Le pont prévient, sans rien dire du contenu.** Sa boucle de journal regarde déjà le guest
   chaque seconde. Elle annonce seulement que la boîte a changé.
4. **Le Worker vient chercher.** Une opération neuve du canal de contrôle (`@VLT1 CTL`) rend un
   message à la fois, de 64 Kio encodés au plus. Le Worker fait une demande à la fois, et une par
   seconde au plus. Ce trafic ne compte pas parmi les requêtes de l'application (#442).
5. **La page demande par le canal privilégié.** Trois types neufs : lire la boîte, la vider, et
   l'annonce « N messages ». Le port restreint et le canal de relais n'en connaissent aucun. Une
   épreuve le prouve avec l'application malveillante de l'ADR 0028.

Au-delà de 20 messages, le plus ancien part, et la boîte dit combien sont partis. Le Worker ne garde
qu'un compte. La page garde les textes tant que la boîte est affichée, puis les retire du document.

**L'effacement a trois moments.** Le guest vide la boîte à l'ouverture du coffre, reprise
d'instantané comprise, avant la première requête. Il la vide aussi avant la capture de l'instantané,
au verrouillage. La personne peut la vider elle-même. « Vider » supprime les fichiers : cela ne
promet pas d'effacer chaque octet de la mémoire, dont Rails a sa propre copie.

**L'instantané public de l'ADR 0058 ne doit contenir aucun courriel.** `preparer-capture` vide la
boîte et refuse la capture s'il n'y arrive pas.

## Décision proposée 2 — Le contenu n'est jamais digne de confiance

L'application écrit le courriel. Elle peut aussi écrire une ligne `@VLT1` dans son journal, que le
pont recopie telle quelle. Rien ne prouve donc au Worker qui a écrit. **Toute la boîte est traitée
comme un texte hostile.**

- **Aucun HTML.** Le Worker vérifie la forme, les types et les tailles, et refuse un champ inconnu.
  La page pose chaque valeur par `textContent`, jamais par `innerHTML`.
- **Aucune image distante.** Seul du texte traverse. La CSP de la coquille reste inchangée.
- **Aucun lien trompeur.** Une adresse s'affiche en entier, comme du texte, sans être cliquable. Les
  caractères de contrôle, les caractères invisibles et ceux qui inversent le sens de lecture sont
  retirés. Le cas du lien de connexion est traité par la question 3.
- **Aucune imitation de RailsBox Vault.** Les messages vivent dans un encadré du panneau « Coffre »,
  sous le titre fixe « Messages écrits par l'application ». Le nom affiché vient du descripteur, pas
  du courriel. L'objet et l'expéditeur portent toujours l'étiquette « selon l'application ». Une
  phrase fixe reste visible : « RailsBox Vault n'écrit jamais ici et ne vous demandera jamais votre
  phrase secrète ni votre code de récupération dans un message. »
- **Aucune prise sur l'écran.** L'encadré a une hauteur bornée et son propre défilement. Il ne
  s'ouvre pas seul et ne prend pas le focus. L'annonce dit « 1 nouveau message de l'application ».
  Elle ne cite jamais l'objet, qui contient souvent le code.

**Un code de connexion est un secret.** Il ne doit apparaître dans aucun de ces endroits :

- le journal de Rails, la transcription série, un message d'erreur ou un relevé de diagnostic ;
- le port restreint, le canal de relais, ou une page de l'application que la coquille aurait remplie
  ;
- l'adresse de la page, le titre de l'onglet ou une notification du système ;
- `localStorage`, l'OPFS en clair, le cache du navigateur ou le presse-papiers sans un geste ;
- une sauvegarde, l'instantané public, le paquet, le descripteur ou les traces de la CI.

**Deux limites restent.** Quand la personne saisit le code, Rails peut l'écrire dans le journal avec
les paramètres du formulaire. `home-hq` le fait, car elle ne filtre pas `code`. Une application peut
aussi l'écrire elle-même. Le coffre ne corrige pas cela. Le journal reste donc à traiter comme un
secret, et il ne va jamais à la page. L'instantané privé peut contenir le code dans la mémoire de
Rails : il est chiffré, et il n'entre jamais dans une sauvegarde.

## Décision proposée 3 — L'annonce des autres dépendances

**Détecter.** La fabrication lit les fichiers retenus, sans exécuter l'application. Elle ignore les
commentaires et les gemmes de `development` et `test`. Elle ne lit que les dépendances directes :
une gemme transitive ne prouve rien.

| Catégorie          | Signes                                                                                | Ce que la personne lit avant le démarrage                                                                               |
| ------------------ | ------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `courriel`         | Une classe de courriel sous `app/`, ou `devise`                                       | « Cette application envoie des courriels. Ici, ils ne partent pas : vous les lirez dans le menu Coffre. »               |
| `connexion-tierce` | `omniauth-*`, `omniauth_*`, `google_sign_in`                                          | « Se connecter avec Google, GitHub ou un autre site ne marchera pas ici. Utilisez une autre connexion si elle existe. » |
| `paiement`         | `stripe`, `pay`, `braintree`, `paypal*`, `mollie*`, `adyen*`                          | « Les paiements ne marcheront pas ici. »                                                                                |
| `sms`              | `twilio-ruby`, `vonage`                                                               | « Les SMS ne partiront pas. Un code envoyé par SMS n'arrivera pas. »                                                    |
| `internet`         | `Net::HTTP`, Faraday, HTTParty… dans le code Ruby, ou un script distant dans une page | « Certaines parties cherchent des informations sur Internet. Elles resteront vides ou afficheront une erreur. »         |

Une phrase commune suit : « RailsBox Vault a repéré ces points dans le code. Il a pu se tromper ou
en oublier. » Aucune case n'est à cocher, et le bouton « Démarrer l'application » reste actif.

**Déclarer.** Le paquet, le manifeste puis le descripteur portent un champ facultatif
`dependancesExterieures`. C'est une liste de mots pris dans la première colonne, sans texte libre ni
nom de gemme. Les phrases appartiennent à la coquille : un paquet ne peut donc pas y écrire un
message. Le champ est facultatif, comme `instantane`, et la version du descripteur ne change pas :

- une ancienne coquille ignore le champ et démarre l'application, sans annonce ;
- une catégorie inconnue mais bien formée est ignorée ; une valeur mal formée refuse le descripteur
  ;
- la signature de l'éditeur et le scellement local couvrent ce champ comme les autres.

L'auteur peut remplacer la liste dans `vault-app.json`. La fabrication affiche alors la liste
détectée et la liste retenue. Cette annonce est une aide, et non une garde de sécurité : un auteur
malhonnête peut l'omettre. Le guest reste sans réseau dans tous les cas.

**Montrer.** Le Worker lit déjà le descripteur après le déverrouillage, pour constater le déphasage
(ADR 0042). Il joint la liste à cette réponse. La coquille l'affiche au-dessus du bouton « Démarrer
l'application », et la garde dans le panneau « Coffre ». Un coffre ouvert sur sa version précédente
n'affiche rien, car la liste décrit la version courante.

**Ce que vaut cette détection.** Une maquette a lu dix applications publiques : `home-hq`, `upkeep`,
`once-campfire`, `writebook`, `fizzy`, `lobsters`, `maybe`, `sure`, `gumroad` et `forem`.

| Signe                                  | Trouvé dans | Ce que cela apprend                                                                                                                    |
| -------------------------------------- | ----------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| Classe de courriel                     | 8 sur 10    | Le signe ne dit pas si le courriel sert à **se connecter**. La phrase reste donc neutre.                                               |
| Appel HTTP dans `app`, `lib`, `config` | 8 sur 10    | Presque toutes. La phrase ne doit pas alarmer. `lobsters` est **oubliée** : son appel est dans `extras/`. Il faut lire tout le Ruby.   |
| Gemme de paiement                      | 4 sur 10    | **Faux positif probable** pour `maybe`, qui a un mode auto-hébergé. Une gemme présente n'est pas toujours utilisée.                    |
| Gemme `omniauth`                       | 3 sur 10    | Ces applications peuvent aussi avoir une connexion par mot de passe. `doorkeeper` est exclue : l'application y est le **fournisseur**. |

Les **oublis** connus sont : un appel fait par une gemme (`aws-sdk`, `ruby-openai`), un appel fait
par le JavaScript de la page, un moteur Rails rangé ailleurs, et un service choisi à l'exécution.

## Ce que cet ADR ne fait pas

- Il n'envoie aucun courriel et n'ouvre aucun réseau.
- Il ne montre ni les pièces jointes ni la mise en page d'un courriel.
- Il ne rend pas possible une connexion par Google, GitHub ou SMS.
- Il ne détecte pas si une application a un autre moyen de se connecter.

## En une page, pour décider

### Ce que la personne verra

**Avant de démarrer.** Une courte liste, au-dessus du bouton :

> **Ce qui ne marchera pas comme d'habitude**
>
> - Cette application envoie des courriels. Ici, ils ne partent pas : vous les lirez dans le menu
>   Coffre.
> - Certaines parties cherchent des informations sur Internet. Elles resteront vides ou afficheront
>   une erreur.

**Pendant l'utilisation.** L'application dit « Nous vous avons envoyé un code ». Le bouton « Coffre
» affiche « 1 nouveau message ». La personne l'ouvre et lit :

> **Messages écrits par l'application home-hq**
>
> RailsBox Vault n'écrit jamais ici et ne vous demandera jamais votre phrase secrète ni votre code
> de récupération dans un message.
>
> Objet, selon l'application : Your login code: 295651
>
> Your login code is: 295651. It expires in 10 minutes.
>
> Ce message n'a pas été envoyé. Il disparaîtra quand vous verrouillerez le coffre.

Elle recopie le code dans l'application, et elle entre.

### Les décisions à prendre

1. **Combien de temps garder les messages ?** Recommandation : jusqu'au verrouillage, en mémoire
   seulement (chemin B). Aucun code ne part dans une sauvegarde. En échange, un message non lu est
   perdu.
2. **Montrer seulement du texte ?** Recommandation : oui, sans image, sans mise en page et sans
   pièce jointe. C'est la protection la plus simple contre un message piégé. Certains messages
   seront moins beaux.
3. **Que faire d'un lien de connexion ?** Recommandation : ajouter un bouton « Ouvrir dans
   l'application », dans le MVP, avec son propre ticket. Le bouton n'ouvre qu'une page de cette
   application, jamais un site. Sans lui, confirmer une adresse ou changer un mot de passe par lien
   reste impossible.
4. **L'annonce doit-elle demander un accord ?** Recommandation : non, elle informe, et le bouton de
   démarrage reste actif. La détection se trompe parfois. Une case à cocher sur presque chaque
   application lasserait.
5. **Que faire des courriels déjà retenus dans les coffres existants ?** Recommandation : les
   effacer au premier démarrage de la nouvelle version, et l'écrire dans les notes de version. La
   personne ne les a jamais vus, et ils contiennent d'anciens codes. L'effacement est définitif.

## Découpage proposé, après accord

Ces tickets **ne sont pas créés**. L'ordre est celui de la liste. Les tickets 1 et 4 peuvent avancer
en parallèle.

**1. Retenir tout courriel dans le guest, et le taire dans le journal.** Il ferme #572 et #573.

- Territoire : `tools/build-reference-image/guest/environnement-vault.rb`,
  `tests/unit/environnement-hebergeur.test.mjs`, `tools/muter-gardes-environnement-hebergeur.mjs`,
  ADR 0057 (note datée).
- Fini quand : chaque ligne du tableau d'essai a son épreuve, sauf `Mail.deliver`, qui est
  documenté. La borne de 20 messages et celle de 16 Kio sont éprouvées. Un code envoyé n'est dans
  aucun journal d'envoi.

**2. Amener la boîte jusqu'au Worker, et la vider.** Il attend le ticket 1.

- Territoire : `controle_du_coffre.py` et `serial-bridge.py` (dossier `guest/`),
  `src/vm/serial-http-client.mjs`, `src/vm/reference-guest-session.mjs`, un module neuf
  `src/coquille/boite-des-courriels.mjs`, `src/coquille/contrat-de-messages.mjs`,
  `public/runtime-worker.mjs`, `SECURITY.md`.
- Fini quand : une réponse forgée, trop grande ou mal formée est refusée. La boîte est vide après un
  verrouillage, après une reprise d'instantané et après une restauration. Une capture publique avec
  un courriel est refusée. L'application malveillante n'obtient rien.

**3. Montrer la boîte dans le panneau « Coffre ».** Il attend le ticket 2, et il clôt la partie «
montrer » de #443.

- Territoire : un module neuf sous `public/coquille/`, `public/index.html`,
  `public/coquille/parcours.css`, `src/coquille/textes-du-parcours.mjs`, `tests/apparence/`,
  `tests/e2e/`.
- Fini quand : une épreuve fabrique une application dont la connexion passe par un courriel, lit le
  code dans la coquille et se connecte, dans le guest. Un message hostile (HTML, image, caractères
  inversés, faux avis de RailsBox Vault) reste du texte dans son encadré. L'écran passe les
  contrôles d'accessibilité.

**4. Détecter et déclarer les dépendances à la fabrication.**

- Territoire : un module neuf `tools/paquet/dependances-exterieures.mjs`,
  `tools/paquet/fabriquer-paquet.mjs`, `tools/paquet/contrat-du-paquet.mjs`,
  `tools/build-reference-image/manifest.mjs`, `src/coquille/descripteur-applicatif.mjs`,
  `docs/publier-son-application.md`.
- Fini quand : chaque catégorie a une source qui la déclenche et une qui ne la déclenche pas. La
  liste de l'auteur remplace la liste détectée. Un descripteur sans ce champ reste admis.

**5. Annoncer les dépendances avant le démarrage.** Il attend le ticket 4. Il suit le ticket 3, dont
il partage la page et les textes.

- Territoire : `src/coquille/dephasage.mjs`, `src/coquille/geste-de-mise-a-jour.mjs`,
  `src/coquille/textes-du-parcours.mjs`, `public/index.html`, `tests/apparence/`.
- Fini quand : la liste est visible avant le premier démarrage et reste dans le panneau. Le
  démarrage n'est jamais bloqué. Une personne non technique redit avec ses mots ce qui ne marchera
  pas.

**6. Ouvrir un lien de connexion dans l'application**, si la décision 3 est « oui ».

- Territoire : `src/coquille/contrat-de-messages.mjs`, `public/coquille/frontiere-applicative.mjs`,
  `public/cadre/courtier-du-cadre.mjs`, le module de la boîte. Il recoupe #442 : jamais en
  parallèle.
- Fini quand : seul un chemin admis par `cheminRelayable` s'ouvre, dans le cadre et après un clic.
  Le port restreint n'est accordé qu'une fois : le cadre reçoit donc une demande de navigation, et
  il n'est pas rechargé. Un lien vers un autre site n'a pas de bouton.
