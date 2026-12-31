# Avant la première ligne de Ruby (#545)

Les 16,7 à 18,5 s observées dans #520 servent de point de départ. Le MVP court et les lots 3 et 6 de
Reprise MVP utilisent le relevé de #544 lors du premier démarrage à froid. Le MVP court joue aussi
deux paires de commandes Ruby après la santé et avant la première écriture de note. L'ordre
avec/sans, puis sans/avec, rend visible l'effet de l'ordre de passage.

Le résumé du job conserve les jalons et les compteurs bruts. Le lancement est horodaté dans l'init,
avant de démarrer le shell applicatif. Les jalons du shell viennent de `/proc/uptime`, dont la
résolution est de 10 ms. En l'absence de suspension du guest, ils se lisent sur la même base que
`CLOCK_MONOTONIC` côté Ruby et Python. Le premier code de la sonde est préchargé en tête de
`RUBYOPT`, après l'amorçage natif de Ruby et de ses gemmes par défaut. Le pont pose son jalon juste
avant sa boucle de lecture. Le disque système est reconnu par le nom déduit de la racine montée.

Le temps écoulé se répartit entre lancement, entrée dans le shell, préparation jusqu'à l'exec et
exec jusqu'à Ruby. Les compteurs globaux du CPU incluent le travail du pont et des autres processus.
Les lectures du disque portent sur tout le disque système et ne désignent aucun fichier. Une lecture
indisponible du processus du pont est signalée comme telle.

La CI arme la sonde uniquement dans les épreuves équipées de `GITHUB_STEP_SUMMARY`. Le descripteur
du produit ne pose pas le paramètre. Sans ce paramètre, l'init et le shell ne prennent aucun jalon,
Ruby ne charge pas la sonde et le pont omet son jalon. Le test unitaire vérifie le descripteur et la
garde de chargement Ruby. La question de réserver cette option aux épreuves est suivie dans #546.

## Résultats dans les trois démarrages de la CI

Les trois épreuves ont réussi sur `4b80884fb718187e1ef20e27353ae18707d4f783`. Chaque colonne
rapporte les valeurs à son propre démarrage. Les durées de chargement de Rails vont du lancement de
l'application à sa première réponse de santé.

