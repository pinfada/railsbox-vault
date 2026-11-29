# frozen_string_literal: true

# Le REENSEMENCEMENT de Rails dans Puma, après la restauration d'un instantané distribué (#349,
# ADR 0058). Chargé dans tout processus Ruby par `RUBYOPT` (`env.sh`), comme `durabilite-rails.rb`.
#
# Il ne fait rien tant que personne ne l'appelle : il pose un piège sur SIGWINCH. Pas SIGPWR, que le
# banc C-K P3 employait : Puma 8 le prend pour son relevé des fils (`thread_status`), et le piège posé
# par `RUBYOPT` était REMPLACÉ sans un mot — mesuré sur la référence, Puma 8.1.2. SIGWINCH est ignoré
# par défaut : reçu par un processus sans piège, il ne fait rien. Un piège remplacé rendrait le crochet
# muet, et la coquille démarrerait à froid.
#
# Le canal de contrôle du pont (`controle_du_coffre.py`) écrit une commande dans
# /run/vault-ruby-commande (mode 0600), envoie le signal, et lit la réponse dans
# /run/vault-ruby-reponse-<nonce>, close par la ligne FIN. Le travail se fait dans un FIL créé par le
# piège : un gestionnaire de signal ne peut prendre aucun verrou.
#
# Deux opérations :
#
#  - `recle <secret>` : Rails reprend le `secret_key_base` neuf, et tout ce qui en DÉRIVE est oublié
#    (générateurs de clés, vérificateurs, configuration d'environnement mémoïsée, vérificateurs
#    d'ActiveStorage et de GlobalID). Les générateurs en espace utilisateur sont réensemencés, et les
#    connexions PostgreSQL rouvertes : leur processus serveur porte lui aussi un état cloné ;
#  - `sonde` : un relevé d'aléa et des CONDENSATS tronqués des clés, pour les épreuves d'unicité.
#
# ## Les fils de Puma créés AVANT l'instantané (ADR 0058, constat c)
#
# Chaque fil tient son propre générateur OpenSSL (DRBG « public » et « privé », locaux au fil),
# cloné avec la mémoire. `OpenSSL::Random.seed` réensemence le DRBG PRIMAIRE (`RAND_add` →
# `EVP_RAND_reseed`), et OpenSSL ≥ 1.1.1 PROPAGE ce réensemencement : un DRBG enfant compare, à
# chaque tirage, le compteur de réensemencement de son parent au sien, et se réensemence s'il a
# changé. Tous les fils, y compris ceux qui dorment dans la réserve de Puma, tirent donc d'un état
# neuf dès leur tirage suivant. Une bibliothèque plus ancienne n'a pas cette propagation : le crochet
# REFUSE, et la coquille démarre à froid. L'épreuve est l'IV du cookie de session, tiré dans un fil
# de Puma (`tools/instantane-distribue/eprouver-sous-node.mjs`).
module VaultReensemencement
  COMMANDE = "/run/vault-ruby-commande"
  REPONSE = "/run/vault-ruby-reponse-"
  # OpenSSL 1.1.1 : la propagation du réensemencement aux DRBG enfants.
  OPENSSL_PROPAGE = 0x10101000

  def self.condensat(valeur)
    require "digest"
    Digest::SHA256.hexdigest(valeur.to_s)[0, 16]
  end

  def self.sonde
    require "securerandom"
    require "openssl"
    app = Rails.application
    {
      "securerandom" => SecureRandom.hex(16),
      "rand" => Random.rand(2**62).to_s(16),
      "openssl" => OpenSSL::Random.random_bytes(16).unpack1("H*"),
      "skb" => condensat(app.secret_key_base),
      "cle_cookie" => condensat(app.key_generator.generate_key("authenticated encrypted cookie")),
      "rubyEpoch" => Time.now.to_f.to_s
    }
  end

  def self.oublier_les_derives(app)
    app.instance_variable_set(:@app_env_config, nil)
    app.instance_variable_set(:@message_verifiers, nil)
    app.instance_variable_set(:@key_generators, {})
    app.instance_variable_set(:@secret_key_base, nil)
    ActiveStorage.verifier = app.message_verifier("ActiveStorage") if defined?(ActiveStorage)
    SignedGlobalID.verifier = app.message_verifier(:signed_global_ids) if defined?(SignedGlobalID)
  end

  def self.reensemencer_les_generateurs
    require "openssl"
    if OpenSSL::OPENSSL_LIBRARY_VERSION.nil? || OpenSSL::OPENSSL_VERSION_NUMBER < OPENSSL_PROPAGE
      raise "OpenSSL #{OpenSSL::OPENSSL_LIBRARY_VERSION} ne propage pas le reensemencement aux fils"
    end
    Random.srand(Random.new_seed)
    OpenSSL::Random.seed(Random.urandom(64))
  end

  def self.recle(secret)
    raise "secret mal forme" unless secret.match?(/\A[0-9a-f]{128}\z/)

    app = Rails.application
    ENV["SECRET_KEY_BASE"] = secret
    app.config.secret_key_base = secret
    oublier_les_derives(app)
    reensemencer_les_generateurs
    if defined?(ActiveRecord::Base)
      ActiveRecord::Base.connection_handler.connection_pool_list(:all).each(&:disconnect!)
    end
    sonde
  end

  def self.executer
    op, nonce, secret = File.read(COMMANDE).split("\n", -1)
    File.unlink(COMMANDE)
    valeurs = case op
              when "sonde" then sonde
              when "recle" then recle(secret.to_s)
              else { "erreur" => "op inconnue" }
              end
  rescue StandardError => e
    valeurs = { "erreur" => "#{e.class}: #{e.message[0, 200]}" }
  ensure
    if nonce&.match?(/\A[0-9a-f]{16}\z/)
      texte = valeurs.map { |k, v| "#{k}=#{v.to_s.tr("\n", " ")}" }.join("\n")
      File.write("#{REPONSE}#{nonce}.tmp", "#{texte}\nFIN\n", perm: 0o600)
      File.rename("#{REPONSE}#{nonce}.tmp", "#{REPONSE}#{nonce}")
    end
  end

  # Le piège est posé dans tout processus Ruby, et il est sans effet hors de Puma : le pont ne
  # signale que le processus dont la ligne de commande commence par « puma ».
  Signal.trap("WINCH") do
    Thread.new { executer if defined?(Rails) && Rails.respond_to?(:application) && Rails.application }
  end
end
