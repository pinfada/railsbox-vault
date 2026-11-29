# frozen_string_literal: true

# Prototype inactif dans l'image, jusqu'au raccordement sûr des migrations multi-bases.
module VaultConnexionsPostgresql
  noms = ENV.fetch("VAULT_BASES_SECONDAIRES", "").split(",", -1)
  noms = [] if noms == [""]
  unless noms.length <= 63 && noms.uniq == noms && noms.all? { |nom| /\A[a-z][a-z0-9_]{0,39}\z/.match?(nom) && nom != "primary" }
    raise "Noms de bases secondaires invalides"
  end
  NOMS = noms.freeze

  module Isoler
    private

    def build_db_config_from_hash(env_name, name, config)
      if env_name == "production" && VaultConnexionsPostgresql::NOMS.include?(name)
        origine = ENV.fetch("DATABASE_URL")
        raise "URL de connexion secondaire non prise en charge" if config[:url] && config[:url] != origine

        raise "URL PostgreSQL locale attendue" unless origine == "postgresql://vault@localhost/vault?host=/run/postgresql"

        url = "postgresql://vault@localhost/vault_#{name}?host=/run/postgresql"
        config = config.merge(url: url)
      end
      super(env_name, name, config)
    end
  end

  TracePoint.new(:class) do |point|
    next unless point.self.is_a?(Class) && point.self.name == "ActiveRecord::DatabaseConfigurations"

    point.self.prepend(Isoler) unless point.self.ancestors.include?(Isoler)
  end.enable
end
