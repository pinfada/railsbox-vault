# Installation OPFS sous un handle continu — #408

Mesure et preuves du 7 décembre 2026. Base : `30b5dcb` ; implémentation : `d5985d2`. La modification
garde le même handle de volume depuis la naissance jusqu'au manifeste. Les chemins qui ferment puis
rouvrent gardent leur confrontation d'empreintes.

## Protocole

- Image du run `47576536440`, inchangée : rootfs compressé de 173 139 759 octets, graine de 536 870
  912 octets décompressés, paquet `dc44cc1b`.
- Arbres locaux produits avec l'outillage du dépôt, sur `127.0.0.1:4293` et `localhost:4294`. Aucune
  publication distante. La base et le candidat utilisent exactement les mêmes artefacts.
- Chromium système 156, profil persistant neuf par essai, préférence
  `profile.cookie_controls_mode=0`, aucun instantané de reprise, aucun autre test lourd simultané.
- Même parcours que `clean1` : création du coffre, feuille de récupération éprouvée,
  verrouillage/rechargement, réouverture au code, clic de démarrage, formulaire Rails visible et
  champ « Libellé » focalisable. Les sondes CDP enregistrent les jalons sans modifier le produit.
- Le préchargement répond `occupe` sur ces essais locaux. Le réseau n'est donc pas assimilé à celui
  de la mesure de production de 132,826 s. Le gain évalué ici porte sur **l'installation OPFS**.
- Scripts, traces JSONL et résultats bruts : `/tmp/diag-boot-b/` sur le banc de l'agent.
  `measure-before408.mjs`, `measure-after408.mjs`, résultats `before408`, `after408`, puis
  confirmation finale `after408final`. Les profils et processus sont supprimés après la campagne.

## Mesure avant / après

| Phase                                                        |  Avant (s) | Après final (s) | Gain observé (s) |
| ------------------------------------------------------------ | ---------: | --------------: | ---------------: |
| Préparation installation                                     |      0.005 |           0.004 |            0.000 |
| Création, scellement, racine de naissance                    |     28.031 |          26.154 |            1.877 |
| Ouverture flux graine                                        |      0.013 |           0.007 |            0.006 |
| Décompression, empreinte source, versement                   |      6.466 |           6.052 |            0.414 |
| Flush et empreinte complète de liaison                       |      4.413 |           0.002 |            4.411 |
| Datation, dont seconde empreinte complète avant modification |      4.502 |           0.275 |            4.228 |
| Manifeste, clôture et retour                                 |      0.013 |           0.125 |           -0.111 |
| **Installation entière**                                     | **43.442** |      **32.619** |       **10.823** |

Fin du flux → racine : 8.915 → 0.277 s, gain 8.638 s.

Clic → formulaire : 157.862 → 145.345 s.

La suppression des deux relectures explique **8,638 s** sur le bloc ciblé. L'installation totale
baisse de **10,823 s (24,9 %)** sur cette paire ; la différence supplémentaire vient des variations
du scellement et des autres phases. Un témoin avant et deux essais après ne constituent pas une
estimation statistique de production. Le premier essai après, avant la refactorisation du registre
privé, donnait 33,325 s d'installation et 0,278 s pour le bloc ciblé ; la confirmation finale donne
32,619 s et 0,277 s. Le gain reproductible du bloc retiré est donc d'environ **8,6 s**.

La barrière du versement reste exécutée : les 2 ms de la ligne « flush et empreinte » après
modification représentent la barrière et les sondes, aucune lecture SHA-256 du fichier complet.
L'empreinte de source et celle de région restent calculées.

## Preuves

Le commit rouge `747a7ab` échoue sur `aucune fenêtre avant la racine` (`false !== true`) : le volume
est fermé avant la datation. L'épreuve verte utilise le vrai backend sur le double OPFS, compte une
seule ouverture de volume et zéro empreinte complète, puis confronte les secteurs à la réouverture
normale. L'épreuve Chromium tente effectivement une seconde saisie depuis un autre Worker pendant le
versement, après la racine et après le manifeste : elle est refusée à chaque fois.

Les 32 coupures unitaires couvrent les écritures, troncatures et barrières jusqu'au manifeste. Une
barrière retardée ne laisse pas retirer la racine avant sa résolution ; une barrière refusée laisse
le journal intact. Les compteurs vivants sont publiés puis repris, avec le coût des sceaux de
région, racine et témoin. Les anciens refus d'empreinte absente et de fichier substitué restent
testés.

Couverture complète : 3 756 tests, 3 738 réussites, 18 ignorés existants, **0 échec**. Total : 95,61
% lignes, 91,48 % branches, 93,20 % fonctions.

| Fichier touché                 |  Lignes | Branches | Fonctions |
| ------------------------------ | ------: | -------: | --------: |
| `opfs-creation-continue.mjs`   |   100 % |    100 % |     100 % |
| `opfs-volume-ouverture.mjs`    | 93,80 % |  90,74 % |   88,89 % |
| `versement-de-disque.mjs`      |   100 % |  95,65 % |     100 % |
| `application-de-reference.mjs` | 85,89 % |    100 % |   73,33 % |

Les lignes non couvertes du dernier fichier sont hors du chemin d'installation modifié : ouvreur du
boot et assemblage du démarrage, exercés aussi dans le navigateur.

Chromium : 7/7 épreuves d'installation/reprise, dont deux arrêts forcés du Worker avant le manifeste
; courses entre onglets : 8/8 scénarios Chromium, 3 scénarios d'autres moteurs ignorés. L'E2E
`reprise-installation.spec.mjs` passe également (1/1, 2,7 min) : graine refusée, clic sur «
Reprendre l'installation », puis boot de Rails avec la vraie image. Les préalables sont exigés
(`VAULT_E2E_EXIGER=1`), pas ignorés. Le profil de cet E2E est lui aussi sur disque, avec cookies
tiers admis pour le Service Worker du cadre applicatif.

| Campagne de mutation                              | Tués / mutants | Survivants |
| ------------------------------------------------- | -------------: | ---------: |
| Cycle de vie (dont 10 nouveaux mutants #408)      |        56 / 56 |          0 |
| Archive et récupération, dont datation historique |        30 / 30 |          0 |
| Enveloppe v2                                      |        19 / 19 |          0 |
| Hiérarchie de clés                                |        28 / 28 |          0 |
| Paquet applicatif                                 |        52 / 52 |          0 |
| Déphasage                                         |        21 / 21 |          0 |
| Coquille, 4 gardes des fichiers touchés           |          4 / 4 |          0 |
| **Total**                                         |  **210 / 210** |      **0** |

Commande des six campagnes complètes :

```sh
npm run check:mutations -- --campagnes=cycle-de-vie,archive-recuperation,enveloppe-v2,hierarchie-de-cles,paquet-applicatif,dephasage
```

La sélection complémentaire de `muter-gardes-coquille.mjs` passe par le même `campagneDeMutation`,
avec les quatre mutants visant `application-de-reference.mjs` et `opfs-volume-ouverture.mjs`. Elle
conserve l'épreuve de référence, la vérification syntaxique et l'atelier isolé du moteur.

Validation statique finale : `npm run lint`, **0 erreur** (deux avertissements déjà présents dans
`coquille-revocation-executeurs.test.mjs`) ; `npm run format:check` conforme ; plafonds de fichiers
et de fonctions : 17/17 épreuves réussies. Les navigateurs, profils temporaires et serveurs du banc
ont été fermés et supprimés ; les journaux et scripts de mesure restent dans `/tmp/diag-boot-b/`.
