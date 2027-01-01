# ADR 0057 — Le coffre est l'hébergeur : les coutures de Rails sont mappées, une seule base

- Statut : proposé
- Date : 2026-11-29
- Issue : [#360](https://github.com/pinfada/railsbox-vault/issues/360) · lot
  `lot:applications-tierces` · liée à #351, #343, #272
- **S'appuie** sur l'[ADR 0055](0055-une-application-rails-exterieure-demarre-sans-s-adapter.md)
  (une application extérieure démarre sans s'adapter, durabilité injectée par `RUBYOPT`) et sur
  l'[ADR 0056](0056-postgresql-durable-dans-le-guest.md) (PostgreSQL durable, une base par coffre).
- **Remplace** la partie multi-bases de la PR #358 (plusieurs bases préparées dans la graine, et un
  contrat de distribution qui les décrit). La PR #358 n'est pas modifiée par cet ADR. Ses autres
  parties (fabrication depuis une URL Git, barre compacte) ne sont pas concernées.
- Reprend : l'expérience C-K P5 (branche `experience/ck-p5-environnement-vault`, commit `fb34dd2`).

## Contexte

Une application Rails 8 générée par `rails new` déclare, en production, une base primaire **et** une
base par couture d'infrastructure : `cache` (Solid Cache), `queue` (Solid Queue), `cable` (Solid
Cable). Upkeep (`sansari/upkeep`, commit `31019d9`) déclare `primary`, `cache` et `queue`, avec
`config.cache_store = :solid_cache_store` et `config.active_job.queue_adapter = :solid_queue`.

Un coffre n'a qu'**une** base durable par application (ADR 0004 pour SQLite, ADR 0056 pour
PostgreSQL). Il n'a pas de processus de travail séparé, pas de serveur de courrier, pas de stockage
distant, pas de Redis.

Constaté sur `main`, dans le banc Node v86 : Upkeep se fabrique, puis échoue au premier accès avec
`PG::UndefinedTable: relation "solid_cache_entries" does not exist`.

La PR #358 répond par un contrat multi-bases : chaque base déclarée est préparée dans la graine et
décrite dans la distribution. Ce contrat est expérimental, et la PR le dit : un coffre multi-bases
**ne peut pas être mis à jour**. Chaque base de plus doit être migrée (ADR 0042), sauvegardée et
restaurée. Pour `cache`, `queue` et `cable`, ce coût protège des données qui ne sont que du cache ou
des files d'attente.

## Décision

**Le coffre est l'hébergeur.** Comme un hébergeur Rails, il dit à l'application ce qu'il fournit. Il
ne reproduit pas l'infrastructure que l'application déclare.

1. **Une couche générique, chargée par `RUBYOPT`.** `guest/environnement-vault.rb` est chargé à côté
   de `durabilite-rails.rb`, à la fabrication du paquet (`db:prepare`, constat de durabilité, cache
   Bootsnap) et dans tout processus Ruby du guest (`env.sh`). Elle ne connaît aucune application.
   Elle déclare un Railtie dès que Rails définit `Rails::Application`. Un processus Ruby qui ne
   charge pas Rails n'en voit rien.

2. **Une seule base.** Le `database_configuration` de l'application est élagué : dans chaque
   environnement à bases nommées, la primaire est gardée (`primary`, sinon la première, comme Rails
   la choisit). Les bases **repliables** sont retirées :
   - `cache`, `queue` et `cable`, si elles n'ont pas de `migrations_paths` ou si elles gardent le
     chemin de Rails (`db/<nom>_migrate`) ;
   - une réplique (`replica: true`), qui lit les données de la primaire.

   `db:prepare`, `db:migrate` et Puma ne voient que la primaire. Un `connects_to` vers une base
   **retirée** retombe sur la primaire : le rôle est retiré, et le modèle garde la connexion de
   `ActiveRecord::Base`. C'est la couture que `SolidCache::Record` et `SolidQueue::Record`
   utilisent. Un `connects_to` vers une base **inconnue** n'est pas replié : Rails en dit l'absence.

3. **Les coutures d'infrastructure sont mappées sur des équivalents locaux.** La référence garde ses
   jobs `:inline` et son service ActiveStorage durable. Le coffre fixe le dossier du courrier sur
   disque.

   | Couture                            | Remplacée quand l'application déclare                            | Par                               |
   | ---------------------------------- | ---------------------------------------------------------------- | --------------------------------- |
   | `cache_store`                      | autre chose que `:memory_store`, `:file_store`, `:null_store`    | `:memory_store`, 32 Mio           |
   | `active_job.queue_adapter`         | autre chose que `:async`, `:inline`, `:test`                     | `:async`                          |
   | Transport choisi par Action Mailer | autre chose que `:test` (dont `:file` et `:smtp`, le défaut)     | `:file`, sous `/app/var/courrier` |
   | `action_cable.cable`               | toujours                                                         | `async`                           |
   | `active_storage.service`           | `S3`, `GCS`, `AzureStorage`, `Mirror`, ou un service non déclaré | `Disk` sous `/app/var/storage`    |

   Pour les jobs, le coffre filtre aussi chaque affectation à `queue_adapter=` sur `ActiveJob::Base`
   ou sur une classe de job. Les instances des trois adaptateurs locaux gardent leurs réglages. Pour
   le courrier, le coffre impose le transport après les intercepteurs de Mail, juste avant la
   livraison. Le réglage du coffre s'applique ainsi à un choix posé dans un initialiseur, dans une
   classe ou sur le message, en direct et par job.

   Une tentative d'écriture qui échoue remonte à Rails, même avec `raise_delivery_errors = false`.
   Rails peut encore recevoir une consigne explicite de ne pas livrer
   (`perform_deliveries = false`). Les crochets se branchent au chargement de chaque composant. Une
   application sans Action Mailer ou sans Active Job peut démarrer. L'ADR 0065 prévoit la suite pour
   lire les courriels.

