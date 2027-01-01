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
const GEMMES_RAILS = `gem "mail", "2.9.1"; gem "railties", "${RAILS}"; gem "actionmailer", "${RAILS}"`;
const GEMMES_SOLID = 'gem "solid_queue", "1.7.2"; gem "sqlite3", "2.10.2"';

function epreuveRuby(gemmes, motif) {
  const disponible = spawnSync("ruby", ["-e", gemmes]).status === 0;
  return { skip: !disponible && process.env.VAULT_EXIGER_RAILS !== "1" && motif };
}

const RAILS_REEL = epreuveRuby(GEMMES_RAILS, `Rails ${RAILS} absent`);
const SOLID_REEL = epreuveRuby(
  `${GEMMES_RAILS}; ${GEMMES_SOLID}`,
  "Rails, Solid Queue ou SQLite absent",
);

function jouerRails({
  production = "",
  initialiseur = "",
  classe = "",
  headers = "",
  railties = 'require "action_mailer/railtie"',
  code,
}) {
  const dossier = mkdtempSync(join(tmpdir(), "vault-rails-"));
  try {
    mkdirSync(join(dossier, "run", "vault-courriels"), { recursive: true });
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
          ${GEMMES_RAILS}
          ${railties}
          require "timeout"
          require "json"

          VaultEnvironnement.send(:remove_const, :COURRIER)
          VaultEnvironnement.const_set(:COURRIER, File.expand_path("run/vault-courriels"))

          class ApplicationTemoin < Rails::Application
            config.root = Dir.pwd
            config.load_defaults 8.1
            config.eager_load = true
            config.secret_key_base = "secret-de-l-epreuve"
            if config.respond_to?(:action_mailer)
              config.action_mailer.smtp_settings = { address: "127.0.0.1", port: 1 }
            end
          end
          ApplicationTemoin.initialize!

          if defined?(ActionMailer)
            class CourrierTemoin < ActionMailer::Base
              ${classe}
              def sonde(jeton)
                mail(from: "coffre@example.invalid", to: "lecteur@example.invalid",
                     subject: jeton, body: jeton${headers})
              end
            end
          end

          def courriel_retenu?(jeton)
            Dir.glob(File.join(VaultEnvironnement::COURRIER, "*.json")).any? do |chemin|
              courriel = JSON.parse(File.read(chemin))
              courriel.fetch("destinataires").include?("lecteur@example.invalid") &&
                courriel.fetch("texte").strip == jeton
            end
          end

          def verifier_envois(erreur_attendue: nil, modes: %i[deliver_now deliver_later])
            erreurs = []
            travaux = Queue.new
            abonnement = ActiveSupport::Notifications.subscribe("perform.active_job") do |*args|
              travaux << args.last[:exception_object]
            end

            modes.each do |mode|
              jeton = "temoin-#{mode}"
              begin
                CourrierTemoin.sonde(jeton).public_send(mode)
                if mode.to_s.start_with?("deliver_later")
                  erreur = Timeout.timeout(5) { travaux.pop }
                  raise erreur if erreur
                end
                raise "l'écriture a échoué sans erreur visible" if erreur_attendue
                unless courriel_retenu?(jeton)
                  raise "courriel #{jeton} absent du coffre"
                end
              rescue StandardError => erreur
                next if erreur_attendue && erreur.is_a?(erreur_attendue)
                erreurs << "#{mode} : #{erreur.class} : #{erreur.message.lines.first.chomp}"
              end
            end
            abort erreurs.join("\\n") unless erreurs.empty?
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

test("Rails signale un échec d'écriture du courrier configuré en production", RAILS_REEL, () => {
  jouerRails({
    production: `
      config.action_mailer.delivery_method = :smtp
      config.action_mailer.raise_delivery_errors = false
    `,
    code: `
      Dir.rmdir(VaultEnvironnement::COURRIER)
      File.write(VaultEnvironnement::COURRIER, "le dossier est occupé par un fichier")
      verifier_envois(erreur_attendue: SystemCallError)
    `,
  });
});

for (const [lieu, initialiseur] of [
  ["la configuration Rails", "Rails.application.config.action_mailer.delivery_method = :smtp"],
  ["ActionMailer::Base", "ActionMailer::Base.delivery_method = :smtp"],
]) {
  test(`Rails retient SMTP réglé dans un initialiseur sur ${lieu}`, RAILS_REEL, () => {
    jouerRails({ initialiseur, code: "verifier_envois" });
  });
}

for (const [lieu, reglages] of [
  ["la classe du mailer", { classe: "self.delivery_method = :smtp" }],
  ["le message", { headers: ", delivery_method: :smtp" }],
]) {
  test(`Rails retient SMTP réglé sur ${lieu}, tout de suite et par job`, RAILS_REEL, () => {
    jouerRails({ ...reglages, code: "verifier_envois" });
  });
}

test(
  "Rails exécute localement un job malgré Solid Queue réglé dans un initialiseur",
  SOLID_REEL,
  () => {
    jouerRails({
      railties: `
      ${GEMMES_SOLID}
      require "active_record/railtie"
      require "solid_queue"
      require "action_mailer/railtie"
      ENV["DATABASE_URL"] = "sqlite3::memory:"
    `,
      initialiseur: "ActiveJob::Base.queue_adapter = :solid_queue",
      code: `
      class TravailTemoin < ActiveJob::Base
        RESULTAT = Queue.new
        def perform(valeur)
          RESULTAT << valeur
        end
      end
      TravailTemoin.perform_later("travail exécuté")
      abort "le job n'a pas été exécuté" unless Timeout.timeout(5) { TravailTemoin::RESULTAT.pop } == "travail exécuté"
      verifier_envois
    `,
    });
  },
);

test("Rails retient l'envoi même si un intercepteur change le transport", RAILS_REEL, () => {
  jouerRails({
    code: `
      ActionMailer::Base.register_interceptor(Class.new do
        def self.delivering_email(message)
          message.delivery_method(:smtp, address: "127.0.0.1", port: 1)
        end
      end)
      verifier_envois(modes: %i[deliver_now! deliver_later!])
    `,
  });
});

test("Rails garde :test et fixe le chemin d'une livraison :file sur le message", RAILS_REEL, () => {
  jouerRails({
    production: "config.action_mailer.delivery_method = :test",
    code: `
      CourrierTemoin.sonde("essai local").deliver_now
      abort "le courrier de test n'a pas été livré" unless ActionMailer::Base.deliveries.size == 1
      abort "le courrier de test manque dans la boîte" unless courriel_retenu?("essai local")
      abort "l'ancien dossier de courrier a été créé" if File.exist?("courrier")

      class CourrierTemoin
        def sonde(jeton)
          mail(from: "coffre@example.invalid", to: "lecteur@example.invalid", subject: jeton,
               body: jeton, delivery_method: :file, delivery_method_options: { location: "ailleurs" })
        end
      end
      verifier_envois
      abort "le courrier a été écrit ailleurs" if Dir.exist?("ailleurs")
    `,
  });
});

test("Rails conserve les adaptateurs de jobs :inline et :test", RAILS_REEL, () => {
  jouerRails({
    initialiseur: "ActiveJob::Base.queue_adapter = :inline",
    code: `
      class TravailTemoin < ActiveJob::Base
        def perform
          File.write("fil", Thread.current.object_id)
        end
      end
      TravailTemoin.perform_later
      abort "le job inline a changé de fil" unless File.read("fil") == Thread.current.object_id.to_s
      verifier_envois
      adaptateur = ActiveJob::QueueAdapters::TestAdapter.new
      TravailTemoin.queue_adapter = adaptateur
      File.delete("fil")
      TravailTemoin.perform_later
      abort "le job de test a quitté sa file" if File.exist?("fil") || adaptateur.enqueued_jobs.size != 1
    `,
  });
});

test("ActionMailer::Base.mail masque le code dès le premier envoi différé", RAILS_REEL, () => {
  jouerRails({
    code: `
      require "stringio"
      journal = StringIO.new
      ActiveJob::Base.logger = ActiveSupport::Logger.new(journal)
      ActionMailer::MailDeliveryJob.queue_adapter = :inline
      code = "temoin-envoi-direct-584916"
      ActionMailer::Base.mail(from: "coffre@example.invalid", to: "lecteur@example.invalid",
                              subject: "Connexion", body: code).deliver_later
      abort "le courriel est absent" unless courriel_retenu?(code)
      abort "le job de livraison n’est pas journalisé" unless journal.string.include?("Performing ActionMailer::MailDeliveryJob")
      abort "le code est dans le journal" if journal.string.include?(code)
    `,
  });
});

test("un abonné à deliver.action_mailer reçoit les clés usuelles sans contenu", RAILS_REEL, () => {
  jouerRails({
    code: `
      evenements = []
      ActiveSupport::Notifications.subscribe("deliver.action_mailer") do |*arguments|
        charge = arguments.last
        charge[:to].first.downcase
        charge[:date].utc
        evenements << charge
      end
      CourrierTemoin.sonde("essai abonné").deliver_now
      abort "le courriel est absent" unless courriel_retenu?("essai abonné")
      attendu = { mail: "", mailer: "", message_id: "", subject: "", to: ["courrier@coffre.invalid"], from: [],
                  cc: [], bcc: [], date: Time.utc(1970), perform_deliveries: true }
      abort "notification inattendue" unless evenements == [attendu]
    `,
  });
});

for (const [composant, railties] of [
  ["Action Mailer", 'require "active_job/railtie"'],
  ["Action Mailer et Active Job", 'require "rails"'],
]) {
  test(`Rails démarre sans ${composant}`, RAILS_REEL, () => {
    jouerRails({
      railties,
      code: `abort "composant absent chargé quand même" if defined?(ActionMailer)${composant.endsWith("Active Job") ? " || defined?(ActiveJob)" : ""}`,
    });
  });
}
