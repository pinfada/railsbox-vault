# ADR 0066 — La page du coffre n'est pas authentifiée : risque accepté pour le MVP, coquille installée ensuite

- Statut : **proposé**. Il devient accepté par sa fusion, que le propriétaire décide (frontière de
  confiance).
- Date : 2027-01-01
- Numéro : 0066 (le 0065 est porté par la PR #575)
- Issue : [#347](https://github.com/pinfada/railsbox-vault/issues/347) · invariant `SEC-UPDATE-001`
- Fondé sur la
  [décision du propriétaire du 01/01/2027](https://github.com/pinfada/railsbox-vault/issues/347#issuecomment-8269890803)
  et sur [l'exploration #571](../mesures/2027-01-01-coquille-authentifiee-voie-1.md)
- **Remplace** la « voie 1 » décidée plus tôt le même jour (mises à jour de la coquille signées,
  version non signée refusée). Aucun ADR ne l'avait écrite.
- **Complète** l'[ADR 0059](0059-la-distribution-signee-sans-cle-par-l-editeur.md), sans le changer.
  Sa piste « coquille signée sans clé » demandait d'abord de prouver qu'un Service Worker peut
  refuser une mise à jour. La réponse est non : cette piste est close.

## Décision

Les mots du propriétaire :

> Le MVP se termine avec ce qui existe : la distribution signée (ADR 0059) pour l'application, et
> des données réelles **non sensibles**. La partie « version non signée refusée » est retirée pour
> la coquille ; elle reste pour l'application.
>
> Une fois le MVP validé, le produit doit tendre vers des données protégées : la coquille installée
> (extension ou application) est la cible.

Ce que cela veut dire :

1. **L'application est protégée, quand son éditeur est connu.** Un coffre qui a épinglé un éditeur
   refuse une application que cet éditeur n'a pas signée (ADR 0059). Sans éditeur épinglé, rien ne
   prouve d'où vient l'application.
2. **La page du coffre (la coquille) n'est pas protégée**, ni à la première visite, ni aux
   suivantes. Elle vient du site, qui peut la remplacer quand il veut. Si le site est piraté, une
   fausse page peut prendre la phrase secrète et lire le coffre, sans que la personne le remarque.
   Elle peut aussi ignorer la protection du point 1. Le site piraté peut enfin effacer le coffre.
3. **Ce risque est accepté pour des données réelles non sensibles**, et pour elles seules.
4. **Le gate « données sensibles » de [`SECURITY.md`](../../SECURITY.md) reste fermé.** Cet ADR
   n'ouvre aucun palier : il accepte un risque, il ne dit pas que le MVP est atteint.
5. **L'ouverture du coffre n'est pas liée au nom de la coquille.** Une fausse page recopie ce nom.
6. **Pas de journal public des empreintes pour l'instant.** Il montre une fausse page après coup, et
   seulement si elle est servie à tout le monde.

## Pourquoi ne pas refuser une page non signée

Un site web ordinaire ne le peut pas. C'est le navigateur qui remplace la page, sans demander l'avis
de l'ancienne. Les gardes essayées sur une maquette sont écartées ; le détail est dans le
[compte rendu](../mesures/2027-01-01-coquille-authentifiee-voie-1.md).

| Garde écartée                                                                   | Ce qui la fait tomber                                                                                 | Épreuves         |
| ------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- | ---------------- |
| Vérifier dans le Service Worker actif ou dans la page                           | la fausse version s'installe quand même, et le site peut montrer une version signée à la vérification | `G1`, `G2`, `G3` |
| Vérifier dans le Worker de confiance                                            | un module importé plus tard vient de la fausse version                                                | `C1`             |
| Retenir, occuper ou désinscrire le Service Worker, retenir la sortie de la page | un sursis au mieux                                                                                    | `G4` à `G8`      |
| Garder longtemps le script en cache, ou mettre son empreinte dans son nom       | le site vide le cache ; le navigateur ne compare pas l'empreinte                                      | `H2`, `H3`, `H4` |
| Lier le coffre au nom de la coquille                                            | la fausse page annonce le nom attendu                                                                 | `C3`             |

## L'écran de création

Le compte rendu proposait d'y écrire : « si ce site est piraté, une fausse page peut prendre votre
phrase secrète ». **Par décision du propriétaire, cet avertissement n'y est pas ajouté** : « le
texte d'avertissement proposé dans le compte rendu n'est pas retenu pour le MVP ».

Cet ADR ne change aucun texte de l'écran. Ceux d'aujourd'hui demandent des « données d'essai ». Pour
une application signée, ils disent aussi que la coquille vient du site et n'est pas signée. Aucun ne
dit qu'une fausse page peut prendre la phrase. « Données d'essai » est plus strict que la présente
décision : [#593](https://github.com/pinfada/railsbox-vault/issues/593) suit cet écart.

Cette limite reste écrite à deux endroits : [`SECURITY.md`](../../SECURITY.md) et
[`docs/limites-de-cette-version.md`](../limites-de-cette-version.md), que l'écran de création cite
en lien.

## Après le MVP

La cible est la coquille installée : une extension ou une application qui contient la page du
coffre. Le site ne pourrait plus la changer. Rien n'en est éprouvé.

**Premier pas, avant tout code : demander aux magasins d'extensions s'ils acceptent notre
émulateur.** Leurs règles visent les programmes qui exécutent du contenu téléchargé. Aucun code
n'est écrit et aucun magasin n'est contacté avant la fin du MVP.

## Ce que le propriétaire accepte

En fusionnant cet ADR, le propriétaire accepte que, pendant le MVP :

- un site piraté puisse prendre la phrase d'une personne, lire son coffre ou l'effacer, et que rien
  ne l'en avertisse ;
- ce risque porte sur des données réelles non sensibles, jamais sur des données sensibles ;
- l'écran de création ne le dise pas, et qu'il faille lire `SECURITY.md` ou la page des limites pour
  l'apprendre ;
- aucune garde ni aucun journal ne soit prévu en attendant la coquille installée.
