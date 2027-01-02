# Relecture du parcours guidé (P2, #193)

<!-- Page GÉNÉRÉE par tools/relecture-parcours.mjs depuis les textes servis : ne pas la modifier à la main. -->

Cette page est destinée à **une personne non technique**, désignée par le mainteneur, pour une
relecture d'environ trois quarts d'heure. Elle reproduit, **mot pour mot**, ce que RailsBox Vault
affiche à chaque étape — elle est produite à partir des mêmes textes que la page elle-même —, puis
pose trois questions par étape. Il n'y a pas de bonne réponse : ce qui compte est ce que vous
comprenez en lisant, et ce qui vous arrête.

**Comment répondre** : sous chaque question, écrivez librement (quelques mots suffisent). Signalez
aussi tout mot inconnu, toute phrase trop longue, et tout moment où vous ne sauriez pas quoi faire.
Vos retours seront consignés dans la PR, sans votre nom.

**La séance** : la relecture se fait en présence du mainteneur, qui observe le logiciel et non vous.
Le matériel est dans `docs/parcours/seance-de-relecture/` : les
[consignes pour la personne](seance-de-relecture/consignes.md), la
[grille d'observation](seance-de-relecture/grille.md) et la
[conduite de la séance, pour le mainteneur](seance-de-relecture/conduite.md).

## Ce que chaque écran affiche

Dans cet ordre : « Étape N sur 9 », le titre, ce qui va se passer, « Ce que vous avez à faire : … »,
« Durée : … » quand le geste dure, les boutons, « Étape suivante : titre de l'étape. », puis un
repli « Où suis-je ? » qui liste les neuf étapes. Le bouton qui fait passer à l'étape suivante
s'appelle « Continuer : … ». Si un code de récupération devait apparaître ailleurs que sur sa
feuille, il serait remplacé par « (code masqué) ».

Au clavier, le premier appui sur la touche Tab fait apparaître en haut de la page un lien « Aller au
parcours », qui mène directement au titre de l'étape.

Dans « Où suis-je ? », chaque étape porte l'une de ces mentions :

- étape passée
- vous êtes ici
- à venir
- passée sans rien révoquer
- non jouée sur cet appareil
- non jouée sur cet appareil : le coffre y a été restauré

### Écran : Préparation

> RailsBox Vault vérifie ce que cet appareil contient déjà.
>
> Ce que vous avez à faire : Rien : patientez quelques secondes.

## Ce que l'écran d'entrée dit avant l'étape 1

Au-dessus du titre de l'étape 1, la page dit une phrase, trois garanties, puis ce que cette version
**ne promet pas**. Les limites ne sont pas repliées : elles se lisent sans cliquer. Elles ne
reviennent pas à l'écran « Rouvrir votre coffre ».

> Votre application, chez vous : elle s'ouvre comme un site, mais tourne entièrement sur cet
> appareil, sans serveur.

- **Elle tourne sur cet appareil.** Tout se passe dans ce navigateur : aucun serveur ne fait le
  travail à votre place.
- **Vos données restent ici, chiffrées.** Rien n'est lisible sans votre secret, et rien ne quitte
  l'appareil sauf la sauvegarde que vous demandez.
- **Une fois ouverte, elle continue sans Internet.** Si la connexion se coupe, vous continuez à
  travailler. Pour rouvrir l'application ou recharger la page, il faut une connexion.

### Ce que cette version ne promet pas

- **Chrome ou Edge seulement.** Utilisez Chrome ou Edge récents, sur ordinateur. Dans Firefox,
  l'application ne démarre pas. Safari n'est pas pris en charge.
- **Un premier démarrage d'environ une minute.** Le premier démarrage dure de 47 à 51 secondes à 50
  Mbit/s, et environ 180 secondes à 10 Mbit/s, sur nos tests. Sur un portable modeste ou un
  téléphone, ce n'est pas mesuré.
- **Un gros téléchargement.** Le premier démarrage télécharge environ 200 Mo. Évitez une connexion
  limitée en volume.
- **Beaucoup de mémoire.** L'application réserve 512 Mo pour elle seule. Le navigateur a dépassé 1,5
  Go au plus fort du démarrage, au-delà de la cible de 1,2 Go. Fermez vos autres onglets.
- **Données non sensibles seulement.** N'y mettez aucune donnée réelle ni sensible. Cette version
  sert à essayer, pas à garder des secrets.
- **Une application non signée.** Sans lien de distribution signée, rien ne prouve que le code reçu
  vient bien de son auteur. Ouvrez l'application depuis son lien signé lorsqu'il existe.
- **Une connexion pour ouvrir l'application.** Il faut Internet au premier démarrage, puis à chaque
  réouverture de l'application. Sans connexion, votre coffre s'ouvre, mais l'application ne
  s'affiche pas.

Lien affiché sous la liste :
[Les chiffres et leurs sources](https://github.com/pinfada/railsbox-vault/blob/main/docs/limites-de-cette-version.md).

## Étape 1 sur 9 — Créer votre coffre

### Écran : Ce coffre ne peut pas être ouvert ici

> RailsBox Vault a trouvé sur cet appareil un coffre qu'il ne peut pas ouvrir.
>
> Ce que vous avez à faire : Suivez les indications du message ci-dessous.

### Écran : Le stockage du navigateur ne répond pas pour l'instant

> RailsBox Vault ne peut pas lire ce que cet appareil contient : le navigateur ne répond pas pour
> l'instant, et la cause n'est pas établie. Rien n'est proposé tant qu'il ne répond pas, pour ne pas
> vous faire créer un coffre à la place de celui que vous avez peut-être déjà.
>
> Ce que vous avez à faire : Cliquez sur « Réessayer ».

Boutons et champs : « Réessayer ».

### Écran : Cette application n'est pas disponible

> L'application demandée n'est pas disponible à cette adresse. Aucun coffre n'a été créé et aucune
> autre application n'est proposée à sa place.
>
> Ce que vous avez à faire : Vérifiez le lien auprès de l'éditeur, ou fermez cet onglet.

### Écran : Créer votre coffre

> Votre coffre garde une application et ses données sur cet appareil, dans ce navigateur, protégées
> par votre secret. Pour ouvrir une application précise, utilisez le lien « Ouvrir dans un coffre »
> fourni par son éditeur. Cette version est expérimentale : utilisez uniquement des données d'essai.
> La protection dépend aussi du navigateur et de la version de RailsBox Vault que vous utilisez.
>
> Ce que vous avez à faire : Cliquez sur « Commencer » pour créer un coffre, ou sur « J'ai déjà une
> sauvegarde » si vous avez un fichier de sauvegarde.

Boutons et champs : « Commencer », « J'ai déjà une sauvegarde ».

Lorsque le coffre est créé depuis un lien de distribution signée (« Éditeur vérifié ») :

> Éditeur : github.com/owner/repo (dépôt n° N).
>
> Version : vX.Y.Z — publiée par .github/workflows/ouvrir-dans-un-coffre.yml.
>
> Ce coffre n'acceptera que les versions publiées par ce dépôt. Vérifiez que c'est bien celui de
> l'application que vous voulez.
>
> La coquille de ce coffre vient de https://origine-du-coffre. Ce coffre fait confiance à cette
> origine pour son code ; il ne lui fait plus confiance pour les versions de l'application.

Messages qui peuvent s'afficher sur cet écran :

- Dans cette version de RailsBox Vault, l'application ne démarre pas dans Firefox : elle y
  fonctionne environ six fois plus lentement, et son démarrage n'a jamais abouti. Pour travailler
  dans l'application, utilisez Chrome ou Edge récents. (seulement dans Firefox)

**Questions**

1. Après avoir lu cet écran, pouvez-vous dire avec vos mots ce qu'est « un coffre » ?

   _Votre réponse :_

2. Savez-vous sur quel bouton cliquer si vous avez déjà une sauvegarde ?

   _Votre réponse :_

3. Un mot vous a-t-il arrêté ou inquiété ? Lequel ?

   _Votre réponse :_

## Étape 2 sur 9 — Choisir comment l'ouvrir

### Écran : Choisir comment l'ouvrir

> Vous choisissez le secret qui ouvrira votre coffre. Le plus simple est une phrase : plusieurs
> mots, faciles à retenir pour vous et difficiles à deviner pour les autres. Le coffre est créé dès
> que vous cliquez.
>
> Ce que vous avez à faire : Tapez votre phrase, puis cliquez sur « Créer mon coffre ».
>
> Durée : Après votre clic, le coffre fait un calcul volontairement lent, pour qu'on ne puisse pas
> deviner votre phrase en essayant. Comptez environ 2 secondes (dans Firefox : « environ 4 secondes
> ») sur ce navigateur ; plus sur un appareil lent ou occupé. L'onglet peut sembler figé : ne le
> fermez pas.

Boutons et champs : « Votre phrase » (champ), « Créer mon coffre » ou « Ouvrir mon coffre », « Créer
mon coffre avec une passkey » ou « Ouvrir mon coffre avec ma passkey ».

Sous le champ « Votre phrase », selon ce qui est tapé :

- Au moins 12 caractères hors espaces de bord sont nécessaires. Choisissez plusieurs mots sans lien
  entre eux, ou un secret généré par votre gestionnaire de mots de passe.
- Phrase trop prévisible : évitez les répétitions et les suites. Choisissez plusieurs mots sans lien
  entre eux, ou un secret généré par votre gestionnaire de mots de passe.
- Longueur suffisante (N caractères). La longueur seule ne garantit pas la robustesse. Choisissez
  plusieurs mots sans lien entre eux, ou un secret généré par votre gestionnaire de mots de passe.

Messages qui peuvent s'afficher sur cet écran :

- Dans cette version de RailsBox Vault, l'application ne démarre pas dans Firefox : elle y
  fonctionne environ six fois plus lentement, et son démarrage n'a jamais abouti. Pour travailler
  dans l'application, utilisez Chrome ou Edge récents. (seulement dans Firefox)
- Ce navigateur connaît les passkeys (empreinte, visage, code de l'appareil ou clé de sécurité).
  Toutes ne savent pas protéger un coffre : si la vôtre ne le sait pas, RailsBox Vault vous le dira,
  et vous pourrez utiliser une phrase.
- Ouverture en cours… Ne fermez pas l'onglet.
- Votre coffre est ouvert.

**Questions**

1. Comprenez-vous que le coffre est créé dès le clic, et qu'il faudra retenir la phrase ?

   _Votre réponse :_

2. L'annonce de durée (« l'onglet peut sembler figé ») vous aurait-elle évité de fermer la page ?

   _Votre réponse :_

3. La phrase sur les passkeys est-elle claire, ou vaudrait-il mieux ne pas en parler ?

   _Votre réponse :_

## Étape 3 sur 9 — Ouvrir votre coffre

Une fois votre coffre ouvert, vous pouvez démarrer l'application à l'étape 4.

**Questions**

1. Quel moyen vous permet de rouvrir le coffre dès maintenant ?

   _Votre réponse :_

2. Savez-vous comment passer à l'application une fois le coffre ouvert ?

   _Votre réponse :_

3. À quel moment le coffre vous propose-t-il d'enregistrer un code de récupération ?

   _Votre réponse :_

## Étape 4 sur 9 — Travailler dans l'application

### Écran : Travailler dans l'application

> L'application s'exécute entièrement dans votre navigateur. Ce que vous y écrivez est enregistré
> dans votre coffre, sur cet appareil.
>
> Ce que vous avez à faire : Cliquez sur « Démarrer l'application », attendez qu'elle s'affiche,
> puis utilisez-la. Quand vous avez fini, passez à l'étape suivante.
>
> Durée : Le premier démarrage installe l'application : comptez environ une minute sur une connexion
> rapide, jusqu'à trois minutes sur une ligne lente. Les démarrages suivants prennent quelques
> secondes. Pendant ce temps, l'onglet peut sembler figé : ne le fermez pas. Le bouton s'efface dès
> le premier clic, et la progression s'affiche à sa place.

Boutons et champs : « Démarrer l'application », « Reprendre l'installation » (seulement si une
installation a été interrompue), « Sauvegarder d'abord », « Mettre à jour l'application » et « Plus
tard » (seulement quand une nouvelle version de l'application est proposée), « Reprendre la mise à
jour » à la place de « Mettre à jour l'application » (seulement quand une mise à jour a été
commencée et n'est pas terminée), la version de l'application, en une ligne discrète, l'application
elle-même, une fois démarrée, « Continuer : » suivi du titre de l'étape suivante.

Dès que le démarrage commence, les explications ci-dessus se replient sous « Aide pour cette étape »
(un clic ou la touche Entrée les rouvre) et le bouton « Démarrer l'application » s'efface : pendant
le démarrage, la progression est seule à parler, et rien ne bouge plus sous votre main.
L'application s'affiche ensuite près du haut de la page. Au-dessus d'elle, un repli « Détails du
relais applicatif » contient des informations techniques, qu'il n'est pas utile d'ouvrir.

Messages qui peuvent s'afficher sur cet écran :

- L'application n'est pas encore démarrée : elle s'affichera ici quand vous aurez cliqué sur «
  Démarrer l'application ».
- Votre application démarre sur cet appareil. Rien n'est envoyé sur Internet.
- Démarrage en cours depuis NaN minutes, sur environ deux minutes. Le démarrage avance : le coffre a
  répondu N fois. (la phrase dit en plus l'étape en cours : « Étape en cours : préparation de
  l'application. », « Étape en cours : téléchargement de l'application. » ou « Étape en cours :
  démarrage de l'application. Cela prend du temps, car un ordinateur complet démarre dans votre
  navigateur. »)
- Le démarrage avance : le coffre a répondu N fois.
- Le démarrage commence : le coffre n'a pas encore répondu.
- L'application est démarrée.
- Hors connexion, version du 7 novembre 2026.
- L'application est affichée.
- La page prépare l'affichage de l'application. La suite apparaît ici dès que c'est prêt.
- L'application n'est pas encore démarrée : la page prépare son affichage.
- L'application ne peut pas s'afficher pour le moment : l'adresse dont elle a besoin ne répond pas.
  Vos données restent dans votre coffre, sur cet appareil. Vérifiez votre connexion. Quand elle est
  revenue, cliquez sur « Recharger la page », puis rouvrez votre coffre.
- Vérifiez votre connexion, puis cliquez sur « Recharger la page ». Il est inutile de démarrer
  l'application avant.
- L'application ne s'affiche pas : son adresse ne répond pas. Le message affiché sur cette page dit
  quoi faire.
- Reprise de l'installation en cours… Ne fermez pas l'onglet.
- Une nouvelle version de l'application est disponible : B. Votre coffre utilise la version A. La
  mise à jour transforme vos données pour la nouvelle version, au démarrage, dans votre navigateur :
  comptez environ trois à quatre minutes, et ne fermez pas l'onglet. Rien ne se fait sans vous :
  avant de mettre à jour, faites une sauvegarde — si quelque chose se passait mal, elle rouvrira
  votre coffre tel qu'il est aujourd'hui. — ou, sans migration — Une nouvelle version de
  l'application est disponible : B. Votre coffre utilise la version A. La mise à jour ne change pas
  vos données ; seul le code de l'application change : comptez environ trois à quatre minutes. Rien
  ne se fait sans vous : avant de mettre à jour, faites une sauvegarde — si quelque chose se passait
  mal, elle rouvrira votre coffre tel qu'il est aujourd'hui.
- « Plus tard » garde votre version actuelle : « Démarrer l'application » l'ouvre (comptez jusqu'à
  environ trois minutes), et la mise à jour vous sera proposée à la prochaine ouverture.
- Cette adresse ne sert plus votre version actuelle : pour démarrer l'application ici, il faut la
  mettre à jour. Vos données restent intactes tant que vous ne le faites pas.
- Mise à jour en cours : comptez environ trois à quatre minutes, et ne fermez pas l'onglet. Si la
  page se fermait, vos données seraient retrouvées telles qu'avant ou telles qu'après la mise à
  jour, jamais entre les deux.
- L'application est à jour : version N.
- Une mise à jour de votre application a été commencée et n'est pas terminée. Vos données sont
  intactes. Pour retrouver votre application, reprenez la mise à jour.
- Vous pouvez d'abord faire une sauvegarde : elle contiendra vos données telles qu'elles sont, mise
  à jour inachevée comprise, et se rouvrira avec la version V de l'application ou une plus récente.
  La reprise prend environ trois à quatre minutes ; ne fermez pas l'onglet.
- Mettre à jour l'application
- Reprendre la mise à jour
- Mise à jour en cours depuis N seconde(s), sur environ trois à quatre minutes. Étape en cours :
  démarrage de l'application. Cela prend du temps, car un ordinateur complet démarre dans votre
  navigateur.
- Démarrage de votre version actuelle depuis N seconde(s) ; comptez jusqu'à environ trois minutes.
  Étape en cours : démarrage de l'application. Cela prend du temps, car un ordinateur complet
  démarre dans votre navigateur.
- Étape en cours : téléchargement de l'application.
- Étape en cours : préparation de l'application.
- Étape en cours : démarrage de l'application. Cela prend du temps, car un ordinateur complet
  démarre dans votre navigateur.
- Étape en cours : mise à jour de vos données — surtout, ne fermez pas l'onglet.
- Version de l'application : V.
- L'application ne peut pas démarrer à cette adresse : lisez le message affiché sur cette page.
  Votre coffre reste intact, et vous pouvez le sauvegarder ou le verrouiller.
- Cliquez sur « Reprendre la mise à jour », puis attendez que l'application s'affiche.
- Durée : La mise à jour prend environ trois à quatre minutes : l'application est téléchargée,
  démarrée, puis vos données sont mises à jour ; la progression dit l'étape en cours. Garder votre
  version actuelle avec « Plus tard » peut prendre jusqu'à environ trois minutes : l'application
  (environ 200 Mo) est téléchargée de nouveau, puis elle redémarre entièrement.
- Durée : La reprise de la mise à jour prend environ trois à quatre minutes : l'application est
  téléchargée, démarrée, puis la mise à jour de vos données se termine ; la progression dit l'étape
  en cours.
- L'application n'est pas encore démarrée : elle s'affichera ici quand vous aurez cliqué sur «
  Reprendre la mise à jour ».
- L'application ne peut pas démarrer à cette adresse : le message affiché sur cette page dit
  pourquoi, et ce que vous pouvez faire.
- Cliquez sur « Reprendre l'installation », puis attendez que l'application s'affiche. Votre coffre
  reste intact, et vous pouvez aussi le verrouiller.
- L'application n'est pas encore installée : elle s'affichera ici quand vous aurez cliqué sur «
  Reprendre l'installation ».

### Écran : Votre application

> La visite est finie. L'application s'exécute entièrement dans votre navigateur. Ce que vous y
> écrivez est enregistré dans votre coffre, sur cet appareil. Vos gestes de tous les jours sont sur
> cet écran : verrouiller le coffre quand vous avez fini, le sauvegarder de temps en temps, et
> révoquer les autres moyens de l'ouvrir si l'un d'eux a pu être vu. Ce que la révocation retirerait
> est écrit au-dessus du bouton : cela dépend du moyen avec lequel vous avez ouvert ce coffre.
>
> Ce que vous avez à faire : Cliquez sur « Démarrer l'application », attendez qu'elle s'affiche,
> puis utilisez-la. Quand vous avez fini, cliquez sur « Verrouiller mon coffre ».
>
> Durée : Le démarrage prend en général moins de trente secondes. Si l'application doit être
> installée de nouveau, comptez environ une minute. Le bouton s'efface dès le premier clic, et la
> progression s'affiche à sa place.

Boutons et champs : « Démarrer l'application », « Reprendre l'installation » (seulement si une
installation a été interrompue), « Sauvegarder d'abord », « Mettre à jour l'application » et « Plus
tard » (seulement quand une nouvelle version de l'application est proposée), « Reprendre la mise à
jour » à la place de « Mettre à jour l'application » (seulement quand une mise à jour a été
commencée et n'est pas terminée), « Verrouiller mon coffre », la version de l'application, en une
ligne discrète, l'application elle-même, une fois démarrée, « Sauvegarder mon coffre », «
Enregistrer la sauvegarde » (lien), « Code de récupération que vous gardez » (champ), « Retirer les
autres codes de récupération » (visible dès deux feuilles), « Nouvelle phrase » (champ), « Choisir
une nouvelle phrase », « Ajouter une passkey », « Révoquer tous les autres moyens d'ouvrir ce coffre
».

Dès que le démarrage commence, les explications ci-dessus se replient sous « Aide pour cette étape »
(un clic ou la touche Entrée les rouvre) et le bouton « Démarrer l'application » s'efface : pendant
le démarrage, la progression est seule à parler, et rien ne bouge plus sous votre main.
L'application s'affiche ensuite près du haut de la page. Au-dessus d'elle, un repli « Détails du
relais applicatif » contient des informations techniques, qu'il n'est pas utile d'ouvrir.

Messages qui peuvent s'afficher sur cet écran :

- L'application n'est pas encore démarrée : elle s'affichera ici quand vous aurez cliqué sur «
  Démarrer l'application ».
- Démarrage en cours depuis NaN minutes, sur environ deux minutes. Le démarrage avance : le coffre a
  répondu N fois. (la phrase dit en plus l'étape en cours : « Étape en cours : préparation de
  l'application. », « Étape en cours : téléchargement de l'application. » ou « Étape en cours :
  démarrage de l'application. Cela prend du temps, car un ordinateur complet démarre dans votre
  navigateur. »)
- L'application est démarrée.
- Hors connexion, version du 7 novembre 2026.
- Une nouvelle version de l'application est disponible : B. Votre coffre utilise la version A. La
  mise à jour transforme vos données pour la nouvelle version, au démarrage, dans votre navigateur :
  comptez environ trois à quatre minutes, et ne fermez pas l'onglet. Rien ne se fait sans vous :
  avant de mettre à jour, faites une sauvegarde — si quelque chose se passait mal, elle rouvrira
  votre coffre tel qu'il est aujourd'hui. — ou, sans migration — Une nouvelle version de
  l'application est disponible : B. Votre coffre utilise la version A. La mise à jour ne change pas
  vos données ; seul le code de l'application change : comptez environ trois à quatre minutes. Rien
  ne se fait sans vous : avant de mettre à jour, faites une sauvegarde — si quelque chose se passait
  mal, elle rouvrira votre coffre tel qu'il est aujourd'hui.
- « Plus tard » garde votre version actuelle : « Démarrer l'application » l'ouvre (comptez jusqu'à
  environ trois minutes), et la mise à jour vous sera proposée à la prochaine ouverture.
- Cette adresse ne sert plus votre version actuelle : pour démarrer l'application ici, il faut la
  mettre à jour. Vos données restent intactes tant que vous ne le faites pas.
- Mise à jour en cours : comptez environ trois à quatre minutes, et ne fermez pas l'onglet. Si la
  page se fermait, vos données seraient retrouvées telles qu'avant ou telles qu'après la mise à
  jour, jamais entre les deux.
- L'application est à jour : version N.
- Une mise à jour de votre application a été commencée et n'est pas terminée. Vos données sont
  intactes. Pour retrouver votre application, reprenez la mise à jour.
- Vous pouvez d'abord faire une sauvegarde : elle contiendra vos données telles qu'elles sont, mise
  à jour inachevée comprise, et se rouvrira avec la version V de l'application ou une plus récente.
  La reprise prend environ trois à quatre minutes ; ne fermez pas l'onglet.
- Mettre à jour l'application
- Reprendre la mise à jour
- Mise à jour en cours depuis N seconde(s), sur environ trois à quatre minutes. Étape en cours :
  démarrage de l'application. Cela prend du temps, car un ordinateur complet démarre dans votre
  navigateur.
- Démarrage de votre version actuelle depuis N seconde(s) ; comptez jusqu'à environ trois minutes.
  Étape en cours : démarrage de l'application. Cela prend du temps, car un ordinateur complet
  démarre dans votre navigateur.
- Étape en cours : téléchargement de l'application.
- Étape en cours : préparation de l'application.
- Étape en cours : démarrage de l'application. Cela prend du temps, car un ordinateur complet
  démarre dans votre navigateur.
- Étape en cours : mise à jour de vos données — surtout, ne fermez pas l'onglet.
- Version de l'application : V.
- L'application ne peut pas démarrer à cette adresse : lisez le message affiché sur cette page.
  Votre coffre reste intact, et vous pouvez le sauvegarder ou le verrouiller.
- Cliquez sur « Reprendre la mise à jour », puis attendez que l'application s'affiche.
- Durée : La mise à jour prend environ trois à quatre minutes : l'application est téléchargée,
  démarrée, puis vos données sont mises à jour ; la progression dit l'étape en cours. Garder votre
  version actuelle avec « Plus tard » peut prendre jusqu'à environ trois minutes : l'application
  (environ 200 Mo) est téléchargée de nouveau, puis elle redémarre entièrement.
- Durée : La reprise de la mise à jour prend environ trois à quatre minutes : l'application est
  téléchargée, démarrée, puis la mise à jour de vos données se termine ; la progression dit l'étape
  en cours.
- L'application n'est pas encore démarrée : elle s'affichera ici quand vous aurez cliqué sur «
  Reprendre la mise à jour ».
- L'application ne peut pas démarrer à cette adresse : le message affiché sur cette page dit
  pourquoi, et ce que vous pouvez faire.
- Cliquez sur « Reprendre l'installation », puis attendez que l'application s'affiche. Votre coffre
  reste intact, et vous pouvez aussi le verrouiller.
- L'application n'est pas encore installée : elle s'affichera ici quand vous aurez cliqué sur «
  Reprendre l'installation ».
- Verrouillage en cours… Ne fermez pas l'onglet.
- Sauvegarde en cours… Ne fermez pas l'onglet.
- Votre sauvegarde fera environ 512 Mo. Prévoyez un support qui peut la recevoir (une clé USB ou un
  dossier synchronisé, plutôt qu'une pièce jointe de courriel).
- Sauvegarde prête. Votre navigateur l'enregistre, en général dans votre dossier Téléchargements,
  sous un nom qui commence par « coffre- » suivi de la date ; si rien ne s'est enregistré, cliquez
  sur « Enregistrer la sauvegarde ».
- Sauvegarde de 512 Mo enregistrée dans votre dossier de téléchargements, sous un nom qui commence
  par « coffre- » suivi de la date. Si rien ne s'est enregistré, cliquez sur « Enregistrer la
  sauvegarde ».
- L'application a été arrêtée pour la sauvegarde.
- Votre application redémarre.
- Votre sauvegarde est faite. Fichier absent ? Ouvrez « Coffre », puis « Enregistrer la sauvegarde
  ».
- N autre(s) code(s) de récupération retiré(s). Votre phrase et votre passkey sont restées intactes.
  Nouveau numéro de feuille à noter sur la feuille que vous gardez : V.
- Aucun autre code de récupération n'ouvrait ce coffre. Nouveau numéro de feuille à noter sur votre
  feuille : V.
- Vous pouvez ajouter une passkey (empreinte, visage, code de l'appareil ou clé de sécurité) pour
  ouvrir ce coffre au quotidien.
- Nouvelle phrase enregistrée : votre coffre s'ouvrira aussi avec elle. Nouveau numéro de feuille à
  noter sur votre feuille : N.
- Passkey ajoutée : votre coffre s'ouvrira aussi avec elle. Nouveau numéro de feuille à noter sur
  votre feuille : N.
- N moyen(s) retiré(s). Nouveau numéro de feuille à noter sur votre feuille : V. — ou, pour un seul
  moyen — 1 moyen(s) retiré(s). Nouveau numéro de feuille à noter sur votre feuille : V.

### Écran : Travailler dans l'application

> Dans cette version de RailsBox Vault, l'application ne démarre pas dans Firefox : elle y
> fonctionne environ six fois plus lentement, et son démarrage n'a jamais abouti. Pour travailler
> dans l'application, utilisez Chrome ou Edge récents.
>
> Ce que vous avez à faire : Ouvrez RailsBox Vault dans Chrome ou Edge récents, et créez-y un coffre
> ou restaurez-y une sauvegarde. Ici, votre coffre reste protégé, et « Continuer » poursuit la
> visite.

Boutons et champs : « Verrouiller mon coffre », « Continuer : » suivi du titre de l'étape suivante.

**Questions**

1. L'attente de deux minutes est-elle annoncée assez clairement pour que vous patientiez ?

   _Votre réponse :_

2. La progression affichée pendant le démarrage vous rassure-t-elle ?

   _Votre réponse :_

3. Comprenez-vous que ce que vous écrivez reste sur cet appareil ?

   _Votre réponse :_

## Enregistrer et vérifier le code de récupération

Après la première utilisation de l'application, le coffre propose d'enregistrer le code.

> Tant que vous n'avez pas enregistré et vérifié votre code de récupération, votre phrase est le
> seul moyen d'ouvrir le coffre sur lequel vous pouvez compter.
>
> Tant que vous n'avez pas enregistré et vérifié votre code de récupération, gardez votre passkey
> pour rouvrir le coffre.
>
> Tant que vous n'avez pas enregistré et vérifié votre code de récupération, gardez votre phrase et
> votre passkey pour rouvrir le coffre.
>
> Enregistrez et vérifiez votre code de récupération.
>
> Enregistrer mon code de récupération
>
> Vérifier mon code de récupération
>
> Choisir un autre moyen d'ouvrir mon coffre

Quand une sauvegarde a été demandée sans code vérifié, ces écrans disent aussi :

> Avant de sauvegarder, recevez votre code de récupération et vérifiez-le : sur un autre appareil,
> la sauvegarde s'ouvre avec un code.
>
> Avant de sauvegarder, vérifiez le code noté sur votre feuille. Vous pourrez ensuite cliquer sur «
> Sauvegarder mon coffre ».
>
> Votre code est vérifié. Cliquez sur « Sauvegarder mon coffre ».

### Écran : Recevoir votre code de récupération

> Si vous oubliez votre phrase, seul un code de récupération pourra rouvrir votre coffre. Sans lui,
> une phrase oubliée est un coffre perdu, et personne ne peut vous aider. Ce code ne s'affichera
> QU'UNE SEULE FOIS : préparez une feuille de papier et un stylo avant de cliquer.
>
> Ce que vous avez à faire : Quand vous êtes prêt à écrire, cliquez sur « Afficher mon code de
> récupération ».

Boutons et champs : le compte des codes de récupération que ce coffre porte déjà, « Afficher mon
code de récupération », « Revenir : j'ai toujours ma feuille » (seulement quand la personne a dit ne
plus l'avoir), « Révoquer tous les autres moyens d'ouvrir ce coffre », « Revenir à mon application
».

Messages qui peuvent s'afficher sur cet écran :

- Ce coffre porte déjà N codes de récupération. En afficher un nouveau n'efface aucun des précédents
  : tous ouvrent ce coffre tant que vous n'en retirez aucun. Une sauvegarde faite avant ce nouveau
  code ne le connaît pas : refaites-en une à l'étape 6. Si vous avez retrouvé votre feuille, cliquez
  sur « Revenir : j'ai toujours ma feuille ».

### Écran : Recopier votre code de récupération

> Voici votre code. Il ne sera plus jamais affiché, et rien sur cet appareil n'en garde de copie.
> Recopiez-le à la main, avec le numéro de feuille, et rangez la feuille ailleurs que près de cet
> appareil.
>
> Ce que vous avez à faire : Recopiez le code et le numéro de feuille, puis cliquez sur « J'ai
> recopié mon code ».

Boutons et champs : « Votre code de récupération : » suivi du code, « J'ai recopié mon code ».

Messages qui peuvent s'afficher sur cet écran :

- Numéro de feuille à noter à côté du code : N. Recopiez les 7 groupes de 4 symboles exactement. Ce
  code ne sera plus jamais affiché.

### Écran : Vérifier votre code de récupération

> Pour être sûr que votre feuille est juste, vous allez vous en servir : verrouillez votre coffre,
> puis rouvrez-le avec le code que vous venez de recopier. Le code quitte alors cette page. Si vous
> vous êtes trompé en recopiant, votre phrase le rouvre, et rien n'est perdu.
>
> Ce que vous avez à faire : Cliquez sur « Verrouiller mon coffre », puis ouvrez-le avec le code de
> votre feuille. Si vous n'avez pas fini de recopier, cliquez d'abord sur « Revoir mon code ».
>
> Durée : Le verrouillage prend quelques secondes.

Boutons et champs : « Revoir mon code », « Verrouiller mon coffre ».

Messages qui peuvent s'afficher sur cet écran :

- Verrouillage en cours… Ne fermez pas l'onglet.

### Écran : Vérifier votre code de récupération

> Un code de récupération a déjà été affiché pour ce coffre, et il ne sera plus jamais réaffiché :
> il n'existe que sur votre feuille. Pour continuer, ouvrez votre coffre avec ce code, en le lisant
> sur votre feuille — c'est ainsi que l'on vérifie que votre feuille est juste. Sur cet appareil,
> cela ne vous est demandé qu'une fois : ensuite, votre phrase suffit, tant que vous ne l'avez pas
> révoquée.
>
> Ce que vous avez à faire : Si vous avez votre feuille : tapez le code, puis cliquez sur « Ouvrir
> mon coffre avec le code ».
>
> Replié sous « Je n'ai plus ma feuille » : Si vous n'avez plus cette feuille, cliquez sur « Je n'ai
> plus cette feuille — afficher un nouveau code » : un coffre VERROUILLÉ n'affiche aucun code, vous
> l'ouvrirez donc d'abord avec votre phrase, et un nouveau code vous sera proposé ensuite. L'ancien
> code continue d'ouvrir ce coffre tant que personne ne le retire. Si vous n'avez ni la feuille ni
> la phrase et que vous n'avez encore rien mis dans ce coffre, abandonnez-le : dans les réglages du
> navigateur, effacez les données de ce site, rechargez la page, puis créez un nouveau coffre. Si
> vous avez déjà mis des données dans ce coffre, n'effacez rien et demandez de l'aide.

Boutons et champs : « Code de récupération » (champ), « Ouvrir mon coffre avec le code », « Je n'ai
plus cette feuille — afficher un nouveau code ».

Messages qui peuvent s'afficher sur cet écran :

- N symbole sur 28.
- Code complet : aucune faute de recopie détectée.
- Il y a une faute de recopie : relisez votre feuille, symbole par symbole.
- Ouverture en cours… Ne fermez pas l'onglet.
- Votre feuille est juste : son code a ouvert votre coffre. Gardez-la bien, loin de cet appareil.
- Votre coffre est ouvert.

### Écran : Vérifier votre code de récupération

> Un code de récupération a déjà été affiché pour ce coffre, et il ne sera plus jamais réaffiché :
> il n'existe que sur votre feuille. Pour continuer, ouvrez votre coffre avec ce code, en le lisant
> sur votre feuille — c'est ainsi que l'on vérifie que votre feuille est juste. Sur cet appareil,
> cela ne vous est demandé qu'une fois : ensuite, votre phrase suffit, tant que vous ne l'avez pas
> révoquée.
>
> Ce que vous avez à faire : Si vous avez votre feuille : cliquez sur « Verrouiller mon coffre »,
> puis ouvrez le coffre avec le code que vous y avez recopié.
>
> Replié sous « Je n'ai plus ma feuille » : Si vous n'avez plus cette feuille, cliquez sur « Je n'ai
> plus cette feuille — afficher un nouveau code » : un nouveau code sera affiché, une seule fois, et
> vous le recopierez sur une feuille neuve. L'ancien code continue d'ouvrir ce coffre tant que
> personne ne le retire. Si quelqu'un d'autre a vu votre feuille, cliquez aussi sur « Je n'ai plus
> cette feuille », puis, avant d'afficher un nouveau code, sur « Révoquer tous les autres moyens
> d'ouvrir ce coffre » : les anciens codes seront retirés.
>
> Durée : Le verrouillage prend quelques secondes.

Boutons et champs : le compte des codes de récupération que ce coffre porte déjà, « Je n'ai plus
cette feuille — afficher un nouveau code », « Verrouiller mon coffre », « Revenir à mon application
».

Messages qui peuvent s'afficher sur cet écran :

- Verrouillage en cours… Ne fermez pas l'onglet.
- Ce coffre porte déjà N codes de récupération. En afficher un nouveau n'efface aucun des précédents
  : tous ouvrent ce coffre tant que vous n'en retirez aucun. Une sauvegarde faite avant ce nouveau
  code ne le connaît pas : refaites-en une à l'étape 6. Si vous avez retrouvé votre feuille, cliquez
  sur « Revenir : j'ai toujours ma feuille ».

**Questions**

1. Avant de cliquer, avez-vous compris que le code ne s'affichera qu'une fois ?

   _Votre réponse :_

2. Savez-vous ce qu'il faut recopier (le code et le numéro de feuille) et où ranger la feuille ?

   _Votre réponse :_

3. Si votre code a été mal recopié, savez-vous comment rouvrir le coffre et demander une nouvelle
   feuille ?

   _Votre réponse :_

## Étape 5 sur 9 — Verrouiller et rouvrir

### Écran : Verrouiller votre coffre

> Verrouiller arrête l'application, enregistre tout, et referme le coffre : plus rien n'est lisible
> sans votre secret. La page se recharge ensuite. Le coffre se verrouille aussi tout seul après un
> moment sans activité.
>
> Ce que vous avez à faire : Cliquez sur « Verrouiller mon coffre », puis rouvrez-le avec votre
> phrase.
>
> Durée : Le verrouillage prend quelques secondes.

Boutons et champs : « Verrouiller mon coffre », la version de l'application, en une ligne discrète,
l'application elle-même, une fois démarrée, « Revenir à mon application ».

Messages qui peuvent s'afficher sur cet écran :

- Verrouillage en cours… Ne fermez pas l'onglet.

### Écran : Rouvrir votre coffre

> Votre coffre est verrouillé. Il s'ouvre avec la phrase que vous avez choisie. Si vous avez noté un
> numéro de feuille sur votre feuille, tapez-le : il empêche qu'on vous rende une copie plus
> ancienne de votre coffre sans que vous le sachiez.
>
> Ce que vous avez à faire : Tapez votre phrase, puis cliquez sur « Ouvrir mon coffre ».
>
> Durée : Après votre clic, le coffre fait un calcul volontairement lent, pour qu'on ne puisse pas
> deviner votre phrase en essayant. Comptez de 2 à 20 secondes (dans Firefox : « de 4 à 20 secondes
> ») sur ce navigateur ; plus sur un appareil lent ou occupé. L'onglet peut sembler figé : ne le
> fermez pas.

Boutons et champs : « Numéro de feuille noté sur votre feuille (facultatif) » (champ), « Votre
phrase » (champ), « Créer mon coffre » ou « Ouvrir mon coffre », « Créer mon coffre avec une passkey
» ou « Ouvrir mon coffre avec ma passkey », « J'ai oublié ma phrase : utiliser mon code de
récupération ».

Sous le champ « Votre phrase », selon ce qui est tapé :

- Saisissez la phrase utilisée lors de la création du coffre.

Messages qui peuvent s'afficher sur cet écran :

- Ce coffre s'ouvre aussi avec votre passkey.
- Ouverture en cours… Ne fermez pas l'onglet.
- Votre coffre est ouvert.

**Questions**

1. Savez-vous ce que « verrouiller » change, et que la page va se recharger ?

   _Votre réponse :_

2. Le champ « numéro de feuille » vous paraît-il utile, ou déroutant ?

   _Votre réponse :_

3. Si la phrase est refusée, le message vous rassure-t-il (rien de perdu, essais illimités) ?

   _Votre réponse :_

## Étape 6 sur 9 — Sauvegarder votre coffre

### Écran : Sauvegarder votre coffre

> Une sauvegarde est un fichier qui contient tout votre coffre, toujours protégé. L'application est
> arrêtée le temps de la sauvegarde. Le fichier est enregistré par votre navigateur, comme un
> téléchargement : gardez-en une copie ailleurs que sur cet appareil (clé USB, autre ordinateur).
>
> Ce que vous avez à faire : Cliquez sur « Sauvegarder mon coffre ». Si le navigateur ne
> l'enregistre pas tout seul, cliquez sur « Enregistrer la sauvegarde ».
>
> Durée : La sauvegarde prend de quelques secondes à quelques minutes, selon la taille du coffre et
> l'appareil. Ne fermez pas l'onglet.

Boutons et champs : « Sauvegarder mon coffre », « Enregistrer la sauvegarde » (lien), « Continuer :
» suivi du titre de l'étape suivante, « Revenir à mon application ».

Messages qui peuvent s'afficher sur cet écran :

- Votre sauvegarde fera environ 512 Mo. Prévoyez un support qui peut la recevoir (une clé USB ou un
  dossier synchronisé, plutôt qu'une pièce jointe de courriel).
- Sauvegarde en cours… Ne fermez pas l'onglet.
- Sauvegarde prête. Votre navigateur l'enregistre, en général dans votre dossier Téléchargements,
  sous un nom qui commence par « coffre- » suivi de la date ; si rien ne s'est enregistré, cliquez
  sur « Enregistrer la sauvegarde ».
- Sauvegarde de 512 Mo enregistrée dans votre dossier de téléchargements, sous un nom qui commence
  par « coffre- » suivi de la date. Si rien ne s'est enregistré, cliquez sur « Enregistrer la
  sauvegarde ».
- L'application a été arrêtée pour la sauvegarde.
- Votre application redémarre.
- Votre sauvegarde est faite. Fichier absent ? Ouvrez « Coffre », puis « Enregistrer la sauvegarde
  ».

**Questions**

1. Comprenez-vous que la sauvegarde est un fichier téléchargé, à copier ailleurs ?

   _Votre réponse :_

2. Savez-vous que l'application est arrêtée pendant la sauvegarde ?

   _Votre réponse :_

3. Que feriez-vous si le téléchargement ne démarrait pas ?

   _Votre réponse :_

## Étape 7 sur 9 — Restaurer sur un autre appareil

### Écran : Restaurer sur un autre appareil

> Votre sauvegarde permet de retrouver votre coffre sur un autre appareil, dans un autre navigateur
> ou à une autre adresse. Il s'y ouvrira avec votre code de récupération. On ne restaure jamais
> par-dessus un coffre existant : faites-le là où il n'y en a pas encore.
>
> Ce que vous avez à faire : Sur l'autre appareil, ouvrez RailsBox Vault, choisissez « J'ai déjà une
> sauvegarde » et donnez le fichier. Pour continuer ici, cliquez sur le bouton ci-dessous.

Boutons et champs : « Continuer : » suivi du titre de l'étape suivante, « Revenir à mon application
».

### Écran : Restaurer une sauvegarde

> Le coffre contenu dans la sauvegarde est recopié sur cet appareil, puis vérifié. Rien n'est écrit
> si le fichier est abîmé. Le coffre restauré s'ouvre ensuite avec votre code de récupération.
>
> Ce que vous avez à faire : Choisissez le fichier de sauvegarde, puis cliquez sur « Restaurer ma
> sauvegarde sur cet appareil ».
>
> Durée : La restauration prend de quelques secondes à quelques minutes, selon la taille du coffre
> et l'appareil. Ne fermez pas l'onglet.

Boutons et champs : « Fichier de sauvegarde » (champ), « Restaurer ma sauvegarde sur cet appareil ».

Messages qui peuvent s'afficher sur cet écran :

- Restauration en cours… Ne fermez pas l'onglet.
- Sauvegarde restaurée et vérifiée. Ouvrez maintenant le coffre avec votre code — avec un code qui
  existait quand la sauvegarde a été faite.

**Questions**

1. Comprenez-vous qu'on ne restaure pas là où il y a déjà un coffre ?

   _Votre réponse :_

2. Si le fichier est abîmé, le message vous dit-il quoi faire ?

   _Votre réponse :_

3. Savez-vous avec quoi le coffre restauré s'ouvrira ensuite ?

   _Votre réponse :_

## Étape 8 sur 9 — Récupérer votre coffre avec le code

### Écran : Récupérer votre coffre avec le code

> Si vous avez oublié votre phrase, le code de récupération rouvre votre coffre. Pour vous
> entraîner, verrouillez d'abord le coffre : vous le rouvrirez avec le code.
>
> Ce que vous avez à faire : Cliquez sur « Verrouiller mon coffre ».
>
> Durée : Le verrouillage prend quelques secondes.

Boutons et champs : « Verrouiller mon coffre », « Revenir à mon application ».

Messages qui peuvent s'afficher sur cet écran :

- Verrouillage en cours… Ne fermez pas l'onglet.

### Écran : Récupérer votre coffre avec le code

> Pour vous entraîner à récupérer votre coffre, il vous faut un code de récupération.
>
> Ce que vous avez à faire : Enregistrez et vérifiez votre code. Le coffre vous le propose après la
> première utilisation de votre application.

Boutons et champs : « Revenir à mon application ».

### Écran : Récupérer votre coffre avec le code

> Le code de récupération de votre feuille rouvre votre coffre, même sans la phrase. Le numéro de
> version noté à côté du code protège contre une copie plus ancienne : tapez-le aussi.
>
> Ce que vous avez à faire : Tapez le numéro de feuille et le code de votre feuille, puis cliquez
> sur « Ouvrir mon coffre avec le code ».

Boutons et champs : « Numéro de feuille noté sur votre feuille (facultatif) » (champ), « Code de
récupération » (champ), « Ouvrir mon coffre avec le code ».

Messages qui peuvent s'afficher sur cet écran :

- N symbole sur 28.
- Code complet : aucune faute de recopie détectée.
- Il y a une faute de recopie : relisez votre feuille, symbole par symbole.
- Ouverture en cours… Ne fermez pas l'onglet.
- Votre coffre est ouvert.

**Questions**

1. Comprenez-vous que le code sert quand la phrase est oubliée ?

   _Votre réponse :_

2. Savez-vous où trouver le numéro de feuille à taper ?

   _Votre réponse :_

3. Si vous faites une faute de recopie, le message vous aide-t-il à la trouver ?

   _Votre réponse :_

## Étape 9 sur 9 — Révoquer en urgence

### Écran : Révoquer en urgence

> Cette étape est facultative : elle vous montre le geste à faire si quelqu'un connaît votre phrase
> ou a trouvé votre feuille. Révoquer retire tout ce qui ouvre ce coffre, SAUF le moyen que vous
> venez d'utiliser. Ce que la révocation retirerait est écrit au-dessus du bouton : cela dépend du
> moyen avec lequel vous avez ouvert ce coffre. Les sauvegardes déjà faites restent ouvrables par
> les anciens moyens : détruisez-les si elles risquent de tomber entre de mauvaises mains, puis
> faites une nouvelle sauvegarde.
>
> Ce que vous avez à faire : Si personne n'a vu votre phrase ni votre feuille, cliquez sur «
> Terminer sans révoquer ». Seulement si c'est nécessaire, cliquez sur « Révoquer tous les autres
> moyens d'ouvrir ce coffre », puis notez le nouveau numéro de feuille sur votre feuille.

Boutons et champs : « Terminer sans révoquer », « Révoquer tous les autres moyens d'ouvrir ce coffre
», « Revenir à mon application ».

Messages qui peuvent s'afficher sur cet écran :

- (ouvert par la phrase) Seul le moyen avec lequel vous venez d'ouvrir ce coffre — votre phrase —
  continuera de l'ouvrir. Votre passkey et vos codes de récupération ne fonctionneront plus : votre
  feuille de récupération ne servira plus à rien, créez-en une nouvelle ensuite. — ou — (ouvert par
  la passkey) Seul le moyen avec lequel vous venez d'ouvrir ce coffre — votre passkey — continuera
  de l'ouvrir. Votre phrase et vos codes de récupération ne fonctionneront plus : votre feuille de
  récupération ne servira plus à rien, créez-en une nouvelle ensuite. — ou — (ouvert par le code)
  Seul le moyen avec lequel vous venez d'ouvrir ce coffre — le code de votre feuille — continuera de
  l'ouvrir. Votre phrase et votre passkey ne fonctionneront plus sur ce coffre : seul le code de
  votre feuille l'ouvrira.
- N moyen(s) retiré(s). Nouveau numéro de feuille à noter sur votre feuille : V. — ou, pour un seul
  moyen — 1 moyen(s) retiré(s). Nouveau numéro de feuille à noter sur votre feuille : V.
- Aucun autre moyen n'ouvrait ce coffre : rien n'a été retiré, et votre feuille reste juste.

### Écran : Parcours terminé

> Vous avez fait le tour de votre coffre.
>
> Ce que vous avez à faire : Pour vous servir de votre application, cliquez sur « Revenir à mon
> application ». Pour recommencer le parcours depuis le début, effacez les données du site dans les
> réglages du navigateur : supprimer les cookies ne suffit pas.

Boutons et champs : « Revenir à mon application ».

### Écran : Parcours terminé

> Vous avez fait le tour de votre coffre.
>
> Ce que vous avez à faire : Pour vous servir de votre application, cliquez sur « Revenir à mon
> application ». Pour recommencer le parcours depuis le début, effacez les données du site dans les
> réglages du navigateur : supprimer les cookies ne suffit pas.

Boutons et champs : ce que l'état du coffre impose : lecture, modification, révocation en cours ou à
vérifier, « Revenir à mon application ».

### Écran : Parcours terminé

> Vous avez fait le tour de votre coffre.
>
> Ce que vous avez à faire : Pour vous servir de votre application, cliquez sur « Revenir à mon
> application ». Pour recommencer le parcours depuis le début, effacez les données du site dans les
> réglages du navigateur : supprimer les cookies ne suffit pas.

Boutons et champs : la fin du parcours atteinte par l'indice seul, qui ne dit que : aucun geste dans
cette séance, « Revenir à mon application ».

**Questions**

1. Savez-vous QUAND il faut révoquer (et quand il ne le faut pas) ?

   _Votre réponse :_

2. Comprenez-vous que les sauvegardes déjà faites restent ouvrables par les anciens moyens ?

   _Votre réponse :_

3. Comprenez-vous que cette étape est facultative, et ce que la révocation retire (votre phrase, si
   vous avez ouvert avec le code) ; sauriez-vous revenir à votre application ?

   _Votre réponse :_

## Ce que la page dit de la révocation d'urgence

La révocation retire des moyens d'ouvrir le coffre : elle ne se défait pas. La page la demande en
deux temps (un premier bouton ouvre la confirmation, un second envoie), et elle ne dit « révoqué »
qu'après la réponse du coffre. Chacun des messages ci-dessous dit ce qu'il affirme ; signalez tout
message qui vous paraît dire plus que ce que la page peut savoir.

### Écran : Votre coffre

> Ce que votre coffre est en train de faire, et ce que cette page en sait, est écrit ci-dessous.
>
> Ce que vous avez à faire : Lisez le message ci-dessous : il dit quoi faire.

Boutons et champs : ce que l'état du coffre impose : lecture, modification, révocation en cours ou à
vérifier, « Revenir à mon application ».

### Message « chargement »

_Ce message n'affirme rien du coffre._

> **Lecture de votre coffre**

RailsBox Vault lit ce que votre coffre contient : patientez quelques secondes.

### Message « chargement-apres-revocation »

_Ce message dit que la révocation a été faite (seulement après la réponse du coffre)._

> **Révocation faite : lecture de votre coffre**

La révocation a été faite. RailsBox Vault relit ce que votre coffre contient : patientez quelques
secondes.

### Message « modification-en-cours »

_Ce message n'affirme rien du coffre._

> **Modification de votre coffre en cours**

Votre coffre est en train d'être modifié : ne fermez pas cet onglet.

### Message « modification-en-cours-apres-revocation »

_Ce message dit que la révocation a été faite (seulement après la réponse du coffre)._

> **Modification de votre coffre en cours**

La révocation a été faite. Votre coffre est en train d'être modifié : ne fermez pas cet onglet.

### Message « relire »

_Ce message n'affirme rien du coffre._

> **Votre coffre doit être relu**

Votre coffre n'a pas pu relire ce qu'il contient : cet écran ne peut plus dire quels moyens
l'ouvrent, ni si votre feuille est toujours juste. Rouvrez votre coffre : rechargez la page, puis
ouvrez-le avec le moyen que vous avez utilisé.

### Message « relire-apres-revocation »

_Ce message dit que la révocation a été faite (seulement après la réponse du coffre)._

> **Votre coffre doit être relu**

La révocation a été faite. Mais votre coffre n'a pas pu relire ce qu'il contient : cet écran ne peut
plus dire quels moyens l'ouvrent encore, ni si votre feuille est toujours juste. Rouvrez votre
coffre : rechargez la page, puis ouvrez-le avec le moyen que vous avez utilisé.

### Message « revoquer-en-cours »

_Ce message dit qu'une révocation a peut-être eu lieu._

> **Révocation en cours**

La demande est partie et ne peut plus être annulée : elle a peut-être déjà eu lieu. Attendez la
réponse du coffre.

### Message « revocation-en-cours »

_Ce message dit qu'une révocation a peut-être eu lieu._

> Une révocation est en cours : elle a peut-être déjà eu lieu, et elle ne peut plus être annulée.

### Message « revocation-incertaine »

_Ce message dit qu'une révocation a peut-être eu lieu._

> **Révocation à vérifier**

La révocation est partie, mais le coffre ne l'a pas confirmée : elle a peut-être eu lieu. Rouvrez
votre coffre : si l'un des moyens que vous vouliez retirer l'ouvre encore, refaites la révocation.
Tant que vous ne l'avez pas vérifié, aucune nouvelle révocation n'est offerte.

### Message « termine »

_Ce message dit que la révocation a été faite (seulement après la réponse du coffre)._

> **Parcours terminé**

La révocation a été faite : seul le moyen que vous avez utilisé pour ouvrir ce coffre l'ouvre
désormais. Les sauvegardes déjà faites restent ouvrables par les anciens moyens : détruisez-les si
elles risquent de tomber entre de mauvaises mains, puis faites une nouvelle sauvegarde. Notez sur
votre feuille le nouveau numéro de feuille.

### Message « termine-sans-attestation »

_Ce message n'affirme rien du coffre._

> **Parcours terminé**

Aucun geste de révocation n'a été fait dans cette séance. Cette page ne sait pas ce qui a pu être
fait avant : elle ne l'affirme ni ne le nie. Les moyens qui ouvrent ce coffre sont ceux que vous
voyez en le rouvrant.

### Message « termine-sans-revoquer »

_Ce message dit qu'aucun geste de révocation n'a été fait dans cette séance._

> **Parcours terminé**

Aucun geste de révocation n'a été fait dans cette séance. Vous avez fait le tour de votre coffre
sans révoquer. Si un jour l'un de ses moyens d'ouverture a pu être vu, la révocation reste
disponible sur l'écran de votre application.

### Message « annulee »

_Ce message dit qu'aucun geste de révocation n'a été fait dans cette séance._

> Confirmation annulée. Aucun geste de révocation n'a été fait dans cette séance.

### Message « envoi-annule-affichage »

_Ce message dit qu'aucun geste de révocation n'a été fait dans cette séance._

> La demande n'a pas été envoyée : l'affichage de votre coffre n'a pas pu être protégé d'abord.
> Aucun geste de révocation n'a été fait dans cette séance.

### Message « lancement-annule-affichage »

_Ce message dit que la demande n'a pas été lancée._

> La demande n'a pas été lancée : l'affichage de votre coffre n'a pas pu être protégé d'abord. Rien
> n'a été modifié par cette demande.

### Message « indice-non-ecrit »

_Ce message dit que la révocation a été faite (seulement après la réponse du coffre)._

> La révocation a été faite, mais cette page n'a pas pu l'inscrire dans sa progression : cela ne
> change rien à votre coffre.

### Message « demande-refusee-en-cours »

_Ce message dit qu'une révocation a peut-être eu lieu._

> Une révocation est déjà en cours : elle a peut-être déjà eu lieu. Attendez la réponse du coffre.

### Message « demande-refusee-a-verifier »

_Ce message dit qu'une révocation a peut-être eu lieu._

> Une révocation précédente n'a pas été confirmée : elle a peut-être eu lieu. Rouvrez votre coffre
> pour le vérifier avant d'en demander une autre.

### Message « demande-refusee-deja-faite »

_Ce message dit que la révocation a été faite (seulement après la réponse du coffre)._

> La révocation a déjà été faite dans cette séance : elle ne se refait pas.

### Message « demande-refusee-donnees-inconnues »

_Ce message n'affirme rien du coffre._

> Cette page ne sait pas encore ce que contient votre coffre : patientez un instant, ou rouvrez-le.

### Message « geste-refuse »

_Ce message n'affirme rien du coffre._

> Ce geste n'est pas possible à cet instant.

### Message « affichage-non-a-jour »

_Ce message n'affirme rien du coffre._

> L'affichage de votre coffre n'a pas pu être actualisé : ce qui s'affiche ici peut ne pas être
> exact. Rechargez la page.

### La confirmation, selon le moyen avec lequel le coffre a été ouvert

- Ouvert par la phrase : Révoquer est irréversible : ce qui est retiré ne pourra pas être rendu.
  Seul le moyen avec lequel vous venez d'ouvrir ce coffre — votre phrase — continuera de l'ouvrir.
  Vos codes de récupération ne fonctionneront plus : votre feuille de récupération ne servira plus à
  rien, créez-en une nouvelle ensuite. Vos sauvegardes déjà faites ne changent pas : elles restent
  ouvrables par les anciens moyens. Rien n'est retiré tant que vous n'avez pas cliqué sur « Oui,
  révoquer les autres moyens » ; « Annuler » ne change rien.
  - Sera conservé : votre phrase secrète.
  - Sera retiré : 2 feuilles de récupération.
- Ouvert par la passkey : Révoquer est irréversible : ce qui est retiré ne pourra pas être rendu.
  Seul le moyen avec lequel vous venez d'ouvrir ce coffre — votre passkey — continuera de l'ouvrir.
  Votre phrase et vos codes de récupération ne fonctionneront plus : votre feuille de récupération
  ne servira plus à rien, créez-en une nouvelle ensuite. Vos sauvegardes déjà faites ne changent pas
  : elles restent ouvrables par les anciens moyens. Rien n'est retiré tant que vous n'avez pas
  cliqué sur « Oui, révoquer les autres moyens » ; « Annuler » ne change rien.
  - Sera conservé : votre passkey.
  - Sera retiré : votre phrase secrète, 1 feuille de récupération.
- Ouvert par le code : Révoquer est irréversible : ce qui est retiré ne pourra pas être rendu. Seul
  le moyen avec lequel vous venez d'ouvrir ce coffre — le code de votre feuille — continuera de
  l'ouvrir. Votre phrase et vos autres codes de récupération ne fonctionneront plus sur ce coffre :
  seul le code avec lequel vous venez de l'ouvrir l'ouvrira. Vos sauvegardes déjà faites ne changent
  pas : elles restent ouvrables par les anciens moyens. Rien n'est retiré tant que vous n'avez pas
  cliqué sur « Oui, révoquer les autres moyens » ; « Annuler » ne change rien.
  - Sera conservé : la feuille avec laquelle vous venez d'ouvrir.
  - Sera retiré : votre phrase secrète, 1 autre feuille de récupération.
- Ouvert par la phrase seule : Révoquer est irréversible : ce qui est retiré ne pourra pas être
  rendu. Seul le moyen avec lequel vous venez d'ouvrir ce coffre — votre phrase — continuera de
  l'ouvrir. Aucun autre moyen n'ouvre ce coffre : rien ne sera retiré. Vos sauvegardes déjà faites
  ne changent pas : elles restent ouvrables par les anciens moyens. Rien n'est retiré tant que vous
  n'avez pas cliqué sur « Oui, révoquer les autres moyens » ; « Annuler » ne change rien.
  - Sera conservé : votre phrase secrète.
  - Sera retiré : aucun autre moyen.

## Messages quand quelque chose ne va pas

Voici les messages qu'une personne peut lire quand une opération est refusée, regroupés par ce
qu'ils demandent de faire. Signalez ceux que vous ne comprenez pas, ou qui ne vous disent pas quoi
faire.

### Ce qu'il faut faire : recommencer

- Un coffre existe déjà sur cet appareil : rien n'a été écrasé. Rechargez la page, et ouvrez le
  coffre existant.
- La demande a été annulée, ou personne n'y a répondu à temps. Rien n'a été perdu. Vous pouvez
  recommencer.
- Le stockage du navigateur est inaccessible pour l'instant, cause non établie. Rien n'a été tenté
  sur le coffre : réessayez dans un instant. Si cela dure, essayez une autre fenêtre ou un autre
  navigateur. Rien n'a été perdu.
- Ce coffre est déjà ouvert dans un autre onglet ou une autre fenêtre. Fermez l'autre onglet, puis
  réessayez ici.
- Il n'y a plus assez de place pour ce coffre dans ce navigateur. Libérez de l'espace sur
  l'appareil, puis réessayez.
- La restauration de ce coffre n'est pas allée jusqu'au bout. Restaurez à nouveau la sauvegarde,
  puis ouvrez le coffre tout de suite après.
- L'installation n'a pas pu être vérifiée sur cet appareil. Rien n'est déclaré installé :
  recommencez.
- Le coffre doit d'abord être ouvert pour faire cela. Rouvrez-le, puis recommencez.
- La préparation des données de ce coffre a été interrompue avant la fin : rien de ce que vous aviez
  enregistré n'a été touché. Rechargez la page puis réessayez ; si le bouton « Reprendre
  l'installation » apparaît, utilisez-le.
- Le coffre doit d'abord être ouvert pour faire cela. Ouvrez-le, puis recommencez.
- Une restauration a été interrompue avant la fin : le coffre n'est pas prêt. Choisissez de nouveau
  le même fichier de sauvegarde et relancez la restauration.
- Le coffre a cessé de répondre. Par sécurité, il ne fait plus rien tant que vous ne l'avez pas
  rouvert. Ce qui a été enregistré avant reste enregistré. Cliquez sur « Rouvrir le coffre ».
- L'opération n'a pas abouti, sans cause identifiée. Rechargez la page puis réessayez. Si cela se
  reproduit, notez le détail technique ci-dessous et demandez de l'aide.
- Cette adresse ne répond pas, et cet appareil n'a pas pu vérifier s'il garde une version de
  l'application. Cette tentative n'a rien effacé. Réessayez : verrouillez le coffre, puis
  rouvrez-le. Si cela se reproduit, reconnectez-vous.
- Vos données dans le coffre n'ont pas été modifiées. Rechargez la page, puis rouvrez votre coffre.
  Votre application redémarrera depuis le début : ce sera plus long cette fois.
- L'installation de votre application n'a pas pu se terminer. Rien n'est perdu : votre coffre ne
  contient encore aucune donnée de l'application. Cliquez sur « Reprendre l'installation ». Si cela
  recommence, cette adresse ne sert pas correctement l'application : vous pouvez alors verrouiller
  votre coffre, et réessayer plus tard.
- L'application n'a pas démarré. Vos données sont intactes dans votre coffre. Vous pouvez cliquer de
  nouveau sur « Démarrer l'application » ; si cela recommence, la cause ci-dessous vient de
  l'application, et c'est à son éditeur de la corriger.
- Votre coffre n'a pas été créé : ce qu'une application a laissé dans ce navigateur n'a pas pu être
  effacé. Fermez les autres onglets de RailsBox Vault, rechargez cette page, puis recommencez. Si
  cela se répète, fermez complètement votre navigateur et rouvrez-le.
- Votre coffre n'a pas été créé : le site de RailsBox Vault n'a pas envoyé la réponse attendue.
  Réessayez plus tard.
- L'application s'est arrêtée. Cliquez de nouveau sur « Démarrer l'application ».
- L'application a demandé quelque chose que le coffre ne transmet pas. Revenez à la page précédente
  de l'application et réessayez.
- La page n'a pas été affichée parce que le coffre venait d'être verrouillé. Rouvrez le coffre pour
  continuer.
- Le coffre a refusé une lecture ou une écriture incohérente : rien n'a été écrit à moitié.
  Rechargez la page puis réessayez. Si cela se reproduit, notez le détail technique ci-dessous et
  demandez de l'aide.
- Le navigateur n'a pas pu relire toutes les données du coffre. Rechargez la page puis réessayez. Si
  cela se reproduit, notez le détail technique ci-dessous et demandez de l'aide.
- Le navigateur n'a pas pu enregistrer toutes les données du coffre : ce qui avait été confirmé est
  conservé. Libérez de l'espace sur l'appareil, puis rechargez la page.
- Le coffre a été refermé pendant l'opération. Rouvrez-le, puis recommencez.
- Le navigateur n'a pas pu lire ou écrire les données du coffre. Rechargez la page puis réessayez.
  Si cela se reproduit, notez le détail technique ci-dessous et demandez de l'aide.
- Les dernières modifications, qui n'avaient pas été confirmées avant une coupure, n'ont pas été
  gardées. Ce qui avait été confirmé est conservé : continuez normalement.
- L'application a voulu enregistrer trop de choses d'un seul coup : rien n'a été enregistré à
  moitié. Rechargez la page puis réessayez. Si cela se reproduit, notez le détail technique
  ci-dessous et demandez de l'aide.
- Le coffre n'a été ouvert ici que pour être lu, et cette opération doit écrire. Rechargez la page,
  rouvrez le coffre, puis recommencez.
- Le coffre n'a pas pu confirmer l'enregistrement de vos dernières modifications. Par sécurité, il
  est arrêté. Rouvrez-le : ce qui avait été confirmé est conservé.
- Le navigateur a retiré au coffre l'accès à ses données. Par sécurité, il est arrêté. Rouvrez-le.
- Il n'y a encore rien à sauvegarder : démarrez l'application une première fois.
- Ce fichier n'est pas une sauvegarde de coffre RailsBox Vault. Rien n'a été écrit. Choisissez le
  fichier enregistré par « Sauvegarder mon coffre ».
- Ce fichier n'est pas une sauvegarde lisible. Rien n'a été écrit. Choisissez le fichier enregistré
  par « Sauvegarder mon coffre ».
- Ce fichier de sauvegarde est incomplet, souvent à cause d'un téléchargement ou d'une copie
  interrompus. Rien n'a été écrit. Enregistrez ou copiez de nouveau la sauvegarde.
- Cette sauvegarde a été abîmée ou modifiée depuis qu'elle a été faite : son contenu ne correspond
  plus. Rien n'a été écrit. Utilisez une autre copie de la sauvegarde.
- Cette sauvegarde est incohérente. Rien n'a été écrit. Utilisez une autre copie de la sauvegarde.
- La partie de cette sauvegarde qui permet de l'ouvrir par le code a été abîmée. Rien n'a été écrit.
  Utilisez une autre copie de la sauvegarde.
- Cette sauvegarde ne permet pas de vérifier que son contenu est intact. Rien n'a été écrit.
  Utilisez une sauvegarde faite par « Sauvegarder mon coffre ».
- Il n'y a pas assez de place dans ce navigateur pour restaurer cette sauvegarde. Rien n'a été
  écrit. Libérez de l'espace sur l'appareil, puis réessayez.
- La sauvegarde a été copiée, mais la vérification de la copie a échoué. Le coffre n'est pas prêt :
  relancez la restauration avec le même fichier.
- Ce moyen n'ouvre déjà plus ce coffre : rien n'a été retiré. Rechargez la page.

### Ce qu'il faut faire : recopier

- Ce que vous avez présenté n'ouvre pas ce coffre : la phrase est peut-être mal tapée (majuscules,
  accents, espaces), ou ce n'est pas le bon code. Rien n'a été perdu. Réessayez tranquillement : il
  n'y a pas de nombre d'essais limité.
- Le numéro de feuille que vous avez tapé est plus grand que celui de ce coffre. Relisez le numéro
  sur votre feuille. Si vous n'êtes pas sûr, videz ce champ et réessayez : le coffre s'ouvrira, mais
  sans vérifier qu'on ne lui a pas remis une copie plus ancienne.
- Cette phrase ne suit pas la règle écrite sous le champ : au moins 12 caractères (les espaces au
  début et à la fin ne comptent pas), sans répétition ni suite évidente comme « 123456789 ». Le
  coffre n'a pas été créé. Rien n'a été perdu. Allongez ou changez votre phrase, puis cliquez à
  nouveau sur « Créer mon coffre ».
- Le champ de la phrase est vide. Tapez une phrase de plusieurs mots, facile à retenir pour vous et
  difficile à deviner pour les autres.
- Le code a une faute de recopie : une lettre ou un chiffre est mal lu, ou deux sont inversés.
  Relisez votre feuille, symbole par symbole. Les tirets, les espaces et les majuscules n'ont pas
  d'importance.
- Le code de récupération ne s'affiche qu'une fois, et celui-ci a déjà été affiché. Ouvrez le coffre
  avec le code de votre feuille pour le vérifier ; si vous ne l'avez pas noté, demandez un NOUVEAU
  code : l'ancien ouvrira ce coffre tant que personne ne le retire.
- Ce qui a été saisi ou choisi n'a pas la forme attendue : le numéro de feuille est un nombre
  entier, et une restauration demande un fichier de sauvegarde. Corrigez, puis réessayez.
- Le numéro de feuille se tape en chiffres, à partir de 1, tel qu'il est noté sur votre feuille. Si
  vous n'en avez pas noté, laissez ce champ vide.
- Aucun fichier n'est choisi. Cliquez sur « Fichier de sauvegarde », choisissez le fichier
  enregistré par « Sauvegarder mon coffre », puis recommencez.

### Ce qu'il faut faire : attendre

- Une autre opération est en cours, ou le coffre n'est pas encore ouvert. Attendez la fin de
  l'opération en cours, puis recommencez.
- Vos données viennent d'une version plus récente de l'application que celle que cette adresse sert.
  Rien n'a été démarré ni modifié. Rouvrez ce coffre plus tard, ou depuis une adresse qui sert la
  version récente. Vous pouvez aussi en faire une sauvegarde : elle se fait sans démarrer
  l'application.
- Une mise à jour de l'application a commencé sur ce coffre et n'a pas pu se terminer. Elle ne peut
  reprendre qu'avec la version visée ou une plus récente, que cette adresse ne sert pas. Rien n'a
  été démarré ni modifié. Rouvrez ce coffre plus tard, ou depuis une adresse qui sert cette version.
  Vous pouvez aussi en faire une sauvegarde : elle se fait sans démarrer l'application.
- Cette adresse ne répond pas, et aucune version de l'application n'est gardée sur cet appareil pour
  travailler sans connexion : elle n'a jamais été démarrée ici avec succès, ou la réserve a été
  vidée. Rien n'a été perdu. Reconnectez-vous, puis rouvrez le coffre.
- Cette adresse ne répond pas, et la version de l'application gardée sur cet appareil n'a pas pu
  être vérifiée : elle n'est pas utilisée. Rien n'a été perdu. Reconnectez-vous, puis rouvrez le
  coffre : la version gardée sera refaite.
- Cette adresse ne répond pas, et ce coffre n'a encore jamais servi sur cet appareil : sa première
  ouverture demande une connexion. Rien n'a été perdu. Reconnectez-vous, puis rouvrez le coffre.
- Cette adresse ne répond pas, et il manque à cet appareil un fichier nécessaire au démarrage : la
  réserve a été vidée en partie. Rien n'a été perdu. Reconnectez-vous, puis rouvrez le coffre.
- Une nouvelle version est proposée, mais elle n'est pas signée par l'éditeur de ce coffre. Elle
  n'est pas installée. Rien n'a été perdu. L'application ne peut pas démarrer pour l'instant :
  aucune version vérifiée n'est utilisable sur cet appareil. Rouvrez ce coffre plus tard, quand
  cette adresse servira une version signée par son éditeur. Vous pouvez aussi en faire une
  sauvegarde : elle se fait sans démarrer l'application.
- Cette version de RailsBox Vault est trop ancienne pour vérifier la nouvelle version de
  l'application. Elle n'est pas installée. Rien n'a été perdu. L'application ne peut pas démarrer
  pour l'instant : aucune version vérifiée n'est utilisable sur cet appareil. Mettez à jour RailsBox
  Vault, puis recommencez. Vous pouvez aussi en faire une sauvegarde : elle se fait sans démarrer
  l'application.
- Une opération longue est déjà en cours (démarrage, sauvegarde ou restauration). Attendez qu'elle
  se termine, puis recommencez.
- Cette adresse n'a pas pu fournir l'application (téléchargement refusé, interrompu ou altéré). Vos
  données sont intactes dans votre coffre : rien n'a été démarré ni modifié. Réessayez plus tard ;
  si cela recommence, c'est cette adresse qui ne sert pas correctement l'application.
- Le coffre termine un enregistrement. Attendez quelques secondes, puis recommencez.
- Le coffre enregistre son état en ce moment. Attendez quelques secondes, puis recommencez.

### Ce qu'il faut faire : autre appareil ou autre navigateur

- Le fichier qui protège ce coffre sur cet appareil est abîmé. N'effacez rien. Si vous avez une
  sauvegarde, restaurez-la dans un autre navigateur ou à une autre adresse.
- Le fichier qui protège ce coffre ne correspond pas à ce coffre. N'effacez rien. Si vous avez une
  sauvegarde, restaurez-la dans un autre navigateur ou à une autre adresse.
- Le fichier qui protège ce coffre est incomplet sur cet appareil. N'effacez rien. Si vous avez une
  sauvegarde, restaurez-la dans un autre navigateur ou à une autre adresse.
- Le fichier qui protège ce coffre a été assemblé à partir de deux copies différentes. N'effacez
  rien. Si vous avez une sauvegarde, restaurez-la dans un autre navigateur ou à une autre adresse.
- Le fichier qui protège ce coffre n'est pas lisible. N'effacez rien. Si vous avez une sauvegarde,
  restaurez-la dans un autre navigateur ou à une autre adresse.
- Ce coffre ne peut pas prouver que son contenu est intact. Ne l'utilisez pas. N'effacez rien. Si
  vous avez une sauvegarde, restaurez-la dans un autre navigateur ou à une autre adresse.
- Ce navigateur ne peut pas faire le calcul qui protège le coffre. Essayez un autre navigateur
  récent : Chrome ou Edge.
- Ce navigateur ne sait pas garder un coffre. Essayez un autre navigateur récent : Chrome ou Edge.
  Rien n'a été perdu.
- Le contenu de ce coffre ne correspond pas à sa sauvegarde : il a été modifié. Ne l'utilisez pas ;
  restaurez une sauvegarde en laquelle vous avez confiance.
- Les données de ce coffre ne lui appartiennent pas. N'effacez rien. Si vous avez une sauvegarde,
  restaurez-la dans un autre navigateur ou à une autre adresse.
- Les données de ce coffre sur cet appareil ont été abîmées ou modifiées : rien n'en a été lu. Ne
  l'utilisez pas. N'effacez rien. Si vous avez une sauvegarde, restaurez-la dans un autre navigateur
  ou à une autre adresse.
- Le fichier des clés de ce coffre manque. Sans sauvegarde, ce coffre ne peut plus être ouvert.
  N'effacez pas les données de ce site. Une restauration rend l'état de la sauvegarde. Ce que vous
  avez écrit depuis n'y figure pas. Pour restaurer, ouvrez cette page dans un autre navigateur
  compatible. Choisissez « J'ai déjà une sauvegarde ». Sélectionnez le fichier, puis ouvrez le
  coffre avec votre code de récupération. Vous pouvez aussi créer un nouveau coffre dans un autre
  navigateur.
- Ce navigateur n'offre pas tout ce dont le coffre a besoin. Essayez un autre navigateur récent :
  Chrome ou Edge.
- Les données de ce coffre sur cet appareil n'ont pas la taille attendue : rien n'a été modifié.
  N'effacez rien. Si vous avez une sauvegarde, restaurez-la dans un autre navigateur ou à une autre
  adresse.
- Une partie des données de ce coffre sur cet appareil est abîmée : rien n'a été deviné ni réparé.
  Ne l'utilisez pas. N'effacez rien. Si vous avez une sauvegarde, restaurez-la dans un autre
  navigateur ou à une autre adresse.
- Le coffre ne peut plus savoir quel est son dernier état enregistré sur cet appareil : rien n'a été
  deviné. Ne l'utilisez pas. N'effacez rien. Si vous avez une sauvegarde, restaurez-la dans un autre
  navigateur ou à une autre adresse.
- Cet appareil a déjà un coffre à cette adresse. On ne restaure jamais par-dessus un coffre existant
  : restaurez à une autre adresse, dans un autre navigateur, ou sur un autre appareil.
- Cet appareil a déjà un coffre à cette adresse : rien n'a été écrit. Restaurez à une autre adresse,
  dans un autre navigateur, ou sur un autre appareil.

### Ce qu'il faut faire : autre conduite, dite dans le message

- Il n'y a pas de coffre sur cet appareil. Si vous en avez créé un ailleurs, restaurez sa sauvegarde
  ici.
- Ce coffre a déjà huit moyens de l'ouvrir, le maximum : aucun nouveau code n'a été ajouté. Rien n'a
  été perdu. Pour faire de la place sans toucher votre phrase ni votre passkey, utilisez « Retirer
  les autres codes de récupération » à l'accueil (en saisissant la feuille que vous gardez), ou la
  révocation d'urgence si une feuille a pu être vue. Vous pourrez ensuite afficher un nouveau code.
- Ce coffre a été fermé par une version plus récente de RailsBox Vault. Mettez l'application à jour,
  puis réessayez. Rien n'a été perdu.
- Les réglages enregistrés pour ouvrir ce coffre ne sont pas acceptables : ce coffre a peut-être été
  modifié. Rien n'a été perdu. Ouvrez-le par votre code de récupération, ou restaurez votre
  sauvegarde.
- Cette passkey ne sait pas protéger un coffre. Utilisez une phrase, ou une autre passkey.
- L'appareil a reconnu votre passkey mais n'a pas rendu ce qu'il fallait pour ouvrir le coffre.
  Utilisez une phrase, ou une autre passkey.
- Ce coffre a un format que cette version de RailsBox Vault ne sait pas utiliser pour cette
  opération. Rien n'a été perdu. Notez le détail technique ci-dessous et demandez de l'aide.
- Ce coffre date d'avant le 13 septembre 2026. Sa mise à niveau n'est pas encore disponible.
  N'effacez pas les données de ce site. Gardez vos moyens d'ouverture et toute sauvegarde. Essayez
  la sauvegarde dans un autre navigateur compatible, avec une version qui sait la lire ; sinon,
  demandez de l'aide en conservant ce coffre.
- L'application enregistrée n'appartient pas à ce coffre. Rien n'a été modifié. N'effacez pas les
  données de ce site. Essayez votre sauvegarde dans un autre navigateur compatible. Sans sauvegarde
  utilisable, demandez de l'aide en conservant ce coffre.
- Ce coffre a été utilisé après sa restauration, puis une partie de ses informations a disparu. Le
  réparer effacerait ce que vous y avez écrit depuis : rien n'a été touché. N'effacez pas les
  données de ce site, gardez votre sauvegarde, et demandez de l'aide.
- Aucune application n'est livrée avec ce coffre à cette adresse : il n'y a rien à démarrer.
- Ce coffre contient les données d'une autre application que celle que cette adresse propose. Rien
  n'a été démarré ni modifié : vos données sont intactes dans ce navigateur. Rouvrez ce coffre
  depuis l'adresse qui sert son application. Vous pouvez aussi en faire une sauvegarde : elle se
  fait sans démarrer l'application.
- Vos données sont intactes dans ce navigateur, mais cette adresse ne sert pas l'application dont
  elles ont besoin, ou plus sa version. Rouvrez ce coffre depuis une adresse qui la sert, ou, si «
  Mettre à jour l'application » vous est proposé, mettez à jour. Vous pouvez aussi en faire une
  sauvegarde : elle se fait sans démarrer l'application.
- Ce coffre a été créé par une version de l'application que cette adresse ne sert plus, et l'état
  exact de ses données ne peut pas être vérifié ici. Rien n'a été démarré ni modifié. Rouvrez-le
  depuis une adresse qui sert cette version. Vous pouvez aussi en faire une sauvegarde : elle se
  fait sans démarrer l'application.
- Une mise à jour de votre application a été commencée et n'est pas terminée. Vos données sont
  intactes. Pour retrouver votre application, reprenez la mise à jour.
- L'application n'a pas été lancée : l'état de vos données ne correspond pas à ce que le coffre
  annonçait, le plus souvent après une mise à jour interrompue. Rien n'a été perdu. Si « Mettre à
  jour l'application » vous est proposé, utilisez-le pour reprendre la mise à jour ; sinon,
  restaurez la sauvegarde faite avant.
- La mise à jour de vos données a échoué, et l'application n'a pas été lancée. Ce qui était
  enregistré avant la mise à jour n'a pas été perdu. Rouvrez le coffre sur l'ancienne version avec «
  Plus tard » s'il vous est proposé, ou restaurez la sauvegarde faite avant, et signalez l'échec à
  l'auteur de l'application.
- L'application n'a pas été lancée : une indication sur l'état de vos données est illisible. Rien
  n'a été modifié ni migré. N'effacez rien : gardez ce coffre, faites-en une sauvegarde, et demandez
  de l'aide. Vous pouvez aussi en faire une sauvegarde : elle se fait sans démarrer l'application.
- L'application n'a pas été lancée : cette adresse lui a transmis un réglage qu'elle n'a pas le
  droit de fixer. Rien n'a été perdu. Rouvrez ce coffre depuis une autre adresse, ou signalez le
  problème à qui publie cette application.
- L'application n'a pas été lancée : elle aurait dû transformer vos données alors que vous ne l'avez
  pas demandé. Rien n'a été perdu. Si « Mettre à jour l'application » vous est proposé, utilisez-le
  ; sinon, signalez le problème à qui publie cette application.
- Cette version est signée par un autre éditeur que celui de ce coffre. Elle n'est pas installée.
  Rien n'a été perdu. L'application ne peut pas démarrer pour l'instant : aucune version vérifiée
  n'est utilisable sur cet appareil. Rouvrez ce coffre depuis l'adresse qui sert les versions de son
  éditeur. Vous pouvez aussi en faire une sauvegarde : elle se fait sans démarrer l'application.
- Votre coffre contient déjà un disque d'application dont l'état ne peut pas être vérifié ici. Rien
  n'a été effacé ni modifié. N'effacez rien : verrouillez votre coffre, puis demandez de l'aide.
- La page demandée à l'application est trop volumineuse pour être affichée ici.
- Ce coffre a atteint une limite de sécurité que cette version de RailsBox Vault ne sait pas encore
  renouveler. Rien n'a été perdu. Faites une sauvegarde, puis demandez de l'aide.
- Votre coffre n'a pas encore été sauvegardé. Recevez un code de récupération, puis ouvrez le coffre
  avec ce code : la sauvegarde sera alors possible.
- Cette sauvegarde a été faite sans code de récupération : elle ne peut s'ouvrir nulle part
  ailleurs. Rien n'a été écrit.
- Cette sauvegarde ne s'ouvre pas par un code de récupération. Rien n'a été écrit.
- Cette sauvegarde a été faite par une version différente de RailsBox Vault, que celle-ci ne sait
  pas lire. Rien n'a été écrit.
- Cette sauvegarde ne correspond pas à ce que cet appareil attend. Rien n'a été écrit.
- Il ne reste qu'un seul moyen d'ouvrir ce coffre : il n'y a rien d'autre à retirer.

### Quand la cause n'est pas connue

- L'opération a été refusée. Rechargez la page puis réessayez. Si cela se reproduit, notez le détail
  technique ci-dessous et demandez de l'aide.
