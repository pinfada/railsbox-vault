# ADR 0065 — Les courriels de l'application se lisent dans la coquille, et ses autres dépendances sont annoncées avant le démarrage

- Statut : **proposé**. Rien n'est codé. Le propriétaire décide d'abord (§ « En une page »).
- Date : 2027-01-01, révisé le même jour après une relecture indépendante
- Issue : [#443](https://github.com/pinfada/railsbox-vault/issues/443) · bloque le MVP,
  fonctionnalité A
- **S'appuie** sur l'[ADR 0028](0028-coquille-de-produit-et-frontiere.md) (canaux séparés),
  l'[ADR 0024](0024-instantane-de-reprise.md) et
  l'[ADR 0058](0058-l-instantane-distribue-pre-demarre.md) (instantanés, canal de contrôle).
- **Amenderait** l'[ADR 0057](0057-le-coffre-est-l-hebergeur.md), décision 3 : le courrier ne va
  plus dans `/app/var/courrier`.

## Contexte

`joelgaff/home-hq` démarre dans un coffre, puis demande un code envoyé par courriel. Le guest n'a
pas de réseau : la personne reste devant la porte. Le propriétaire a tranché le 1er janvier 2027.
Les courriels sont **montrés** dans une boîte locale. Les autres dépendances évidentes sont
**annoncées** avant le démarrage. La fabrication ne refuse pas ces applications.

## Ce qui a été essayé, et ce qui a seulement été lu

**Essayé hors de la machine virtuelle**, avec Ruby 3.3.12, Rails 8.1.4.1 et la couche
`environnement-vault.rb` du dépôt :

- `:smtp` et `:solid_queue` réglés dans `production.rb` sont bien remplacés. `deliver_now` et
  `deliver_later` retiennent le courriel dans `/app/var/courrier`. C'est le cas de `home-hq`
  (`18a4536`) : le code lu dans ce fichier a ouvert la session.
- Ce dossier n'est pas une boîte : un fichier par destinataire, des messages bout à bout, sans
  borne.
- Un réglage posé dans un initialiseur, une classe ou un message gagne sur celui du coffre. Avec
  `deliver_later`, le courriel est alors perdu sans erreur visible
  ([#572](https://github.com/pinfada/railsbox-vault/issues/572)).
- `deliver_later` écrit le code en clair dans le journal
  ([#573](https://github.com/pinfada/railsbox-vault/issues/573)).

**Essayé avec les modules JavaScript du dépôt, sous Node, sans machine virtuelle** :

- une réponse du canal de contrôle se retrouve en base64 dans la transcription série ;
- une trame `RSB` jamais demandée fait allouer la taille annoncée (50 Mo dans l'essai) ;
- une ligne sans fin grossit sans borne ;
- une erreur du canal de contrôle recopie dans son message ce que le guest a répondu.

**Lu, non essayé** : le pont, les instantanés et la sauvegarde. Rien n'a été essayé dans la machine
virtuelle.

## Où garder les messages

| Question                     | Chemin A : le disque de données         | Chemin B : la mémoire du guest                         |
| ---------------------------- | --------------------------------------- | ------------------------------------------------------ |
| Emplacement                  | `/app/var/courrier`                     | `/run/vault-courriels`, un `tmpfs`                     |
| Ce qui traverse la frontière | Un objet JSON de texte                  | Le même                                                |
| Maximum                      | 20 messages, 16 Kio de texte chacun     | Le même                                                |
| Chiffré ?                    | Oui, avec le volume                     | Non pendant la séance. L'instantané privé, lui, l'est. |
| Dans une sauvegarde ?        | **Oui**, avec tout le disque de données | **Non** : elle ne prend ni la mémoire ni l'instantané  |
| La boîte est vidée           | Sur un geste, ou au-delà de 20 messages | Aussi à chaque ouverture du coffre                     |
| Des traces peuvent rester    | Sur le disque et dans les sauvegardes   | Dans l'instantané privé, chiffré, sur cet appareil     |

Un troisième chemin est écarté : une page servie par l'application. Elle pourrait lire et imiter la
boîte, et son HTML s'y exécuterait.

**Recommandation : le chemin B.** Un code vit quelques minutes. Il n'a rien à faire dans une
sauvegarde.

## Une boîte vide n'est pas un message effacé

La mémoire du guest est copiée dans l'instantané privé dans trois cas : après quatre secondes sans
écriture, au verrouillage, et avant une sauvegarde. Supprimer un fichier ne retire ni la copie que
Rails garde en mémoire, ni une capture déjà faite. Le propriétaire choisit donc entre deux garanties
:

| Garantie                                | Ce qui est tenu                                                                                                                       | Ce que cela coûte                                                                                                                  |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| **1. La boîte est vide à l'ouverture**  | La coquille n'affiche aucun message d'une séance passée. Des traces peuvent rester dans l'instantané, chiffrées par la clé du coffre. | Rien à l'ouverture.                                                                                                                |
| **2. Aucune capture après un courriel** | En plus, l'instantané ne contient pas les messages retenus par le coffre.                                                             | Dès le premier courriel, l'instantané est retiré et plus rien n'est capturé. La réouverture passe d'environ 15 s à 1 ou 2 minutes. |

**Recommandation : la garantie 1.** La session de Rails est oubliée à chaque verrouillage. `home-hq`
enverra donc un code à presque chaque ouverture, et la garantie 2 la rendrait toujours lente.
L'instantané est chiffré par la même clé que les données de l'application.

Avec la garantie 1, chaque cas a sa conduite :

- **Réouverture, fermeture brutale ou sauvegarde.** Une ancienne capture peut contenir la boîte, et
  le guest repart avant tout vidage. Le Worker demande donc le vidage à chaque ouverture. **Tant que
  le vidage n'est pas confirmé, il refuse de lire la boîte.** S'il échoue, l'application reste
  utilisable, et la boîte se dit indisponible.
- **Capture publique.** La fabrication chauffe Rails avant la capture, et vider ne suffirait pas.
  `preparer-capture` **refuse** donc la capture si un courriel a été déposé depuis le démarrage. La
  distribution part alors sans instantané, avec un premier démarrage plus lent.
- **Verrouillage.** Les textes affichés disparaissent avec la page. Rien d'autre n'est promis.

## Le trajet, et ses gardes

Puma tourne avec les droits de l'init. Une application hostile peut donc modifier la boîte, se faire
passer pour le pont ou confirmer un faux vidage. **Le pont et le dossier ne sont pas une frontière :
la seule frontière est le Worker.** Une confirmation de vidage vaut pour une application ordinaire.
Une application hostile peut toujours garder ses propres messages.

1. **Rails dépose du texte.** Un objet JSON fermé porte l'expéditeur (320 caractères), cinq
   destinataires, l'objet (200 caractères), le texte (16 Kio), « texte coupé » et le nombre de
   pièces jointes. Sans partie texte, le guest retire les balises et écrit l'adresse réelle après
   chaque lien. Au-delà de 20 messages, le plus ancien part, et la boîte le dit.
2. **La personne ouvre la boîte.** Le Worker lit alors les messages un par un, par le canal de
   contrôle. Il n'y a ni lecture automatique ni annonce en direct.
3. **Le Worker borne avant de lire** :
   - une ligne série de plus de 16 Kio est jetée, sans être gardée ;
   - une réponse n'est allouée que si elle est attendue, une seule fois, et sous la taille maximale
     de cette demande : 64 Kio pour un courriel, la limite actuelle de 8 Mio pour une page ;
   - le Worker ne garde d'un journal que des tampons de taille fixe.
4. **Le Worker ferme la transcription à la première réponse de Rails.** Elle ne sert qu'à expliquer
   un démarrage raté. Il détache alors ses observateurs, et il refuse toute lecture de courriel
   avant ce moment. Une erreur de lecture rend un code fixe, jamais le contenu reçu.
5. **Le Worker contrôle, puis la page affiche.** Un champ inconnu, un mauvais type ou une taille
   dépassée est refusé. Les caractères de contrôle, invisibles ou qui inversent la lecture sont
   retirés. Deux types neufs suffisent, « lire » et « vider », sur le canal privilégié seulement.

Le pont coupe aussi les longues lignes de journal et refuse celles qui imitent ses trames. C'est une
aide contre un accident, pas une garde. **Le débit n'est pas entièrement borné** : une application
hostile peut ralentir ou bloquer sa propre séance. Elle ne peut pas faire grossir sans limite la
mémoire du Worker par la série.

## L'affichage

- **Du texte seulement**, posé par `textContent` : ni HTML, ni image, ni pièce jointe.
- **Aucun lien cliquable.** Une adresse s'affiche en entier.
- **La provenance reste visible.** Le titre « Messages écrits par l'application » ne défile pas.
  Chaque message porte « Écrit par » et le nom venu du descripteur. Un faux avis de RailsBox Vault
  reste possible dans le texte : l'encadré et cette étiquette disent qui l'a écrit.
- **Aucune prise sur l'écran.** La hauteur est bornée, et la boîte ne s'ouvre jamais seule.

Un code est un secret. Le coffre ne l'écrit ni dans un journal, un diagnostic ou une erreur, ni dans
une adresse, un titre, une notification ou un stockage du navigateur en clair, ni dans une
sauvegarde ou l'instantané public. Il ne passe jamais par le port restreint. **Deux exceptions
échappent au coffre** : l'application peut écrire le code dans sa propre base ou son propre journal.
`home-hq` écrit dans son journal le code que la personne saisit.

## L'annonce

La fabrication lit la source sans l'exécuter. Elle écrit dans le paquet, le manifeste puis le
descripteur un champ facultatif `dependancesExterieures`, une liste de mots connus. Les phrases
appartiennent à la coquille : un paquet ne peut pas y écrire un message.

| Mot                | Signe                                                      | Phrase                                                              |
| ------------------ | ---------------------------------------------------------- | ------------------------------------------------------------------- |
| `courriel`         | Une classe de courriel sous `app/`                         | « Les courriels ne partent pas. Lisez-les dans le menu Coffre. »    |
| `connexion-tierce` | Gemme directe `omniauth-*`, `omniauth_*`, `google_sign_in` | « Se connecter avec un autre site, comme Google, ne marchera pas. » |
| `paiement`         | Gemme directe `stripe`, `pay`, `braintree`, `paypal*`      | « Les paiements ne marcheront pas. »                                |
| `internet`         | `Net::HTTP`, Faraday ou HTTParty dans un fichier Ruby      | « Ce qui vient d'Internet peut manquer ou afficher une erreur. »    |

Le titre est « Certaines fonctions peuvent ne pas marcher ici ». La liste est suivie de : « Cette
liste vient d'une lecture automatique. Elle peut se tromper ou oublier quelque chose. » Le bouton de
démarrage reste actif.

- Champ absent, mal formé, ou coffre ouvert sur sa version précédente : « Cette version n'a pas été
  vérifiée. Certaines fonctions peuvent ne pas marcher ici. » L'application démarre.
- Un mot inconnu est ignoré. La version du descripteur ne change pas, et une ancienne coquille
  ignore le champ.

Une maquette a lu dix applications publiques. Elle a trouvé un courriel dans huit, un appel HTTP
dans huit, un paiement dans quatre et `omniauth` dans trois. **Faux positif probable** : `maybe` a
une gemme de paiement et un mode auto-hébergé. **Oubli constaté** : `lobsters` range son appel HTTP
dans `extras/`, donc il faut lire tout le Ruby. **Oublis attendus** : un appel fait par une gemme,
ou par le JavaScript de la page.

## Premier lot — le plus petit qui rende `home-hq` utilisable

Ces tickets ne sont pas créés. Ils se suivent, sauf 1 et 2, qui peuvent avancer ensemble.

**1. Borner la série et fermer la transcription.**

- Territoire : `src/vm/serial-protocol.mjs`, `serial-http-client.mjs`,
  `reference-guest-session.mjs`, `boot-de-reference.mjs`, `guest/serial-bridge.py`, leurs épreuves,
  `SECURITY.md`.
- Fini quand : une fausse trame, une réponse hors taille et une ligne sans fin n'allouent rien
  au-delà des bornes. Pendant un flot de journaux, une page répond encore. Un code témoin est
  absent, en clair et en base64, de la transcription, des journaux gardés, des erreurs et du relevé,
  **aussi quand la lecture échoue** (réponse coupée, JSON faux, délai dépassé). Un démarrage raté
  garde son diagnostic, et une page trop grande garde son refus actuel.

**2. Retenir les courriels dans le guest. Ferme #573.**

- Territoire : `guest/environnement-vault.rb`, un fichier neuf du guest pour le dépôt,
  `guest/controle_du_coffre.py`, `guest/guest-init.sh`, `guest.Dockerfile`,
  `tools/instantane-distribue/fabriquer-l-instantane.mjs`,
  `tests/unit/environnement-hebergeur.test.mjs`, `tools/muter-gardes-environnement-hebergeur.mjs`,
  notes datées aux ADR 0057 et 0058.
- Fini quand : les bornes sont éprouvées, pour `deliver_now` et `deliver_later`. Un code envoyé par
  `deliver_later` est absent du journal en `info` **et** en `debug`, y compris avec une classe de
  job propre à l'application. Les autres jobs gardent leur journal. Le constat est rejoué dans le
  guest. Un courriel envoyé pendant `db:prepare` n'est ni dans le paquet ni dans la graine. Un
  courriel envoyé pendant la chauffe fait refuser la capture publique. Si la décision 5 est « oui »,
  l'ancien dossier est supprimé à chaque démarrage, même après la restauration d'une ancienne
  sauvegarde.

**3. Montrer la boîte, et se connecter pour de vrai.** Attend 1 et 2.

- Territoire : un module neuf `src/coquille/boite-des-courriels.mjs`,
  `src/coquille/contrat-de-messages.mjs`, `src/coquille/application-de-reference.mjs`,
  `src/coquille/textes-du-parcours.mjs`, `src/vm/boot-de-reference.mjs`,
  `public/runtime-worker.mjs`, `public/main.mjs`, un module neuf sous `public/coquille/`,
  `public/coquille/parcours-de-la-page.mjs`, `parcours.css`, `public/index.html`,
  `tests/apparence/`, `tests/browser/`, `tests/e2e/`, `.github/workflows/reprise.yml`.
- Fini quand : une épreuve ouvre par le lien « Ouvrir dans un coffre » une application témoin réglée
  comme `home-hq`, lit le code dans le panneau « Coffre » et atteint la page connectée. La boîte est
  vide après une réouverture par instantané, une fermeture brutale, une sauvegarde et une
  restauration. Un vidage refusé rend la boîte indisponible, sans arrêter l'application.
  L'application malveillante n'obtient rien par le port restreint. Un message hostile reste du
  texte, et sa provenance se lit même après défilement.

**4. Annoncer avant le démarrage. Ferme #443.** Attend 3, dont il partage la page.

- Territoire : un module neuf `tools/paquet/dependances-exterieures.mjs`,
  `tools/paquet/fabriquer-paquet.mjs`, `contrat-du-paquet.mjs`,
  `tools/build-reference-image/manifest.mjs`, `src/coquille/descripteur-applicatif.mjs`,
  `application-de-reference.mjs`, `preparation-du-demarrage.mjs`, `geste-de-mise-a-jour.mjs`,
  `textes-du-parcours.mjs`, `public/index.html`, `tests/apparence/`.
- Fini quand : chaque mot a une source qui le déclenche et une qui ne le déclenche pas. L'annonce
  est visible avant le premier démarrage, et ne le bloque jamais. **`home-hq`, non modifiée, est
  ouverte depuis son lien, et la connexion aboutit** : l'essai est daté dans #443. Cet essai attend
  #442, sans quoi des images ou des styles peuvent manquer.

## Ce qui attend

- **#572**, dans son propre ticket. `home-hq` n'en dépend pas. Il couvre le courrier **et** les jobs
  réglés dans un initialiseur, garde les adaptateurs locaux, et rejoue chaque ligne de son tableau
  dans le guest.
- **Le bouton « Ouvrir dans l'application »** pour les liens de connexion. Il ajoute une navigation
  commandée par la coquille : il faudra décider du sort des adresses complètes et des redirections.
  Il dépend des tickets 1 à 3.
- **Le compteur de nouveaux messages en direct**, qui demande une annonce du guest.
- **La détection élargie** : SMS, scripts distants, correction par l'auteur.

## En une page, pour décider

### Ce qui sera vrai après le premier lot

**Avant de démarrer `home-hq`**, la personne lit :

> **Certaines fonctions peuvent ne pas marcher ici**
>
> - Les courriels ne partent pas. Lisez-les dans le menu Coffre.
> - Ce qui vient d'Internet peut manquer ou afficher une erreur.
>
> Cette liste vient d'une lecture automatique. Elle peut se tromper ou oublier quelque chose.

**Quand l'application dit « Nous vous avons envoyé un code »**, la personne ouvre le menu « Coffre
», appuie sur « Lire les messages », et lit :

> **Messages écrits par l'application**
>
> Écrit par home-hq · Objet : Your login code: 295651
>
> Your login code is: 295651. It expires in 10 minutes.
>
> Ces messages n'ont pas été envoyés. La boîte sera vide à la prochaine ouverture.

Elle recopie le code et entre. Elle devra demander un nouveau code après chaque verrouillage. Une
application qui envoie un lien au lieu d'un code restera fermée.

### Les décisions à prendre

1. **Que garantir sur les messages ?** Recommandation : la boîte est vide à chaque ouverture, et
   elle ne part dans aucune sauvegarde. Des traces chiffrées peuvent rester sur l'appareil. Les
   exclure rendrait presque chaque ouverture de `home-hq` plus longue d'une à deux minutes.
2. **Montrer seulement du texte ?** Recommandation : oui, c'est la protection la plus simple. Un
   message dont l'utilité est une image ou une pièce jointe perd son contenu.
3. **Attendre pour les liens de connexion ?** Recommandation : oui, `home-hq` n'en a pas besoin. Les
   applications qui se connectent par un lien restent bloquées jusque-là.
4. **Informer sans demander d'accord ?** Recommandation : oui, car la liste peut se tromper ou
   oublier une dépendance. Une version non vérifiée le dit, et démarre quand même.
5. **Supprimer les anciens courriels du disque ?** Recommandation : oui, à chaque démarrage si le
   dossier existe. Les fichiers disparaissent, mais des octets peuvent rester sur le disque chiffré.
   Les anciennes sauvegardes peuvent encore contenir ces messages.