4. **Une base secondaire qui porte de vraies données est REFUSÉE à la fabrication.** Exemple : une
   base `analytics` déclarée en production, avec `connects_to database: { writing: :analytics }` et
   ses migrations dans `db/analytics_migrate`. La replier sur la primaire mélangerait ses tables
   avec celles de la primaire. L'ignorer perdrait ses données. Les deux se feraient en silence.
   `tools/paquet/bases-secondaires.mjs` lit la production de `config/database.yml` avant le premier
   `docker build`. Toute base qui n'est ni la primaire ni repliable (point 2) est refusée avec le
   code `base-secondaire-de-donnees`. Le rapport dit, en français clair, ce qui bloque, pourquoi et
   quoi changer : ranger ces données dans la base primaire, ou retirer la base de la production. La
   couche Ruby applique la même règle : une telle base n'est pas élaguée, donc elle échoue
   bruyamment si le refus est contourné. Elle n'est jamais repliée.

5. **La sonde du banc est hors du produit.** `guest/sonde-environnement.rb` monte
   `GET /vault/environnement`. Ce point d'accès constate les adaptateurs, les bases, un aller-retour
   de cache, un job exécuté et un courrier retenu. Il n'est chargé que si `VAULT_SONDE=1` est sur la
   ligne de commande du noyau. Le premier démarrage de l'épreuve PostgreSQL E2 ajoute
   `VAULT_SONDE_COURRIER=1`. La CI peut ainsi vérifier dans le guest qu'un réglage SMTP dans un
   initialiseur laisse les deux courriels sur disque, après `deliver_now` et `deliver_later`. Une
   épreuve vérifie que la ligne de commande publiée ne contient pas les paramètres de la sonde.

