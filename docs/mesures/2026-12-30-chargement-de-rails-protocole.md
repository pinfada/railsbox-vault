# Protocole de décomposition du chargement de Rails (#520)

Ce protocole précède les mesures. Les amendements seront datés et motivés dans un appendice. Le
compte rendu citera le commit de cette première rédaction et les exécutions GitHub utilisées.

## Périmètre et ordre des essais

Le chronomètre de #444 part du lancement de l'application et s'arrête à la première réponse HTTP à
`/vault/health`, quel que soit son statut. Le banc du navigateur conserve Chromium, le parcours du
premier démarrage, le débit de 100 Mbit/s et un profil neuf par essai. Les trois applications sont
le `rails new` vierge versionné dans `tests/fixtures/application-rails-new`, `apps/reference` à la
révision du banc et `home-hq` au commit `18a4536d9e332340ad2208cf22079c8ef3eb4e69`. La fabrication
se fait dans des jobs séparés. La mesure se fait sur un seul exécutant GitHub Ubuntu, une
application à la fois. Le relevé indique le modèle de processeur, le nombre de cœurs virtuels, la
mémoire, le navigateur et la charge avant chaque essai. Le code tiers est fabriqué et mesuré sans
secret, avec `contents: read` et sans laisser de jeton dans Git.

Les mises au point sont annoncées, limitées à un ou deux démarrages par exécution et exclues. La
série comporte six tours. Chaque tour joue les trois applications dans cet ordre de départ : vierge,
référence, `home-hq`. L'ordre tourne d'un cran au tour suivant. Pour chaque application, les deux
essais du tour se suivent, avec puis sans sonde si le tour est impair, en ordre inverse s'il est
pair. Cela donne six paires par application, soit 36 démarrages. Tous les essais de série comptent,
y compris les premiers. Les deux bras emploient les mêmes paquets et le même banc navigateur.

## Horloges et jalons

Le système invité relève, sur une horloge monotone, le lancement, Ruby prêt (premier code de la
sonde Ruby), Bundler prêt, la fin des chargements des gemmes du socle et des autres gemmes, la fin
de l'initialisation Rails, la mise à l'écoute par Puma et la première réponse de santé lue par le
pont. Les deux jalons de fin des chargements sont les dernières sorties de chargement de chaque
famille avant l'écoute. Ils peuvent être entrelacés avec l'initialisation ou arriver dans un ordre
différent selon l'application.

La somme des intervalles de l'invité est comparée par essai au temps de chargement vu du navigateur.
Le relevé publie l'écart signé, en secondes et en pourcentage. La tolérance est le plus grand de 2 s
et 3 % du temps navigateur. Elle couvre notamment la granularité du début et le trajet du message de
santé. Un écart au-delà de cette borne rend l'attribution de l'essai inexploitable. Un essai sans
sonde ne fournit que la référence navigateur.

## Règle d'attribution

Le socle de chargement est Ruby et sa bibliothèque standard, Bundler, Puma, Rails (les composants du
paquet Rails) et les dépendances de ces composants, de Puma et de Bundler qui sont effectivement
chargées par ces trois applications. Le relevé garde les noms et versions observés. Un chargement de
gemme est compté en temps exclusif : on attribue les chargements imbriqués à leur fichier, puis on
les déduit du temps du chargement parent.

La lecture par composant compte le démarrage de Ruby, la préparation de Bundler, les chargements
exclusifs du socle et le lancement de Puma hors initialisation dans la part commune. La
configuration et l'initialisation Rails (y compris routes, modèles et initialisateurs), les autres
gemmes et le reste jusqu'à la santé vont dans la part propre. Quand une gemme du socle se charge
pendant l'initialisation, son temps exclusif va au socle, et le temps qui la configure reste dans
l'initialisation. Le temps résiduel avant la mise à l'écoute qui ne peut être rattaché à ces
opérations est attribué au propre. L'attente de la requête de santé est publiée à part dans cette
part propre.

La lecture stricte retire du commun tout chargement du socle déclenché par une gemme propre ou
exécuté pendant l'initialisation, ainsi que le travail d'un composant dont la version diffère entre
les trois applications. Une version de Ruby différente ferait aussi classer son démarrage dans le
propre. La première lecture admet la communauté de fonction entre versions. La seconde exige la
communauté du travail dans les trois cas étudiés. Les deux lectures sont des conventions
d'attribution. Le relevé dira si chacune trouve du commun avant ou après du propre.

## Calculs, exclusions et décision

