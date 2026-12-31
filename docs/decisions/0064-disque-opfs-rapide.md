# ADR 0064 — Accélérer la création du disque OPFS

- Statut — proposé.
- Date — 2026-12-14.
- Issue — [#347](https://github.com/pinfada/railsbox-vault/issues/347).
- Format actuel — [ADR 0034](0034-archive-authentifiee-et-racine-initiale.md),
  [ADR 0033](0033-hierarchie-de-cles-derivees-par-domaine.md) et
  [ADR 0019](0019-fraicheur-du-volume.md).

## Contexte

La création du volume de 512 Mio scelle 1 048 576 secteurs de 512 octets sous AES-GCM, zéros
compris. Chaque lot écrit 1 Mio de charge et 68 Kio de sceaux en deux appels. La barrière du support
précède la racine initiale, puis la marque de fin de création. Le changement de cadence d'E/S de la
PR #420 conserve le format v4. Les trois options ci-dessous demandent une décision du propriétaire
avant toute modification du format ou de la géométrie.

## Menace commune

L'attaquant peut lire, remplacer, effacer ou tronquer le fichier OPFS, le journal et le témoin. Il
peut rejouer une ancienne copie valide sous la même clé. Il ne dispose ni de la clé ni d'un accès au
moteur de confiance. Une incohérence doit interdire la lecture ou la reprise avant que le guest
reçoive des zéros ou des octets anciens pour un secteur qui lui a déjà été acquitté.

Une racine de génération lie l'identité du volume, sa géométrie et l'état de ses secteurs. La
génération et le témoin de fraîcheur doivent dater cette racine, y compris au retour d'une
transaction ou d'une restauration. Ils permettent de refuser des substitutions partielles. Un
attaquant qui rejoue une image cohérente de **tout** l'OPFS, témoin compris, peut encore revenir à
la naissance du volume. Une garantie contre ce retour arrière complet exige un ancrage monotone hors
de ce stockage ([ADR 0019](0019-fraicheur-du-volume.md),
[#23](https://github.com/pinfada/railsbox-vault/issues/23)). La suppression de toutes les données
peut rendre le coffre indisponible.

## 1. Secteurs blancs implicites authentifiés

Une carte complète d'un bit par secteur occupe 128 Kio pour 512 Mio. Le zéro d'un bit **vérifié**
autorise un secteur blanc. Un bit à un exige son secteur chiffré et son sceau. Une carte ou un sceau
introuvable provoque un refus quand le format l'exige. Le fichier porte dès la création une longueur
logique fixe et peut rester creux. La racine authentifie la carte via AEAD ou HMAC, avec le domaine,
le volume, la géométrie et la génération. Une carte initiale copiée sur une génération plus récente
échoue à cette vérification. La longueur attendue permet aussi de vérifier la troncature du support.

Le journal porte le nouveau secteur scellé et la transition du bit. La barrière doit rendre durables
les deux avant la racine qui les publie. Le point de contrôle commute sur une carte complète et
authentifiée avant de retirer les enregistrements rejouables. L'archive engage la carte et les
secteurs écrits, avec un export canonique qui ne dépend pas de la représentation des trous par le
système de fichiers.

La migration du v4 vérifie chaque secteur avant de construire une nouvelle image. Elle peut marquer
tous les secteurs migrés comme présents ou encoder les secteurs dont le clair vérifié est blanc.
Elle publie la nouvelle racine sous exclusivité après vérification et conserve l'ancien volume ou
une archive vérifiée jusqu'à validation. La complexité est élevée. Le plan logique reste fixe, mais
le chemin de lecture, la reprise et l'archive doivent comprendre la carte. Une carte claire sous
HMAC révèle les zones utilisées à qui lit le stockage. L'AEAD protège le contenu de la carte, tandis
que l'organisation des écritures peut encore renseigner sur cette utilisation.

## 2. Allocation paresseuse dans un fichier croissant

La carte authentifiée décrit la présence des secteurs et la racine engage une borne physique en plus
de la taille logique. À la naissance, le fichier de données est vide. Une écriture étend le fichier
jusqu'à la dernière position matérialisée. Un emplacement absent dans cette étendue ne rend des
zéros que si la carte courante l'atteste. Une troncature sous la borne validée ou un secteur alloué
dont l'enregistrement manque provoque un refus. Le retour vers un blanc ou une borne antérieure
requiert une racine valide plus ancienne, soumise à la même protection de fraîcheur que l'option 1.

Le journal engage ensemble les secteurs, leurs transitions et la nouvelle borne. La reprise
n'acquitte la croissance qu'une fois le support et les métadonnées durables. Elle doit reconnaître
l'extension supplémentaire que justifie une transaction interrompue, sans accepter une troncature
des données déjà validées. L'archive engage la carte, la borne et des enregistrements stables pour
les secteurs présents, y compris lorsqu'une écriture lointaine laisse un grand intervalle creux.

La migration lit et authentifie le v4, puis écrit dans un nouveau volume dont elle valide la carte
et la borne avant de déplacer le manifeste. La complexité est la plus élevée. Elle cumule le
protocole de l'option 1 et les transitions de longueur, le placement des sceaux dans un support
croissant, les échecs de quota différés et des vérifications supplémentaires à la reprise. La taille
physique révèle aussi jusqu'où le volume a été matérialisé.

## 3. Volume initial de 64 ou 128 Mio, agrandi par paliers

Le volume initial est scellé au format v4 à la taille choisie. Chaque agrandissement authentifie la
nouvelle géométrie et scelle les nouveaux secteurs avant de les rendre accessibles au guest. Un
effacement de sceau, une troncature ou le retour à l'ancienne géométrie contredit la racine
courante. Il faut également vérifier que le noyau, la partition, le système de fichiers et la graine
acceptent la capacité initiale et le redimensionnement.

Dans v4, la région des sceaux est située après la charge. L'étendre sur place déplacerait cette
région et compliquerait la reprise. Une mise en œuvre peut d'abord construire un volume de géométrie
supérieure sous un nom distinct, y transférer l'état authentifié, franchir la barrière, publier sa
racine et commuter le manifeste sous exclusivité. Le journal de l'ancien volume doit être rejoué
avant ce transfert. L'archive continue à engager un volume complet de taille déclarée. La
restauration valide sa géométrie avant de rouvrir le coffre. Le protocole de bascule doit couvrir
une coupure avant et après la publication du manifeste.

Les coffres v4 existants de 512 Mio restent ouvrables à cette taille. Un agrandissement peut
emprunter la même voie de copie vérifiée. Le scellement initial et l'archive réutilisent davantage
de code que dans les deux autres options. Le coût revient à chaque palier, avec un pic d'espace pour
la copie et des changements côté guest.

## Mesures sur OPFS

Relevé du 14 décembre 2026 dans le bac Cloudroom. AMD EPYC x86-64, 4 vCPU, 7,8 Gio de RAM, Linux
6.1.155+, volume ext4 sur `/dev/vda`, 21 Gio libres environ. Chromium Debian 156.0.8078.149 complet
sans fenêtre, profil persistant temporaire, origine de bouclage, Worker dédié. Charge moyenne à une
minute de 0,11 au lancement et de 0,93 à la fin. Une brève vérification unitaire a tourné pendant la
première série. Ces relevés du bac servent à comparer les gestes et restent à confirmer sur une
machine dédiée.

Le Worker mesure de la première opération de création à la fermeture des handles. La référence et
les volumes de 64 et 128 Mio passent par `openOpfsVolume` en mode transactionnel, avec les lots de 1
Mio, le scellement AES-GCM, le journal et la racine initiale, les barrières et la marque de fin.
Pour les deux prototypes, il crée le fichier de données (tronqué à 512 Mio pour le fichier creux,
longueur zéro pour le fichier croissant), le synchronise, signe une carte de 128 Kio et son en-tête
avec HMAC-SHA-256, puis écrit et synchronise la carte et son HMAC dans un voisin OPFS. L'en-tête
porte le volume, la génération zéro, la taille logique et la taille physique attendue. Ces deux
mesures couvrent le coût de la naissance sur OPFS. Le journal de ces formats, le témoin monotone, la
récupération et les agrandissements restent à implémenter et à chiffrer. La création ne comprend ni
versement de la graine ni boot de Rails.

Trois séries séquentielles, ordre alterné et volume neuf à chaque mesure. Valeurs brutes en
millisecondes.

| Création                                  |  Série 1 |  Série 2 |  Série 3 |
| ----------------------------------------- | -------: | -------: | -------: |
| Référence v4, 512 Mio, lots de 1 Mio      | 22 974,9 | 23 941,6 | 23 474,4 |
| Secteurs blancs implicites, fichier creux |      6,8 |      5,6 |      5,0 |
| Allocation paresseuse, fichier vide       |      6,0 |      6,1 |      5,2 |
| Volume initial v4, 64 Mio                 |  2 777,4 |  2 698,3 |  2 881,6 |
| Volume initial v4, 128 Mio                |  5 256,0 |  5 450,2 |  5 485,6 |

## Option 1 réalisée dans le moteur v5

Le propriétaire a autorisé l'implémentation et l'épreuve de l'option 1. L'accord avant fusion reste
requis. Le [format v5 proposé](../format-de-volume-v5.md) conserve les offsets du fichier v4. Le
support de 512 Mio logiques est étendu à 572 523 008 octets sans écrire les secteurs vierges. La
carte de 131 072 octets et l'empreinte des sceaux vivent dans la racine, dont le chiffré est lié à
la séquence, au volume et à la géométrie par AES-256-GCM et la hiérarchie HKDF de l'ADR 0033. Le
domaine `racine-creuse` utilise une clé à usage unique par publication. Le témoin chiffré dans un
domaine dédié nomme la séquence et l'empreinte de la racine exacte. Le stockage et les tailles de
journal ou d'archive peuvent encore révéler des informations sur les écritures.
[NIST SP 800-38D](https://csrc.nist.gov/pubs/sp/800/38/d/final)

Le journal engage ensemble chaque secteur scellé, sa transition vers présent et le sceau de l'ancien
point de contrôle. Quand une coupure laisse une réécriture en place incomplète, le journal permet de
vérifier dans l'ancienne racine l'état du point de contrôle et de reprendre les secteurs publiés. Le
nouvel état n'est acquitté qu'après les barrières de la charge, de la racine et du témoin. Le point
de contrôle barre le support, puis la carte complète et son témoin, avant de retirer la charge
rejouable. La matrice unitaire simule la perte des écritures non barrées entre chaque geste, ainsi
que l'arrivée prématurée d'écritures de données avant leur barrière. Les fichiers courts, les
manipulations de la carte, le recul face au témoin courant et la réinstallation d'une racine
homonyme sont refusés par un code typé. La campagne couvre douze gardes v5, dont l'engagement de
l'archive et le rattrapage du témoin avant le point de contrôle. Une coupure qui déchire le témoin
provoque un refus typé.
[Contrat de `flush()`](https://developer.mozilla.org/en-US/docs/Web/API/FileSystemSyncAccessHandle/flush)

Comme en v4, un témoin antérieur authentique combiné à une racine courante rendue illisible, même
par la corruption d'un seul octet, peut faire accepter l'état antérieur si celui-ci reste cohérent
avec les données et le journal. Ce cas est indiscernable d'une coupure pendant l'écriture de la
racine. L'ancre monotone externe de [#23](https://github.com/pinfada/railsbox-vault/issues/23) est
nécessaire pour détecter ce retour arrière et le rejeu cohérent de tout l'OPFS.

L'archive v5 suit les bits authentifiés en ordre d'adresse et contient exactement les secteurs
présents. La vérification et la restauration ont été jouées dans deux origines Chromium distinctes.
Le test de migration construit un fichier v4 réel, conserve la source et relit le v5 après
fermeture. L'épreuve unitaire refuse un dernier secteur v4 corrompu avant d'ouvrir la destination et
une coupure de la copie laisse sa marque de fin absente. La lecture d'un instantané privé v5
retrouve la même empreinte après réouverture et refuse une capture devenue périmée après écriture.
La liaison d'un instantané distribué continue de porter les artefacts acquis et la géométrie logique
reste identique.

## Mesure du moteur v5

Worker dédié sur OPFS réel, Chrome Headless Shell 156.0.8078.4 via Playwright 1.64.1, Linux
6.1.155+, AMD EPYC, 4 vCPU, 7,8 Gio de RAM. Une mesure commence juste avant `openOpfsVolume` et
s'arrête à la fermeture des handles. Trois naissances de 512 Mio, avec un nom neuf à chaque mesure.
Les valeurs mesurées sont **16,5 ms, 7,8 ms et 7,8 ms**, médiane **7,8 ms**, et le compteur de
scellements de secteurs reste à zéro. Une seconde série dans la passe navigateur ciblée a donné
**17,3 ms, 7,1 ms et 7,3 ms**. La série v4 de référence du tableau précédent avait une médiane de
**23 474,4 ms**. Les deux séries proviennent de passages distincts sur Cloudroom et servent de
mesure indicative. Elles couvrent l'initialisation du disque et excluent le versement de la graine
et le démarrage de Rails.

## Intégration restant à valider

L'ouverture du moteur écrit le v5 sur sélection explicite du format. Les parcours existants créent
encore le v4, notamment l'installation continue avec manifeste de la coquille. La migration et
l'archive v5 ont des entrées dédiées dans le moteur. L'activation dans le produit requiert la
coordination du manifeste, de la datation de l'installation et des entrées d'export et de
restauration, dont l'enveloppe de récupération. Les parcours d'instantané distribué sur un coffre v5
de production relèvent de cette intégration. Ces fichiers sont hors de la piste assignée pour ce
changement.

- Le moteur v5 refuse actuellement les sessions non transactionnelles. Le versement de la graine
  décrit par l'ADR 0034 (section « Le VERSEMENT hors transaction ») et l'installation de la coquille
  avec `transactionnel: false` utilisent ce mode. L'activation exige un nouveau chemin de versement
  compatible avec le journal v5. [ADR 0034](0034-archive-authentifiee-et-racine-initiale.md)
- La médiane de 7,8 ms couvre uniquement la naissance du disque. La mesure de bout en bout, du début
  du versement de la graine à la première réponse de Rails, reste à faire lors de l'activation.
- La validation du v5 en navigateur tourne actuellement sous Chromium uniquement.
