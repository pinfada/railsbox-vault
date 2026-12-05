# ADR 0062 — Liste des moyens dans la confirmation de révocation : exactitude sans élargir le canal auxiliaire

- Statut : **accepté** — en vigueur avec
  [#318](https://github.com/pinfada/railsbox-vault/issues/318).
- Date : 2026-12-04
- Numéro : 0062 (0060 est réservé à #372 ; 0061 est réservé à #218).
- Issue : [#318](https://github.com/pinfada/railsbox-vault/issues/318) (écart de #265 tranché en
  C2).
- **S'appuie sur** : l'[ADR 0020](0020-enveloppe-de-cle.md) (format de l'enveloppe de clé et canal
  auxiliaire), l'[ADR 0026](0026-revocation-d-urgence-par-rotation-de-la-cle-du-coffre.md)
  (révocation d'urgence : seul l'emplacement de la séance reste),
  l'[ADR 0049](0049-le-modele-d-etat-de-la-revocation.md) (modèle d'état, vue pure `vueDe`, règle
  D4).
- **Ne touche pas** : le format binaire de l'enveloppe (ADR 0020), le protocole Worker ↔ coquille,
  ni le mécanisme de rotation (ADR 0026).

## Contexte

L'[ADR 0020](0020-enveloppe-de-cle.md) établit que l'enveloppe de clé est lisible sans clé pour
permettre le déverrouillage, mais qu'elle ne porte **ni date de création, ni nom libre, ni étiquette
personnelle** sur ses emplacements : ajouter de telles métadonnées élargirait le canal auxiliaire
exposé à qui lit le volume sans le déchiffrer.

Lors de l'implantation de la révocation d'urgence (#265), la confirmation affichait un texte en
prose (`lesAutresRetires`) qui regroupait les feuilles sous « vos codes de récupération » ou « vos
autres codes de récupération », sans énumérer explicitement ce qui reste ni le nombre exact
d'emplacements qui partent.

Or, l'inventaire normalisé déjà produit par la coquille à partir de l'en-tête public de l'enveloppe
(`donnees.public`) contient déjà :

- `moyens` : les types connus présents (`phrase`, `webauthn-prf`, `recuperation`),
- `nombreDeCodes` : le compte exact des emplacements de type `recuperation`,
- `typesInconnus` : la liste des `typeKek` entiers non reconnus par cette version,
- `parametres` : l'inventaire normalisé des emplacements, dont la vue ne retient que le nombre par
  type connu. La liste `moyens` déduplique les types et ne suffit donc pas à compter les passkeys.

Et la séance ouverte (`session.moyen`) connaît déjà le type du moyen avec lequel la personne vient
d'ouvrir le coffre.

## Décision

### 1. Aucun élargissement du canal auxiliaire (ADR 0020)

- Aucun champ n'est ajouté à l'enveloppe de clé (ni date, ni libellé utilisateur, ni identifiant
  d'emplacement).
- Aucun identifiant technique d'emplacement ni aucun octet brut n'est exposé à la vue ou au DOM.
- La vue `vueDe(etat)` ajoute `typesInconnus` et `comptesDesMoyens` aux côtés de `moyens`,
  `nombreDeCodes` et `moyenDOuverture`. Ces champs dérivent de l'inventaire déjà transmis.

### 2. Liste explicite « Sera conservé » / « Sera retiré » dans la confirmation

Dans la phase `C` (`#revocation-confirmation`), la vue affiche un bloc
`#revocation-confirmation-liste` calculé par une fonction pure
`detailDeRevocation(moyen, moyens, { codes, typesInconnus, comptesDesMoyens })` à partir de la seule
projection de l'état :

- **Sera conservé** (`#revocation-confirmation-conserve`) :
  - `phrase` → « votre phrase secrète »
  - `webauthn-prf` → « votre passkey »
  - `recuperation` → « la feuille avec laquelle vous venez d'ouvrir »
- **Sera retiré** (`#revocation-confirmation-retires-titre` et liste
  `#revocation-confirmation-retires`) :
  - `phrase` (si présent et différent du moyen d'ouverture) → « votre phrase secrète »
  - `webauthn-prf` (si présent et différent du moyen d'ouverture) → « votre passkey »
  - Plusieurs phrases ou passkeys sont comptées comme les feuilles. Par exemple, avec deux passkeys,
    une ouverture par passkey affiche « 1 autre passkey » dans les retraits.
  - `recuperation` :
    - si ouvert par un autre moyen et `codes >= 1` → « 1 feuille de récupération » ou « N feuilles
      de récupération »
    - si ouvert par `recuperation` et `codes > 1` → « 1 autre feuille de récupération » ou « (N − 1)
      autres feuilles de récupération »
  - `typesInconnus` (si non vide, longueur `k >= 1`) → « 1 autre moyen non reconnu par cette version
    » ou « k autres moyens non reconnus par cette version »
  - si aucun autre moyen n'est retiré : « Sera retiré : aucun autre moyen. » sans liste `<ul>`.

Conformément à la règle D4 ([ADR 0049](0049-le-modele-d-etat-de-la-revocation.md)), aucun libellé de
cette liste n'emploie le mot « révoqué » ni n'affirme un fait accompli : tout reste au futur (« Sera
conservé », « Sera retiré »).

### 3. Cohérence exacte avec le bilan après acquit

`detailDeRevocation` retourne également `comptesRetires` (carte `{ [nomDeMoyen]: compte }`) et
`nombreRetires` (entier). Sur toute combinaison d'emplacements, ces deux champs coïncident
exactement avec `retires` et `nombreRetires` produits après acquit par `bilanDeRevocation`
(`src/coquille/portabilite-du-coffre.mjs`).

## Conséquences et limites

- La personne qui confirme une révocation voit exactement quel moyen reste et combien d'emplacements
  de chaque type disparaissent, en cohérence stricte avec la relecture qui suit l'acquit.
- Lorsque plusieurs feuilles de récupération existent, la confirmation indique le nombre exact
  d'autres feuilles retirées (par exemple « 2 autres feuilles de récupération »), mais ne peut pas
  distinguer individuellement deux feuilles par nom ou par date — cette limite est voulue par
  l'[ADR 0020](0020-enveloppe-de-cle.md).
- Aucune modification du Worker ni du format d'enveloppe n'est nécessaire.