| Mesure                           | [MVP court](https://github.com/pinfada/railsbox-vault/actions/runs/53000644587/job/164109678638) | [Lot 3, référence](https://github.com/pinfada/railsbox-vault/actions/runs/53000644587/job/164109678732) | [Lot 6, vierge](https://github.com/pinfada/railsbox-vault/actions/runs/53000644587/job/164109678753) |
| -------------------------------- | -----------------------------------------------------------------------------------------------: | ------------------------------------------------------------------------------------------------------: | ---------------------------------------------------------------------------------------------------: |
| Chargement jusqu'à la santé      |                                                                                         39,081 s |                                                                                                59,068 s |                                                                                             55,677 s |
| Lancement → Ruby                 |                                                                  10,062 s (25,7 % du chargement) |                                                                                       16,055 s (27,2 %) |                                                                                    11,462 s (20,6 %) |
| Lancement → entrée dans le shell |                                                                                            30 ms |                                                                                                   60 ms |                                                                                                50 ms |
| Entrée dans le shell → exec      |                                                                                            70 ms |                                                                                                  120 ms |                                                                                                80 ms |
| Exec → Ruby                      |                                                                                          9,962 s |                                                                                                15,875 s |                                                                                             11,332 s |
| Lancement → pont prêt à lire     |                                                                 7,877 s (78,3 % de l'intervalle) |                                                                                       11,510 s (71,7 %) |                                                                                     8,560 s (74,7 %) |
| CPU du pont avant Ruby           |                                                                                 3,980 s (39,6 %) |                                                                                        5,940 s (37,0 %) |                                                                                     4,340 s (37,9 %) |
| CPU utilisateur hors pont        |                                                                                 4,360 s (43,3 %) |                                                                                        7,200 s (44,8 %) |                                                                                     5,560 s (48,5 %) |
| CPU noyau hors pont              |                                                                                  0,480 s (4,8 %) |                                                                                         0,800 s (5,0 %) |                                                                                      0,730 s (6,4 %) |
| Inactivité comptée (`idle`)      |                                                                                             0 ms |                                                                                                    0 ms |                                                                                                 0 ms |
| Attente d'E/S comptée (`iowait`) |                                                                                             0 ms |                                                                                                    0 ms |                                                                                                 0 ms |
| Temps écoulé non compté          |                                                                                 1,242 s (12,3 %) |                                                                                        2,115 s (13,2 %) |                                                                                      0,832 s (7,3 %) |
| Lectures du disque système       |                                                                    446 lectures, 36 400 secteurs |                                                                           446 lectures, 36 400 secteurs |                                                                        445 lectures, 36 392 secteurs |
| Temps de lecture cumulé          |                                                                   224 ms (2,2 % de l'intervalle) |                                                                                          359 ms (2,2 %) |                                                                                       294 ms (2,6 %) |
| Collecte Ruby après le jalon     |                                                                                           9,4 ms |                                                                                                 15,2 ms |                                                                                              13,3 ms |

Les pourcentages des postes CPU et du reste ont pour dénominateur le temps du lancement à Ruby. Sur
l'unique processeur du guest, les tics utilisateur et noyau du pont sont retranchés des tics globaux
correspondants pour obtenir les postes hors pont. L'écart entre le temps écoulé et la somme des tics
convertis en millisecondes donne le reste non attribué, soit 7,3 à 13,2 %. Le pas des compteurs est
de 10 ms et les lectures successives ne sont pas synchrones. Le reste peut inclure du temps écoulé
hors du CPU comptabilisé par le guest. Les zéros de `idle` et `iowait` indiquent que le guest n'a
compté ni repos ni attente d'E/S. Le calcul domine donc la fenêtre observée. Les compteurs de
lecture du disque décrivent une activité qui peut se recouvrir avec ce calcul.

**Amorçage de Ruby et de RubyGems — réductible en principe.** Le temps utilisateur hors pont est le
premier poste, avec 43,3 à 48,5 % de la fenêtre. L'attribution à Ruby est déduite de l'absence
d'autre processus applicatif significatif : le secret et le schéma sont déjà traités, et hors pont
il reste essentiellement le shell de lancement, un `stty` bref et Ruby. Aucun compteur n'a mesuré
directement cette part dans le processus Ruby. Les 100 à 180 ms avant l'exec et les 3,564 à 4,459 s
des deux commandes avec leurs gemmes par défaut après la santé cadrent l'ordre de grandeur.
L'amorçage de l'interpréteur est nécessaire, et la part réductible reste à mesurer.

## Verdict des cinq hypothèses

1. **Pont série — réductible.** La concurrence avec l'amorçage Ruby est confirmée. Le pont est prêt
   avant le jalon Ruby dans les trois cas et mobilise 37,0 à 39,6 % de la fenêtre en équivalent
   temps CPU. Le relevé ne distingue ni les imports ni les autres activités du pont. Il ne mesure
   pas le gain sur la santé que produirait une réduction. Le travail de réduction est suivi dans
   [#549](https://github.com/pinfada/railsbox-vault/issues/549).
2. **Premières lectures — réductibles en principe.** Le disque système sert environ 17,8 Mio et
   compte de 224 à 359 ms de lecture cumulée, soit 2,2 à 2,6 % de la fenêtre. Le guest compte zéro
   tic d'attente d'E/S sur chaque démarrage. Le disque ne ressort donc pas comme la cause dominante
   de la fenêtre observée. Les lectures restent agrégées et une part du temps non compté peut
   relever de la couche v86. Le coût propre à `libruby.so` ou à `--enable-shared` reste indéterminé.
3. **Travail différé du noyau — réductible si une tâche évitable est identifiée.** Même en
   attribuant tout le CPU noyau hors pont à un travail différé, ce poste représente au plus 0,480 s,
   0,800 s et 0,730 s de CPU compté, soit 4,8 à 6,4 % de la fenêtre, auxquels pourrait s'ajouter une
   partie du temps non compté. Le relevé ne permet pas d'isoler une éventuelle initialisation d'ext4
   sur le disque de données.
4. **Gemmes par défaut — potentiellement évitables, sous réserve de compatibilité.** Dans le même
   guest du MVP court, après la santé, `ruby -e 0` avec et sans les trois gemmes prend 4,459 s puis
   3,749 s (écart +711 ms). Dans l'ordre inverse, il prend 3,580 s sans puis 3,564 s avec (écart −16
   ms). Les paires ne reproduisent pas le cache du premier lancement et leurs écarts changent de
   signe. La part des gemmes sur le démarrage mesuré reste indéterminée. La correction GuardRails
   conserve ces deux commandes et vérifie aussi que le `ruby` trouvé dans le `PATH` est bien
   l'exécutable du processus Puma.
5. **Sonde — évitable hors épreuves.** Le jalon Ruby précède l'ouverture des fichiers et la collecte
   prend 9,4 à 15,2 ms dans les trois épreuves. Ce chiffre ne couvre pas la résolution du
   préchargement, les jalons shell et Python, ni le coût total de la sonde, faute de témoin apparié.
   Le test unitaire confirme que le descripteur publié ne demande pas la sonde et que le shell
   n'ouvre ses fichiers de relevé et ne charge la sonde que sous la garde. L'init et le pont
   vérifient ce même paramètre avant tout relevé. Les gardes de l'init et du pont ont été vérifiées
   à la lecture. Le passage d'un relevé illisible ou incomplet et la couverture de ces gardes
   relèvent de [#550](https://github.com/pinfada/railsbox-vault/issues/550).

Les quatre commandes Ruby représentent environ 15,4 s d'essai après la santé et avant la première
note du MVP court. La relecture de cette note utilise le descripteur du produit sur le second
démarrage à froid.

Ce spike ne mesure ni Bundler ni le gain d'un correctif. Les chiffres de #520 donnent le contexte
historique. Les parts ci-dessus proviennent uniquement des trois démarrages de la CI et ne supposent
aucune équivalence de vitesse avec les exécutants de #520.
