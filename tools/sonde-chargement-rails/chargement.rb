# Préchargé uniquement au lancement instrumenté de Puma, avant les autres RUBYOPT.
instant_ruby = Process.clock_gettime(Process::CLOCK_MONOTONIC, :microsecond)

module MesureChargementRails
  RACINES = %w[bundler puma rails railties actioncable actionmailbox actionmailer actionpack
               actiontext actionview activejob activemodel activerecord activestorage activesupport].freeze
  JOURNAL = "/run/mesure-chargement-rails"
  @appels = []

  def self.horloge
    Process.clock_gettime(Process::CLOCK_MONOTONIC, :microsecond)
  end

  def self.jalon(nom, instant = horloge)
    File.open(JOURNAL, "a") { |fichier| fichier.puts "#{nom}\t#{instant}" }
  end

  def self.commencer(type = "require")
    parent = Thread.current[:parent_mesure_rails]
    rang = @appels.length
    @appels << [type, parent, horloge, Fiber.current.object_id]
    Thread.current[:parent_mesure_rails] = rang
    rang
  end

  def self.terminer(rang, fichier)
    entree = @appels.fetch(rang)
    entree.push(horloge, fichier)
    Thread.current[:parent_mesure_rails] = entree[1]
  end

  def self.exporter(ecoute)
    @termine = true
    specs = Gem.loaded_specs
    candidats = RACINES.dup
    candidats.each do |nom|
      specs[nom]&.runtime_dependencies&.each do |dependance|
        candidats << dependance.name unless candidats.include?(dependance.name)
      end
    end
    File.open(JOURNAL, "a") do |fichier|
      fichier.puts ["versions", RUBY_VERSION, Bundler::VERSION].join("\t")
      candidats.each do |nom|
        spec = specs[nom]
        fichier.puts ["socle", nom, spec.version].join("\t") if spec
      end
      specs.each_value do |spec|
        fichier.puts ["gemme", spec.name, spec.version, spec.full_gem_path].join("\t")
      end
      $LOADED_FEATURES.each { |chemin| fichier.puts ["fichier", chemin].join("\t") }
      @appels.each do |type, parent, debut, fibre, fin, chemin|
        # Le load du lanceur Puma englobe la mise à l'écoute et est encore ouvert.
        # Garder son rang pour les appels enfants sans attribuer son temps.
        type, fin = "appel-ouvert", ecoute if fin.nil?
        fichier.puts [type, parent, debut, fin, chemin, fibre].join("\t")
      end
    end
  end

  def self.actif?
    !@termine
  end

  def self.suivre_require(cible, visibilite)
    sous_jacent = cible.instance_method(:require)
    cible.module_eval do
      define_method(:require) do |nom|
        return sous_jacent.bind_call(self, nom) unless MesureChargementRails.actif?
        precedent = Thread.current[:nom_require_mesure_rails]
        return sous_jacent.bind_call(self, nom) if precedent == nom

        rang = MesureChargementRails.commencer
        Thread.current[:nom_require_mesure_rails] = nom
        charge = sous_jacent.bind_call(self, nom)
        charge
      ensure
        if rang
          MesureChargementRails.terminer(rang, charge ? $LOADED_FEATURES.last : nil)
          Thread.current[:nom_require_mesure_rails] = precedent
        end
      end
      send(visibilite, :require)
    end
  end

  def self.suivre_les_chargements
    # RubyGems peut rappeler l'alias de require sur Kernel lui-même. Bootsnap
    # crée aussi un alias : les méthodes enveloppent l'original sans appeler super.
    suivre_require(Kernel, :private)
    suivre_require(Kernel.singleton_class, :public)
    chargement = Kernel.instance_method(:load)
    Kernel.module_eval do
      define_method(:load) do |nom, *options|
        if MesureChargementRails.actif?
          source = File.path(nom)
          if source.start_with?("/", "./", "../")
            chemin = File.expand_path(source)
            rang = MesureChargementRails.commencer("load") if chemin.start_with?("/app/")
          end
        end
        chargement.bind_call(self, nom, *options)
      ensure
        MesureChargementRails.terminer(rang, chemin) if rang
      end
      private :load
    end
  end

  module Resolution
    def setup(...)
      resultat = super
      unless @mesure_bundler_resolu
        MesureChargementRails.jalon("bundler")
        @mesure_bundler_resolu = true
        # Bundler restaure gem_original_require avant de poser la couche RubyGems.
        MesureChargementRails.suivre_require(Kernel, :private)
        MesureChargementRails.suivre_require(Kernel.singleton_class, :public)
      end
      resultat
    end
  end

  module Initialisation
    def initialize!(...)
      MesureChargementRails.jalon("debut-initialisation")
      super.tap { MesureChargementRails.jalon("initialisee") }
    end
  end

  module PassageAuLanceur
    private

    def kernel_load(fichier, ...)
      origine = method(:kernel_load).super_method.source_location.first
      rang = MesureChargementRails.commencer("passage-lanceur")
      Thread.current[:passage_lanceur_mesure_rails] = [rang, origine, fichier]
      super
    ensure
      MesureChargementRails.terminer_passage_au_lanceur
    end
  end

  module ChargementDuLanceur
    def load(fichier, ...)
      passage = Thread.current[:passage_lanceur_mesure_rails]
      MesureChargementRails.terminer_passage_au_lanceur if passage && passage.last == fichier
      super
    end
  end

  module EmplacementDePuma
    def activate_bin_path(nom, executable, ...)
      if MesureChargementRails.actif? && nom == "puma" && executable == "puma"
        origine = method(:activate_bin_path).super_method.source_location&.first
        rang = MesureChargementRails.commencer("passage-lanceur") if origine
      end
      super
    ensure
      MesureChargementRails.terminer(rang, origine) if rang
    end
  end

  def self.terminer_passage_au_lanceur
    passage = Thread.current[:passage_lanceur_mesure_rails]
    return unless passage

    Thread.current[:passage_lanceur_mesure_rails] = nil
    rang, origine = passage
    terminer(rang, origine)
  end

  module Initialiseur
    def run(...)
      return super unless MesureChargementRails.actif?

      origine = block.source_location&.first
      type = name == :eager_load! ? "eager-load" : "initialiseur"
      rang = MesureChargementRails.commencer(type)
      super
    ensure
      MesureChargementRails.terminer(rang, origine) if rang
    end
  end

  module Ecoute
    def add_tcp_listener(...)
      debut = MesureChargementRails.horloge
      super.tap do
        MesureChargementRails.jalon("debut-ecoute", debut)
        ecoute = MesureChargementRails.horloge
        MesureChargementRails.jalon("ecoute", ecoute)
        MesureChargementRails.exporter(ecoute)
      end
    end
  end
end

MesureChargementRails.jalon("ruby", instant_ruby)
MesureChargementRails.suivre_les_chargements
Kernel.singleton_class.prepend(MesureChargementRails::ChargementDuLanceur)
Gem.singleton_class.prepend(MesureChargementRails::EmplacementDePuma)

# Le chargement de ces classes peut passer par require_relative. Observer leur
# définition évite de les charger à l'avance et conserve l'ordre normal du boot.
classes = {
  "Bundler::Runtime" => MesureChargementRails::Resolution,
  "Bundler::CLI::Exec" => MesureChargementRails::PassageAuLanceur,
  "Rails::Application" => MesureChargementRails::Initialisation,
  "Rails::Initializable::Initializer" => MesureChargementRails::Initialiseur,
  "Puma::Binder" => MesureChargementRails::Ecoute
}
TracePoint.new(:end) do |evenement|
  greffe = classes.delete(evenement.self.name) if evenement.self.is_a?(Module)
  evenement.self.prepend(greffe) if greffe
  evenement.disable if classes.empty?
end.enable
