# frozen_string_literal: true

# Prépare les paramètres du guest uniquement après vérification de l'inventaire complet.
# Appelé uniquement dans le parcours expérimental : il ne lance aucune migration.
require "json"
require "open3"
require "digest"

begin
  repertoire = ARGV.fetch(1)
  environnement = File.join(repertoire, "vault-bases-experimentales.env")
  File.delete(environnement) if File.exist?(environnement)
  inventaire = JSON.parse(File.read(ARGV.fetch(0)))
  schemas = inventaire.fetch("schemas")
  migrations = inventaire.fetch("migrations")
  noms = schemas.keys.reject { |nom| nom == "primary" }.sort
  unless noms.all? { |nom| /\A[a-z][a-z0-9_]{0,39}\z/.match?(nom) }
    raise "noms invalides"
  end
  File.umask(0o077)
  schemas_path = File.join(repertoire, "vault-schemas-experimentaux.json")
  migrations_path = File.join(repertoire, "vault-migrations-experimentales.json")
  File.write(schemas_path, JSON.generate(schemas))
  File.write(migrations_path, JSON.generate(migrations))
  sortie, erreur, statut = Open3.capture3("ruby", ARGV.fetch(2), schemas_path, migrations_path)
  raise "verification impossible : #{erreur.strip}" unless statut.success? && sortie.start_with?("[schema] bases ")

  # Le fichier d'environnement est produit APRÈS le contrôle et ne contient que des noms validés.
  File.write(environnement, "export VAULT_BASES_SECONDAIRES=#{noms.join(',')}\n")
  print sortie
  puts "[schema] inventaire #{Digest::SHA256.hexdigest(JSON.generate(migrations.sort.to_h.transform_values(&:sort)))}"
rescue StandardError => e
  warn "[schema] REFUS divergent #{e.message}"
  exit 3
end
