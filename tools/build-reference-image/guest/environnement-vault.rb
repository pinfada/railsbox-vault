# frozen_string_literal: true

# L'ENVIRONNEMENT D'HÉBERGEMENT du coffre (#360, ADR 0057) : le coffre est l'hébergeur, et
# l'application le voit comme tel. Chargé par `RUBYOPT`, à côté de `durabilite-rails.rb`, à la
# fabrication du paquet et dans tout processus Ruby du guest. Il ne sait rien de l'application :
# seules les coutures standard de Rails sont touchées, et seulement quand elles demandent ce que le
# coffre n'a pas.
#
#   base       dans chaque environnement à bases nommées, la PRIMAIRE est gardée ; les bases
#              `cache`, `queue` et `cable` de Rails 8 et les répliques sont retirées. `db:prepare`,
#              `db:migrate` et Puma ne voient qu'une base. Un `connects_to` vers une base retirée
#              retombe sur la primaire. Une base secondaire de DONNÉES n'est jamais retirée : la
#              fabrication la refuse (`tools/paquet/bases-secondaires.mjs`), et si le refus est
#              contourné, elle échoue bruyamment au lieu d'être repliée en silence ;
#   cache      `:memory_store` (32 Mio), sauf un cache déjà local ;
#   jobs       `:async`, dans le processus Puma, sauf `:inline`, `:async` ou `:test` ;
#   courrier   boîte en mémoire sous /run/vault-courriels ;
#   cable      `async` ;
#   fichiers   ActiveStorage sur `Disk` sous /app/var/storage, si le service déclaré est distant
#              ou absent.
#   fuseaux    chargés à la demande, même si l'application a ajouté TZInfo au préchargement.
#
require_relative "depot-courriels"

