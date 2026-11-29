# frozen_string_literal: true

# ÉLAGAGE du bundle installé dans le PAQUET (#361). Joué à la FABRICATION, jamais dans le guest.
#
# Chaque visiteur télécharge le paquet. Ce script en retire ce que le guest n'exécute jamais :
#
#  - les ARCHIVES `cache/*.gem` : `bundle install` les garde après avoir déballé chaque gemme. C'est
#    un doublon pur (16 Mio pour upkeep) ;
#  - les DOUBLONS des extensions natives. RubyGems copie chaque `.so` construit à deux endroits :
#    `extensions/<plateforme>/<abi>/<gemme>/`, et `gems/<gemme>/<require_path>/`. La copie de `lib/`
#    est retirée, SEULEMENT si elle est identique octet pour octet à celle de `extensions/` ;
#  - les SOURCES C de `gems/<gemme>/ext/`, une fois l'extension construite. `ext/` est gardé quand la
#    gemme le déclare dans ses `require_paths` : elle y charge alors du code à l'exécution.
#
# Deux modes, et le second est la PREUVE du premier :
#
#   ruby elaguer-le-bundle.rb elaguer <BUNDLE_PATH> <liste>
#       sans Bundler : retire, et écrit dans <liste> chaque extension dont la copie de `lib/` est
#       partie (gemme, nom de chargement, chemin attendu sous `extensions/`).
#   bundle exec ruby elaguer-le-bundle.rb verifier <BUNDLE_PATH> <liste>
#       sous Bundler, donc avec le `$LOAD_PATH` que le guest aura : chaque extension de <liste> doit
#       encore se résoudre, et vers sa copie de `extensions/`. Les groupes `development` et `test`
#       doivent être exclus, et aucune archive `.gem` ne doit rester. Tout écart REFUSE la
#       fabrication : un paquet qui ne charge plus une gemme native ne doit pas être publié.
#
# La résolution passe par `$LOAD_PATH.resolve_feature_path`, qui CHERCHE sans CHARGER : charger une
# extension hors de sa gemme peut avoir des effets de bord. Le chargement réel est prouvé ensuite par
# l'étage lui-même (`db:prepare`, `config/environment`) et par le boot du guest.

require "fileutils"
require "rubygems"

# Ce que la construction d'une extension laisse à côté d'elle, et qui n'a pas de copie dans `lib/`.
TEMOINS_DE_CONSTRUCTION = %w[gem.build_complete gem_make.out mkmf.log].freeze

# Les groupes que Bundler n'installe pas dans un paquet. Les noms STANDARD seulement : un groupe de
# déploiement est propre à chaque application, et le deviner retirerait une gemme dont elle a besoin.
GROUPES_EXCLUS = %i[development test].freeze

def refuser(message)
  warn "REFUS (élagage du bundle) : #{message}"
  exit 1
end

def octets_de(chemin)
  return File.size(chemin) if File.file?(chemin)

  Dir.glob("**/*", File::FNM_DOTMATCH, base: chemin).sum do |relatif|
    complet = File.join(chemin, relatif)
    File.file?(complet) && !File.symlink?(complet) ? File.size(complet) : 0
  end
end

def bases_de(bundle_path)
  bases = Dir.glob(File.join(bundle_path, "ruby", "*")).select { |chemin| File.directory?(chemin) }
  refuser("aucune installation sous #{bundle_path}/ruby") if bases.empty?
  bases
end

def specifications_de(base)
  Dir.glob(File.join(base, "specifications", "*.gemspec")).sort.map do |chemin|
    Gem::Specification.load(chemin) || refuser("spécification illisible : #{chemin}")
  end
end

def ext_charge_du_code?(spec)
  spec.require_paths.any? { |chemin| chemin == "ext" || chemin.start_with?("ext/") }
end

