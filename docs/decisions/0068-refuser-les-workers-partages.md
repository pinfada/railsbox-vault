# ADR 0068 — Refuser les Workers partagés aux applications

- Statut : **proposé** ; le propriétaire a donné son accord de principe le 01/01/2027
  ([réponses](https://github.com/pinfada/railsbox-vault/issues/446#issuecomment-8280084023)) et
  l'accepte à la fusion
- Date : 2027-01-01
- Issue : [#616](https://github.com/pinfada/railsbox-vault/issues/616) · Invariant :
  `SEC-ORIGIN-001`
- **Complète** l'[ADR 0038](0038-servir-l-application-dans-le-cadre.md) (le routage du cadre) et
  l'[ADR 0052](0052-le-cadre-ne-peut-rien-envoyer-hors-de-son-origine.md) (sa politique).
- Mesures : elles restent dans la PR #607, au commit `8b03aaa`
  ([compte rendu](https://github.com/pinfada/railsbox-vault/blob/8b03aaa27b0b4e3207eb765fb95db56295601de5/docs/mesures/2027-01-01-vidage-stockage-applicatif.md)).

## Contexte

Sous Chromium, une application peut créer un Worker partagé avec `extendedLifetime: true`. Il
continue après le retrait du cadre. Mesuré avec le vrai courtier et le vrai Service Worker : il
écrit encore dans le stockage de l'adresse applicative 300 secondes après la disparition de
l'application (un seul essai long). Firefox et WebKit ne prolongent pas ces Workers.

Retirer le cadre n'arrête donc pas tout le code de l'application. Or verrouiller le coffre, ou
changer d'application, repose sur ce retrait.

## Décision

1. **Le Service Worker du cadre refuse toute demande de destination `sharedworker`**, avec le code
   `CADRE_WORKER_PARTAGE_REFUSE`, avant toute autre règle, chemins réservés compris.
2. **Aucun script ne naît d'un `blob:`.** Un Worker partagé créé ainsi n'est demandé à personne, et
   le Service Worker ne le verrait pas. La politique du cadre (ADR 0052) le fermait déjà ; une
   épreuve et un mutant le tiennent désormais pour cette raison-là.
3. **L'application ne s'ouvre que sous un Service Worker qui porte ce refus.** Un navigateur déjà
   servi garde l'ancien un moment. Le nouveau a donc une adresse à lui,
   `/service-worker-du-cadre.mjs?gardes=2`, et le courtier attend d'être contrôlé par celui-là. Une
   seule borne de 60 secondes couvre l'inscription et la prise de contrôle. Au-delà, l'écran le dit
   et l'application ne s'ouvre pas.
4. **La mise à jour ne coupe jamais une application ouverte dans un autre onglet.** Le nouveau
   Service Worker ne prend plus la main d'office. Le courtier lui demande la relève, et il la refuse
   tant qu'un autre courtier détient un port, ou ne répond pas. L'onglet où la personne travaille
   garde l'ancien Service Worker et son service. Le nouvel onglet affiche aussitôt : « Le coffre est
   ouvert dans un autre onglet, avec la version précédente. Fermez l'autre onglet, puis rechargez
   celui-ci. » Ce second onglet ne pouvait déjà pas servir l'application : deux coffres ouverts
   ensemble étaient refusés (`CADRE_COURTIERS_MULTIPLES`).

## Ce que cela coûte

Une application qui emploie `SharedWorker` reçoit une erreur et perd cette fonction, par exemple une
connexion commune à plusieurs onglets. Sous Chromium, cette erreur manque parfois quand le coffre
est rouvert juste après (5 fois sur 32) : le Worker ne démarre pas, mais la page n'en est pas
avertie.

Une correction du Service Worker du cadre qui ne change pas ce nombre n'arrive plus que lorsque tous
les onglets du coffre sont fermés. L'application de référence n'en crée aucun. Les Workers dédiés
marchent : ils meurent avec leur page.

## Ce que voit la personne hors connexion

Mesuré le 01/01/2027 sur la coquille de ce dépôt, profil tenu par l'ancien Service Worker, sous
Chromium, Firefox et WebKit.

- **L'adresse applicative ne répond pas du tout.** Le nouveau script n'entre pas en jeu : c'est le
  document du courtier lui-même qui ne se charge pas, car la réserve de la coquille ne contient rien
  de cette adresse. Le coffre se dit prêt et n'affiche aucun message. Le cadre, caché jusqu'au
  démarrage, contient sous Chromium la page d'erreur du navigateur. Ce défaut ne dépend pas de la
  version du Service Worker.
- **Le courtier se charge, mais pas le nouveau script.** L'écran dit : « Le service qui affiche
  l'application n'a pas pu démarrer. Rechargez le coffre pour réessayer. » L'application ne s'ouvre
  pas, même si l'ancien Service Worker est encore là. Une épreuve navigateur le tient en faisant
  échouer l'inscription.

Le démarrage complet d'une application hors connexion, machine virtuelle comprise, n'est pas éprouvé
ici.

## Limites

- **Un Worker partagé lancé avant la mise à jour ne peut pas être arrêté.** Sous Chromium, avec
  `extendedLifetime`, il peut réécrire pendant environ cinq minutes après la disparition de la
  dernière page. Mesuré sous Chromium 156, un seul essai par cas. Aucune parade n'est ajoutée. Aucun
  nouveau Worker partagé ne démarre dans un cadre sous le nouveau contrôleur.
- **Une application qui désinscrit le Service Worker du cadre** puis navigue sort de ce refus, comme
  elle sort déjà de la politique du cadre (ADR 0052, limites). Ce n'est pas éprouvé ici.
- **Cette décision ne touche pas au stockage.** Ce qu'une application laisse à l'adresse applicative
  y reste pour la suivante (#603).
- **Safari** n'est pas mesuré : le WebKit de Playwright n'est pas Safari.

## Options écartées

- **Arrêter le Worker partagé au retrait du cadre.** Aucune API ne le permet de l'extérieur.
- **Refuser seulement `extendedLifetime`.** Le Service Worker ne voit pas cette option.
