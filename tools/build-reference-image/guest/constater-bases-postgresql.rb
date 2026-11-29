# frozen_string_literal: true

# Prototype non branché au démarrage : lit chaque base locale et ne publie rien avant concordance.
require "json"
require "open3"

begin
  attendu = JSON.parse(File.read(ARGV.fetch(0)))
  migrations = JSON.parse(File.read(ARGV.fetch(1)))
  nom_valide = /\A[a-z][a-z0-9_]{0,39}\z/
  version_valide = /\A(?:0|[1-9][0-9]{0,13})\z/
  unless attendu.is_a?(Hash) && (1..64).cover?(attendu.length) && attendu.key?("primary") &&
         attendu.all? { |nom, version| nom_valide.match?(nom) && version.is_a?(String) && version_valide.match?(version) }
    raise "marqueur des bases invalide"
  end
  unless migrations.is_a?(Hash) && migrations.keys.sort == attendu.keys.sort && migrations.all? do |nom, versions|
    versions.is_a?(Array) && versions.uniq == versions && versions.all? { |version| version.is_a?(String) && version_valide.match?(version) && version != "0" } &&
      (versions.max_by(&:to_i) || "0") == attendu.fetch(nom)
  end
    raise "liste des migrations invalide"
  end

  constate = attendu.keys.sort.to_h do |nom|
    base = nom == "primary" ? "vault" : "vault_#{nom}"
    commande = [
      "psql", "-X", "-A", "-t", "-v", "ON_ERROR_STOP=1", "-h", "/run/postgresql", "-U", "vault", "-d", base,
    ]
    presence, _erreur, statut = Open3.capture3(*commande, "-c", "SELECT to_regclass('public.schema_migrations') IS NOT NULL")
    raise "base illisible : #{nom}" unless statut.success? && %w[t f].include?(presence.strip)
    sortie = ""
    if presence.strip == "t"
      sortie, _erreur, statut = Open3.capture3(*commande, "-c", "SELECT version FROM public.schema_migrations ORDER BY version")
    end
    appliquees = sortie.lines.map(&:strip).reject(&:empty?)
    raise "base ou marqueur illisible : #{nom}" unless statut.success? && appliquees.all? { |version| version_valide.match?(version) && version != "0" }
    raise "migration manquante : #{nom}" unless (migrations.fetch(nom) - appliquees).empty?
    raise "migration inattendue : #{nom}" unless (appliquees - migrations.fetch(nom)).empty?
    version = appliquees.max_by(&:to_i) || "0"
    raise "schema divergent : #{nom}" unless version == attendu.fetch(nom)

    [nom, version]
  end
  puts "[schema] bases #{JSON.generate(constate)}"
rescue StandardError => e
  warn "[schema] REFUS divergent #{e.message}"
  exit 3
end
