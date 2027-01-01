# ADR 0065 — Les courriels de l'application se lisent dans la coquille, et ses autres dépendances sont annoncées avant le démarrage

- Statut : **accepté** (propriétaire, 01/01/2027,
  [réponses sur #443](https://github.com/pinfada/railsbox-vault/issues/443#issuecomment-8269961689)).
  Rien n'est encore codé.
- Date : 2027-01-01, redécoupé après deux relectures
- Issue : [#443](https://github.com/pinfada/railsbox-vault/issues/443)
- **Dépend** de [#586](https://github.com/pinfada/railsbox-vault/issues/586), les défauts du
  transport série. Aucun courriel n'y passe avant.
- **Amende** l'[ADR 0057](0057-le-coffre-est-l-hebergeur.md), décision 3 (le courrier quitte
  `/app/var/courrier`), et l'[ADR 0058](0058-l-instantane-distribue-pre-demarre.md) (toutes les
  applications n'ont pas d'instantané public).

## Contexte

`joelgaff/home-hq` démarre dans un coffre, puis demande un code envoyé par courriel. Le guest n'a
pas de réseau : la personne reste devant la porte. Le propriétaire a tranché : **montrer** les
courriels, **annoncer** les autres dépendances évidentes.

Essayé hors de la machine virtuelle seulement : le coffre retient déjà le courriel de `home-hq` dans
un fichier, et le code qui s'y trouve ouvre la session.

## Décision 1 — Une boîte de texte, dans la mémoire du guest

Rails dépose chaque courriel dans `/run/vault-courriels`, un dossier en mémoire. La boîte garde les
vingt derniers messages : expéditeur, cinq destinataires au plus, objet, et 16 Kio de texte. Ce qui
est coupé ou retiré est signalé. Sans partie texte, le guest retire les balises et garde l'adresse
des liens. Sur le disque de données, les messages partiraient dans chaque sauvegarde.

## Décision 2 — Ce qui est garanti

- **La boîte est vide à chaque ouverture du coffre.** L'instantané privé peut contenir une ancienne
  boîte. Le Worker demande donc le vidage avant la première page, et refuse de lire la boîte tant
  que le guest ne l'a pas confirmé. Si le vidage échoue, l'application marche et la boîte se dit
  indisponible.
- **La boîte n'entre dans aucune sauvegarde.** Une sauvegarde ne prend que le disque de données.
- **Des traces peuvent rester dans l'instantané privé**, chiffré, sur cet appareil. Vider la boîte
  n'efface pas ce que Rails a gardé ailleurs en mémoire.

L'autre choix est de ne jamais garder d'instantané pour cette application, au prix d'un démarrage
complet à chaque réouverture.

Une application hostile peut confirmer un faux vidage. Un envoi en attente au verrouillage peut
arriver après l'ouverture.

**Durées.** La réouverture de `home-hq` n'a jamais été mesurée. Deux mesures existent, et elles ne
se comparent pas :

- son **premier** démarrage, téléchargement compris : 155,4 s en médiane sur dix essais
  ([mesure du 30 décembre](../mesures/2026-12-30-premier-demarrage.md)) ;
- la réouverture par instantané de l'application **de référence** : 1,1 et 1,3 s sur deux essais
  ([attributs de qualité](../quality-attributes.md), 13 septembre).

## Décision 3 — Aucun instantané public pour une application qui envoie des courriels

La règle se lit dans le descripteur : s'il porte le mot `courriel` (décision 5), il ne porte pas
d'instantané, et la publication refuse les deux ensemble. La fabrication saute alors la capture et
publie, sans erreur, le système, l'application, la graine et le descripteur. Le premier démarrage
est complet.

**Limite** : une application dont les courriels viennent seulement d'une gemme n'a pas le mot. Son
instantané public pourrait contenir un message de la fabrication, jamais celui d'une personne.

## Décision 4 — Lire à la demande, sans faire confiance au guest

Puma tourne avec les droits de l'init. **La seule frontière est donc le Worker**, pas le dossier ni
le pont.

- **Il ne lit que sur un geste**, un message à la fois, par le canal de contrôle.
- **Il contrôle chaque message** : 64 Kio au plus une fois encodé, champs connus seulement, types et
  tailles vérifiés. Les caractères invisibles ou qui inversent la lecture sont retirés.
- **« Lire » et « vider » n'existent que sur le canal privilégié**, hors de portée de l'application.

La page montre du **texte seulement**, sans HTML, image, pièce jointe ni lien cliquable. La boîte ne
s'ouvre jamais seule et sa hauteur est bornée. Le titre « Messages écrits par l'application » ne
défile pas, et chaque message porte le nom de l'application, lu dans le descripteur.

**Un code de connexion est un secret.** Le coffre ne l'écrit ni dans un journal, une erreur ou un
diagnostic, ni dans une adresse, un titre, une notification ou, en clair, dans le navigateur.
Aujourd'hui Rails l'écrit dans son journal
([#573](https://github.com/pinfada/railsbox-vault/issues/573)) : ce défaut se ferme avec la boîte.
L'application, elle, peut encore l'écrire dans sa base ou son journal.

## Décision 5 — Annoncer sans bloquer

La fabrication lit la source sans l'exécuter, et écrit une liste de mots connus dans un champ
facultatif du descripteur, `dependancesExterieures`. Les phrases appartiennent à la coquille.

| Mot                | Signe dans la source                                         | Phrase                                                                                         |
| ------------------ | ------------------------------------------------------------ | ---------------------------------------------------------------------------------------------- |
| `courriel`         | Une classe de courriel sous `app/`, hors `ApplicationMailer` | « Les courriels ne partent pas. Ceux que nous pouvons retenir se lisent dans le menu Coffre. » |
| `connexion-tierce` | Gemme `omniauth-*`, `omniauth_*` ou `google_sign_in`         | « Se connecter avec un autre site, comme Google, ne marchera pas. »                            |
| `paiement`         | Gemme `stripe`, `pay`, `braintree` ou `paypal*`              | « Les paiements ne marcheront pas. »                                                           |
| `internet`         | `Net::HTTP`, Faraday ou HTTParty dans un fichier Ruby        | « Ce qui vient d'Internet peut manquer ou afficher une erreur. »                               |

La page dit que la liste peut se tromper ou oublier quelque chose. Si le champ manque ou se lit mal,
elle dit : « Nous n'avons pas pu vérifier quelles fonctions dépendent d'Internet. » L'application
démarre toujours.

## Les tickets, après #586

1. **Annoncer, et ne plus capturer** ([#590](https://github.com/pinfada/railsbox-vault/issues/590)).
   Chaque mot a une source qui le déclenche et une qui ne le déclenche pas. Une application à
   courriels est publiée sans instantané. La phrase sur le menu Coffre attend le ticket 3.
2. **Retenir dans le guest, et fermer #573**
   ([#591](https://github.com/pinfada/railsbox-vault/issues/591)), en `info` comme en `debug`.
3. **Montrer, et se connecter** ([#592](https://github.com/pinfada/railsbox-vault/issues/592)). Un
   code témoin est lu dans la boîte, et absent partout où il est interdit. La boîte est vide après
   réouverture, fermeture brutale et restauration. `home-hq`, non modifiée, va de « Ouvrir dans un
   coffre » à sa page connectée, après [#442](https://github.com/pinfada/railsbox-vault/issues/442).

**Attendent** : ouvrir un lien de connexion, le compteur en direct et une détection élargie.
[#572](https://github.com/pinfada/railsbox-vault/issues/572) avance à part, avant le ticket 2, qui
modifie le même fichier.

## En une page : les questions posées et les réponses

Le propriétaire a délégué ces réponses. Elles suivent les cinq recommandations et valent accord pour
écrire le code, après #586.

**Ce qui sera vrai.** Avant de démarrer `home-hq`, la personne lit que les courriels ne partent pas.
Pour se connecter, elle ouvre le menu « Coffre », appuie sur « Lire les messages » et recopie le
code. Elle recommence après chaque verrouillage.

**Ce qui ne marchera pas encore.** Une application qui envoie un lien au lieu d'un code reste
fermée. Celles qui règlent leur courrier dans un fichier de démarrage à part (un « initialiseur »)
n'ont rien dans la boîte tant que #572 est ouvert.

1. **Accepter que des restes de messages subsistent, chiffrés, sur l'appareil ?** Le coffre garde
   une copie chiffrée de la mémoire pour se rouvrir vite. _Recommandation : oui._ _Coût :_ un ancien
   message peut rester dans cette copie. Refuser impose un démarrage complet à chaque réouverture ;
   sa durée n'est pas mesurée pour `home-hq`. **Réponse : oui.** Le coffre ne reçoit que des données
   non sensibles pour le MVP (#347), et rouvrir vite fait partie de la fonctionnalité A.
2. **Montrer seulement du texte, sans lien cliquable ?** _Recommandation : oui._ _Coût :_ les images
   et les pièces jointes sont perdues, et la connexion par lien attend. **Réponse : oui.** La
   connexion par lien attend.
3. **Renoncer au démarrage rapide pour les applications qui envoient des courriels ?** Il repose sur
   une copie de mémoire publique, la même pour tous. _Recommandation : oui._ _Coût :_ leur premier
   démarrage reste long. Celui de `home-hq` a pris 155,4 secondes en médiane, sans cette copie.
   **Réponse : oui.** Le temps d'ouverture vient après le MVP.
4. **Informer sans empêcher de démarrer ?** _Recommandation : oui_, car la liste peut se tromper.
   _Coût :_ une personne qui ne lit pas l'avertissement peut rester bloquée dans une application.
   **Réponse : oui.**
5. **Supprimer les courriels déjà retenus sur le disque par les versions actuelles ?**
   _Recommandation : oui_, au prochain démarrage. _Coût :_ ils sont perdus sans retour. Des restes
   peuvent subsister sur le disque chiffré et dans les anciennes sauvegardes. **Réponse : oui**, au
   prochain démarrage. Aucune donnée réelle n'a encore été confiée à un coffre.