On calcule pour chaque essai les secondes et le pourcentage de chaque part sur l'intervalle complet
de l'invité. On résume chaque grandeur séparément par la médiane, le p95 au rang supérieur et le
minimum et maximum. Le p95 est le maximum sur six essais. Le coût de la sonde est la différence
signée des deux temps navigateur dans chaque paire. On publie la médiane, l'étendue et le maximum
absolu de ces différences.

Un démarrage refusé, un instantané utilisé, un jalon obligatoire absent ou incohérent, ou une
horloge hors tolérance rend l'essai inexploitable. On publie son motif, sans remplacement ni rejet
sur la seule durée. La conclusion par application exige ses six paires valides.

Pour chaque lecture et chaque application, on décide séparément à 85 % puis à 90 %. Le seuil est
atteint si tous les pourcentages le dépassent ou l'égalent après retranchement d'une marge égale au
plus grand écart absolu de sonde observé, en proportion du temps de l'essai. Il est manqué si tous
restent sous le seuil même après ajout de la marge. Sinon le seuil reste indéterminé. Si le coût est
du même ordre que l'écart que l'on cherche à interpréter, le relevé donne les chiffres sans trancher
cet écart. Une divergence entre lectures est publiée. La conclusion concerne ces trois applications
à froid sur cet exécutant. Elle ne mesure ni la réutilisabilité des états produits, ni l'effet d'un
préchargement.

## Précisions du 31 décembre 2026, avant la mise au point

- La préparation de Bundler se termine au premier retour réussi de `Bundler::Runtime#setup`. Le
  lancement de Puma pris dans la part commune est borné à son appel d'ouverture du port. Le reste
  hors chargements attribuables suit la règle du résidu.
- La sonde observe les fichiers ouverts par `require`. Un chargement via `require_relative`, `load`,
  ou une extension qui charge elle-même un fichier sans passer par cette méthode reste imputé à
  l'appel englobant, ou au résidu s'il est hors d'un tel appel. Le détail obtenu est une
  décomposition du temps écoulé, et cette limite reste visible.
- Si un essai présente un écart des horloges hors tolérance, la lecture de son total depuis le
  navigateur reste publiable. Son attribution dans l'invité ne compte dans aucun verdict. Un échec
  de mise au point reste hors série.
- Le job de mesure utilise l'image Ubuntu 24.04 officielle de Playwright 1.64.1, épinglée par
  empreinte. Elle contient le Chromium de la version verrouillée par le dépôt. Les trois
  applications et les deux bras partagent ce conteneur sur le même exécutant GitHub.

## Amendement du 31 décembre 2026, avant la série

La relecture de la PR #521 montre que l'intersection initiale écarte des composants Rails que la
référence allégée ne charge pas et des gemmes livrées par `rails new` qui ne sont pas dans cette
intersection. Elle classe aussi dans le propre le travail des initialiseurs de Rails hors des
chargements de gemmes identifiés. Cet amendement est écrit sans avoir lu les relevés ni
l'attribution de la première mise au point. Cette exécution et les mises au point suivantes restent
hors série. La mise au point suivante démarre la vierge et `home-hq` avec la sonde.

1. **Différence avec la vierge.** Pour chaque tour, on divise le temps navigateur de la vierge par
   celui de l'application du même tour, tous deux sans sonde, et on multiplie par 100. On publie
   aussi la différence signée, en secondes, « application moins vierge ». Un rapport supérieur à 100
   % dit que la vierge a pris plus de temps. Il ne peut pas s'interpréter comme une proportion du
   travail de l'autre application. C'est une comparaison de durées avec un étalon, sans attribution
   du travail ni correction liée à la sonde.
2. **Socle observé dans la vierge.** L'inventaire retient les gemmes dont le chargement ou
   l'exécution sont observés dans les six traces valides de la vierge, à la même version. Le temps
   exclusif d'un fichier de gemme ou du bloc d'un initialiseur appartient au commun si sa gemme et
   sa version figurent dans cet inventaire. Une gemme absente de l'inventaire ou de version
   différente est propre, même si elle fournit une fonction similaire. Un catalogue activé par
   Bundler seul ne suffit pas à retenir une gemme. On chronomètre notamment
   `Rails::Initializable::Initializer#run` et on relève l'origine du bloc exécuté. Les chargements
   et initialiseurs sont imbriqués. Le fichier ou bloc le plus intérieur décide du classement, et sa
   durée est déduite de celle de son appelant. Le code applicatif sous `/app`, hors des répertoires
   de gemmes, est propre. La sonde observe aussi `load` pour saisir notamment les fichiers de
   configuration, d'initialiseurs et de routes. Le démarrage de Ruby, le travail jusqu'à la
   résolution de Bundler et l'ouverture du port par Puma sont rattachés à ces composants aux
   versions relevées. La bibliothèque standard suit la version de Ruby. L'attente de la santé, les
   intervalles sans origine identifiable et les chevauchements entre fils dont l'origine est ambiguë
   restent **non attribués**. Un appel indirect ou natif invisible à la sonde peut rester dans le
   temps exclusif de son appelant.
