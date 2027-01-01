import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const COUCHE = fileURLToPath(
  new URL("../../tools/build-reference-image/guest/environnement-vault.rb", import.meta.url),
);
const RAILS = "8.1.4.1";
const DISPONIBLE =
  spawnSync("ruby", ["-e", `gem "railties", "${RAILS}"; gem "actionmailer", "${RAILS}"`]).status ===
  0;
const RAILS_REEL = {
  skip: !DISPONIBLE && process.env.VAULT_EXIGER_RAILS !== "1" && `Rails ${RAILS} absent`,
};

function jouerRails({ production = "", initialiseur = "", code }) {
  const dossier = mkdtempSync(join(tmpdir(), "vault-rails-"));
  try {
    mkdirSync(join(dossier, "config", "environments"), { recursive: true });
    mkdirSync(join(dossier, "config", "initializers"));
    writeFileSync(
      join(dossier, "config", "environments", "production.rb"),
      `Rails.application.configure do\n${production}\nend\n`,
    );
    writeFileSync(join(dossier, "config", "initializers", "temoin.rb"), initialiseur);
    const resultat = spawnSync(
      "ruby",
      [
        "-e",
        `
          gem "railties", "${RAILS}"
          gem "actionmailer", "${RAILS}"
          require "action_mailer/railtie"
          require "timeout"

          VaultEnvironnement.send(:remove_const, :COURRIER)
          VaultEnvironnement.const_set(:COURRIER, File.expand_path("courrier"))

          class ApplicationTemoin < Rails::Application
            config.root = Dir.pwd
            config.load_defaults 8.1
            config.eager_load = true
            config.secret_key_base = "secret-de-l-epreuve"
            config.action_mailer.smtp_settings = { address: "127.0.0.1", port: 1 }
          end
          ApplicationTemoin.initialize!

          class CourrierTemoin < ActionMailer::Base
            def sonde(jeton)
              mail(from: "coffre@example.invalid", to: "lecteur@example.invalid",
                   subject: jeton, body: jeton)
            end
          end

          def verifier_envois
            erreurs = []
            travaux = Queue.new
            abonnement = ActiveSupport::Notifications.subscribe("perform.active_job") do |*args|
              travaux << args.last[:exception_object]
            end

            %i[deliver_now deliver_later].each do |mode|
              jeton = "temoin-#{mode}"
              begin
                CourrierTemoin.sonde(jeton).public_send(mode)
                if mode == :deliver_later
                  erreur = Timeout.timeout(5) { travaux.pop }
                  raise erreur if erreur
                end
                chemin = File.join(VaultEnvironnement::COURRIER, "lecteur@example.invalid")
                unless File.exist?(chemin) && File.read(chemin).include?(jeton)
                  raise "courriel #{jeton} absent du coffre"
                end
              rescue StandardError => erreur
                erreurs << "#{mode} : #{erreur.class} : #{erreur.message.lines.first}"
              end
            end
            abort erreurs.join unless erreurs.empty?
          ensure
            ActiveSupport::Notifications.unsubscribe(abonnement)
          end

          ${code}
        `,
      ],
      {
        cwd: dossier,
        env: { ...process.env, RAILS_ENV: "production", RUBYOPT: `-r${COUCHE}` },
        encoding: "utf8",
        timeout: 20_000,
      },
    );
    assert.ifError(resultat.error);
    assert.equal(resultat.status, 0, resultat.stderr);
  } finally {
    rmSync(dossier, { recursive: true, force: true });
  }
}

test("Rails retient SMTP réglé dans production.rb, tout de suite et par job", RAILS_REEL, () => {
  jouerRails({
    production: "config.action_mailer.delivery_method = :smtp",
    code: "verifier_envois",
  });
});
