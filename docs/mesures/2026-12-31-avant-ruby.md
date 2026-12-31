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

## Résultats

Les chiffres et le reste non attribué seront renseignés à partir des résumés de la CI. Les parts
sont rapportées à chaque démarrage. Les essais Ruby après la santé sont un contrôle apparié dans le
même guest, avec `RUBYOPT` retiré pour les deux commandes. Ils ne reproduisent pas l'état du cache
disque au premier lancement.
