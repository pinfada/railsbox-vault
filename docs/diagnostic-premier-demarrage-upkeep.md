# Premier démarrage d'Upkeep : diagnostic mesuré

## État au 31 décembre 2026

Les relevés d'Upkeep plus bas datent du 28 novembre 2026 : ils sont historiques et ne mesurent pas
Upkeep sur `main`. Upkeep 1.0.0 a été remesuré le 29 novembre sous Node v86 dans la
[PR #365](https://github.com/pinfada/railsbox-vault/pull/365), mais aucune nouvelle mesure de bout
en bout d'Upkeep dans le navigateur n'a été faite depuis le 28 novembre. Les autres mesures
ci-dessous portent sur l'application de référence, l'application vierge ou `home-hq`, sur des
machines différentes : leurs durées ne s'attribuent pas à Upkeep et ne se comparent pas d'une
machine à l'autre.

- **Instantané distribué ([PR #364](https://github.com/pinfada/railsbox-vault/pull/364)).** Sur une
  machine de 28 cœurs chargée par des constructions Docker parallèles (Chromium, profil neuf,
  référence 1.1.0), trois premiers démarrages avec instantané utilisable donnent **5,4 à 6,9 s** de
  boot, pour **82 à 177 s** du clic à l'application (le reste étant la graine et le runtime). Ce
  n'est pas une mesure d'Upkeep ; sans instantané, le coffre démarre à froid.
- **Paquet élagué ([PR #365](https://github.com/pinfada/railsbox-vault/pull/365),
  [`docs/quality-attributes.md`](quality-attributes.md)).** Le 29 novembre, sur un poste de
  développement partagé avec d'autres constructions Docker, l'image applicative compressée d'Upkeep
  1.0.0 passe de **51,6 à 21,5 Mio** (hors runtime et éventuel instantané). Dans la même PR, six
  démarrages à froid d'Upkeep sous Node v86 (sans navigateur ni OPFS) passent de **137,1 à 128,1 s**
  en médiane.
- **Paquet lu à la demande ([#238](https://github.com/pinfada/railsbox-vault/issues/238),
  [`2026-12-08-paquet-a-la-demande.md`](mesures/2026-12-08-paquet-a-la-demande.md)).** Ce n'est plus
  une piste : le mécanisme est livré dans `main` (cache de deux tranches lues depuis l'OPFS et
  vérifiées par SHA-256). Il vise la mémoire, pas le transfert réseau. Sur six blocs appariés sur un
  même exécutant GitHub (référence sans instantané, 30 décembre), il ajoute environ **8 s** face au
  paquet en RAM (**+7,81 s** en médiane au premier démarrage, pour 163,62 s au total ; **+7,88 s** à
  la réouverture, pour 98,70 s). Le pic RSS médian baisse de **70,7 Mio** à la réouverture (6 blocs
  sur 6), sans gain net reproduit au premier démarrage (−9,0 Mio en médiane, 3 blocs sur 6).
- **Premier démarrage à froid à 100 Mbit/s
  ([#444](https://github.com/pinfada/railsbox-vault/issues/444),
  [`2026-12-30-premier-demarrage.md`](mesures/2026-12-30-premier-demarrage.md)).** Série jouée le 30
  décembre au commit `8f6f3e8`, **avant** la fusion de #411 (paquet à la demande) et de #544
  (fuseaux) le 31 décembre : elle ne mesure donc pas `main` après ces deux changements. Sur dix
  essais à froid par application sur exécutants GitHub `ubuntu-24.04` sans instantané, la cible de
  60 s est manquée sur chaque essai. La référence met **171,3 s** en médiane (EPYC 7763, p95 : 171,9
  s), dont **98,1 s** (57 %) de chargement de Rails et 36,1 s (déduit) de téléchargement et
  préparation. `home-hq` met **155,4 s** en médiane (EPYC 9V74, p95 : 162,6 s), dont **91,7 s** (59
  %) de chargement de Rails et 33,8 s (déduit) de téléchargement et préparation. Les deux séries
  tournent sur des machines différentes et ne se comparent pas entre elles.
- **Décomposition du chargement de Rails
  ([#520](https://github.com/pinfada/railsbox-vault/issues/520),
  [`2026-12-31-chargement-de-rails-resultats.md`](mesures/2026-12-31-chargement-de-rails-resultats.md)).**
  Sur 36 démarrages à froid joués sur un même exécutant GitHub (Xeon Platinum 8370C) pour la vierge,
  la référence et `home-hq`, le seuil de 85 % de travail commun est atteint pour les trois
  applications, mais le seuil de 90 % reste indéterminé pour la référence (92,32 % en médiane sur
  88,20 s avec sonde) et `home-hq` (90,26 % sur 105,33 s). Ce verdict reposait toutefois sur un bloc
  inexpliqué de **24 à 25 s** dans `eager_load!`, compté commun par convention dans les trois
  applications. Le travail commun et le travail propre s'entremêlent dans les 18 essais
  instrumentés.
- **Fuseaux horaires chargés à la demande
  ([#542](https://github.com/pinfada/railsbox-vault/issues/542),
  [PR #544](https://github.com/pinfada/railsbox-vault/pull/544), mécanisme résumé dans
  [`docs/quality-attributes.md`](quality-attributes.md)).** Ce bloc d'environ 24 s était
  `TZInfo.eager_load!`, qui décodait 598 fuseaux depuis `/usr/share/zoneinfo` en Ruby pur. `TZInfo`
  est désormais retiré du préchargement et le coffre livre `tzinfo-data` compilé dans le cache
  Bootsnap (chiffres de la PR #544 : 603 entrées vérifiées, **+2,0 Mio** sur le paquet compressé de
  la référence et de la vierge). Dans les trois démarrages CI de validation sur exécutants GitHub
  (référence et vierge), la part d'`eager_load!` dans le chargement de Rails passe en médiane de
  **35,79 % à 13,44 %** (sans comparer les durées brutes entre exécutants de vitesses différentes).
- **Avant la première ligne de Ruby ([#545](https://github.com/pinfada/railsbox-vault/issues/545),
  [`2026-12-31-avant-ruby.md`](mesures/2026-12-31-avant-ruby.md)).** Dans trois démarrages CI à
  froid sur exécutants GitHub (référence et vierge), l'intervalle entre le lancement de
  l'application et la première ligne de Ruby représente **20,6 % à 27,2 %** du chargement de Rails
  (10,06 à 16,06 s selon l'épreuve et l'exécutant). Les deux postes dominants sont le calcul
  utilisateur hors pont (43,3 à 48,5 %, **déduit** comme amorçage de Ruby et RubyGems, sans compteur
  par processus) et le pont série lancé en concurrence (37,0 à 39,6 % de temps CPU, suivi dans
  [#549](https://github.com/pinfada/railsbox-vault/issues/549)). Les lectures disque ne pèsent que
  2,2 à 2,6 % de temps cumulé, avec zéro attente d'E/S (`iowait` à 0 ms).

L'essai historique d'Upkeep à 5 Mbit/s attribue environ **75 %** du délai au téléchargement du
runtime. Ce pourcentage dépend du débit simulé et ne se transpose ni aux artefacts actuels ni aux
essais à 100 Mbit/s de #444 (antérieurs à #411 et #544), où le chargement de Rails représentait 57 à
59 %.

## Mesures historiques du 28 novembre

Les commandes de mesure mentionnées dans cette partie décrivent les bancs utilisés à l'époque dans
la branche de la [PR #358](https://github.com/pinfada/railsbox-vault/pull/358) :
`mesurer-phases-guest.mjs`, `playwright.mesure-upkeep.config.mjs` et les variables `VAULT_MESURE_*`
sont absents de `main`, et `tools/mesurer-premier-demarrage.mjs` sur `main` est le banc de #444, pas
le banc exploratoire décrit ci-dessous. Seuls les relevés bruts d'Upkeep sont conservés ici.

Relevés du 28 novembre 2026, sans modification du produit. Deux essais exploratoires utilisaient
`node tools/mesurer-premier-demarrage.mjs` avec un profil Chromium privé. Le banc utilise maintenant
un profil persistant. Le harnais de référence crée un volume OPFS chiffré à partir de la graine
Upkeep, puis démarre la VM et attend une réponse HTTP de Rails. La réponse 404 sur
`/vault/invariant` est attendue pour une application extérieure et ne représente pas un échec du
démarrage.

**Environnement :** Windows x64, Intel Core i7-14700HX, 32 Gio de RAM, Chromium 156.0.8078.4, Node
24.14.0 ; deux essais, exécution sans autre construction lancée. Ces deux essais utilisent un
contexte Chromium privé dont l'OPFS peut résider en mémoire : ils ne mesurent pas les performances
d'un profil persistant sur disque. Paquet Upkeep 1.0.0, Ruby 3.3.12, Rails 8.1.4.1, PostgreSQL ;
graine de 512 Mio. Le manifeste utilisé a pour SHA-256
`b7b63a6efd764a4822c617ede3ca49d0096c7de67393dccced8511758b434093`.

## Parcours de la coquille, profil sur disque

Un troisième essai utilise la coquille réelle, le descripteur Upkeep et un profil Chromium
persistant neuf (`playwright.mesure-upkeep.config.mjs`). Du clic de démarrage à la confirmation, il
prend **186,0 s**. La coquille annonce 12,7 s pour acquérir le runtime, 121,5 s de boot de la VM, et
88,9 s du pont actif à la réponse de Rails. L'intervalle du montage au lancement est de 7,3 s. La
différence entre le total et l'acquisition plus le boot, environ 51,9 s, comprend l'installation de
la graine et les autres opérations de la coquille ; elle ne mesure pas l'écriture seule. La graine
installée représente 512 Mio décompressés. Le serveur est local, pas un téléchargement sur une
connexion Internet réelle.

Un second essai du même parcours ajoute des jalons dans le module servi par le banc de test
(`VAULT_MESURE_JALONS=1`), sans modifier le produit. Il dure **191,8 s** :

| Étape mesurée                               |  Durée |
| ------------------------------------------- | -----: |
| Installation complète de la graine          | 56,1 s |
| dont ouverture du volume                    | 29,1 s |
| dont versement de la graine                 | 19,6 s |
| acquisition du runtime                      | 13,5 s |
| montage jusqu'au lancement de l'application |  7,3 s |
| pont actif jusqu'à la réponse Rails         | 88,9 s |

Les 7,3 s entre montage et lancement incluent la génération du secret, le démarrage et les
vérifications PostgreSQL ainsi que le contrôle de schéma : ils bornent leur coût combiné, sans
attribuer précisément chacune de ces opérations. Sur ces deux essais locaux, l'attente de Rails et
l'installation expliquent la plus grande part du temps observé. Les jalons ne permettent pas de
conclure à un rejeu du journal PostgreSQL ; une première installation issue d'une graine fermée
proprement n'est pas une reprise après interruption.

Un troisième essai de la coquille, également instrumenté, ajoute l'horodatage côté navigateur des
lignes relayées par le journal du guest. Il dure **188,6 s**. L'installation prend 54,5 s, dont 28,6
s pour ouvrir le volume et 18,8 s pour verser la graine. Entre la ligne du PID de Puma et sa ligne
de mise en écoute, **57,4 s** s'écoulent : pendant cet intervalle Puma charge l'application Rails
avant d'ouvrir son port. L'intervalle pont → réponse dure 89,3 s au total. Le journal annonce
PostgreSQL prêt en 2 088 ms selon son propre chronomètre dans le guest.

Les lignes de Puma sont relayées par une lecture périodique du journal : leurs horodatages côté
navigateur comportent une latence de relève et ne doivent pas être interprétés à la milliseconde. La
ligne indiquant la génération du secret est relayée séparément ; son heure de réception ne date pas
le début ni la durée de cette génération. Ces mesures situent le principal délai de cet essai dans
le chargement à froid de l'application, avec un second coût notable pour l'installation du volume.
Elles ne reproduisent toujours pas les 7 à 10 minutes signalées.

### Mesure complémentaire des opérations dans le guest

Un essai séparé du 28 novembre utilise v86 sous Node avec le même paquet Upkeep 1.0.0. Le banc
`tools/vm/mesurer-phases-guest.mjs` ajoute des repères autour des opérations dans une **copie** du
rootfs et démarre une **copie** de la graine ; il ne modifie ni les images d'origine ni un coffre
existant. Les durées sont mesurées à la réception des lignes sur le port série :

| Opération                                    | Durée observée |
| -------------------------------------------- | -------------: |
| Génération et enregistrement du secret Rails |        0,186 s |
| Démarrage et vérification de PostgreSQL      |        3,982 s |
| Contrôle du schéma                           |        0,215 s |

Cet essai n'utilise ni navigateur ni stockage OPFS chiffré : il ne mesure pas le coût de ces
opérations sur le chemin de stockage de la coquille et ne peut pas être directement soustrait des
mesures navigateur. Il indique que, dans ce contexte isolé, le tirage du secret n'explique pas une
attente de plusieurs minutes. Le relevé brut se trouve dans
[`docs/mesures/phases-guest-upkeep-node.json`](mesures/phases-guest-upkeep-node.json).

Un second essai le même jour utilise cette fois Chrome installé, le parcours guidé réel et un profil
persistant neuf avec le volume chiffré dans OPFS. Seule la copie instrumentée du rootfs est servie
au profil de test ; ses empreintes sont recalculées. Le paquet Upkeep et sa graine sont identiques à
l'essai guidé précédent. Aucun coffre existant n'est ouvert. Les repères sont reçus directement sur
le port série, et leurs écarts sont mesurés dans le même Worker :

| Opération                                    | Durée observée dans Chrome |
| -------------------------------------------- | -------------------------: |
| Génération et enregistrement du secret Rails |                    0,224 s |
| Démarrage et vérification de PostgreSQL      |                    3,909 s |
| Contrôle du schéma                           |                    0,237 s |

Dans cet essai, le démarrage complet prend **142,9 s** ; l'installation de la graine prend 40,9 s,
et l'intervalle entre les lignes PID de Puma et mise en écoute, relayées par le journal, 41,2 s. La
phase affichée « préparation » dure 51,0 s. Ces résultats renforcent l'attribution du temps observé
à l'installation et au chargement à froid de Rails, mais ne démontrent pas la cause de l'attente
initiale de 7 à 10 minutes. Le relevé complet, les repères et l'empreinte de la copie instrumentée
figurent dans
[`docs/mesures/phases-guest-upkeep-chrome.json`](mesures/phases-guest-upkeep-chrome.json). Sur la
branche de #358, `VAULT_MESURE_GUEST_SORTIE` désignait un dossier vide où le banc
`mesurer-phases-guest.mjs` préparait l'image et son JSON. La copie compressée devait être placée
sous un nouveau nom dans `artifacts/reference-image/`, sans écraser une image existante. Le scénario
Playwright utilisait ce nom avec `VAULT_MESURE_GUEST_NOM` et le JSON avec `VAULT_MESURE_GUEST_JSON`,
en plus de `VAULT_MESURE_JALONS=1` et `VAULT_MESURE_PARCOURS=1`. Le serveur local devait exposer le
paquet Upkeep 1.0.0 et la copie instrumentée.

Un essai supplémentaire a utilisé Chrome installé sur la même machine (version 158.0.8127.37, mode
sans affichage, profil persistant neuf), au lieu du Chromium 156 du banc. Il prend **138,3 s** :
installation 38,8 s, dont ouverture du volume 19,2 s et versement 14,2 s ; acquisition du runtime
10,0 s ; pont actif jusqu'à la réponse Rails 64,6 s. PostgreSQL annonce 1 645 ms dans son propre
journal. La ligne de mise en écoute de Puma n'a pas été reçue par le banc avant la fin de cet essai
: sa durée de chargement précise reste donc inconnue. Une mesure par navigateur, à des moments
différents, ne permet pas d'attribuer leur écart au navigateur seul. Cet essai ne reproduit pas non
plus l'attente signalée.

Un autre essai Chrome a utilisé le serveur Upkeep déjà actif sur ce poste à l'adresse locale
`http://127.0.0.1:4179`, après lecture de son descripteur. Avec un profil persistant neuf et les
mêmes jalons, il prend **139,2 s** : installation 38,9 s, acquisition du runtime 10,3 s, puis 64,7 s
du pont actif à la réponse de Rails. Aucun coffre existant n'a été ouvert. Cette mesure ne permet
pas de savoir si ce serveur était celui de l'essai initial ; elle indique seulement que son état au
moment du relevé ne reproduit pas les 7 à 10 minutes.

### Premier démarrage avec un débit limité

Le 28 novembre 2026, un autre profil Chrome persistant neuf a suivi le parcours guidé avec le même
paquet Upkeep 1.0.0, toujours servi localement. Le banc a limité le réseau du navigateur à **5
Mbit/s**, avec 40 ms de latence simulée. Avant le parcours, le téléchargement sans cache d'un
fichier de 7 416 727 octets a pris 12,52 s, soit **4,74 Mbit/s** effectivement observés. Cette
calibration est séparée du temps du démarrage ci-dessous.

| Mesure                                 |                    Durée |
| -------------------------------------- | -----------------------: |
| Du clic de démarrage à la confirmation | **572,0 s (9 min 32 s)** |
| Acquisition du runtime                 |  **428,1 s (7 min 8 s)** |
| Installation de la graine              |                   47,6 s |
| Boot de la VM après acquisition        |                   94,9 s |
| Phase « préparation » affichée         |     476,0 s (7 min 56 s) |

L'acquisition explique environ **75 %** du démarrage dans cet essai. Les images compressées du
rootfs et du paquet représentent à elles seules 223,5 Mo à transférer ; les autres composants et les
vérifications s'ajoutent. La phase « préparation » comprend ce transfert : elle reste donc affichée
près de huit minutes dans ce scénario. Un délai de 7 à 10 minutes est ainsi reproductible avec une
connexion limitée, sans que PostgreSQL ou le secret aient besoin d'être la cause principale.

Ce débit et cette latence sont simulés dans Chrome ; ils ne mesurent ni la connexion ni
l'hébergement de l'essai initial. Il reste nécessaire d'obtenir ces conditions pour attribuer sa
cause à celui-ci. Le relevé brut est conservé dans
[`docs/mesures/premier-demarrage-upkeep-chrome-5mbps.json`](mesures/premier-demarrage-upkeep-chrome-5mbps.json).
Sur la branche de #358, le banc utilisait `VAULT_MESURE_DEBIT_MBPS=5` en complément de
`VAULT_MESURE_PARCOURS=1` et `VAULT_MESURE_JALONS=1`.

### Parcours guidé avec l'application réelle

Le même serveur a ensuite été testé par le parcours guidé de création du coffre, puis de
vérification du code de récupération, jusqu'au démarrage d'Upkeep. L'image contient bien Upkeep,
application Rails de gestion de l'entretien d'une maison, avec PostgreSQL ; ce n'est pas la fixture
`rails new` utilisée pour la preuve de fabrication. Le serveur expose le descripteur `upkeep` 1.0.0,
schéma `20260216235646`.

Le démarrage a pris **157,6 s**. L'écran a affiché la phase « préparation » pendant **66,0 s** entre
son apparition et l'apparition de la phase « démarrage ». L'installation de la graine a pris 53,5 s,
dont 28,7 s d'ouverture du volume et 17,8 s de versement. La ligne du PID de Puma et celle de mise
en écoute sont séparées de 41,2 s ; le relais périodique du journal limite la précision de ce
chiffre. PostgreSQL annonce 1 715 ms dans son propre journal. La réponse Rails est survenue 66,5 s
après l'activation du pont.

La préparation du coffre avant le clic de démarrage a pris 2,1 s dans ce scénario automatisé. Ce
temps ne comprend pas la lecture des consignes, la recopie manuelle du code ou les hésitations d'une
personne. Le profil était vierge et persistant, Chrome sans affichage, le serveur local ; il ne
reproduit ni un téléchargement distant ni nécessairement les conditions de l'essai signalé.

Un essai ultérieur a ouvert Chrome **visible** avec un autre profil de test et le même paquet
Upkeep. La coquille a annoncé le démarrage après 156 s ; le tableau de bord s'est ensuite affiché.
Les pages Areas, une fiche Kitchen, Supplies et Log étaient navigables. L'image de chat du tableau
de bord ne s'est pas chargée ; sa cause n'a pas été établie. Ce parcours confirme un affichage de
l'application réelle, sans prouver les écritures ou les temps sur un autre appareil.

## Relevés exploratoires en profil privé

| Étape observée                                   |       Durée |
| ------------------------------------------------ | ----------: |
| Préparation du volume, de l'appel à son retour   |      78,4 s |
| dont scellement initial                          |      25,8 s |
| dont versement de la graine                      |      44,9 s |
| Démarrage, de l'appel à la réponse               |     145,1 s |
| dont acquisition du runtime                      |      12,1 s |
| dont premier octet série jusqu'au montage        |      21,5 s |
| dont montage jusqu'au lancement de l'application |       7,6 s |
| dont pont actif jusqu'à la réponse Rails         |      98,3 s |
| **Total des deux appels**                        | **223,5 s** |

Le second essai donne 82,2 s pour la préparation (28,0 s de scellement, 46,7 s de versement), puis
130,9 s jusqu'à la réponse : 213,1 s au total. L'acquisition du runtime y prend 11,4 s, le montage
jusqu'au lancement 6,9 s et le pont jusqu'à la réponse Rails 87,4 s. Le journal PostgreSQL y annonce
2 282 ms.

Le journal de PostgreSQL annonce « prêt en 2390 ms » ; le schéma est déjà à jour et aucune migration
n'est lancée. Le secret est bien généré, mais son début et sa fin ne sont pas horodatés séparément.
L'intervalle montage → lancement englobe notamment le montage, le secret, PostgreSQL et le contrôle
du schéma : il ne permet pas de donner le coût individuel du secret ni de conclure sur un éventuel
rejeu du journal PostgreSQL. La durée annoncée par PostgreSQL est celle de son propre chronomètre
dans le guest, pas une mesure indépendante côté navigateur.

Ces mesures **ne démontrent pas** la cause d'une attente de 7 à 10 minutes : les parcours de la
coquille ont pris entre 2 min 18 s et 3 min 12 s sur cette machine, avec les fichiers servis en
local. Pour expliquer l'attente signalée, il faut reproduire le parcours sur l'appareil, le
navigateur et la connexion concernés. Aucun correctif de performance n'est inclus dans cette mesure.

### Indice historique à confirmer

Le commentaire de `tests/unit/vm-sonde-silence.test.mjs` rapporte un essai Chrome du 28 novembre :
PID de Puma vers 210 s après le lancement de la VM, puis écoute estimée vers 400 s. Cela suggère
environ 190 s entre ces deux repères, cohérents avec un chargement Rails long. Ce commentaire ne
contient ni le relevé brut, ni les conditions complètes ; il ne prouve donc pas à lui seul la durée
ni la cause du parcours de 7 à 10 minutes. Les tests qui le suivent emploient une horloge simulée.

## Conclusion

Dans l'essai historique d'Upkeep à 5 Mbit/s, le téléchargement représente environ 75 % du premier
démarrage. Dans la série à 100 Mbit/s de #444 (commit `8f6f3e8`, référence et `home-hq` sans
instantané), le chargement de Rails dominait (57 à 59 %). Depuis ce commit, trois évolutions et
mesures ont précisé la suite : la lecture du paquet depuis l'OPFS est livrée pour réduire la mémoire
(sans réduire le transfert réseau), au coût d'environ 8 s (#238, PR #411) ; le préchargement des
fuseaux horaires a été retiré (#542, PR #544) ; la fenêtre avant la première ligne de Ruby concentre
une part notable du chargement de Rails entre l'amorçage de Ruby et le pont série (#545). Aucune
nouvelle série de bout en bout n'a encore mesuré `main` après #411 et #544, ni Upkeep dans le
navigateur.