# Ce fichier attend que Rails définisse `Rails::Application`, puis
# déclare un Railtie. Un processus Ruby qui ne charge pas Rails n'en voit rien. Les décisions sont
# des fonctions pures, éprouvées sans Rails (`tests/unit/environnement-hebergeur.test.mjs`).
module VaultEnvironnement
  DONNEES = "/app/var"
  COURRIER = "/run/vault-courriels"
  DONNEES_FUSEAUX = "/app/vendor/vault-tzinfo-data/lib"
  SERVICE_LOCAL = { "service" => "Disk", "root" => File.join(DONNEES, "storage") }.freeze
  NOM_DU_SERVICE_LOCAL = "vault"

  # Les bases d'infrastructure que Rails 8 génère. Même liste que `BASES_D_INFRASTRUCTURE`
  # (`tools/paquet/bases-secondaires.mjs`).
  INFRASTRUCTURE = %w[cache queue cable].freeze

  TAILLE_DU_CACHE = 32 * 1024 * 1024
  CACHES_LOCAUX = %i[memory_store file_store null_store].freeze
  CLASSES_DE_CACHE_LOCALES = %w[
    ActiveSupport::Cache::MemoryStore ActiveSupport::Cache::FileStore ActiveSupport::Cache::NullStore
  ].freeze
  JOBS_LOCAUX = %i[async inline test].freeze
  CLASSES_DE_JOBS_LOCALES = %w[
    ActiveJob::QueueAdapters::AsyncAdapter ActiveJob::QueueAdapters::InlineAdapter
    ActiveJob::QueueAdapters::TestAdapter
  ].freeze
  STOCKAGES_DISTANTS = %w[S3 GCS AzureStorage Mirror].freeze

  @repliees = {}.freeze

  # --- La base ---------------------------------------------------------------------------------

  def self.valeur(reglages, cle)
    reglages[cle] || reglages[cle.to_sym]
  end

  # Une base nommée est-elle repliable sur la primaire ? Une réplique lit les données de la
  # primaire ; `cache`, `queue` et `cable` ne portent que de l'infrastructure, si leurs migrations
  # sont celles que Rails range pour elles.
  def self.repliable?(nom, reglages)
    return true if valeur(reglages, "replica").to_s == "true"
    return false unless INFRASTRUCTURE.include?(nom.to_s)

    chemins = Array(valeur(reglages, "migrations_paths")).map(&:to_s)
    chemins.empty? || chemins == ["db/#{nom}_migrate"]
  end

  def self.trois_niveaux?(configuration)
    configuration.is_a?(Hash) && !configuration.empty? && configuration.values.all?(Hash)
  end

  # La primaire, comme Rails la choisit : `primary`, sinon la première.
  def self.nom_de_la_primaire(configuration)
    (configuration.keys.find { |nom| nom.to_s == "primary" } || configuration.keys.first).to_s
  end

  # Le `database_configuration` élagué : rendu NEUF, l'original n'est pas touché. Les bases
  # retirées sont retenues, environnement par environnement, pour le repli de `connects_to`.
  def self.elaguer(configurations)
    configurations.to_h do |environnement, configuration|
      next [environnement, configuration] unless trois_niveaux?(configuration)

      primaire = nom_de_la_primaire(configuration)
      gardees, retirees = configuration.partition do |nom, reglages|
        nom.to_s == primaire || !repliable?(nom, reglages)
      end
      retenir(environnement, retirees.map { |nom, _| nom.to_s })
      [environnement, gardees.to_h]
    end
  end

  def self.retenir(environnement, noms)
    @repliees = @repliees.merge(environnement.to_s => noms.freeze).freeze
  end

  def self.environnement_courant
    defined?(::Rails) && ::Rails.respond_to?(:env) ? ::Rails.env.to_s : ENV.fetch("RAILS_ENV", "production")
  end

  # Les bases retirées de l'environnement courant.
  def self.repliees(environnement = environnement_courant)
    @repliees.fetch(environnement.to_s, [])
  end

  # Les rôles qui ne visent pas une base retirée.
  def self.sans_bases_repliees(roles, repliees)
    roles.reject { |_, nom| repliees.include?(nom.to_s) }
  end

  # Le `database_configuration` de l'application, élagué : c'est la source unique que lisent
  # ActiveRecord au démarrage et les tâches `db:*`.
  module ConfigurationPrimaire
    def database_configuration
      VaultEnvironnement.elaguer(super)
    end
  end

  # Un `connects_to` vers une base RETIRÉE retombe sur la primaire : c'est la couture par laquelle
  # `SolidCache::Record`, `SolidQueue::Record` et `SolidCable::Record` désignent leur base. Sans
  # rôle, le modèle garde la connexion d'`ActiveRecord::Base`. Une base que rien n'a retirée — une
  # base inconnue, ou une base de données gardée — est transmise intacte : Rails en dira l'absence.
  module ConnexionsRepliees
    def connects_to(database: {}, shards: {})
      repliees = VaultEnvironnement.repliees
      gardee = VaultEnvironnement.sans_bases_repliees(database, repliees)
      gardes = shards.transform_values { |roles| VaultEnvironnement.sans_bases_repliees(roles, repliees) }
                     .reject { |_, roles| roles.empty? }
      return super(database: database, shards: shards) if gardee == database && gardes == shards
      return [] if gardee.empty? && gardes.empty?

      super(database: gardee, shards: gardes)
    end
  end

  # --- Les coutures d'infrastructure -------------------------------------------------------------

  def self.memoire
    [:memory_store, { size: TAILLE_DU_CACHE }]
  end

  def self.magasin_de_cache(declare)
    nom = declare.is_a?(Array) ? declare.first : declare
    local = if nom.is_a?(Symbol) || nom.is_a?(String)
              CACHES_LOCAUX.include?(nom.to_sym)
            else
              CLASSES_DE_CACHE_LOCALES.include?(nom.class.name)
            end
    local ? declare : memoire
  end

  def self.adaptateur_de_jobs(declare)
    return declare if CLASSES_DE_JOBS_LOCALES.include?(declare.class.name)

    nom = declare.is_a?(Symbol) || declare.is_a?(String) ? declare.to_sym : nil
    JOBS_LOCAUX.include?(nom) ? nom : :async
  end

  # Rails applique sa configuration par ce setter. Le même setter est hérité par les jobs, qui
  # peuvent aussi changer d'adaptateur après le démarrage.
  module JobsLocaux
    def queue_adapter=(adaptateur)
      super(VaultEnvironnement.adaptateur_de_jobs(adaptateur))
    end
  end

  # Mail appelle les intercepteurs juste avant l'envoi, par deliver comme par deliver!.
  # Après eux, le transport et le chemin du coffre gagnent sur les réglages de chaque message.
  module CourrierLocal
    def inform_interceptors
      super
      return unless delivery_handler.is_a?(Class) && delivery_handler <= ActionMailer::Base
      test = delivery_method.instance_of?(Mail::TestMailer)
      delivery_method(DepotCourriels, location: COURRIER, test: test)
      self.raise_delivery_errors = true
    end
  end

  # Ces deux entrées sont communes aux courriels simples et paramétrés. On consulte
  # le job au moment de l'envoi, même si le mailer redéfinit la méthode qui le choisit.
  module MiseEnFileSansArguments
    def deliver_later(...)
      masquer_les_arguments
      super
    end

    def deliver_later!(...)
      masquer_les_arguments
      super
    end

    private

    def masquer_les_arguments
      @mailer_class.delivery_job.log_arguments = false
    end
  end

  module CourrierSansContenuDansLesJournaux
    private

    # L'instrumentation Rails encode sinon le MIME complet AVANT la livraison, y compris
    # à un niveau de journal qui ne l'affiche pas. Elle pourrait échouer avant notre dépôt.
    def set_payload_for_mail(payload, mail)
      payload[:perform_deliveries] = mail.perform_deliveries
    end
  end

  def self.methode_de_courrier(declare)
    declare == :test || declare == "test" ? :test : DepotCourriels
  end

  # Le service ActiveStorage déclaré doit-il être remplacé ? Oui s'il est distant, ou s'il n'est pas
  # décrit ; non s'il n'y en a pas, ou s'il est local (`Disk`, ou un service propre à l'application).
  def self.stockage_a_remplacer?(declare, services)
    return false if declare.nil?

    reglages = services[declare.to_s]
    reglages.nil? || STOCKAGES_DISTANTS.include?(valeur(reglages, "service").to_s)
  end

  # Joué APRÈS `config/environments/<env>.rb` et AVANT `initialize_cache` : ce que l'application
  # y a déclaré est remplacé par l'équivalent local, s'il le faut.
  def self.appliquer(config)
    config.cache_store = magasin_de_cache(config.cache_store)
    if config.respond_to?(:active_job)
      config.active_job.queue_adapter = adaptateur_de_jobs(config.active_job.queue_adapter)
    end
    if config.respond_to?(:action_mailer)
      config.action_mailer.delivery_method = methode_de_courrier(config.action_mailer.delivery_method)
    end
    if config.respond_to?(:action_cable)
      config.action_cable.cable = ActiveSupport::HashWithIndifferentAccess.new(adapter: "async")
    end
    ActiveSupport.on_load(:active_storage_blob) { VaultEnvironnement.stockage_local }
  end

  # Enregistré AVANT le crochet d'ActiveStorage : il règle la configuration que ce crochet lit.
  def self.stockage_local
    reglages = Rails.configuration.active_storage
    return if reglages.service.nil?

    services = reglages.service_configurations || services_declares
    return unless stockage_a_remplacer?(reglages.service, services)

    reglages.service_configurations = services.merge(NOM_DU_SERVICE_LOCAL => SERVICE_LOCAL.dup)
    reglages.service = NOM_DU_SERVICE_LOCAL.to_sym
  end

  def self.services_declares
    fichier = Rails.root.join("config/storage/#{Rails.env}.yml")
    fichier = Rails.root.join("config/storage.yml") unless fichier.exist?
    fichier.exist? ? ActiveSupport::ConfigurationFile.parse(fichier).to_h : {}
  end

  def self.espaces_sans_fuseaux(espaces, fuseaux)
    espaces.reject { |espace| espace.equal?(fuseaux) }
  end

  # Bundler garde ce chemin pendant setup et insère les chemins du bundle avant lui.
  def self.ajouter_donnees_fuseaux(dossier = DONNEES_FUSEAUX)
    $LOAD_PATH << dossier if File.directory?(dossier)
  end

  ajouter_donnees_fuseaux

  # --- Le Railtie --------------------------------------------------------------------------------

  def self.declarer_railtie
    railtie = Class.new(::Rails::Railtie) do
      config.before_configuration do |application|
        application.config.extend(ConfigurationPrimaire)
      end

      initializer "vault.environnement", after: :load_environment_config, before: :initialize_cache do |application|
        VaultEnvironnement.appliquer(application.config)
        VaultEnvironnement::Sonde.armer(application) if VaultEnvironnement.const_defined?(:Sonde)
      end

      # Rails 7.2 et suivants ajoutent TZInfo pendant le réglage du fuseau par défaut. Le coffre
      # enlève toutes ses occurrences, y compris celles de l'application, puisqu'une seule suffit
      # à charger tous les fuseaux. Les autres espaces de noms et le réglage eager_load restent.
      initializer "vault.fuseaux_a_la_demande", after: "active_support.initialize_time_zone", before: :eager_load! do |application|
        if defined?(::TZInfo)
          espaces = application.config.eager_load_namespaces
          espaces.replace(VaultEnvironnement.espaces_sans_fuseaux(espaces, ::TZInfo))
        end
      end
    end
    const_set(:Railtie, railtie)
    Sonde.enregistrer_initialiseur(railtie) if const_defined?(:Sonde)

    ActiveSupport.on_load(:active_record) { singleton_class.prepend(ConnexionsRepliees) }
    ActiveSupport.on_load(:active_job) { singleton_class.prepend(JobsLocaux) }
    ActiveSupport.on_load(:action_mailer) do
      singleton_class.prepend(CourrierSansContenuDansLesJournaux)
      ActionMailer::MessageDelivery.prepend(MiseEnFileSansArguments)
      Mail::Message.prepend(CourrierLocal)
    end
  end

  NOM = Module.instance_method(:name)

  # `Rails::Application` n'est définie qu'une fois `Rails::Railtie` et `Rails::Engine` complètes :
  # sa première fin de corps est l'instant le plus précoce où un Railtie peut être déclaré, et il
  # précède la définition de la classe de l'application (`before_configuration`).
  ATTENTE = TracePoint.new(:end) do |point|
    next unless NOM.bind_call(point.self) == "Rails::Application"

    ATTENTE.disable
    declarer_railtie
  end
  ATTENTE.enable
end

# La sonde de test est chargée par `VAULT_SONDE=1` sur la ligne de commande du noyau.
require_relative "sonde-environnement" if ENV["VAULT_SONDE"] == "1"
