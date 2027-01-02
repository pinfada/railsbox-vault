# Dans un coffre RailsBox Vault, la requête arrive en HTTP depuis la machine elle-même : il n'y a pas
# de réseau entre le navigateur et Rails. Sans ceci, `force_ssl` redirige sans fin et le cookie de
# session `secure` n'est jamais posé. C'est ce que fait `config.assume_ssl` à partir de Rails 7.1.
# N'a aucun effet hors d'un coffre (VAULT_STORAGE_ROOT n'y existe pas).
if ENV["VAULT_STORAGE_ROOT"].present?
  class CoffreHttps
    def initialize(app)
      @app = app
    end

    def call(env)
      env["HTTPS"] = "on"
      env["HTTP_X_FORWARDED_PORT"] = "443"
      env["HTTP_X_FORWARDED_PROTO"] = "https"
      env["rack.url_scheme"] = "https"
      @app.call(env)
    end
  end

  Rails.application.config.middleware.insert_before 0, CoffreHttps
end
