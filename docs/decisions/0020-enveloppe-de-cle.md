# ADR 0020 — L'enveloppe de clé vit hors du volume, en deux pages alternées, et une révocation retire l'emplacement

- Statut : accepté
- Date : 2026-08-28
- Issue : #21 · Invariants : `SEC-KEY-001`, `SEC-ORIGIN-001` · Jalon 5

> **Révision ANNONCÉE le 2026-09-10 par
> l'[ADR 0033](0033-hierarchie-de-cles-derivees-par-domaine.md) (#182, HIGH) :** la racine d'une
> page (décision 3) sera scellée sous une clé du domaine `enveloppe` à USAGE UNIQUE, avec un sel
> tiré écrit en clair dans la page ; rien n'est amendé ici tant que la tranche T2b n'a pas livré.

## Contexte

Depuis #18 ([ADR 0016](0016-format-de-volume-v3-dispositions.md)), un volume est scellé sous une
**clé de volume** — une DEK de trente-deux octets tirés — que le produit reçoit en mémoire et ne
sait ni fabriquer ni conserver. Hors harnais, un volume v3 est refusé faute de clé
(`VAULT_STORAGE_CLE_REQUISE`). L'ADR 0016 le dit sans détour : « une clé que le produit fabriquerait
et rangerait à côté du volume serait un chiffrement sans secret ».

#21 pose l'**enveloppe** qui rend cette clé récupérable sans jamais la rendre lisible : une ou
plusieurs clés de déverrouillage (KEK) enveloppent la DEK, et ajouter, remplacer ou révoquer une KEK
ne touche pas un octet des blocs. Les moyens d'OBTENIR une KEK — phrase secrète étirée, PRF WebAuthn
— sont #22 ; la récupération et sa révocation d'urgence sont #23. Cet ADR livre le format, ses
opérations et ses refus, sous une KEK fournie par le harnais, exactement comme la DEK l'est depuis
#18.

Il ne prend **aucune décision cryptographique nouvelle** : primitive, nonce, longueur d'étiquette,
budget de clé, injectivité des encodages et ordre des vérifications restent ceux de
l'[ADR 0015](0015-proprietes-cryptographiques-du-format.md), et le modèle de référence reste la
spécification. Il décide **où les octets vivent**, **comment une mutation reste atomique**, et
**quels refus sont rendus**.

Deux de ses décisions ont été corrigées par l'exécution, et elles sont écrites ici comme telles : la
règle d'autorité entre les deux pages (§ « La règle de repli ») et la somme de contrôle de page (§ «
Pourquoi un CRC-32 revient »). Les deux défauts ont été trouvés par des épreuves écrites avant
l'implémentation, pas par relecture.

## Décision 1 — Le fichier `<volume>.cles`, dans l'origine de confiance

