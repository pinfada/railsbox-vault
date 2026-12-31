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

  def self.commencer
    parent = Thread.current[:parent_mesure_rails]
    rang = @appels.length
    @appels << [parent, horloge]
    Thread.current[:parent_mesure_rails] = rang
    rang
  end

  def self.terminer(rang, fichier)
    entree = @appels.fetch(rang)
    entree.push(horloge, fichier)
    Thread.current[:parent_mesure_rails] = entree.first
  end

  def self.exporter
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
      @appels.each do |parent, debut, fin, chemin|
        fichier.puts ["require", parent, debut, fin, chemin].join("\t")
      end
    end
  end

  def self.actif?
    !@termine
  end

  def self.suivre_les_chargements
    # Bootsnap crée un alias de Kernel#require au démarrage. Une méthode
    # préposée appelant super serait ainsi reprise par l'alias et se rappellerait.
    sous_jacent = Kernel.instance_method(:require)
    Kernel.module_eval do
      define_method(:require) do |nom|
        return sous_jacent.bind_call(self, nom) unless MesureChargementRails.actif?

        rang = MesureChargementRails.commencer
        charge = sous_jacent.bind_call(self, nom)
        charge
      ensure
        MesureChargementRails.terminer(rang, charge ? $LOADED_FEATURES.last : nil) if rang
      end
      private :require
    end
  end

  module Resolution
    def setup(...)
      resultat = super
      unless @mesure_bundler_resolu
        MesureChargementRails.jalon("bundler")
        @mesure_bundler_resolu = true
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

  module Ecoute
    def add_tcp_listener(...)
      debut = MesureChargementRails.horloge
      super.tap do
        MesureChargementRails.jalon("debut-ecoute", debut)
        MesureChargementRails.jalon("ecoute")
        MesureChargementRails.exporter
      end
    end
  end
end

MesureChargementRails.jalon("ruby", instant_ruby)
MesureChargementRails.suivre_les_chargements

# Le chargement de ces classes peut passer par require_relative. Observer leur
# définition évite de les charger à l'avance et conserve l'ordre normal du boot.
classes = {
  "Bundler::Runtime" => MesureChargementRails::Resolution,
  "Rails::Application" => MesureChargementRails::Initialisation,
  "Puma::Binder" => MesureChargementRails::Ecoute
}
TracePoint.new(:end) do |evenement|
  greffe = classes.delete(evenement.self.name) if evenement.self.is_a?(Module)
  evenement.self.prepend(greffe) if greffe
  evenement.disable if classes.empty?
end.enable
