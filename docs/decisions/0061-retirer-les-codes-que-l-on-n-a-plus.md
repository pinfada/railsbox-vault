# ADR 0061 : Retirer les codes de récupération que l'on n'a plus

- **Statut** : Accepté
- **Date** : 2026-12-04
- **Issue** : #218 (`lot:cles-et-emplacements`)
- **Références** : ADR 0020, 0025, 0026, 0027, 0039, 0040, 0043, 0049 ; `SECURITY.md`
  (`SEC-RECOVERY-001`)

## Contexte

Depuis #214, un coffre peut porter plusieurs codes de récupération (emplacements de type 4), qui
ouvrent tous tant qu'ils ne sont pas retirés (ADR 0025, limite 10). Le seul geste de retrait offert
par la coquille était la révocation d'urgence (`revoquerToutSauf`, ADR 0026 & 0039), qui retire
aussi la phrase secrète ou la passkey.

L'enveloppe ne porte ni date ni nom par emplacement (ADR 0020). Une personne qui a égaré une feuille
ne peut donc pas désigner la feuille perdue par un nom ou un rang ; elle peut en revanche présenter
la feuille qu'elle tient encore, prouvant du même geste que cette feuille ouvre le coffre.

## Décision

1. **Septième opération de l'enveloppe (`revoquerCodesSauf`)** : sœur de `revoquerToutSauf` dans
   `src/vm/enveloppe-de-cle.mjs`. En une version et une barrière (`muter` avec `retire: true`,
   quatre gestes : publication, barrière, effacement de la page libérée à zéros, barrière), elle
   conserve tous les emplacements non-type-4 (phrase, passkey…) et l'unique emplacement de type 4
   que la KEK présentée ouvre. Une KEK qui n'ouvre pas un emplacement de récupération est refusée
   (`VAULT_ENVELOPPE_CLE_REFUSEE`). Un seul code présent est admis (avance la version et efface la
   page libérée). `muter` accepte un paramètre optionnel `versionMinimale` (défaut `null`, passé ici
   avec la version observée par la session).
2. **Désignation et égalité d'oracle** : la page envoie `vault.coquille.retirer-les-autres-codes`
   avec le seul code gardé. Le Worker vérifie ce code par `ouvrirParLeCode` (boucle sans
   court-circuit de #214) : un code déjà retiré et un code inconnu produisent le même refus
   (`VAULT_ENVELOPPE_CLE_REFUSEE`) au même nombre d'appels AEAD. La réponse
   (`vault.coquille.retirer-les-autres-codes-reponse`) ne porte que des noms et des nombres, jamais
   un identifiant d'emplacement ni un octet de clé.
3. **Aucune autorité nouvelle sur onglet ouvert (contre-examen HIGH-1)** : si la séance a été
   ouverte par un code de récupération (type 4), seul CE code de session peut être conservé ; tenter
   de garder un autre code est refusé (`VAULT_COQUILLE_ETAPE_HORS_ORDRE`) sans écrire. Un tiers
   tenant un onglet ouvert par la feuille du propriétaire ne peut donc pas créer sa propre feuille
   puis évincer celle du propriétaire, et la KEK de session n'est jamais périmée par ce geste. Pour
   retirer la feuille qui a ouvert la séance, le propriétaire verrouille puis rouvre avec la feuille
   qu'il veut garder.
4. **Transaction explicite sous erreur (contre-examen HIGH-2)** : une fois `revoquerCodesSauf`
   acquittée, la révocation est durable sur le support. Le Worker oublie `moyenRetenu`, inscrit la
   preuve du code gardé au secteur 1 suivie d'une barrière (`inscrireLaPreuve` + `flush`), retire
   une éventuelle copie résiduelle `coquille-sauvegarde`, puis renvoie le bilan et la nouvelle
   version. Un échec de la preuve ou du retrait de la copie après la mutation ne masque jamais la
   nouvelle version et publie le refus séparément (`preuveInscrite: false` /
   `copieDeSauvegardeEnErreur: true`).
5. **Interface hors parcours et confirmation en deux temps** : le bloc `retirer-codes` vit à l'écran
   `accueil` (ordre des 9 étapes de l'ADR 0040 inchangé), visible dès que le coffre porte au moins
   deux feuilles. Le clic sur « Retirer les autres codes de récupération » valide la saisie en
   direct (`etatDeLaSaisie`) puis ouvre une confirmation en deux temps (focus sur « Annuler », Échap
   annule) précisant ce qui est retiré, ce qui est gardé, le nouveau numéro de feuille à re-noter et
   le sort des sauvegardes déjà faites. La confirmation efface le champ avant l'envoi, passe par
   `modifierEtAttendre` (invariant C2-3 de l'ADR 0049) et ferme tout lien `blob:` de sauvegarde
   offert sur la page (constat MEDIUM-1).

## Conséquences et limites

- Aucun changement au format de l'enveloppe, du volume ni de l'archive.
- Les sauvegardes prises avant le retrait restent ouvrables par les anciens codes (copie déjà prise,
  ADR 0026 d.3) ; le texte de confirmation le dit explicitement.
- La limite d'effacement après coupure entre la première barrière et la seconde (ADR 0026 § limites)
  s'applique identiquement à `revoquerCodesSauf`.
- La conduite de `VAULT_ENVELOPPE_PLEINE` renvoie désormais vers ce geste pour libérer des
  emplacements sans toucher la phrase ni la passkey.
