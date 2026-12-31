# Protocole de mesure des fuseaux horaires (#542)

Le résultat principal est le gain au démarrage complet à froid, du clic à la première page affichée,
comme dans #444. Le banc de #520 conserve Chromium, le parcours et le débit de 100 Mbit/s. Il relève
aussi le temps du lancement de l'application à la première réponse de santé. Chaque essai part d'un
profil neuf et doit confirmer qu'aucun instantané n'a servi.

## Série

Les trois versions partent du même commit de `main`. Elles reprennent les mêmes applications que
#520. La première version sert de témoin, la deuxième retire `TZInfo` du préchargement et la
troisième livre aussi `tzinfo-data`. La fabrication publie les trois révisions exactes, les tailles
de paquets et les constats du cache. Toutes les mesures se font à la suite sur un seul exécutant
GitHub Ubuntu. Le relevé garde le modèle de processeur, les cœurs, la mémoire, la version de
Chromium et la charge avant chaque essai.

Trois tours donnent trois triplets par application, soit 27 démarrages. Les applications sont la
vierge, la référence et `home-hq` au commit `18a4536d9e332340ad2208cf22079c8ef3eb4e69`. À chaque
tour, leur ordre tourne d'un cran. Pour chaque application, ses trois versions se succèdent dans
l'ordre témoin, volet 1, volets 1 et 2 au premier tour. Cet ordre tourne aussi d'un cran à chaque
tour. Une mise au point distincte vérifie le banc et reste hors série.

La sonde des chargements de #520 n'est pas activée. Le banc lit l'horloge avant et après
l'initialiseur `eager_load!` et relève si cet initialiseur a appelé `TZInfo.eager_load!`. Une
requête distincte à la fin de l'essai recueille le constat Ruby. Elle commence une fois la première
page affichée et ses durées sont séparées du total.

## Travail reporté

La requête de contrôle chronomètre le premier accès à un fuseau qui n'a pas servi au démarrage ni à
la première page, puis `ActiveSupport::TimeZone.all`. Ordre et fuseau sont identiques dans chaque
essai. Les prélèvements indiquent aussi si la première page réelle a déjà appelé `all` ou chargé des
fuseaux. Si la page paie ce coût, le compte rendu le dit pour l'application concernée.

Pour la vierge, deux démarrages sans Bootsnap suivent son triplet à chaque tour. Leur ordre alterne
entre le volet 1 et les volets 1 et 2. On compare chacun d'entre eux à l'essai avec Bootsnap de la
même variante et du même tour. Ces six démarrages supplémentaires n'entrent pas dans le calcul du
total à froid. Le contrôle fonctionnel compare `Time.zone`, `Time.zone.now` et la liste complète des
fuseaux. Il vérifie les décalages en hiver et en été pour UTC et Paris.

## Règle de décision

Pour chaque application et chaque tour, on soustrait le temps de la variante de celui du témoin du
même tour. On publie le minimum, la médiane et le maximum de ces écarts en secondes, pour le total
de #444, le chargement de Rails et `eager_load!`. On publie aussi la médiane du gain supplémentaire
des volets 1 et 2 par rapport au volet 1. Un gain est établi pour une application si les trois
écarts ont le même signe favorable. Le volet 2 doit employer la source Ruby dans les trois
applications et améliorer le coût à la demande avec le cache. On rapporte tout recul du total, même
lorsque le coût à la demande diminue.

Une panne, un instantané utilisé ou une mesure absente invalide le triplet entier. On le signale et
on donne les valeurs observées. Le gain reste indéterminé pour une application dont les trois
triplets ne sont pas valides. Les deux variantes doivent sortir `TZInfo` du préchargement et garder
les résultats fonctionnels du témoin. La présence de toutes les définitions dans le cache et la
priorité de la gemme de l'auteur ont leurs propres épreuves.

À raison de 2 à 3 minutes par démarrage du navigateur d'après #444, la série demande environ 55 à 80
minutes sur l'exécutant de mesure. Prévoir environ 10 à 20 minutes pour les démarrages
supplémentaires et 15 à 30 minutes pour la fabrication en parallèle. Ces estimations seront revues
après la mise au point, avant de lancer la série.
