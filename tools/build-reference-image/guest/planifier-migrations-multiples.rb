# frozen_string_literal: true

# Prototype pur : aucun fichier ni base n'est modifié. Les inventaires sont obtenus séparément.
require "json"
require "digest"

def inventaire(chemin)
  raise "inventaire trop volumineux" if File.size(chemin) > 16 * 1024 * 1024
  document = JSON.parse(File.read(chemin))
  schemas = document.fetch("schemas")
  migrations = document.fetch("migrations")
  nom_valide = /\A[a-z][a-z0-9_]{0,39}\z/
  version_valide = /\A[1-9][0-9]{0,13}\z/
  unless schemas.is_a?(Hash) && migrations.is_a?(Hash) && (1..64).cover?(schemas.size) &&
         schemas.key?("primary") && schemas.keys.sort == migrations.keys.sort
    raise "inventaire invalide"
  end
  schemas.each do |nom, schema|
    versions = migrations.fetch(nom)
    unless nom_valide.match?(nom) && schema.is_a?(String) && versions.is_a?(Array) && versions.size <= 10_000 &&
           versions.uniq == versions && versions.all? { |v| v.is_a?(String) && version_valide.match?(v) } &&
           (versions.max_by(&:to_i) || "0") == schema
      raise "inventaire invalide : #{nom}"
    end
  end
  migrations.transform_values { |versions| versions.sort }.sort.to_h
end

# L'ancre doit provenir du Worker de confiance, jamais du disque de l'application.
def verifier_ancre(chemin, ancien, observe, cible)
  ancre = JSON.parse(File.read(chemin))
  raise "ancre invalide" unless ancre.is_a?(Hash) && (ancre.keys - %w[schemas intention empreinteInventaire empreinteCible]).empty?
  schemas = ->(inventaire) { inventaire.transform_values { |versions| versions.max_by(&:to_i) || "0" } }
  attendu = ancre.fetch("schemas")
  intention = ancre["intention"]
  raise "ancre invalide" unless attendu.is_a?(Hash) && (intention.nil? || intention.is_a?(Hash))
  cible_schemas = schemas.call(cible)
  empreinte = ->(inventaire) { Digest::SHA256.hexdigest(JSON.generate(inventaire)) }
  empreinte_attendue = ancre.fetch("empreinteInventaire")
  empreinte_cible = ancre.fetch("empreinteCible")
  raise "ancre invalide" unless [empreinte_attendue, empreinte_cible].all? { |v| v.is_a?(String) && /\A[0-9a-f]{64}\z/.match?(v) }
  raise "paquet différent du manifeste" unless empreinte.call(cible) == empreinte_cible
  raise "ancre invalide" unless attendu.keys.sort == cible_schemas.keys.sort &&
                                  attendu.all? { |nom, v| v.is_a?(String) && /\A(?:0|[1-9][0-9]{0,13})\z/.match?(v) && v.to_i <= cible_schemas.fetch(nom).to_i }
  if ancien != cible || attendu != schemas.call(ancien) || !intention.nil?
    raise "intention du manifeste différente" unless intention == cible_schemas
  end
  return if attendu == schemas.call(ancien) && empreinte.call(ancien) == empreinte_attendue
  # Une coupure après le marqueur final mais avant l'actualisation du manifeste est reprenable.
  return if ancien == cible && observe == cible && intention == cible_schemas && empreinte.call(ancien) == empreinte_cible

  raise "inventaire différent du manifeste"
end

begin
  raise "arguments invalides" unless (4..5).cover?(ARGV.length)
  ancien, observe, cible = ARGV.first(3).map { |chemin| inventaire(chemin) }
  intention = ARGV[3] == "-" ? nil : inventaire(ARGV[3])
  verifier_ancre(ARGV[4], ancien, observe, cible) if ARGV[4]
  raise "bases ajoutées ou retirées" unless ancien.keys == cible.keys && observe.keys == cible.keys
  raise "intention différente de la cible" if intention && intention != cible
  ancien.each_key do |nom|
    raise "migration supprimée : #{nom}" unless (ancien[nom] - cible[nom]).empty?
    raise "migration antérieure manquante : #{nom}" unless (ancien[nom] - observe[nom]).empty?
    raise "migration inattendue : #{nom}" unless (observe[nom] - cible[nom]).empty?
  end
  raise "modification sans intention" if intention.nil? && observe != ancien
  issue = if intention
    observe == cible ? "achevee" : "reprendre"
  elsif ancien == cible
    "identique"
  else
    "demarrer"
  end
  puts JSON.generate({ issue: issue })
rescue StandardError => e
  warn "[migration] REFUS #{e.message}"
  exit 3
end
