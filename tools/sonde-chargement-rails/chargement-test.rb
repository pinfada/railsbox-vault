# Épreuve de la sonde dans le Ruby du système invité.
require "tmpdir"

sonde = File.read(File.join(__dir__, "chargement.rb"))
Dir.mktmpdir do |dossier|
  journal = File.join(dossier, "jalons")
  File.write(File.join(dossier, "Gemfile"), "source 'https://rubygems.org'\n")
  ENV["BUNDLE_GEMFILE"] = File.join(dossier, "Gemfile")
  ENV["BUNDLE_FROZEN"] = "false"
  ENV.delete("BUNDLE_PATH")
  ENV.delete("BUNDLE_FORCE_RUBY_PLATFORM")

  eval(sonde.sub('"/run/mesure-chargement-rails"', journal.inspect), TOPLEVEL_BINDING)
  require "bundler"
  # Avec le Ruby du guest, Bundler appelle lui-même replace_require.
  # Un Ruby local plus ancien peut jouer le même code en chargeant le fichier de Ruby 3.3.
  require ENV["BUNDLED_GEMS_33"] if ENV["BUNDLED_GEMS_33"]
  Bundler.setup
  Gem::BUNDLED_GEMS.replace_require([]) if ENV["BUNDLED_GEMS_33"]

  fichier = File.join(dossier, "depuis_bundler.rb")
  File.write(fichier, "DepuisBundler = true\n")
  Kernel.require(fichier)

  module Rails
    module Initializable
      class Initializer
        attr_reader :name, :block

        def initialize(name, &block)
          @name, @block = name, block
        end

        def run
          block.call
        end
      end
    end
  end

  modele = File.join(dossier, "modele.rb")
  File.write(modele, "ModelePrecharge = true\n")
  Object.autoload(:ModelePrecharge, modele)
  Rails::Initializable::Initializer.new(:eager_load!) { Object.const_get(:ModelePrecharge) }.run

  require "bundler/cli"
  require "bundler/cli/exec"
  lanceur = File.join(dossier, "lanceur.rb")
  File.write(lanceur, "InstantLanceur = MesureChargementRails.horloge\n")
  Bundler::CLI::Exec.allocate.send(:kernel_load, lanceur)
  # Reproduit la réécriture de la méthode par Bundler, sans installer Puma dans l'image nue.
  Gem.define_singleton_method(:activate_bin_path) { |_nom, _executable| lanceur }
  raise "Résultat de la résolution du lanceur changé" unless Gem.activate_bin_path("puma", "puma") == lanceur
  MesureChargementRails.exporter(MesureChargementRails.horloge)
  lignes = File.readlines(journal, chomp: true).map { |ligne| ligne.split("\t", -1) }

  erreurs = []
  ["depuis_bundler.rb", "modele.rb"].each do |nom|
    nombre = lignes.count { |ligne| ligne[0] == "require" && ligne[4]&.end_with?("/#{nom}") }
    erreurs << "#{nom} : #{nombre} chargement(s), un attendu" unless nombre == 1
  end
  ligne_modele = lignes.find { |ligne| ligne[0] == "require" && ligne[4] == modele }
  appels = lignes.select { |ligne| %w[require load initialiseur eager-load appel-ouvert passage-lanceur].include?(ligne[0]) }
  if ligne_modele && (ligne_modele[1].empty? || appels.fetch(ligne_modele[1].to_i)[0] != "eager-load")
    erreurs << "Le chargement du modèle doit appartenir à l'initialiseur eager_load!."
  end
  passage = appels.find { |ligne| ligne[0] == "passage-lanceur" }
  unless passage && passage[4].end_with?("/bundler/cli/exec.rb") && passage[3].to_i <= InstantLanceur
    erreurs << "Le passage de Bundler doit se terminer avant l'exécution du lanceur."
  end
  unless appels.any? { |ligne| ligne[0] == "passage-lanceur" && ligne[4] == __FILE__ }
    erreurs << "La résolution de l'exécutable doit rester observée après réécriture de la méthode."
  end
  raise erreurs.join("\n") unless erreurs.empty?
  puts "Les deux tests après Bundler.setup et pendant eager_load! passent."
end