6. **Les fuseaux horaires se chargent à la demande (#542).** Après
   `active_support.initialize_time_zone` et avant `eager_load!`, le coffre retire `TZInfo` de la
   liste des espaces de noms à précharger. Il retire aussi les entrées que l'application a ajoutées
   à cette liste. Une seule entrée suffirait à charger tous les fuseaux dès le démarrage. Rails
   applique toujours son réglage `config.eager_load` au code.

   Le coffre fournit les données de fuseaux de la gemme `tzinfo-data`. Leur version suit celle de la
   gemme épinglée dans `sources.json`. Bundler place la gemme de l'application en premier quand elle
   est présente. Les données du coffre et le cache de compilation sont livrés ensemble dans le
   paquet applicatif. Leur chemin est identique à la fabrication et au démarrage. La fabrication
   compile explicitement les définitions et relit chaque entrée du cache. Elle utilise la lecture
   seule quand Bootsnap la propose et refuse toute entrée détectée absente ou périmée. Si cette
   vérification est indisponible, elle avertit et poursuit la fabrication.

## Ce qui est perdu, et l'atténuation retenue pour l'instant

| Perte                                                   | Pourquoi                                                     | Atténuation retenue                                                                                                                   |
| ------------------------------------------------------- | ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------- |
| Jobs récurrents (`config/recurring.yml` de Solid Queue) | `:async` n'a pas de planificateur.                           | Aucune pour l'instant. La perte est écrite ici. Un planificateur dans le processus Puma pourra venir plus tard, avec sa propre issue. |
| Jobs en file au verrouillage                            | `:async` vit en mémoire. Verrouiller le coffre arrête la VM. | Les jobs d'une application de bureau sont courts. Un job perdu n'est pas rejoué. Pas de mesure de plus pour l'instant.                |
| Persistance du cache                                    | `:memory_store` est vidé à chaque démarrage.                 | C'est un cache : l'application le recalcule. Taille plafonnée à 32 Mio dans une VM de 512 Mio.                                        |
| Envoi par réseau                                        | Le coffre n'a pas de réseau sortant.                         | Le courrier livré est retenu sous `/app/var/courrier`, sur le disque de données. Un échec d'écriture remonte à Rails.                 |
| Cable entre processus                                   | `async` ne relie que le processus Puma.                      | Le guest n'a qu'un processus Puma (`WEB_CONCURRENCY=0`).                                                                              |

- La rétention concerne les livraisons d'Action Mailer. Une application qui utilise directement la
  gemme `mail` garde son transport. Une tentative d'envoi peut échouer sans signal si l'application
  a désactivé `raise_delivery_errors`.
- Action Mailer instancie le transport demandé avant que le coffre le remplace. Si le constructeur
  lève une erreur, par exemple faute de clé d'API, la livraison s'arrête avant la rétention.

## Risques

- **Un nom d'infrastructure qui porte des données.** Une base nommée `cache` avec le chemin de
  migrations de Rails, mais utilisée par l'application pour ses propres tables, serait repliée. Ses
  tables iraient dans la primaire. Le nom et le chemin sont ceux que Rails génère. Le risque est
  accepté.
- **Les tables Solid dans la primaire.** Si une application crée les tables Solid dans sa primaire
  par migration, elles y restent, inutilisées. Elles sont sans effet.
- **Une application qui lit l'adaptateur.** Le code qui teste `ActiveJob::Base.queue_adapter_name`
  ou appelle une API propre à Solid Queue (`SolidQueue::Job...`, comme la commande récurrente
  d'Upkeep) peut échouer. Le banc en fait le constat. La perte des jobs récurrents couvre le cas
  d'Upkeep.
- **Une version de Rails qui change les coutures.** La couche dépend de `database_configuration`, de
  `connects_to(database:, shards:)`, de `queue_adapter=`, de `Mail::Message#inform_interceptors` et
  de l'ordre des initialiseurs (`load_environment_config` avant `initialize_cache`). Les épreuves
  avec Rails et le banc v86 suivent ces coutures.
- **Une page qui énumère les fuseaux peut avancer leur coût à la première visite.** Reprise MVP
  relève séparément le premier fuseau et la liste complète, après la première page.
- **Un comportement différent de la production de l'application.** Un développeur qui teste son
  application chez un hébergeur Solid ne voit pas exactement le comportement du coffre. Le tableau
  de la décision 3 est la liste complète des différences.

## Preuves

- Épreuves unitaires : `tests/unit/environnement-hebergeur.test.mjs` (décisions de la couche, jouées
  par `ruby`, sans Rails) et `tests/unit/paquet-bases-secondaires.test.mjs` (le refus).
- Épreuves avec Ruby 3.3.12 et Rails 8.1.4.1 : `tests/unit/environnement-hebergeur-rails.test.mjs`
  joue les réglages de [#572](https://github.com/pinfada/railsbox-vault/issues/572), les envois
  directs et par job, et un échec d'écriture. Le lot 3 de la CI installe les versions épinglées et
  joue ces épreuves et leurs mutants avec `VAULT_EXIGER_RAILS=1`.
- Campagne de mutation `environnement-hebergeur` : repli de `connects_to`, élagage, refus, et
  application des réglages locaux de courrier et de jobs.
- Banc v86 (`tools/vm/banc-environnement-hebergeur.mjs`) : Upkeep `31019d9` et un
  `rails new -d postgresql` vierge démarrent sur une seule base PostgreSQL. Un job est exécuté. Le
  cache répond.

## Conséquences

- Une application Rails 8 conventionnelle entre dans un coffre sans base de plus. Sa mise à jour
  suit le chemin unique de l'ADR 0042 : une base, un `db:migrate`.
- Le contrat de distribution reste à une base. La partie multi-bases de la PR #358 n'a plus d'objet.
- Une application qui a besoin d'une seconde base de données reste hors du coffre, et le sait à la
  fabrication.
- Une nouvelle image écarte les instantanés pris sous l'ancienne. C'est le comportement attendu de
  l'[ADR 0024](0024-instantane-de-reprise.md).

## Note du 01/01/2027 — Première livraison de la boîte de l’ADR 0065

La décision 3 évolue avec le ticket #591. Le transport retient le courrier dans le tmpfs
`/run/vault-courriels`. Le guest retire à froid l’ancien dossier `/app/var/courrier`, y compris au
démarrage sur une ancienne sauvegarde. Auparavant, la personne ne pouvait pas lire ces fichiers
depuis le coffre. La lecture restera indisponible jusqu'au raccordement du canal de contrôle et de
la coquille. L’effet de la refabrication sur la taille de l’image reste à mesurer.

Si la suppression échoue, l’init le signale sur la série et poursuit le démarrage. Les anciens
courriels qui restent sur le disque de données sont encore inclus dans les sauvegardes.

## Note du 01/01/2027 — Jobs en file et reprise privée

La ligne sur les jobs en file décrit le redémarrage à froid. Lors d’une reprise sur instantané
privé, la VM reprend son état mémoire. Un job asynchrone encore en file peut alors s’exécuter après
l’ouverture, comme le prévoit la décision 2 de l’ADR 0065. Vider la boîte ne vide pas la file Active
Job. L’épreuve du guest capture une file occupée par un job bloqué, restaure l’état, vide les
courriels déjà déposés, puis libère le job bloqué. Elle vérifie que le job qui attendait dépose
ensuite son message.
