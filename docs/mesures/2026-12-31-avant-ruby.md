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
exec jusqu'à Ruby. Les tics du pont, les tics système et les compteurs du disque décrivent cette
même fenêtre et peuvent se recouvrir. Le noyau compte aussi le travail qu'il fait pour les processus
utilisateur. Les lectures du disque portent sur tout le disque système et ne désignent aucun
fichier. Les compteurs sont échantillonnés successivement, avec un léger décalage par rapport aux
jalons. Une lecture indisponible du processus du pont est signalée comme telle.

La CI arme la sonde uniquement dans les épreuves équipées de `GITHUB_STEP_SUMMARY`. Le descripteur
du produit ne pose pas le paramètre. Sans ce paramètre, l'init et le shell ne prennent aucun jalon,
Ruby ne charge pas la sonde et le pont omet son jalon. Le test unitaire vérifie le descripteur et la
garde de chargement Ruby. La question de réserver cette option aux épreuves est suivie dans #546.

## Résultats dans les trois démarrages de la CI

Les trois épreuves ont réussi sur `4b80884fb718187e1ef20e27353ae18707d4f783`. Chaque colonne
rapporte les valeurs à son propre démarrage. Les durées de chargement de Rails vont du lancement de
l'application à sa première réponse de santé.

| Mesure                                  | [MVP court](https://github.com/pinfada/railsbox-vault/actions/runs/53000644587/job/164109678638) | [Lot 3, référence](https://github.com/pinfada/railsbox-vault/actions/runs/53000644587/job/164109678732) | [Lot 6, vierge](https://github.com/pinfada/railsbox-vault/actions/runs/53000644587/job/164109678753) |
| --------------------------------------- | -----------------------------------------------------------------------------------------------: | ------------------------------------------------------------------------------------------------------: | ---------------------------------------------------------------------------------------------------: |
| Chargement jusqu'à la santé             |                                                                                         39,081 s |                                                                                                59,068 s |                                                                                             55,677 s |
| Lancement → Ruby                        |                                                                  10,062 s (25,7 % du chargement) |                                                                                       16,055 s (27,2 %) |                                                                                    11,462 s (20,6 %) |
| Lancement → entrée dans le shell        |                                                                                            30 ms |                                                                                                   60 ms |                                                                                                50 ms |
| Entrée dans le shell → exec             |                                                                                            70 ms |                                                                                                  120 ms |                                                                                                80 ms |
| Exec → Ruby, sans attribution exclusive |                                                                 9,962 s (99,0 % de l'intervalle) |                                                                                       15,875 s (98,9 %) |                                                                                    11,332 s (98,9 %) |
| Lancement → pont prêt à lire            |                                                                 7,877 s (78,3 % de l'intervalle) |                                                                                       11,510 s (71,7 %) |                                                                                     8,560 s (74,7 %) |
| CPU du pont avant Ruby                  |                                                                 3,980 s (39,6 % de l'intervalle) |                                                                                        5,940 s (37,0 %) |                                                                                     4,340 s (37,9 %) |
| CPU noyau avant Ruby                    |                                                                 1,140 s (11,3 % de l'intervalle) |                                                                                        1,850 s (11,5 %) |                                                                                     1,460 s (12,7 %) |
| Lectures du disque système              |                                                                    446 lectures, 36 400 secteurs |                                                                           446 lectures, 36 400 secteurs |                                                                        445 lectures, 36 392 secteurs |
| Temps de lecture cumulé                 |                                                                   224 ms (2,2 % de l'intervalle) |                                                                                          359 ms (2,2 %) |                                                                                       294 ms (2,6 %) |
| Collecte Ruby après le jalon            |                                                                                           9,4 ms |                                                                                                 15,2 ms |                                                                                              13,3 ms |

La première partition du temps écoulé s'arrête à l'exec. Les deux sous-intervalles qui le précèdent
occupent ensemble 1,0 à 1,1 % du trajet jusqu'à Ruby. Les 98,9 à 99,0 % restants sont chronométrés,
avec une attribution exclusive encore inconnue. On ne peut pas en soustraire les lectures, le noyau
et le pont ensemble. Ces observations se recouvrent et le CPU du pont peut aussi s'exécuter avant
l'exec.

Dans le budget **CPU comptabilisé par le guest**, on peut isoler le pont. Il absorbe 45,1 %, 42,6 %
et 40,8 % du CPU utilisateur + noyau de son démarrage. Les autres activités se partagent
respectivement 4,840 s, 8,000 s et 6,290 s de CPU, encore sans ventilation par processus. Les
échantillons successifs et le pas de 10 ms des compteurs rendent ces parts approximatives.

## Verdict des cinq hypothèses

1. **Pont série — réductible.** La concurrence avec l'amorçage Ruby est confirmée. Le pont est prêt
   avant le jalon Ruby dans les trois cas et mobilise 37,0 à 39,6 % de la fenêtre en équivalent
   temps CPU. Le relevé ne distingue ni les imports ni les autres activités du pont. Il ne mesure
   pas le gain sur la santé que produirait une réduction. Le travail de réduction est suivi dans
   [#549](https://github.com/pinfada/railsbox-vault/issues/549).
2. **Premières lectures — réductibles en principe.** Le disque système sert environ 17,8 Mio de
   secteurs lus. Le compteur cumulé de lecture représente 2,2 à 2,6 % de la fenêtre. Ces compteurs
   confirment l'activité disque, sans identifier `ruby`, `libruby.so` ou la bibliothèque standard,
   ni le coût du traitement v86 en dehors du compteur. L'hypothèse propre au premier accès à Ruby et
   à `--enable-shared` reste ouverte. La part minimale nécessaire au chargement de l'interpréteur
   est incompressible à configuration constante et son montant reste inconnu.
3. **Travail différé du noyau — réductible si une tâche évitable est identifiée.** Le noyau mobilise
   11,3 à 12,7 % de la fenêtre en équivalent temps CPU. Une partie sert les processus mesurés. Le
   temps CPU du noyau ne permet pas d'isoler ext4 sur le disque de données. L'hypothèse d'une
   initialisation différée qui retarderait Ruby reste ouverte.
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
   vérifient ce même paramètre avant tout relevé.

Ce spike ne mesure ni Bundler ni le gain d'un correctif. Les chiffres de #520 donnent le contexte
historique. Les parts ci-dessus proviennent uniquement des trois démarrages de la CI et ne supposent
aucune équivalence de vitesse avec les exécutants de #520.
