# frozen_string_literal: true

# Chargé par start-app.sh seulement lorsque l'épreuve ajoute VAULT_RELEVE_FUSEAUX=1 au noyau.
module ReleveFuseaux
  RUBY_US = Process.clock_gettime(Process::CLOCK_MONOTONIC, :microsecond)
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

  def self.compteurs_cpu(ligne)
    ligne.split.drop(1).first(8).map(&:to_i)
  end

  def self.tics_du_pont
    pids = if File.file?("/run/vault-releve-pont")
             File.read("/run/vault-releve-pont").split.drop(1)
           else
             # Avant le jalon, on cherche le script parmi les enfants directs de l'init.
             File.read("/proc/1/task/1/children").split
           end
    pids.each do |pid|
      begin
        next unless File.binread("/proc/#{pid}/cmdline").split("\0").include?("/opt/vault/serial-bridge.py")

        # Après la parenthèse du nom, les indices 11 et 12 sont utime et stime.
        champs = File.read("/proc/#{pid}/stat").rpartition(") ").last.split
        return champs.values_at(11, 12).map { |valeur| Integer(valeur) }
      rescue Errno::ENOENT
        # Un enfant de l'init a disparu entre la liste et la lecture.
      end
    end
    nil
  rescue Errno::ENOENT
    nil
  end

  def self.relever_lancement
    collecte_debut = horloge
    tics_pont = tics_du_pont
    cpu = compteurs_cpu(File.open("/proc/stat", &:gets))
    disque = ENV.fetch("VAULT_DISQUE_SYSTEME")
    compteurs_disque = File.foreach("/proc/diskstats").find { |ligne| ligne.split[2] == disque }
    return unless compteurs_disque

    lancement, cpu_avant, disque_avant = File.readlines("/run/vault-releve-lancement")
    entree, avant_exec = File.readlines("/run/vault-releve-shell")
    {
      lancementUs: (Float(lancement) * 1_000_000).round,
      entreeUs: (Float(entree) * 1_000_000).round,
      execUs: (Float(avant_exec) * 1_000_000).round,
      rubyUs: RUBY_US, ticsPont: tics_pont,
      disque: disque,
      deltaDisque: compteurs_disque.split.drop(3).map(&:to_i).zip(disque_avant.split.map(&:to_i))
                                    .map { |apres, avant| apres - avant },
      deltaCpu: cpu.zip(compteurs_cpu(cpu_avant)).map { |apres, avant| apres - avant },
      collecteUs: horloge - collecte_debut
    }
  rescue SystemCallError
    nil
  end

  LANCEMENT = relever_lancement if ENV["VAULT_DISQUE_SYSTEME"]

  def self.constat_lancement
    return unless const_defined?(:LANCEMENT) && LANCEMENT

    LANCEMENT.merge(pontPretUs: Integer(File.read("/run/vault-releve-pont").split.first))
  rescue SystemCallError
    LANCEMENT
  end

  def self.mesurer_gemmes_par_defaut
    ruby = ENV.fetch("PATH").split(File::PATH_SEPARATOR).map { |dossier| File.join(dossier, "ruby") }
              .find { |fichier| File.file?(fichier) && File.executable?(fichier) }
    raise "Le ruby du PATH ne correspond pas au Ruby de Puma." unless ruby && File.identical?(ruby, "/proc/self/exe")

    [true, false, false, true].map do |gemmes_par_defaut|
      succes, duree_us = duree do
        if gemmes_par_defaut
          system({ "RUBYOPT" => nil }, "ruby", "-e", "0", out: File::NULL, err: File::NULL)
        else
          system({ "RUBYOPT" => nil }, "ruby", "--disable-did_you_mean", "--disable-error_highlight",
                 "--disable-syntax_suggest", "-e", "0", out: File::NULL, err: File::NULL)
        end
      end
      { gemmesParDefaut: gemmes_par_defaut, dureeUs: duree_us, succes: succes }
    end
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
      constat = if env["QUERY_STRING"] == "gemmes-par-defaut" && ReleveFuseaux.const_defined?(:LANCEMENT)
                  @gemmes ||= ReleveFuseaux.mesurer_gemmes_par_defaut
                else
                  ReleveFuseaux.constat
                end
      [200, { "content-type" => "application/json", "cache-control" => "no-store" },
       [JSON.generate(constat)]]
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
      valeurs: valeurs,
      lancement: constat_lancement
    )
  end
end

TracePoint.new(:end) do |point|
  next unless point.self.is_a?(Class) && point.self.name == "Rails::Initializable::Initializer"

  point.self.prepend(ReleveFuseaux::Initialiseur)
  point.disable
end.enable
