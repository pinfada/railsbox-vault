# Chargement de Rails à froid, résultats du 31 décembre 2026 (#520)

**Le seuil de 85 % est atteint pour les trois applications. À 90 %, seule la vierge satisfait les
deux lectures. Le verdict reste indéterminé pour la référence et `home-hq`.**

**Ce verdict dépend d'un bloc d'environ 23 à 25 s dans `eager_load!`.** Le protocole classe le temps
exclusif de ce bloc dans le commun par convention, car l'initialiseur est défini dans `railties`. Sa
composition est inconnue. Il représente environ 23 à 27 % du total selon l'application. Si ce bloc
est laissé non attribué, la part commune médiane tombe à **67,2 % pour `home-hq`** et **65,0 % pour
la référence**. La lecture 2 devient indéterminée à 85 % pour les trois applications. Sa durée
proche dans les trois applications, et le rapport de 93,6 % de `home-hq` à l'étalon dans la lecture
1, sont des indices en faveur d'un travail partagé. Ils n'identifient pas les opérations de ce bloc.

| Application | Total avec sonde | Commun            | Propre          | Non attribué    | Écart avec moins sans sonde                  |
| ----------- | ---------------- | ----------------- | --------------- | --------------- | -------------------------------------------- |
| Référence   | 88,20 s          | 81,43 s (92,32 %) | 3,21 s (3,63 %) | 3,57 s (4,04 %) | +1,95 s en médiane, 4,58 s au maximum absolu |
| `home-hq`   | 105,33 s         | 94,96 s (90,26 %) | 7,32 s (6,97 %) | 2,84 s (2,68 %) | +1,54 s en médiane, 2,23 s au maximum absolu |

Les parts sont les médianes de la lecture par origine. Les écarts de paires comprennent le coût de
la sonde et la variation entre démarrages. Cette marge laisse 90 % indéterminé pour les deux
applications, même si leur part commune médiane dépasse 90 %.

La lecture sans sonde donne **113,62 % pour la référence**, parce qu'elle est plus légère que la
vierge et démarre plus vite. Le rapport atteint les deux seuils par la règle du protocole. Comme il
compare deux durées totales, il ne donne aucune part de travail commun.

Les 98,1 s de #444 restent la mesure antérieure. Cette série attribue le temps de démarrage mesuré
sur un autre exécutant, avec 88,20 s en médiane pour la référence instrumentée.

## Série et contrôles

