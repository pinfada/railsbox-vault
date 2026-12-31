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