3. **Contrôle de la vierge.** Pour rendre la lecture 2 utilisable, chacun des six essais valides
   avec sonde de la vierge doit compter au moins **90 % de commun** sur le total dans l'invité. On
   vérifie la valeur observée avant l'application de la marge des seuils. Si une trace manque ou si
   un essai passe sous cette borne, la lecture 2 est déclarée inutilisable pour conclure. Les durées
   et la part non attribuée restent publiées. La borne n'est pas ajustée après lecture de la série.
4. **Décision.** Les lectures 1 et 2 répondent ensemble à la question. La lecture 1 exige six
   rapports et déclare le seuil atteint s'ils l'atteignent tous, manqué s'ils sont tous en dessous.
   La lecture 2 exige six paires valides par application et le contrôle de la vierge. Elle déclare
   le seuil atteint si le commun seul, diminué de la marge de sonde, l'atteint pour chaque essai.
   Elle déclare le seuil manqué si le commun additionné de tout le non-attribué et de la marge reste
   au-dessous pour chaque essai. Tout autre cas est indéterminé. On tranche à 85 % et à 90 %
   séparément, seulement si les deux lectures rendent le même verdict. Les deux lectures historiques
   restent publiées comme estimations basses fondées sur des règles restrictives. Elles ne décident
   pas du seuil et ne constituent pas des bornes mathématiques sur chaque segment, notamment
   lorsqu'elles rapprochent des versions différentes.
5. **Dispersion sans sonde.** Pour chaque application, on publie le minimum, la médiane, le p95, le
   maximum et l'amplitude des six temps navigateur sans sonde, à côté des écarts signés des paires
   et de leur maximum absolu. Ce maximum mêle coût et variation naturelle. Il sert de marge prudente
   dans la lecture 2. Si les écarts de paires et la dispersion sont du même ordre, on ne leur
   attribue pas un surcoût mesuré avec précision.

Les synthèses restent calculées sur les valeurs par essai ou par tour. La lecture 2 publie les trois
parts en secondes et en pourcentage. Son dénominateur est l'intervalle entier dans l'invité. La fin
des chargements d'une famille est le dernier chargement effectivement observé dans cette famille.
Quand la famille n'est pas chargée, le relevé porte explicitement une absence. Les lectures
historiques gardent leur méthode et leurs jalons.

## Correction du 31 décembre 2026 après les deux mises au point