L'enveloppe est un **quatrième voisin** du volume, à côté du manifeste (#10), du journal de
migration (#13) et du journal de génération (#16) :

```text
  vault-volumes/<volume>            le volume chiffré (ADR 0016)
  vault-volumes/<volume>.manifest   le manifeste (ADR 0007)
  vault-volumes/<volume>.gen        le journal de génération (ADR 0014)
  vault-volumes/<volume>.cles       l'enveloppe de clé (cet ADR)
```

Il vit sur l'**origine de confiance**, jamais sur l'origine applicative : c'est la topologie de
l'[ADR 0002](0002-topologie-origine-de-confiance.md), et le stockage OPFS y est partitionné par
origine. Le document applicatif ne peut donc pas le lire, et il ne reçoit rien de son contenu par le
port restreint — c'est l'extension de `SEC-ORIGIN-001` que cette tranche mesure.

Le suffixe `.cles` fait cinq caractères, moins que `.migration` : `MAX_VOLUME_NAME` se déduit du
plus long suffixe réservé, et l'ajouter **ne rétrécit aucun nom de volume déjà admissible**. Comme
les trois autres, il est refusé comme nom de volume, et il est **retiré avec le volume** : une
enveloppe qui survivrait à son volume ne protégerait plus rien, et un volume neuf du même nom y
trouverait un fichier de clés nommant un autre identifiant — refusé, mais après avoir laissé croire
qu'une clé existait.

**Pourquoi pas dans le fichier de volume.** Un volume est servi octet pour octet à v86 ; y
intercaler quoi que ce soit décalerait le système de fichiers du guest. C'est la raison qui a déjà
exilé le manifeste et les deux journaux, et elle vaut ici sans changement.

**Pourquoi pas dans le manifeste.** Le manifeste est lu par des chemins qui n'ont aucune affaire
avec les clés — compatibilité, migration, vérification d'archive — et il est reporté TEL QUEL dans
l'archive d'export. Y loger des DEK enveloppées les ferait sortir de l'appareil par le premier
export venu, sans qu'aucune décision ne soit prise.

## Décision 2 — La disposition : deux pages de 8192 octets, taille fixe

```text
  offset 0      page A   8192 octets
  offset 8192   page B   8192 octets
```

Une page :

| offset | largeur | champ                                           |
| ------ | ------: | ----------------------------------------------- |
| 0      |       8 | marqueur `VLTKEY01`                             |
| 8      |       4 | version du format d'enveloppe (1)               |
| 12     |       2 | nombre d'emplacements — **authentifié**         |
| 14     |       2 | réserve, à zéro                                 |
| 16     |       8 | compteur de version, monotone — **authentifié** |
| 24     |      16 | identifiant de volume — **authentifié**         |
| 40     |       4 | longueur de la liste, en octets                 |
| 44     |      12 | nonce de la racine                              |
| 56     |      32 | empreinte scellée des emplacements              |
| 88     |      16 | étiquette de la racine                          |
| 104    |       4 | CRC-32 de la page                               |
| 108    |     ... | liste ordonnée des emplacements, puis des zéros |

Un emplacement :

| offset | largeur | champ                                     |
| ------ | ------: | ----------------------------------------- |
| 0      |       8 | identifiant d'emplacement                 |
| 8      |       1 | type de clé de déverrouillage             |
| 9      |       1 | réserve, à zéro                           |
| 10     |       2 | longueur des paramètres publics           |
| 12     |      12 | nonce                                     |
| 24     |      32 | **DEK enveloppée**                        |
| 56     |      16 | étiquette                                 |
| 72     |     ... | paramètres publics du dérivateur, opaques |

Les entiers du CONTENEUR sont petit-boutistes, comme l'en-tête v3 et le reste des en-têtes sur
disque du dépôt ; ceux des données ASSOCIÉES sont gros-boutistes, comme tous les encodages
canoniques de l'ADR 0015. C'est le même partage qu'en v3, et il n'est pas rejugé ici.

**Le fichier ne change jamais de taille.** Il est alloué en une fois à la création. Un fichier qui
grandirait ou rétrécirait pendant une écriture offrirait un troisième état — ni l'ancien, ni le
nouveau — que rien ne relirait.

**Le plafond est de HUIT emplacements**, et chaque emplacement porte au plus 512 octets de
paramètres publics. Le pire cas tient donc en **4 780 octets** en v1 — 108 d'en-tête plus 8 ×
(72 + 512) — et **4 812** en v2, où l'en-tête en fait 140 ; très en deçà de la page dans les deux
cas. (Ce nombre a été écrit « 4776 » jusqu'à la revue de la PR #187, constat 11 de la revue de
format : il oubliait quatre octets d'en-tête.) Huit couvre l'usage visé — une phrase secrète, deux
ou trois passkeys, un ou deux moyens de récupération (#23), et de la place pour une rotation — et
borne le COÛT DU REFUS : l'ouverture essaie tous les emplacements sans court-circuit (décision 4),
et ce travail est payé à chaque tentative. Le franchir demandera une version de format, pas une
tolérance.

## Décision 3 — Ce que le scellement lie : AES-256-GCM, jamais AES-KW

Chaque emplacement enveloppe la DEK par **AES-256-GCM sous la KEK**, avec en données associées :

```text
  étiquette de domaine « railsbox-vault/enveloppe/v1/emplacement »
  nom de l'algorithme
  version de format
  identifiant de VOLUME
  identifiant d'EMPLACEMENT
  type de clé de déverrouillage
  paramètres publics du dérivateur (longueur préfixée)
```

Chaque champ est de largeur fixe ou préfixé de sa longueur : deux identités distinctes ne peuvent
pas rendre la même chaîne d'octets. C'est la condition posée par l'ADR 0015, et
`vm-enveloppe-modele.test.mjs` l'éprouve champ par champ.

**AES-KW est refusé.** C'est pourtant l'algorithme d'enveloppement de clé de WebCrypto, et il est
tentant. Il n'authentifie **aucune** donnée associée : une DEK enveloppée sous AES-KW serait
déplaçable d'un emplacement à l'autre et d'un volume à l'autre sans que rien ne bronche. C'est
exactement la propriété que cette tranche doit tenir. L'ADR 0015 l'écartait en une ligne ; ici la
ligne décide, et une épreuve d'architecture relit la décision
(`AUCUN module de l'enveloppe n'emploie AES-KW`).

**Le type et les paramètres publics entrent dans les données associées**, au-delà de ce que le
contrat de #21 exigeait. La raison est propre à #22 : les paramètres d'une dérivation par phrase
secrète — sel, coût mémoire, coût temps — vivront en clair dans l'emplacement. Non authentifiés, un
adversaire ayant accès au fichier pourrait les ramener à un coût dérisoire, garder une copie du
fichier et le casser à bas prix ; l'utilisateur, lui, ne verrait qu'un échec d'ouverture. Les lier
coûte zéro octet et ferme la question avant qu'elle ne se pose.

### La racine, et pourquoi le COMPTE est authentifié mais pas la LONGUEUR

Le fichier entier porte une **racine authentifiée sous la DEK** : l'empreinte SHA-256 de la suite
canonique ORDONNÉE des emplacements est le CLAIR, et l'en-tête — identifiant de volume, version de
format, compteur de version, nombre d'emplacements — est les DONNÉES ASSOCIÉES. C'est l'ordre de
l'ADR 0015, transposé : **vérifier d'abord, classer ensuite.** Un verdict de troncature, de mélange
ou d'autre volume posé sur un en-tête que rien ne garantit serait une devinette.

La longueur de la liste, elle, vit dans l'en-tête sur disque **hors** des données associées, et cet
écart est le mécanisme du refus de troncature : un adversaire qui retire un emplacement peut
rectifier la longueur, pas le compte. L'étiquette vérifie donc, et c'est APRÈS qu'on constate que
deux emplacements étaient authentifiés là où un seul est présent. Le verdict est établi.

L'encodage canonique porte, par emplacement, son identifiant, son type, ses paramètres, son nonce et
son **étiquette** — jamais la DEK enveloppée. La raison est celle de l'encodage des entrées de l'ADR
0015 : sous une même clé, un même nonce et une même identité, deux chiffrés distincts partageant une
étiquette constituent une forgerie GCM. La racine dit QUELS emplacements composent l'enveloppe et
dans quel ordre ; chaque emplacement dit qu'il est intact. Aucune des deux vérifications ne remplace
l'autre.

## Décision 4 — Les cinq opérations, et leur atomicité

> **Note du 6 septembre 2026 (#148, [ADR 0026](0026-revocation-d-urgence-et-page-libre.md)).** Elles
> sont **SIX** : `revoquerToutSauf(kek)` retire tous les emplacements sauf celui que la KEK ouvre,
> en une version et une barrière ; et la règle de remplissage ci-dessous s'étend à la page LIBÉRÉE,
> que toute mutation qui RETIRE une clé efface après la barrière qui publie.

`creer(dek, kek0)`, `ouvrir(kek) → dek`, `ajouter(kekNouvelle)`,
`remplacer(emplacement, kekNouvelle)`, `revoquer(emplacement)`.

**Les quatre mutations exigent d'avoir OUVERT l'enveloppe.** Une enveloppe n'est pas un trousseau
ouvert en écriture : c'est un état signé par la clé qu'elle protège, et sans la DEK on ne peut pas
sceller une racine.

**L'atomicité vient de l'alternance des deux pages**, et non d'un fichier temporaire renommé ni d'un
journal. Un écrivain écrit TOUJOURS la page qui ne fait pas autorité, puis franchit la barrière ;
c'est la barrière qui publie. Une coupure ne peut donc abîmer que la page qui ne faisait pas
autorité.

| Construction                       | Pourquoi elle est écartée                                                                                                                                                                                                               |
| ---------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Fichier temporaire + renommage** | suppose un renommage atomique ET disponible. `FileSystemFileHandle.move` n'est pas servi par les trois moteurs de la matrice #2, et l'ADR 0016 refuse déjà une atomicité entre DEUX fichiers là où un handle et une barrière suffisent. |
| **Journal d'intention**            | un cinquième fichier voisin, ses règles de reprise et son propre format, pour un état qui tient en quatre kilo-octets.                                                                                                                  |
| **Deux pages alternées** (retenue) | exactement ce que l'ADR 0014 fait déjà pour la racine de génération. Un seul fichier, un seul handle, une seule barrière.                                                                                                               |

**L'ordre à la création d'un volume est décidé, pas laissé au hasard : l'enveloppe est écrite et sa
barrière franchie AVANT que le volume n'existe.** Une coupure laisse alors au pire une enveloppe
orpheline — seize kilo-octets qui ne protègent rien. L'ordre inverse aurait laissé un volume
qu'aucune clé n'ouvre, c'est-à-dire le sinistre même que #21 doit empêcher.

**Révoquer le DERNIER emplacement est refusé** (`VAULT_ENVELOPPE_DERNIER_EMPLACEMENT`). Un volume
dont toutes les clés sont révoquées est un volume perdu, et perdre des données ne doit jamais être
le résultat d'un seul geste réussi. La sortie de cet état est la récupération, qui est #23.

**Une révocation RETIRE l'emplacement et réécrit la page entière, remplissage à zéro compris.** Une
révocation qui laisserait ses octets derrière elle — la DEK enveloppée d'une clé retirée, encore
lisible dans la queue de la page — ne serait pas une révocation.

> **Note du 11 septembre 2026 (#159).** `creer` REFUSE désormais sur un fichier `<volume>.cles` déjà
> présent, quelle que soit la version de ses pages (v1 ou v2) — code `VAULT_ENVELOPPE_PRESENTE`,
> nouveau, § 10.3 de la spec. Un fichier présent est soit l'enveloppe de CE volume (le recréer
> détruirait des emplacements sans geste explicite), soit celle d'un AUTRE volume (l'écraser
> détruirait une enveloppe qui n'est pas la nôtre) : aucune des deux pages n'est touchée. Le retrait
> explicite existe déjà (Décision 1, décrite plus haut : un volume est retiré avec ses voisins) ;
> c'est désormais le SEUL chemin vers une création sur un emplacement occupé.
>
> **Précision du 12 septembre 2026 (revue de sécurité de la PR #188, LOW-4).** « Présent » veut dire
> un fichier NON VIDE (`etat.taille > 0`) : un `<volume>.cles` de zéro octet n'occupe rien et n'est
> pas refusé — `creer` l'écrit par-dessus comme s'il n'existait pas. Un fichier de trois octets, ou
> de zéros mais non vide, EST refusé : la présence se juge sur la taille, jamais sur le contenu.

## Décision 5 — Le déverrouillage est une COUCHE au-dessus de l'ouvreur unique

> **Note du 30 décembre 2026 (#313).** Les ouvreurs génériques de `ouverture-par-enveloppe.mjs` ont
> été retirés : seuls des tests les appelaient. Le Worker de produit
> `public/runtime-worker-deverrouillage.mjs` ouvre l'enveloppe et efface la clé après usage ;
> `src/coquille/revalidation-sous-le-handle.mjs` revalide sous le handle. Le volume applicatif passe
> par `openVolumeForWrite`, qui vérifie son manifeste. Les épreuves du Worker, de la revalidation et
> de l'ouvreur sont respectivement `coquille-worker-deverrouillage.test.mjs`,
> `coquille-revalidation-sous-le-handle.test.mjs` et `vm-opfs-volume-open.test.mjs`. Le tableau de
> mutation ci-dessous décrit la campagne historique. Les gardes des ouvreurs retirés sont gardées
> par les épreuves citées ci-dessus. Sur le Worker servi, seule la transmission de l'ancre avait un
> mutant au retrait des ouvreurs. La PR #499 (#486) a ajouté un mutant du refus initial d'un coffre
> servi sans manifeste.

`src/vm/ouverture-par-enveloppe.mjs` lit le manifeste, en retient l'identifiant de volume, ouvre
l'enveloppe sous cet identifiant, puis appelle `openVolumeForWrite` INCHANGÉ avec la clé développée.
**Aucune ligne de `opfs-volume-ouverture.mjs` ni de `opfs-volume-open.mjs` n'est modifiée par #21.**
C'est délibéré : la tranche #19 travaille en parallèle sur la génération et l'ouverture, et une
tranche de clés qui déplacerait leurs gestes rendrait les deux irrelisables.

L'identifiant attendu vient du **manifeste**, jamais de l'enveloppe : sans deux sources réellement
distinctes, confronter l'enveloppe à elle-même ne prouverait rien. Le manifeste est la source,
l'en-tête v3 en porte une copie que l'ouvreur confronte déjà, l'enveloppe en porte une troisième que
cette couche confronte ici.

La clé développée est **effacée** dès que l'ouverture est rendue. Ce n'est pas une garantie — un
moteur peut avoir copié le tampon — c'est une fenêtre refermée, et elle est gratuite. Ce qui est
garanti est ailleurs : aucune fonction de cette couche ne RETOURNE la clé de volume, aucune ne la
journalise, et aucune ne la met dans un message vers l'origine applicative.

**Compatibilité.** Le harnais peut encore ouvrir un volume v3 sans fichier d'enveloppes, sous jeton.
La coquille ne crée un coffre que sur un emplacement vide. Un coffre auquel ce fichier manque rend
`VAULT_COQUILLE_ENVELOPPE_MANQUANTE`, par phrase comme par code. Le refus conserve les fichiers et
indique comment restaurer dans un autre navigateur compatible. Une sauvegarde intacte peut être
restaurée sur place lorsque le fichier des clés est absent et qu'il ne reste que le verrou ou des
voisins de zéro octet. Cela vaut après un refus ou une coupure pendant la vérification de l'archive.
Le retrait des fichiers avant cette vérification reste suivi dans #584.

### État de l'emplacement dans la coquille (#487)

Les lignes sont lues dans l'ordre. « Sans manifeste lisible » couvre son absence et les octets qu'on
a pu lire mais qui ne forment pas un manifeste. Un manifeste au-delà du plafond est aussi classé
comme illisible. Un refus de lecture du stockage arrête le constat. Les traces de service du disque
sont le journal de génération, le témoin et l'instantané. La prise du verrou peut laisser un fichier
`coquille` vide. Un manifeste, un journal ou un autre fichier résiduel de zéro octet ne suffit pas à
lui seul à refuser. Lorsqu'un disque subsiste sans fichier des clés, une trace de service le protège
de la réparation, même si elle est vide. Le fichier des clés, même vide, est confié à son lecteur.

| Fichiers constatés                                                                                                                                                            | Déverrouillage                                                                                                             | Restauration                                                                    | Épreuve                                                                                                                          |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| La lecture d'un fichier ou le constat de sa présence échoue.                                                                                                                  | Refus de lecture.                                                                                                          | Refus de lecture.                                                               | Portabilité, lecture refusée sur le support et dans le Worker.                                                                   |
| Le petit volume porte l'ancienne identité.                                                                                                                                    | Refus du coffre antérieur.                                                                                                 | Refus sur place.                                                                | Portabilité, coffre d'avant.                                                                                                     |
| Le manifeste lisible désigne un autre coffre ou format.                                                                                                                       | Refus du disque étranger.                                                                                                  | Refus sur place.                                                                | Portabilité, autre identifiant et autre format.                                                                                  |
| Le manifeste lisible et l'enveloppe sont présents. Le disque ou le petit volume peut encore manquer.                                                                          | Ouverture sous l'enveloppe existante si elle se lit. Le démarrage contrôle son propre disque.                              | Refus sur place.                                                                | Portabilité, coffre courant et restauration avant sa première ouverture.                                                         |
| Le manifeste lisible est présent sans enveloppe, avec ou sans disque.                                                                                                         | Refus d'enveloppe manquante.                                                                                               | Restauration ailleurs.                                                          | Portabilité, manifeste avec et sans disque. Worker par phrase et par code, puis Chromium jusqu'à la réouverture ailleurs.        |
| Aucun manifeste lisible. L'enveloppe ordinaire est présente. Le petit volume peut manquer ou le disque être inachevé.                                                         | Ouverture. Si le petit volume manque, il naît sous la clé existante. Le geste de reprise de l'installation garde son rôle. | Refus sur place.                                                                | Worker, création interrompue après l'enveloppe. Portabilité, installation coupée.                                                |
| Aucun manifeste lisible. L'enveloppe de récupération restaurée et le disque sont présents avec un petit volume non vide ou une trace de service non vide.                     | Refus du coffre servi sans manifeste.                                                                                      | Refus sur place.                                                                | Portabilité, chaque trace séparément.                                                                                            |
| Le manifeste manque ou son fichier est encore vide. L'enveloppe de récupération restaurée et le disque sont présents sans trace de service non vide ni petit volume non vide. | Refus de restauration interrompue.                                                                                         | Reprise sur place.                                                              | Portabilité et Chromium, coupure avant le manifeste.                                                                             |
| Le fichier du manifeste est malformé et non vide. L'enveloppe de récupération restaurée et le disque sont présents sans trace de service non vide ni petit volume non vide.   | Refus de restauration interrompue.                                                                                         | La cible refuse la reprise sur place. La sauvegarde reste restaurable ailleurs. | Reproduction documentée dans #584.                                                                                               |
| L’enveloppe de récupération est présente sans disque ni manifeste lisible.                                                                                                    | Ouverture par code sous l’enveloppe existante.                                                                             | Refus sur place.                                                                | Portabilité, enveloppe de récupération seule.                                                                                    |
| L'enveloppe est présente mais illisible.                                                                                                                                      | Refus du lecteur de l'enveloppe à l'ouverture.                                                                             | Refus sur place.                                                                | Worker, enveloppe illisible conservée. Le cas d'une écriture de restauration interrompue est suivi dans #587.                    |
| Un fichier de manifeste non vide et illisible existe sans enveloppe.                                                                                                          | Refus d'enveloppe manquante.                                                                                               | Restauration ailleurs.                                                          | Portabilité, manifeste malformé ou trop grand.                                                                                   |
| Sans enveloppe ni manifeste non vide, une trace de service non vide existe ou les deux volumes sont présents.                                                                 | Refus d'enveloppe manquante.                                                                                               | Restauration ailleurs.                                                          | Portabilité, traces prises seules, avec le disque, et avec les deux volumes.                                                     |
| Sans enveloppe ni manifeste non vide, le disque subsiste avec une trace de service vide.                                                                                      | Refus du coffre servi sans manifeste.                                                                                      | Refus sur place.                                                                | Portabilité, journal de génération, témoin et instantané de taille nulle.                                                        |
| Sans enveloppe ni manifeste non vide, et sans trace de service, seul le disque est présent, ou seul le petit volume non vide subsiste.                                        | Refus de restauration interrompue.                                                                                         | Reprise sur place.                                                              | Chromium, coupure avant l'enveloppe. Portabilité, disque de taille nulle. Course de portabilité, petit volume résiduel.          |
| Sans les fichiers ci-dessus, un voisin non vide subsiste, par exemple un journal de migration ou un fichier de sauvegarde.                                                    | Refus d'enveloppe manquante.                                                                                               | Restauration ailleurs.                                                          | Portabilité, chaque voisin isolé.                                                                                                |
| Aucun fichier du coffre, sauf éventuellement le fichier vide du verrou ou des voisins de zéro octet.                                                                          | Création par la phrase ou la passkey.                                                                                      | Restauration sur place.                                                         | Worker, création sous verrou. Chromium, refus de la première sauvegarde ou coupure, puis réouverture depuis la bonne sauvegarde. |

Le Worker vérifie une seconde fois que l'emplacement est vide après avoir pris le même verrou que la
restauration. Il garde ce verrou pendant l'écriture du fichier des clés et la naissance du petit
volume.

Avant le correctif, la reproduction de #487 sous Chromium part d'un coffre sauvegardé, dont seule
l'enveloppe a été retirée pour l'épreuve. L'inventaire affiche « Aucun coffre sur cet appareil » et
le parcours affiche « Créer votre coffre ». La phrase fait réapparaître `coquille.cles`, puis
l'ouverture affiche `VAULT_STORAGE_SCEAU_REFUSE`. Le code rendait le refus de récupération de la
coquille. La restauration de la sauvegarde sur place rend `VAULT_COQUILLE_EMPLACEMENT_OCCUPE` avant
et après le geste. Sur un emplacement vide, la même sauvegarde se restaure et le code rouvre le
coffre. L'épreuve établit les conséquences de la disparition du fichier. La cause de sa disparition
en usage courant reste inconnue.

## Décision 6 — L'archive n'emporte pas l'enveloppe

> **RÉVISÉE le 6 septembre 2026 par l'[ADR 0027](0027-archive-et-ancre-de-version.md) (#149, tranche
> 3 de #23) : l'archive emporte désormais une enveloppe de RÉCUPÉRATION SEULE. Rien de ce qui suit
> n'est réécrit — le motif reste juste, et l'ADR 0027 dit ce qu'il conserve et ce qu'il change.**

L'archive d'export (#12, ADR 0008/0016) porte le fichier de VOLUME tel quel. Elle ne porte **ni le
manifeste de clés, ni une DEK enveloppée, ni un octet du fichier `.cles`**. Deux épreuves le
tiennent : l'une exporte réellement et cherche le marqueur `VLTKEY01` et des octets d'emplacement
dans l'archive ; l'autre relit le chemin d'export et d'import et exige qu'aucun de ses modules ne
connaisse le voisin d'enveloppe.

**La conséquence doit être dite à l'utilisateur, pas découverte par lui** : la sauvegarde d'un
volume chiffré est la sauvegarde de DEUX choses, et ce dépôt n'en emporte qu'une. Perdre
l'enveloppe, c'est perdre l'archive. `SECURITY.md` le porte déjà pour la clé de #18 ; #21 ne fait
que déplacer l'objet de la phrase. La question « l'archive devrait-elle porter une enveloppe de
récupération ? » est POSÉE à #23, pas tranchée ici : y répondre par l'affirmative sans les codes de
secours reviendrait à mettre dans le même fichier le coffre et sa clé.

## Les deux corrections trouvées par exécution

### La règle de repli — une révocation ne révoquait rien

La première écriture retenait, parmi les deux pages, celle de plus grande version **qui s'ouvrait
sous la clé présentée**. `vm-enveloppe-operations.test.mjs` l'a réfutée en trois lignes : après une
révocation, la page PRÉCÉDENTE porte toujours l'emplacement révoqué, elle est parfaitement valide,
et la clé révoquée l'ouvrait. L'alternance, qui donne l'atomicité, conserve exprès l'état d'avant —
et un déverrouillage qui accepte l'état d'avant annule toute mutation de sécurité.

La règle correcte distingue deux natures de refus sur la page la plus récente :

- **`VAULT_ENVELOPPE_CLE_REFUSEE`** — la page est cohérente et signée, la clé n'y a pas
  d'emplacement. C'est l'ÉTAT COURANT, et il dit non. **Aucun repli** : refuser ici est le sens même
  d'une révocation ;
- **tout autre refus** — racine qui ne vérifie pas, liste tronquée, réordonnée, autre volume. La
  page n'est pas un état auquel on puisse se fier ; c'est ce qu'une coupure laisse derrière elle, et
  l'on retombe sur la page précédente. C'est là, et là seulement, que l'alternance opère.

### Pourquoi un CRC-32 revient, alors que l'ADR 0016 l'a justement retiré

> **NOTE DATÉE DU 11 SEPTEMBRE 2026** (#182, tranche T2b, revue de format de la PR #187, constat 8).
> **Cet ADR disait pourquoi la somme existe, jamais ce qu'elle couvre.** Le relecteur externe a dû
> retrouver son assiette par essais avant de tomber sur la règle, et il a raison de compter cela
> comme un défaut du CONTRAT : le dossier de vecteurs promet que chaque octet soit dérivable du seul
> texte, et un vérificateur indépendant qui transcrit une règle non publiée ne la vérifie pas.
>
> L'assiette est donc publiée au § 6.11 de la spécification, pour les deux versions de page :
> `CRC-32(en-tête, ses quatre octets de somme mis à ZÉRO, suivi de la liste des emplacements)`,
> polynôme réfléchi `0xEDB88320`, registre initial `0xFFFFFFFF`, complément final, écrit sur quatre
> octets petit-boutistes. L'en-tête fait 108 octets en v1 et 140 en v2, et le champ de somme recule
> de 104 à 136 ; le REMPLISSAGE n'entre pas dans l'assiette.
>
> Ce n'était pas une régression de la v2 — la v1 avait le même silence —, mais la v2 change
> l'assiette : le sel y entre, et l'offset recule. C'était donc le moment de l'écrire.

L'ADR 0016 retire le CRC de la racine de génération : là, une étiquette AES-GCM est vérifiable au
même moment, et elle est strictement meilleure. Ici elle ne l'est pas — vérifier l'étiquette d'une
racine d'enveloppe exige la DEK, qu'on ne peut obtenir qu'en développant un emplacement de la page,
c'est-à-dire APRÈS avoir décidé que cette page est celle qu'il faut lire.

Sans somme de contrôle, le lecteur ne distingue donc pas une page COMPLÈTE d'une page DÉCHIRÉE. Le
défaut n'est pas théorique : `vm-enveloppe-coupures.test.mjs` l'a produit en coupant une écriture à
quarante octets. La page portait alors l'en-tête NEUF au-dessus de la liste ANCIENNE, elle se
décodait sans broncher, elle paraissait être l'état courant, et une clé parfaitement légitime s'y
voyait refusée sans repli — **une coupure faisait perdre une clé.** Le CRC-32 rend cette page
structurellement invalide, donc écartée, donc suivie du repli qui la couvre.

Ce qu'il ne fait pas est écrit aussi : **il ne protège contre aucun adversaire.** Qui peut écrire
dans l'origine de confiance le recalcule sans effort. Il sépare l'accident de l'écriture complète,
exactement comme dans l'ADR 0014, et rien de plus.

La même mesure a réfuté une déchirure « à mi-page » comme instrument : la liste d'une enveloppe
ordinaire tient dans les premières centaines d'octets, si bien que couper à 4096 écrit la page neuve
ENTIÈRE et que le sinistre devient un synonyme de « coupure après ». La matrice porte donc deux
points de déchirure, dont un DANS l'en-tête.

## Refus typés

| Code                                  | Ce qu'il dit                                                                             |
| ------------------------------------- | ---------------------------------------------------------------------------------------- |
| `VAULT_ENVELOPPE_ABSENTE`             | il n'y a pas d'enveloppe. Le remède est d'en créer une, jamais d'essayer une autre clé.  |
| `VAULT_ENVELOPPE_ILLISIBLE`           | un fichier existe, aucune page n'est exploitable. Le remède est une sauvegarde.          |
| `VAULT_ENVELOPPE_CLE_REFUSEE`         | aucun emplacement ne s'ouvre sous cette clé. Couvre clé inconnue ET emplacement révoqué. |
| `VAULT_ENVELOPPE_RACINE_REFUSEE`      | l'étiquette de la racine ne vérifie pas. Modification et déplacement, indiscernables.    |
| `VAULT_ENVELOPPE_IDENTITE`            | la racine authentifiée décrit un AUTRE volume. Constat établi.                           |
| `VAULT_ENVELOPPE_TRONCATURE`          | le nombre d'emplacements trouvés diffère du nombre authentifié.                          |
| `VAULT_ENVELOPPE_MELANGE`             | le compte est juste, l'empreinte de la suite ordonnée ne l'est pas.                      |
| `VAULT_ENVELOPPE_REJEU`               | version authentique mais antérieure au minimum exigé.                                    |
| `VAULT_ENVELOPPE_MALFORME`            | structure inadmissible. Jamais complétée ni arrondie.                                    |
| `VAULT_ENVELOPPE_DERNIER_EMPLACEMENT` | révoquer la dernière clé laisserait un volume sans issue.                                |
| `VAULT_ENVELOPPE_PLEINE`              | le plafond d'emplacements est atteint.                                                   |
| `VAULT_ENVELOPPE_EMPLACEMENT_INCONNU` | l'emplacement visé n'existe pas ; il a peut-être déjà été révoqué.                       |

### Le refus de clé est UN, et le nom de l'issue n'est pas retenu

Le contrat de #21 nommait ce refus `VAULT_CLE_EMPLACEMENT_REVOQUE` tout en exigeant qu'une clé
INCONNUE rende un refus indiscernable de celui d'une clé RÉVOQUÉE. Les deux exigences ne tiennent
pas ensemble : un code qui affirme « révoqué » à qui présente une clé qui n'a jamais eu
d'emplacement énonce une cause que le format ne peut pas établir. C'est précisément le mensonge de
diagnostic que l'ADR 0015 refuse (« la cause n'est pas établie »), et ce dépôt ne l'écrit nulle part
ailleurs.

Le code retenu est donc `VAULT_ENVELOPPE_CLE_REFUSEE`, **unique pour les deux situations**, et son
champ `situations` les NOMME toutes les deux sans les départager. L'exigence de fond —
l'indiscernabilité — est tenue, et elle est mesurée ; c'est le nom qui change.

Publier deux codes obligerait d'ailleurs à conserver une trace des clés révoquées, c'est-à-dire à
répondre « oui, cette clé a existé » à qui la présente : un oracle offert à quiconque essaie des
clés. Une révocation RETIRE l'emplacement, et il ne reste rien qui puisse dire « celle-ci fut
valable ».

### Ce qui est mesuré de l'indiscernabilité, et ce qui ne l'est pas

**Mesuré** : le nombre d'invocations de `SubtleCrypto.decrypt`. Une clé révoquée et une clé inconnue
font exactement le même nombre d'appels sur le même fichier, et `vm-enveloppe-operations.test.mjs`
les compte — l'égalité est l'assertion.

**Une correction due à la MUTATION, et elle porte sur le raisonnement, pas sur le code.** Cet ADR
attribuait d'abord cette indiscernabilité à l'ABSENCE DE COURT-CIRCUIT dans la boucle d'essai. La
campagne de mutation l'a réfutée : rétablir le court-circuit ne cassait aucune épreuve de refus, et
la raison est évidente une fois dite — **un échec parcourt la liste entière de toute façon**,
puisqu'il n'y a jamais de correspondance. Les deux refus sont indiscernables sans que le
court-circuit y soit pour quoi que ce soit.

Ce que l'absence de court-circuit achète est réel, mais ailleurs : **une ouverture qui RÉUSSIT coûte
le même nombre d'appels, que la clé occupe le premier ou le dernier emplacement.** Avec
court-circuit, un succès au premier coûterait un appel et un succès au huitième en coûterait huit —
le temps d'un déverrouillage désignerait alors la clé employée, sur un fichier dont le nombre
d'emplacements est public. Une épreuve mesure désormais cela, et elle tue la mutation ; le
commentaire du code dit la bonne raison plutôt que l'ancienne.

**Non mesuré, et non promis** : le temps d'horloge. Ce dépôt ne maîtrise ni l'implémentation de
WebCrypto, ni les effets de cache, ni l'ordonnancement du moteur. La mesure ci-dessous montre
d'ailleurs qu'un SUCCÈS et un REFUS ne prennent pas le même temps — le succès ajoute la vérification
de la racine —, et cela n'a pas à être caché : réussir ou échouer est déjà connu de celui qui
présente la clé. Ce qui doit rester indiscernable, ce sont les deux ÉCHECS entre eux.

## La campagne de mutation

Chaque garde a été RÉELLEMENT retirée ou affaiblie, la suite relancée, et le résultat écrit. Une
garde qu'aucune épreuve ne tue n'est pas une garde — c'est la leçon que l'ADR 0014 a payée sur un
oracle devenu décoratif. Treize mutations, treize tuées, mais pas du premier coup : deux ont survécu
au premier passage, et ce sont elles qui ont le plus appris.

| #   | Garde mutée                                                | Verdict | Ce qui la tue                                                    |
| --- | ---------------------------------------------------------- | ------- | ---------------------------------------------------------------- |
| 1   | boucle d'essai sans court-circuit                          | tuée\*  | « une ouverture RÉUSSIE ne dit pas QUEL emplacement a répondu »  |
| 2   | pas de repli quand la clé est refusée sur la page courante | tuée    | 6 épreuves, dont la révocation et la rotation                    |
| 3   | somme de contrôle de page                                  | tuée    | 4 épreuves de la matrice de coupures                             |
| 4   | compte authentifié des emplacements                        | tuée    | « liste TRONQUÉE avec longueur rectifiée »                       |
| 5   | empreinte de la suite ordonnée                             | tuée    | « emplacement d'un AUTRE volume », « liste RÉORDONNÉE »          |
| 6   | identité de volume authentifiée                            | tuée    | 3 épreuves, du modèle jusqu'à la couche d'ouverture              |
| 7   | refus de révoquer le dernier emplacement                   | tuée    | « révoquer le DERNIER emplacement est refusé »                   |
| 8   | page écrite ENTIÈRE (remplissage compris)                  | tuée\*  | « une révocation ne laisse AUCUN octet de l'emplacement retiré » |
| 9   | identifiant d'emplacement dans les données associées       | tuée    | 3 épreuves, dont les vecteurs figés                              |
| 10  | écriture sur la page LIBRE                                 | tuée    | 4 épreuves, dont les trois de la matrice de coupures             |
| 11  | vérification de la racine avant de rendre la clé           | tuée    | 6 épreuves de refus                                              |
| 12  | code distinct pour « aucune enveloppe »                    | tuée    | 2 épreuves, unitaire et couche d'ouverture                       |
| 13  | effacement du tampon de clé après ouverture                | tuée    | « l'ouvreur unique reçoit la clé, et rien d'autre ne la voit »   |

**\* Les deux qui ont survécu au premier passage, et ce qu'elles ont corrigé.**

- **n° 1** a survécu parce que la propriété que le code prétendait servir n'était pas celle qu'il
  servait. Voir la section précédente : l'épreuve manquante a été écrite, et le raisonnement de cet
  ADR corrigé avec elle. C'est la mutation qui a le plus rapporté, et elle n'a rien changé au code ;
- **n° 8** a survécu parce que la MUTATION était mal conçue, pas la garde : elle injectait un résidu
  qui n'existait jamais, donc ne mutait rien. Refaite comme le sinistre réel — n'écrire que le
  préfixe utile de la page, laissant la queue de la version précédente sur le disque —, elle meurt
  sur l'épreuve qui cherche les octets de l'emplacement révoqué. Une mutation qui survit doit
  d'abord être soupçonnée elle-même.

## Mesures

`node tools/mesurer-enveloppe.mjs`, Node v24.14.0, win32 x64, 200 tours, support en mémoire — la
mesure porte sur la cryptographie, pas sur le disque. Pire cas mesuré exprès : enveloppe PLEINE, clé
au DERNIER emplacement.

| Geste                                   | médiane |     p95 |     max |
| --------------------------------------- | ------: | ------: | ------: |
| ouvrir — un seul emplacement            | 0,23 ms | 0,52 ms | 0,95 ms |
| ouvrir — 8 emplacements, clé au dernier | 1,06 ms | 1,75 ms | 2,86 ms |
| refus — 8 emplacements, clé inconnue    | 0,58 ms | 1,10 ms | 1,68 ms |
| créer                                   | 0,27 ms | 0,59 ms | 0,93 ms |
| ajouter puis révoquer (deux mutations)  | 2,39 ms | 3,20 ms | 4,73 ms |

**Négligeable, et le mot est justifié plutôt qu'affirmé** : le boot à froid de l'application de
référence se compte en dizaines de secondes (ADR 0005, p95 mesuré à 162 s), et le scellement d'un
volume neuf de 512 Mio en 87,6 s (ADR 0016). Une milliseconde de déverrouillage est quatre à cinq
ordres de grandeur en dessous.

**Ce que ces chiffres ne disent pas** : le coût de #22. Dériver une KEK d'une phrase secrète par
Argon2id est DÉLIBÉRÉMENT coûteux, et dominera de plusieurs ordres de grandeur tout ce qui est
mesuré ici. La mesure de #21 porte sur l'enveloppe seule, une KEK étant déjà en main.

## Limites

1. **Le retour arrière complet du fichier n'est pas détecté.** Qui peut écrire dans l'origine de
   confiance peut remettre une version antérieure des DEUX pages, et ressusciter ainsi une clé
   révoquée. `ouvrir` accepte une attente `versionMinimale` — c'est le point où un ancrage monotone
   se branchera —, mais **aucun ancrage hors du fichier n'existe avant #23**, et rien ne le fournit
   aujourd'hui. C'est la même limite que l'ADR 0015 nomme pour le volume, appliquée aux clés.
2. **Effacer la page courante fait retomber sur la précédente.** C'est le prix de l'alternance, il
   est le même que celui de la racine de l'ADR 0014, et il se confond avec la reprise après coupure.
   Un adversaire qui peut écrire dans l'origine peut donc dégrader l'enveloppe d'une version.
3. **Le fichier révèle, en clair, le nombre de clés d'un volume et leur nature.** C'est un canal
   auxiliaire assumé : un dérivateur doit pouvoir lire ses paramètres avant de dériver quoi que ce
   soit. Il ne révèle ni la DEK, ni une KEK, ni rien qui permette de les deviner.
4. **La KEK n'existe que sous harnais.** Comme la DEK depuis #18, et pour la même raison : les
   dérivateurs sont #22. `SEC-KEY-001` est donc EXERCÉ par le produit — l'enveloppe est réelle, ses
   opérations et ses refus le sont —, sous des clés de TEST. Ce qui manque n'est pas le mécanisme,
   c'est la façon dont un humain obtient sa clé.
5. **Le modèle et le chemin de production partagent les encodeurs canoniques.** Les vecteurs figés
   prouvent que les opérations assemblent les bons objets et que la DISPOSITION est juste — l'outil
   qui les fige pose les octets lui-même, sans appeler `encoderPage` —, mais ils ne prouvent pas que
   deux transcriptions indépendantes des DONNÉES ASSOCIÉES s'accordent. C'est la même limite qu'aux
   ADR 0015 et 0016, nommée ici plutôt que reconduite en silence.
6. **La mesure porte sur un moteur et une machine.** Node sur une machine de développement. Les
   trois moteurs de navigateur ne sont pas chronométrés ; l'épreuve de frontière, elle, y tourne.
7. **Le CRC-32 ne protège contre aucun adversaire.** Voir plus haut. Il sépare l'accident de
   l'écriture complète.

> **Amendement de l'[ADR 0021](0021-derivation-des-cles-de-deverrouillage.md) (#22, 28 août 2026).**
> La limite 4 ci-dessus est LEVÉE : deux dérivateurs produisent désormais une KEK à partir d'un
> geste utilisateur. Deux points de ce format changent avec eux, et pas un de plus — les trois
> opérations qui créent un emplacement acceptent un `identifiantEmplacement` FOURNI (l'info HKDF de
> la dérivation lie cet identifiant, qui doit donc exister avant la clé ; un doublon est refusé), et
> `importerCleDeDeverrouillage` laisse passer une `CryptoKey` VÉRIFIÉE, puisque les octets d'une KEK
> dérivée n'existent pas dans le tas JavaScript. Les limites 1, 2, 3, 5, 6 et 7 restent entières.

## Impacts sur les ADR antérieurs

Aucun ADR n'est réécrit ; chacun reçoit un amendement d'une phrase, qui renvoie ici.

| ADR      | Ce que l'enveloppe lui impose                                                                                                                            |
| -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **0002** | un quatrième voisin de volume vit sur l'origine de CONFIANCE, et n'est jamais atteignable depuis l'origine applicative.                                  |
| **0008** | l'archive ne porte PAS l'enveloppe (décision 6) ; restaurer une archive ne restaure pas la capacité de l'ouvrir. **Révisé par l'ADR 0027 le 6/09/2026.** |
| **0014** | l'alternance de deux pages validée par une barrière est reprise telle quelle, pour un autre objet que la racine de génération.                           |
| **0015** | l'enveloppe emploie les mêmes primitives et le même ordre de vérification ; `AES-KW`, écarté en une ligne, l'est ici pour une raison qui décide.         |
| **0016** | la clé de volume cesse d'être uniquement « reçue en mémoire » : elle est désormais RÉCUPÉRABLE par une KEK, sans que le produit ne la persiste en clair. |

## Alternatives rejetées

- **Loger l'enveloppe dans le manifeste.** Rejeté : le manifeste part dans l'archive, et les clés
  seraient sorties de l'appareil sans décision.
- **Loger l'enveloppe dans la réserve de l'en-tête v3.** Rejeté : 448 octets, quand un seul
  emplacement en fait 72 et que le plafond en demande 4 780 (4 812 en page v2). Et l'en-tête n'est
  pas authentifié.
- **`AES-KW` pour l'enveloppement de clé.** Rejeté : aucune donnée associée authentifiée. Voir
  décision 3.
- **Un fichier temporaire renommé.** Rejeté : `move` n'est pas servi par les trois moteurs, et l'ADR
  0016 refuse déjà une atomicité entre deux fichiers.
- **Conserver un emplacement révoqué avec une marque « révoqué ».** Rejeté deux fois : ce serait un
  oracle pour qui essaie des clés, et les octets de la DEK enveloppée survivraient à la révocation.
- **Court-circuiter la boucle d'essai dès qu'un emplacement s'ouvre.** Rejeté : le nombre de
  tentatives dirait alors quel emplacement a répondu, et distinguerait les deux échecs.
- **Rendre l'identifiant d'emplacement STABLE à travers un remplacement.** Rejeté : un nom stable
  pour deux secrets successifs empêcherait les données associées de distinguer l'ancienne enveloppe
  de la nouvelle.
- **Faire remonter la DEK jusqu'à l'appelant de la couche de déverrouillage.** Rejeté : la couche
  rend un backend, jamais une clé. Une épreuve le vérifie sur la valeur rendue.

## Risques et conditions d'abandon

Cette décision est révisée par un nouvel ADR si l'un de ces faits est établi :

1. #22 démontre qu'un dérivateur exige plus de 512 octets de paramètres publics, ou qu'un type de
   KEK demande un champ que l'emplacement ne porte pas ;
2. #23 livre un ancrage monotone hors du fichier, auquel cas `versionMinimale` cesse d'être une
   attente facultative et devient une exigence ;
3. **DÉCLENCHÉE le 6 septembre 2026.** #23 tranche que l'archive doit porter une enveloppe de
   récupération, auquel cas la décision 6 est amendée avec le format de cette enveloppe et ce
   qu'elle suppose des codes de secours — c'est l'[ADR 0027](0027-archive-et-ancre-de-version.md) ;
4. un moteur de la matrice #2 sert un renommage atomique sur OPFS, auquel cas l'alternance de pages
   peut être réexaminée — sans urgence, puisqu'elle fonctionne ;
5. le plafond de huit emplacements devient une gêne mesurée, auquel cas il monte sous une version de
   format et la borne du coût de refus est recalculée.

## Note datée du 11 septembre 2026 — la racine d'une page n'est plus scellée sous la clé de volume

La **décision 3** de cet ADR disait « la racine du fichier est scellée sous la DEK ». Ce n'est plus
vrai depuis la tranche T2b de [#182](https://github.com/pinfada/railsbox-vault/issues/182) : la page
passe en **version 2**, et sa racine est scellée sous une clé à USAGE UNIQUE dérivée par HKDF pour
le domaine `enveloppe` — ou `recuperation` pour la page qu'une archive emporte. Le sel de
trente-deux octets est TIRÉ à chaque écriture et écrit en clair dans la page, à l'offset 104 ;
l'octet 14, qui était du remplissage, porte le domaine. Rien d'autre ne bouge : ni le fichier, ni
l'alternance des deux pages, ni la liste des emplacements, ni la précédence des refus, ni le plafond
de huit.

**Ce que cela change à la décision 5 (l'atomicité) :** rien. **Ce que cela ajoute à la matrice de
coupures :** un geste de plus, la MIGRATION d'une page v1, éprouvée aux quatre sinistres et quatre
rangs de `tests/unit/vm-enveloppe-migration-page.test.mjs` — **soit SIX coupures réellement
produites sur les seize cellules**, parce que le geste ne porte que deux écritures de support et que
les rangs 3 et 4 n'ont donc rien à interrompre. L'épreuve ÉNUMÈRE ces six-là et exige l'égalité
depuis la revue de la PR #187 : un plancher aurait laissé la couverture baisser en silence. La page
v1 n'est PAS effacée par ce geste, et c'est ce qui le rend sûr.

**La condition d'abandon 5 est corrigée d'un chiffre :** le plafond de huit emplacements laisse,
avec l'en-tête v2, 3 380 octets libres au pire tarif — de quoi en porter cinq de plus. Le sel n'a
donc coûté aucun emplacement.

Voir l'[ADR 0036](0036-page-d-enveloppe-v2-et-budgets-exhaustifs.md) et le § 6.11 de la
spécification.

### Note datée — 2026-12-04 (#218, ADR 0061)

Septième opération d'enveloppe ajoutée dans `src/vm/enveloppe-de-cle.mjs` : `revoquerCodesSauf`,
sœur de `revoquerToutSauf` (une version, une barrière, page libérée effacée à zéros). Elle conserve
tous les emplacements non-type-4 et l'unique code de récupération que la KEK présentée ouvre. Aucun
changement de format ni du plafond de huit emplacements. Voir
l'[ADR 0061](0061-retirer-les-codes-que-l-on-n-a-plus.md).
