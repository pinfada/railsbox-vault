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
   `/service-worker-du-cadre.mjs?gardes=2`, et le courtier attend d'être contrôlé par celui-là. S'il
   ne prend pas la main en 60 secondes, l'écran le dit et l'application ne s'ouvre pas.

## Ce que cela coûte

Une application qui emploie `SharedWorker` reçoit une erreur à sa création et perd cette fonction,
par exemple une connexion commune à plusieurs onglets. L'application de référence n'en crée aucun.
Les Workers dédiés marchent : ils meurent avec leur page.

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
