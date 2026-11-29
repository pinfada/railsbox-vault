# frozen_string_literal: true

# Prototype de fabrication : relève les migrations du cluster initialisé, sans modifier les bases.
require "json"
require "open3"

begin
  noms = ARGV
  unless (1..64).cover?(noms.length) && noms.uniq == noms && noms.include?("primary") &&
         noms.all? { |nom| /\A[a-z][a-z0-9_]{0,39}\z/.match?(nom) }
    raise "noms de bases invalides"
  end

  migrations = noms.sort.to_h do |nom|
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
    versions = sortie.lines.map(&:strip).reject(&:empty?)
    unless statut.success? && versions.uniq == versions && versions.all? { |version| /\A[1-9][0-9]{0,13}\z/.match?(version) }
      raise "base ou migrations illisibles : #{nom}"
    end
    [nom, versions]
  end
  schemas = migrations.transform_values { |versions| versions.max_by(&:to_i) || "0" }
  puts JSON.generate({ schemas: schemas, migrations: migrations })
rescue StandardError => e
  warn "[fabrication] REFUS #{e.message}"
  exit 3
end
