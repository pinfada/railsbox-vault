# frozen_string_literal: true

# La SONDE du banc de l'environnement d'hébergement (#360, ADR 0057). Hors du produit.
#
# `environnement-vault.rb` charge ce fichier sous `VAULT_SONDE=1`. Le banc v86 et le
# premier démarrage de l'épreuve PostgreSQL E2 posent ce paramètre sur la ligne de commande du noyau.
# E2 ajoute `VAULT_SONDE_COURRIER=1` pour éprouver le courrier après un réglage tardif de SMTP.
#
# `GET /vault/environnement` CONSTATE ce que l'application a reçu : adaptateurs, bases, un
# aller-retour de cache, un job exécuté, un courrier retenu. Le fichier se charge sans Rails ; tout
# ce qui demande Rails attend `armer`, appelé par l'initialiseur du Railtie.
module VaultEnvironnement
  class Sonde
    CHEMIN = "/vault/environnement"
    CHEMIN_COURRIER = "#{CHEMIN}/courrier"
    CHEMIN_CONTROLE = "#{CHEMIN}/controle-courriels"
    TEMOIN_JOB = "temoin-courriel-en-attente"
    ADRESSE = "sonde@coffre.invalid"
    DELAI_DU_JOB_S = 20

    def self.enregistrer_initialiseur(railtie)
      return unless ENV["VAULT_SONDE_COURRIER"] == "1"

      railtie.initializer "vault.sonde.smtp", after: :load_config_initializers do
        ActionMailer::Base.smtp_settings = { address: "127.0.0.1", port: 1 }
        ActionMailer::Base.delivery_method = :smtp
      end
    end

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

    # Le témoin de reprise dépend d'Active Job seulement : l'application de référence
    # n'a pas Action Mailer. Un seul fil assure que le second job est encore en file.
    def self.definir_le_job_en_attente
      const_set(:JobEnAttente, Class.new(ActiveJob::Base) do
        self.queue_adapter = ActiveJob::QueueAdapters::AsyncAdapter.new(min_threads: 1, max_threads: 1)
        self.log_arguments = false

        def perform(action)
          if action == "barriere"
            Sonde.attendre_la_reprise
          else
            Sonde.ecrire_temoin(3, TEMOIN_JOB)
          end
        end
      end)
    end

    def self.attendre_la_reprise
      @barriere_atteinte = true
      @porte.pop
    end

    def self.ecrire_temoin(numero, texte, taille: nil)
      contenu = JSON.generate(texte: texte)
      contenu = contenu.ljust(taille) if taille
      nom = format("%020d-%032x.json", numero, numero)
      dossier = VaultEnvironnement::COURRIER
      DepotCourriels.avec_verrou(dossier) do
        DepotCourriels.publier(dossier, nom, contenu)
      end
    end

    def self.constat_controle(chemin)
      case chemin
      when "#{CHEMIN_CONTROLE}/preparer"
        ecrire_temoin(1, "temoin-courriel-64-kio", taille: 65_536)
        { pret: true }
      when "#{CHEMIN_CONTROLE}/ajouter"
        ecrire_temoin(2, "temoin-autre-courriel")
        definir_le_job_en_attente
        @porte = Queue.new
        JobEnAttente.perform_later("barriere")
        JobEnAttente.perform_later("deposer")
        { en_attente: !!attendre { @barriere_atteinte } && !courrier_retenu?(TEMOIN_JOB) }
      when "#{CHEMIN_CONTROLE}/reprendre"
        @porte << true
        { repris: !!attendre { courrier_retenu?(TEMOIN_JOB) } }
      end
    end

    def self.definir_le_courrier
      const_set(:Courrier, Class.new(ActionMailer::Base) do
        def sonde(jeton)
          mail(from: ADRESSE, to: ADRESSE, subject: "sonde #{jeton}", body: jeton)
        end
      end)
    end

    def initialize(application)
      @application = application
    end

    def call(env)
      constat = case env["PATH_INFO"]
                when CHEMIN
                  Sonde.constat
                when CHEMIN_COURRIER
                  return @application.call(env) unless ENV["VAULT_SONDE_COURRIER"] == "1"

                  Sonde.constat_courrier
                when %r{\A#{CHEMIN_CONTROLE}/(preparer|ajouter|reprendre)\z}
                  return @application.call(env) unless ENV["VAULT_SONDE_CONTROLE_COURRIELS"] == "1"

                  Sonde.constat_controle(env["PATH_INFO"])
                else
                  return @application.call(env)
                end

      [200, { "content-type" => "application/json" }, [JSON.generate(constat)]]
    end

    def self.constat_courrier
      direct = SecureRandom.hex(8)
      differe = SecureRandom.hex(8)
      methode = ActionMailer::Base.delivery_method
      Courrier.sonde(direct).deliver_now
      retenu_direct = courrier_retenu?(direct)
      Courrier.sonde(differe).deliver_later
      retenu_differe = !!attendre { courrier_retenu?(differe) }
      memoire = File.readlines("/proc/mounts").any? { |ligne| ligne.split[1, 2] == %w[/run tmpfs] }
      ancien = "/app/var/courrier"
      local = memoire && !File.exist?(ancien) && !File.symlink?(ancien)
      { methode_initialisee: methode.to_s, direct: retenu_direct && local, differe: retenu_differe && local }
    end

    def self.courrier_retenu?(jeton)
      fichiers_du_courrier.any? do |fichier|
        JSON.parse(File.read(fichier)).fetch("texte").strip == jeton
      rescue Errno::ENOENT
        # Un dépôt concurrent a pu retirer le plus ancien message.
        false
      end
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
        retenus: fichiers_du_courrier.size }
    end

    def self.fichiers_du_courrier
      Dir.glob(File.join(VaultEnvironnement::COURRIER, "*.json"))
    end
  end
end