Les **36 démarrages** ont été joués sur un seul exécutant GitHub Ubuntu 24.04, dans un seul job de
mesure. Il avait 4 processeurs virtuels, un Intel Xeon Platinum 8370C à 2,80 GHz et 15,6 Gio de
mémoire. Le navigateur était Chromium 156.0.8078.80. Chaque application a six paires validées avec
et sans sonde, dans l'ordre alterné prévu. Aucun essai n'a été exclu, aucun instantané n'a été
utilisé et les mises au point sont hors série. Les deux mesures s'arrêtent à la première réponse de
santé.
[Exécution GitHub et journaux](https://github.com/pinfada/railsbox-vault/actions/runs/52893650955).

Le commit du protocole initial est `f248848`, celui de l'amendement des lectures est `6411235` et le
commit mesuré est `b421cbf`. Les précisions antérieures à la série figurent dans l'appendice du
[protocole](2026-12-30-chargement-de-rails-protocole.md). Le
[relevé brut](2026-12-31-chargement-de-rails-serie.json) contient les 36 essais et les 18 traces de
l'invité. L'ordre des essais a été vérifié et l'analyse recalculée à partir de ce relevé est
identique à celle de GitHub.

La somme des intervalles dans l'invité et la durée navigateur diffèrent au plus de **15,134 ms** en
valeur absolue, soit **0,0173 %**. Les écarts signés vont de −9,401 à −0,400 ms pour la vierge, de
−15,134 à −2,067 ms pour la référence et de −8,200 à +7,233 ms pour `home-hq`. Le plus grand
intervalle contigu non attribué avant l'écoute est de 441, 768 et 392 ms, respectivement.

Tous les p95 ci-dessous sont les maximums des six valeurs. Les médianes sont calculées séparément
sur chaque grandeur, de sorte que leurs sommes ou rapports peuvent différer légèrement des médianes
des totaux ou des rapports.

## Lecture 1 — Comparaison avec la vierge sans sonde

Chaque rapport est le temps de la vierge divisé par celui de l'application du même tour. Les six
rapports atteignent 85 % et 90 % pour chacune des applications. Les 100 % de la vierge résultent de
sa comparaison avec elle-même.

| Application | Sans sonde (s), min. / méd. / p95 | Amplitude (s) | Rapport à la vierge, min. / méd. / p95 | Application moins vierge (s), min. / méd. / p95 |
| ----------- | --------------------------------- | ------------- | -------------------------------------- | ----------------------------------------------- |
| Vierge      | 96,90 / 97,32 / 99,67             | 2,77          | 100,00 % / 100,00 % / 100,00 %         | 0,00 / 0,00 / 0,00                              |
| Référence   | 84,61 / 85,86 / 87,47             | 2,86          | 111,20 % / 113,62 % / 114,62 %         | −12,37 / −11,69 / −9,79                         |
| `home-hq`   | 103,26 / 103,79 / 104,70          | 1,44          | 93,30 % / 93,62 % / 96,53 %            | 3,59 / 6,61 / 7,01                              |

## Lecture 2 — Attribution par origine et version

Les six valeurs de commun de la vierge vont de **96,90 % à 97,14 %**. Le contrôle à 90 % est donc
satisfait. Le classement s'appuie sur les fichiers et les initialiseurs effectivement observés dans
la vierge, à version égale, avec les cas non attribués conservés à part.

| Application | Part         | Secondes, min. / méd. / p95 | Pourcentage, min. / méd. / p95 |
| ----------- | ------------ | --------------------------- | ------------------------------ |
| Vierge      | Commun       | 93,55 / 95,82 / 96,92       | 96,90 % / 97,01 % / 97,14 %    |
| Vierge      | Propre       | 0,15 / 0,17 / 0,18          | 0,15 % / 0,17 % / 0,18 %       |
| Vierge      | Non attribué | 2,66 / 2,76 / 2,92          | 2,71 % / 2,83 % / 2,92 %       |
| Référence   | Commun       | 79,76 / 81,43 / 81,93       | 91,45 % / 92,32 % / 92,59 %    |
| Référence   | Propre       | 3,03 / 3,21 / 3,43          | 3,43 % / 3,63 % / 3,91 %       |
| Référence   | Non attribué | 3,01 / 3,57 / 4,42          | 3,50 % / 4,04 % / 4,95 %       |
| `home-hq`   | Commun       | 93,54 / 94,96 / 95,54       | 90,13 % / 90,26 % / 90,66 %    |
| `home-hq`   | Propre       | 7,16 / 7,32 / 7,52          | 6,83 % / 6,97 % / 7,12 %       |
| `home-hq`   | Non attribué | 2,56 / 2,84 / 3,09          | 2,46 % / 2,68 % / 2,94 %       |

La marge est, pour chaque application, le plus grand écart absolu entre essais appariés, rapporté à
la durée de l'essai. Après soustraction de cette marge, la plus basse part commune est de 94,15 %
pour la vierge, 86,32 % pour la référence et 88,02 % pour `home-hq`. La règle de décision exige
l'accord des deux lectures et conserve le verdict « indéterminé » quand ni l'atteinte ni le manque
du seuil ne sont établis.

| Application | Lecture 1 à 85 % et 90 % | Lecture 2 à 85 % | Lecture 2 à 90 % | Verdict à 85 % | Verdict à 90 % |
| ----------- | ------------------------ | ---------------- | ---------------- | -------------- | -------------- |
| Vierge      | Atteints                 | Atteint          | Atteint          | Atteint        | Atteint        |
| Référence   | Atteints                 | Atteint          | Indéterminé      | Atteint        | Indéterminé    |
| `home-hq`   | Atteints                 | Atteint          | Indéterminé      | Atteint        | Indéterminé    |

## Écarts des paires et dispersion sans sonde

| Application | Écart avec moins sans sonde (s), min. / méd. / p95 | Maximum absolu (s) | Amplitude sans sonde (s) |
| ----------- | -------------------------------------------------- | ------------------ | ------------------------ |
| Vierge      | −1,49 / 1,58 / 2,72                                | 2,72               | 2,77                     |
| Référence   | 0,36 / 1,95 / 4,58                                 | 4,58               | 2,86                     |
| `home-hq`   | −0,67 / 1,54 / 2,23                                | 2,23               | 1,44                     |

Les écarts signés des paires mêlent le travail de la sonde et la variation entre démarrages. Les
médianes de +1,58 à +1,95 s sont du même ordre que les amplitudes sans sonde de 1,44 à 2,86 s. Ils
ne permettent donc pas d'isoler le coût propre de la sonde. La marge prudente suffit pour trancher à
85 %. À 90 %, elle laisse la référence et `home-hq` indéterminées.

## Lectures historiques

Ces deux lectures privilégient l'intersection des composants entre les trois applications. La
lecture stricte retire aussi certains chargements pendant l'initialisation, les dépendances
déclenchées par une gemme propre et les composants de version différente. Leur « propre » inclut le
résidu, là où la lecture par origine peut isoler une part non attribuée. Les deux lectures
historiques manquent 85 % et 90 % dans les trois applications. Ce sont les estimations basses
prévues dans l'amendement. Elles n'entrent pas dans le verdict.

| Application | Lecture       | Part   | Secondes, min. / méd. / p95 | Pourcentage, min. / méd. / p95 |
| ----------- | ------------- | ------ | --------------------------- | ------------------------------ |
| Vierge      | Par composant | Commun | 55,76 / 58,35 / 59,25       | 57,80 % / 58,63 % / 59,75 %    |
| Vierge      | Par composant | Propre | 39,51 / 40,73 / 41,23       | 40,25 % / 41,37 % / 42,20 %    |
| Vierge      | Stricte       | Commun | 42,87 / 44,94 / 45,28       | 44,44 % / 45,27 % / 45,79 %    |
| Vierge      | Stricte       | Propre | 53,21 / 54,01 / 54,91       | 54,21 % / 54,73 % / 55,56 %    |
| Référence   | Par composant | Commun | 56,56 / 57,15 / 57,93       | 63,98 % / 65,09 % / 65,66 %    |
| Référence   | Par composant | Propre | 29,58 / 30,71 / 32,12       | 34,34 % / 34,91 % / 36,02 %    |
| Référence   | Stricte       | Commun | 43,37 / 44,05 / 45,06       | 49,48 % / 49,87 % / 50,97 %    |
| Référence   | Stricte       | Propre | 42,78 / 44,09 / 44,97       | 49,03 % / 50,13 % / 50,52 %    |
| `home-hq`   | Par composant | Commun | 58,34 / 58,71 / 59,49       | 55,41 % / 56,13 % / 56,59 %    |
| `home-hq`   | Par composant | Propre | 44,94 / 46,17 / 47,16       | 43,41 % / 43,87 % / 44,59 %    |
| `home-hq`   | Stricte       | Commun | 44,97 / 45,44 / 45,72       | 42,93 % / 43,36 % / 43,60 %    |
| `home-hq`   | Stricte       | Propre | 58,56 / 59,71 / 60,49       | 56,40 % / 56,64 % / 57,07 %    |

## Ordre et limites de l'attribution

Le commun apparaît **avant et après** du propre dans chacun des 18 essais instrumentés selon la
lecture par origine. Les deux lectures historiques voient aussi du commun après du propre dans les
18 essais. Le démarrage ne se découpe donc pas en un bloc commun suivi d'un bloc propre contigu.

### Analyse exploratoire pour le préchargement

Cette analyse a été ajoutée après la série à partir des 18 traces brutes. Pour chaque essai, le
premier travail propre observé est le premier intervalle où la pile contient un fichier applicatif
ou une gemme propre selon la lecture par origine. On répartit le temps commun de part et d'autre de
ce point. La dernière colonne isole, dans le temps commun après ce point, les intervalles qui ont un
appel propre dans leur pile. Les colonnes sont des médianes par essai, sans verdict de seuil.

| Application | Premier travail propre observé après le lancement | Commun avant | Commun après | Dont sous un appel propre |
| ----------- | ------------------------------------------------- | ------------ | ------------ | ------------------------- |
| Vierge      | 57,85 s                                           | 56,22 s      | 39,93 s      | 4,79 s                    |
| Référence   | 32,35 s                                           | 32,02 s      | 48,78 s      | 5,27 s                    |
| `home-hq`   | 35,08 s                                           | 34,69 s      | 60,26 s      | 7,42 s                    |

Pour les deux variantes suivantes, le « commun avant » exclut tout l'intervalle de Ruby prêt à
Bundler résolu ainsi que les segments dont l'origine est Bundler. La seconde variante attend le
premier fichier de l'application sous `/app` ou la première gemme dont le nom est absent de la
vierge, quelle que soit la version.

| Application | Commun avant, sans Bundler | Dont avant Ruby prêt | Commun avant, sans Bundler, avec la seconde coupure |
| ----------- | -------------------------- | -------------------- | --------------------------------------------------- |
| Vierge      | 40,22 s                    | 17,78 s              | 40,22 s                                             |
| Référence   | 17,79 s                    | 17,27 s              | 32,19 s                                             |
| `home-hq`   | 17,36 s                    | 17,36 s              | 36,20 s                                             |

Pour `home-hq`, tout le commun avant la première coupure, une fois Bundler retiré, se situe avant
Ruby prêt. La coupure est sensible aux versions. Puma 8.1.4 déclenche le premier classement propre
parce que la vierge embarque Puma 8.1.3. Dans la référence, le premier composant propre est `uri`
1.1.1. La seconde coupure ignore ces différences de version. Elle déplace donc le point à partir
duquel le commun est compté « après ».

**Commun ne veut pas dire préchargeable.** La résolution de Bundler est comptée commune dans cette
lecture, bien qu'elle lise le `Gemfile` et le fichier de verrouillage de l'application. Des
initialiseurs issus de gemmes communes peuvent également utiliser sa configuration. Même le temps
commun observé avant le premier appel propre peut donc dépendre de l'application. Les traces situent
le travail et renseignent son origine. Elles ne démontrent pas qu'un état préchargé puisse être
partagé.

Si les segments dont l'origine instrumentée est Bundler passent dans le propre, mon recalcul donne
**78,5 % pour `home-hq` et 81,7 % pour la référence**. La relecture indépendante rapporte **78,1 %
et 81,2 %**, respectivement. Si l'on reclasse aussi le reste de l'intervalle entre Ruby prêt et
Bundler résolu que le banc rattache à Bundler, on obtient **73,9 % et 76,1 %**. Ces variantes
donnent toutes moins de 85 %. Dans le verdict du protocole, la borne basse de `home-hq` dépasse 85 %
de **3,02 points**. Ces calculs de sensibilité ne changent pas ce verdict.

Ruby 3.3.12, Bundler 2.5.22 et les composants Rails 8.1.4.1 coïncident dans les trois paquets. Puma
8.1.4 dans `home-hq` diffère de Puma 8.1.3 dans la vierge. Bootsnap 1.27.1 dans la référence diffère
de Bootsnap 1.26.2 dans la vierge. La lecture par origine traite les composants de version
différente comme propres. Elle classe le fichier de gemme par son origine même lorsque l'application
le déclenche, et classe la configuration applicative observée comme propre. La lecture stricte est
plus restrictive sur ce déclenchement. Une partie du travail d'un initialiseur peut être effectuée
par des appels indirects que la sonde ne voit pas séparément.

Dans l'initialiseur `eager_load!`, le détail en temps exclusif est le suivant.

| Application | Code applicatif (s), min. / méd. / p95 | Gemmes (s), min. / méd. / p95 | Reste du bloc (s), min. / méd. / p95 |
| ----------- | -------------------------------------- | ----------------------------- | ------------------------------------ |
| Vierge      | 0,08 / 0,09 / 0,12                     | 10,21 / 10,80 / 11,03         | 24,58 / 24,80 / 25,08                |
| Référence   | 0,16 / 0,20 / 0,22                     | 6,96 / 7,34 / 7,54            | 23,32 / 23,87 / 24,61                |
| `home-hq`   | 3,70 / 3,96 / 4,02                     | 10,10 / 10,55 / 10,70         | 23,89 / 24,75 / 25,47                |

Le reste du bloc représente environ 24 à 25 s, y compris pour la vierge. La trace ne l'associe à
aucun chargement de fichier observé. Sa composition est inconnue.

La synthèse de l'artefact GitHub avait agrégé les trois durées de `eager_load!` en un objet et rendu
une médiane nulle. La correction de #528 calcule désormais une distribution par durée. Le tableau
reprend ces distributions recalculées depuis les relevés bruts de la série. Les verdicts sont
identiques à ceux de l'artefact original.

Les durées, les écarts d'horloge et les origines de fichiers sont observés. Les parts et les
verdicts sont des attributions selon les règles écrites. La série couvre trois applications à froid,
dont une seule application extérieure (`home-hq`), sur un exécutant et un navigateur, avec Ruby 3.3
et des versions de gemmes proches. Une application qui fait davantage de travail propre au démarrage
aurait, à socle comparable, une part propre plus grande. La série ne mesure ni la réutilisabilité de
l'état chargé entre applications, ni un gain de préchargement ou d'instantané, ni le temps jusqu'à
une page utilisable. Elle n'établit aucun pourcentage universel pour toute application Rails.
