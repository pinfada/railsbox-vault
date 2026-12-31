# frozen_string_literal: true

# Chargé par start-app.sh seulement lorsque l'épreuve ajoute VAULT_RELEVE_FUSEAUX=1 au noyau.
module ReleveFuseaux
  CHEMIN = "/vault/releve-fuseaux"
  PREMIER = "Europe/Andorra"

  def self.horloge
    Process.clock_gettime(Process::CLOCK_MONOTONIC, :microsecond)
  end

  def self.duree
    debut = horloge
    resultat = yield
    [resultat, horloge - debut]
  end

  class << self
    attr_accessor :demarrage, :appels
  end

  module Prechargement
    def eager_load!(...)
      ReleveFuseaux.appels += 1
      super
    end
  end

  module Initialiseur
    def run(application, *autres)
      if name == :build_middleware_stack
        application.config.middleware.insert_before(0, Requete)
      end
      return super unless name == :eager_load!

      ReleveFuseaux.appels = 0
      TZInfo.singleton_class.prepend(Prechargement)
      present = application.config.eager_load_namespaces.include?(TZInfo)
      resultat, duree = ReleveFuseaux.duree { super }
      ReleveFuseaux.demarrage = {
        precharge: present, appels: ReleveFuseaux.appels,
        codePrecharge: application.config.eager_load, eagerLoadUs: duree
      }
      resultat
    end
  end

  class Requete
    def initialize(application)
      @application = application
    end

    def call(env)
      return @application.call(env) unless env["PATH_INFO"] == CHEMIN

      require "json"
      [200, { "content-type" => "application/json", "cache-control" => "no-store" },
       [JSON.generate(ReleveFuseaux.constat)]]
    end
  end

  def self.constat
    require "digest"
    source = TZInfo::DataSource.get
    deja_charge = source.instance_variable_get(:@timezones).key?(PREMIER)
    _, premier_us = duree { Time.find_zone!(PREMIER).at(1_783_166_400).utc_offset }
    zones, tous_us = duree { ActiveSupport::TimeZone.all }
    valeurs = %w[UTC Paris].to_h do |nom|
      [nom, Time.use_zone(nom) do
        maintenant = Time.zone.now
        [Time.zone.name, maintenant.time_zone.name,
         (Time.now.to_i - maintenant.to_i).abs <= 1,
         *[Time.utc(2026, 1, 1), Time.utc(2026, 7, 1)].map { |date| Time.zone.at(date).utc_offset }]
      end]
    end
    demarrage.merge(
      source: source.class.name,
      versionDonnees: defined?(TZInfo::Data::VERSION) && TZInfo::Data::VERSION.to_s,
      gemmeApplication: Gem.loaded_specs["tzinfo-data"]&.full_gem_path,
      donnees: $LOADED_FEATURES.find { |fichier| fichier.end_with?("/tzinfo/data.rb") },
      verrous: %w[Gemfile Gemfile.lock].map { |nom| Digest::SHA256.file("/app/#{nom}").hexdigest },
      premierDejaCharge: deja_charge, premierUs: premier_us, tousUs: tous_us,
      nombreZones: zones.size,
      listeSha256: Digest::SHA256.hexdigest(JSON.generate(zones.map { |zone| [zone.name, zone.tzinfo.identifier] })),
      valeurs: valeurs
    )
  end
end

TracePoint.new(:end) do |point|
  next unless point.self.is_a?(Class) && point.self.name == "Rails::Initializable::Initializer"

  point.self.prepend(ReleveFuseaux::Initialiseur)
  point.disable
end.enable