Les mises au point [52868104027](https://github.com/pinfada/railsbox-vault/actions/runs/52868104027)
et [52869193172](https://github.com/pinfada/railsbox-vault/actions/runs/52869193172) ont attendu
cinq minutes l'affichage de la page après que la coquille a annoncé le démarrage. Le cadre est resté
en erreur (#524). Le banc n'a conservé aucune trace de l'invité pour ces essais. Ils restent exclus
et ne permettent de vérifier ni les jalons ni les horloges.

Le banc récupère désormais le relevé navigateur dès l'annonce du démarrage, puis attend seulement le
dernier fragment de la sonde quand elle est active. La durée comparée à l'horloge de l'invité reste
celle de #444, du lancement à la première réponse de santé, prise dans les jalons du navigateur. Le
temps écoulé du clic à l'annonce est enregistré séparément. L'affichage du cadre ne participe pas à
cette mesure. La prochaine mise au point rejoue la vierge et `home-hq`.

Les deux mises au point ont relevé Chromium 156.0.8078.80 dans l'image épinglée. #444 relevait
Chromium 156.0.8078.4. Au sein de la série, la version du navigateur est commune aux trois
applications et aux deux bras.

## Correction du relais le 31 décembre 2026

Le diagnostic de
[#524](https://github.com/pinfada/railsbox-vault/issues/524#issuecomment-8240513081) a reproduit
l'erreur du cadre dans le conteneur. Le serveur applicatif écoutait sur `::1` tandis que le client
du relais tentait `127.0.0.1`. Le banc fixe ces deux extrémités à `127.0.0.1`. L'origine applicative
publique reste `localhost`. Un test vérifie que le serveur accepte la connexion IPv4 en conservant
cet en-tête d'origine.

Le passage [52876568221](https://github.com/pinfada/railsbox-vault/actions/runs/52876568221) reste
une mise au point du relevé et des horloges. Avant toute série, la mise au point suivante doit aussi
montrer une page servie par Rails dans le cadre du navigateur du conteneur. Ce contrôle intervient
après la collecte. L'intervalle de mesure se termine toujours à la première réponse de santé.

### Export des appels encore ouverts, 31 décembre 2026

Les deux traces du passage 52876568221 sont arrivées. Dans chacune, le `load` du lanceur de Puma
était encore ouvert à la mise à l'écoute. Son champ de fin vide a fait rejeter la trace entière.
L'export marque désormais les appels encore ouverts, conserve leur rang pour les enfants et écarte
leur propre durée de l'attribution. Les intervalles des enfants et les jalons restent inchangés. Sur
ces deux essais hors série, l'écart « invité moins navigateur » calculé à partir des jalons bruts
était de −7,85 ms pour la vierge et de +0,17 ms pour `home-hq`. Les traces contenaient 379 et 362
appels d'initialiseurs, respectivement. L'attribution continue de distinguer le code effectivement
chronométré des fichiers seulement vus dans l'inventaire.

### Chargements après Bundler et contrôle avant série, 31 décembre 2026

Le passage hors série
[52879695347](https://github.com/pinfada/railsbox-vault/actions/runs/52879695347) a confirmé
l'affichage des deux pages dans le conteneur, avec le relais corrigé. L'attribution de la vierge n'a
donné que 71,2 % de commun et 28,7 % de non attribué. Elle laissait environ 17,3 s sans origine
après Bundler. Le bloc `eager_load!` pouvait aussi conserver le temps de fichiers chargés sans
trace. Ces valeurs de mise au point ne sont pas des résultats de série.

Dans Ruby 3.3.12, l'intégration RubyGems de Bundler restaure `gem_original_require` dans
`reverse_rubygems_kernel_mixin`, puis `Gem::BUNDLED_GEMS.replace_require` redéfinit les méthodes
d'instance et de module. La sonde enveloppe les deux à nouveau après la résolution de Bundler. Un
appel imbriqué au même fichier demandé par les deux méthodes n'est compté qu'une fois. Le relevé
distingue, dans `eager_load!`, le temps exclusif des fichiers applicatifs, celui des gemmes et le
reste du bloc.

Avant la série, la nouvelle mise au point doit afficher les deux pages, fournir deux traces valides,
attribuer au moins 90 % de commun à la vierge et ne laisser aucun intervalle contigu non attribué de
plus d'une seconde avant la mise à l'écoute de Puma. Les règles d'attribution, la borne de 90 % et
les seuils de décision de la série restent inchangés.

### Passage de Bundler au lanceur, 31 décembre 2026

La [mise au point 52886510478](https://github.com/pinfada/railsbox-vault/actions/runs/52886510478) a
affiché les deux pages et récupéré deux traces sans exclusion. La vierge a atteint 94,0 % de commun
dans la lecture par origine. Le contrôle avant série a néanmoins échoué : le plus grand intervalle
non attribué mesurait 1 121,8 ms pour la vierge et 1 077,0 ms pour `home-hq`.

Dans les deux traces, cet intervalle commençait au retour de `Bundler::Runtime#setup` et se
terminait au premier `require` de Puma. Le Ruby de l'image passe par
`Bundler::CLI::Exec#kernel_load`, qui appelle le fichier de préparation de Bundler puis
`Kernel.load` sur le lanceur. La sonde chronomètre désormais l'exécution de cette méthode jusqu'à
l'appel de `Kernel.load` sur ce fichier. Elle utilise l'origine du code de la méthode pour classer
l'intervalle et déduit ses appels enfants selon la règle existante. Le lanceur lui-même et les
intervalles en dehors de ces bornes ne reçoivent aucune attribution supplémentaire. Un nouvel essai
vérifiera le seuil d'une seconde. Les seuils, les règles d'attribution et l'exclusion des mises au
point restent inchangés.

### Contrôle avant série validé le 31 décembre 2026

La [mise au point 52889736465](https://github.com/pinfada/railsbox-vault/actions/runs/52889736465)
au commit `8ae89d7` valide les deux traces et l'affichage dans le conteneur. La vierge affiche la
page Rails « introuvable » et `home-hq` sa page de connexion. L'écart « invité moins navigateur »
vaut −5,501 ms pour la vierge et −0,167 ms pour `home-hq`. Le plus grand intervalle non attribué
avant l'écoute vaut respectivement 370,3 ms et 267,8 ms. La vierge atteint 95,75 % de commun dans la
lecture par origine sur cet essai de mise au point. Le contrôle automatique passe. Ces deux essais
restent exclus de la série et leur rôle s'arrête à la validation de la sonde et du banc.

Dans les mises au point 52879695347, 52886510478 et 52889736465, la part commune de `home-hq` est
passée de 71,2 % à 88,1 % puis 90,2 % à la suite des réparations successives de la sonde.