# Retire les copies de `lib/` identiques à celles de `extensions/`. Rend les extensions concernées.
def retirer_les_doublons(spec, bilan)
  repertoire = spec.extension_dir
  unless File.file?(File.join(repertoire, "gem.build_complete"))
    refuser("#{spec.full_name} déclare une extension, mais #{repertoire} n'est pas construit")
  end
  retirees = []
  Dir.glob("**/*", base: repertoire).sort.each do |relatif|
    construite = File.join(repertoire, relatif)
    next unless File.file?(construite)
    next if TEMOINS_DE_CONSTRUCTION.include?(File.basename(relatif))

    spec.require_paths.each do |chemin|
      copie = File.join(spec.gem_dir, chemin, relatif)
      next unless File.file?(copie) && FileUtils.compare_file(construite, copie)

      bilan[:doublons] += File.size(copie)
      File.delete(copie)
      # Le nom de chargement GARDE son suffixe : `bigdecimal` se résout vers `lib/bigdecimal.rb`,
      # qui fait lui-même `require "bigdecimal.so"`. C'est la résolution du `.so` qui est prouvée.
      retirees << [spec.full_name, relatif, construite]
    end
  end
  retirees
end

def elaguer(bundle_path, liste)
  bilan = Hash.new(0)
  retirees = []
  bases_de(bundle_path).each do |base|
    Dir.glob(File.join(base, "cache", "*.gem")).each do |archive|
      bilan[:archives] += File.size(archive)
      File.delete(archive)
    end
    specifications_de(base).each do |spec|
      next if spec.extensions.empty?

      retirees.concat(retirer_les_doublons(spec, bilan))
      sources = File.join(spec.gem_dir, "ext")
      next unless File.directory?(sources) && !ext_charge_du_code?(spec)

      bilan[:sources] += octets_de(sources)
      FileUtils.rm_rf(sources)
    end
  end
  File.write(liste, retirees.map { |ligne| "#{ligne.join("\t")}\n" }.join)
  mio = ->(octets) { format("%.1f Mio", octets / 1024.0 / 1024.0) }
  puts "[élagage] archives .gem #{mio.call(bilan[:archives])}, " \
       "doublons .so #{mio.call(bilan[:doublons])} (#{retirees.size}), " \
       "sources ext/ #{mio.call(bilan[:sources])}"
end

def verifier_les_extensions(liste)
  File.readlines(liste, chomp: true).reject(&:empty?).each do |ligne|
    gemme, nom, attendu = ligne.split("\t")
    _type, trouve = $LOAD_PATH.resolve_feature_path(nom)
    if trouve.nil? || File.realpath(trouve) != File.realpath(attendu)
      refuser("#{gemme} : « require \"#{nom}\" » ne se résout plus vers #{attendu} " \
              "(trouvé : #{trouve.inspect})")
    end
  end
end

def verifier_les_groupes(bundle_path)
  exclus = Array(Bundler.settings[:without]).map(&:to_sym)
  manquants = GROUPES_EXCLUS - exclus
  refuser("Bundler n'exclut pas les groupes #{manquants.join(", ")}") unless manquants.empty?

  installees = bases_de(bundle_path).flat_map { |base| specifications_de(base).map(&:name) }
  hors_production = Bundler.definition.dependencies.select do |dependance|
    (dependance.groups - GROUPES_EXCLUS).empty?
  end
  presentes = hors_production.map(&:name) & installees
  refuser("gemmes des groupes development/test installées : #{presentes.join(", ")}") unless presentes.empty?
end

def verifier(bundle_path, liste)
  verifier_les_extensions(liste)
  verifier_les_groupes(bundle_path)
  archives = bases_de(bundle_path).flat_map { |base| Dir.glob(File.join(base, "cache", "*.gem")) }
  refuser("archives .gem restées dans le paquet : #{archives.first(3).join(", ")}") unless archives.empty?
  puts "[élagage] vérifié : #{File.readlines(liste).size} extensions résolues depuis extensions/, " \
       "groupes #{GROUPES_EXCLUS.join(", ")} exclus, aucune archive .gem"
end

mode, bundle_path, liste = ARGV
refuser("usage : elaguer-le-bundle.rb elaguer|verifier <BUNDLE_PATH> <liste>") if liste.nil?
case mode
when "elaguer" then elaguer(bundle_path, liste)
when "verifier"
  refuser("le mode « verifier » se joue sous `bundle exec`") unless defined?(Bundler)
  verifier(bundle_path, liste)
else refuser("mode inconnu : #{mode}")
end
