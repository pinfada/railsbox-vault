# frozen_string_literal: true

# Ce fichier entre seulement dans les images du banc. Une requête après la première page
# récupère les constats du démarrage et mesure les deux accès à la demande.
module MesureFuseaux
  CHEMIN = "/vault/mesure-fuseaux-542"
  PREMIER = "Pacific/Chatham"

  def self.horloge
    Process.clock_gettime(Process::CLOCK_MONOTONIC, :microsecond)
  end

  def self.cache
    TZInfo::DataSource.get.instance_variable_get(:@timezones)
  end

  def self.chronometrer
    debut = horloge
    valeur = yield
    [valeur, horloge - debut]
  end

  module AppelDeTousLesFuseaux
    def all(...)
      MesureFuseaux.premier_appel_de_all ||= MesureFuseaux.horloge
      super
    end
  end

  module Prechargement
    def eager_load!(...)
      MesureFuseaux.appels += 1
      super
    end
  end

  class << self
    attr_accessor :premier_appel_de_all, :appels, :demarrage, :fin_initialiseur
  end

  module Initialiseur
    def run(application, *autres)
      if name == :build_middleware_stack
        application.config.middleware.insert_before(0, MesureFuseaux::Requete)
      end
      return super unless name == :eager_load!

      MesureFuseaux.appels = 0
      TZInfo.singleton_class.prepend(Prechargement)
      ActiveSupport::TimeZone.singleton_class.prepend(AppelDeTousLesFuseaux)
      namespaces = application.config.eager_load_namespaces
      present = namespaces.include?(TZInfo)
      actif = application.config.eager_load
      sortie, duree = MesureFuseaux.chronometrer { super }
      MesureFuseaux.demarrage = {
        tzinfoPrecharge: present, appels: MesureFuseaux.appels, eagerLoad: actif, eagerLoadUs: duree,
        fuseauxApresInitialiseur: MesureFuseaux.cache.size
      }
      MesureFuseaux.fin_initialiseur = MesureFuseaux.horloge
      sortie
    end
  end

  class Requete
    def initialize(application)
      @application = application
    end

    def call(env)
      return @application.call(env) unless env["PATH_INFO"] == CHEMIN
      releve = MesureFuseaux.relever
      [200, { "content-type" => "application/json", "cache-control" => "no-store" }, [JSON.generate(releve)]]
    end
  end

  def self.relever
    debut = horloge
    all_avant = premier_appel_de_all
    fuseaux_avant = cache.size
    deja_charge = cache.key?(PREMIER)
    _, premier_us = chronometrer do
      Time.find_zone!(PREMIER).at(1_783_166_400).utc_offset
    end
    zones, tous_us = chronometrer { ActiveSupport::TimeZone.all }
    valeurs = %w[UTC Paris].to_h do |nom|
      [nom, Time.use_zone(nom) do
        maintenant = Time.zone.now
        [Time.zone.name, maintenant.time_zone.name, maintenant.utc_offset == Time.zone.at(maintenant.to_i).utc_offset,
         (Time.now.to_i - maintenant.to_i).abs <= 1,
         *[Time.utc(2026, 1, 1), Time.utc(2026, 7, 1)].map { |date| Time.zone.at(date).utc_offset }]
      end]
    end
    source = TZInfo::DataSource.get
    demarrage.merge(
      source: source.class.name,
      donnees: $LOADED_FEATURES.find { |fichier| fichier.end_with?("/tzinfo/data.rb") },
      gemmeApplication: Gem.loaded_specs["tzinfo-data"]&.full_gem_path,
      donneesSurChemin: $LOAD_PATH.include?("/app/vendor/vault-tzinfo-data/lib"),
      versions: [RUBY_VERSION, Rails.version, Bundler::VERSION],
      verrous: %w[Gemfile Gemfile.lock].map { |nom| Digest::SHA256.file("/app/#{nom}").hexdigest },
      cacheDesactive: ENV["DISABLE_BOOTSNAP"] == "1",
      fuseauxAvantSonde: fuseaux_avant,
      allPendantInitialiseur: !!(all_avant && all_avant <= fin_initialiseur),
      allApresInitialiseur: !!(all_avant && all_avant > fin_initialiseur && all_avant < debut),
      premierDejaCharge: deja_charge, premierUs: premier_us, tousUs: tous_us,
      liste: zones.map { |zone| [zone.name, zone.tzinfo.identifier] },
      valeurs: valeurs
    )
  end
end

TracePoint.new(:end) do |point|
  next unless point.self.is_a?(Class) && point.self.name == "Rails::Initializable::Initializer"

  point.self.prepend(MesureFuseaux::Initialiseur)
  point.disable
end.enable
