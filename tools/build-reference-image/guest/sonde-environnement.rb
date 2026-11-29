# frozen_string_literal: true

# La SONDE du banc de l'environnement d'hébergement (#360, ADR 0057). Hors du produit.
#
# `environnement-vault.rb` ne charge ce fichier que si `VAULT_SONDE=1` : seul le banc
# `tools/vm/banc-environnement-hebergeur.mjs` le pose, sur la ligne de commande du noyau. La ligne de
# commande publiée ne le porte pas (`tests/unit/environnement-hebergeur.test.mjs`).
#
# `GET /vault/environnement` CONSTATE ce que l'application a reçu : adaptateurs, bases, un
# aller-retour de cache, un job exécuté, un courrier retenu. Le fichier se charge sans Rails ; tout
# ce qui demande Rails attend `armer`, appelé par l'initialiseur du Railtie.
module VaultEnvironnement
  class Sonde
    CHEMIN = "/vault/environnement"
    DELAI_DU_JOB_S = 20

    def self.armer(application)
      application.config.middleware.unshift(self)
      ActiveSupport.on_load(:active_job) { VaultEnvironnement::Sonde.definir_le_job }
      ActiveSupport.on_load(:action_mailer) { VaultEnvironnement::Sonde.definir_le_courrier }
    end

    def self.definir_le_job
      const_set(:Job, Class.new(ActiveJob::Base) do
        def perform(jeton)
          Rails.cache.write("vault:job:#{jeton}", "pid #{Process.pid}, #{Thread.current.name || 'fil'}")
        end
      end)
    end

    def self.definir_le_courrier
      const_set(:Courrier, Class.new(ActionMailer::Base) do
        def sonde(jeton)
          mail(from: "sonde@coffre.invalid", to: "sonde@coffre.invalid", subject: "sonde #{jeton}", body: jeton)
        end
      end)
    end

    def initialize(application)
      @application = application
    end

    def call(env)
      return @application.call(env) unless env["PATH_INFO"] == CHEMIN

      [200, { "content-type" => "application/json" }, [JSON.generate(Sonde.constat)]]
    end

    def self.constat
      jeton = SecureRandom.hex(8)
      avant = Rails.cache.read("vault:sonde")
      Rails.cache.write("vault:sonde", jeton)
      self::Job.perform_later(jeton)
      self::Courrier.sonde(jeton).deliver_now if const_defined?(:Courrier)
      {
        bases: ActiveRecord::Base.configurations.configs_for(env_name: Rails.env).map(&:name),
        bases_repliees: VaultEnvironnement.repliees,
        tables_solid: ActiveRecord::Base.with_connection { |connexion| connexion.tables.grep(/\Asolid_/) },
        bases_du_serveur: bases_du_serveur,
        cache: { magasin: Rails.cache.class.name, avant: avant, aller_retour: Rails.cache.read("vault:sonde") == jeton },
        jobs: { adaptateur: ActiveJob::Base.queue_adapter_name,
                execute_par: attendre { Rails.cache.read("vault:job:#{jeton}") } },
        courrier: courrier,
        cable: defined?(ActionCable) ? ActionCable.server.config.cable.to_h : nil,
        stockage: defined?(ActiveStorage::Blob) ? ActiveStorage::Blob.service.class.name : nil
      }
    end

    def self.attendre
      limite = Process.clock_gettime(Process::CLOCK_MONOTONIC) + DELAI_DU_JOB_S
      while Process.clock_gettime(Process::CLOCK_MONOTONIC) < limite
        valeur = yield
        return valeur if valeur

        sleep 0.2
      end
      nil
    end

    def self.bases_du_serveur
      ActiveRecord::Base.with_connection do |connexion|
        next nil unless connexion.adapter_name == "PostgreSQL"

        connexion.select_values("SELECT datname FROM pg_database WHERE NOT datistemplate ORDER BY 1")
      end
    end

    def self.courrier
      return nil unless defined?(ActionMailer)

      { methode: ActionMailer::Base.delivery_method.to_s,
        retenus: Dir.glob(File.join(VaultEnvironnement::COURRIER, "*")).size }
    end
  end
end
