/**
 * L'ENVIRONNEMENT D'HÉBERGEMENT du coffre (#360, ADR 0057) : `environnement-vault.rb`.
 *
 * Le coffre est l'hébergeur. Il dit à l'application ce qu'il fournit — une base, un cache en
 * mémoire, des jobs dans le processus, un courrier retenu, un cable local, des fichiers sur le
 * disque de données — par les coutures standard de Rails, sans rien savoir de l'application.
 *
 * Les décisions de la couche sont des fonctions PURES : elles sont jouées ici par le `ruby` du poste
 * (ou de l'exécutant CI), sans Rails. Le fichier se charge sans Rails : il n'arme qu'un TracePoint qui
 * attend `Rails::Application`. Que Rails les applique vraiment est prouvé par le banc v86
 * (`tools/vm/banc-environnement-hebergeur.mjs`).
 */

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const RACINE = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const GUEST = join(RACINE, "tools", "build-reference-image", "guest");
const COUCHE = join(GUEST, "environnement-vault.rb");
const DOCKERFILE = readFileSync(
  join(RACINE, "tools", "build-reference-image", "guest.Dockerfile"),
  "utf8",
);

const RUBY = spawnSync("ruby", ["-v"], { encoding: "utf8" }).status === 0;
const SANS_RUBY = RUBY ? false : "ruby absent du poste : la couche n'est pas jouée ici";

/**
 * Joue `code` après avoir chargé la couche, et rend ce qu'il imprime en JSON.
 * @param {string} code
 * @param {Record<string, string>} [environnement]
 */
function ruby(code, environnement = {}) {
  const env = { ...process.env, ...environnement };
  if (!("VAULT_SONDE" in environnement)) delete env.VAULT_SONDE;
  const resultat = spawnSync(
    "ruby",
    ["-rjson", "-r", COUCHE, "-e", `puts JSON.generate(begin; ${code}; end)`],
    {
      encoding: "utf8",
      env,
    },
  );
  assert.equal(resultat.status, 0, resultat.stderr);
  return JSON.parse(resultat.stdout.trim().split("\n").at(-1));
}

const RAILS_8 = `{
  "production" => {
    "primary" => { "adapter" => "postgresql", "database" => "app" },
    "cache" => { "adapter" => "postgresql", "database" => "app", "migrations_paths" => "db/cache_migrate" },
    "queue" => { "adapter" => "postgresql", "database" => "app", "migrations_paths" => ["db/queue_migrate"] },
    "cable" => { "adapter" => "postgresql", "database" => "app" }
  },
  "development" => { "adapter" => "sqlite3", "database" => "dev.sqlite3" }
}`;

// --- La base : la primaire seule, les bases d'infrastructure repliées -----------------------------

test(
  "cache, queue et cable sont élaguées : la production ne garde que sa primaire",
  { skip: SANS_RUBY },
  () => {
    assert.deepEqual(ruby(`VaultEnvironnement.elaguer(${RAILS_8})`), {
      production: { primary: { adapter: "postgresql", database: "app" } },
      development: { adapter: "sqlite3", database: "dev.sqlite3" },
    });
  },
);

test("une configuration à connexion unique est rendue telle quelle", { skip: SANS_RUBY }, () => {
  const unique = `{ "production" => { "adapter" => "sqlite3", "database" => "var/db/vault.sqlite3" } }`;
  assert.deepEqual(ruby(`VaultEnvironnement.elaguer(${unique})`), {
    production: { adapter: "sqlite3", database: "var/db/vault.sqlite3" },
  });
});

test(
  "une base secondaire de DONNÉES n'est pas élaguée : elle échouera bruyamment, jamais repliée",
  { skip: SANS_RUBY },
  () => {
    const avecAnalytics = `{ "production" => {
    "primary" => { "adapter" => "postgresql" },
    "analytics" => { "adapter" => "postgresql", "migrations_paths" => "db/analytics_migrate" },
    "cache" => { "adapter" => "postgresql" }
  } }`;
    assert.deepEqual(ruby(`VaultEnvironnement.elaguer(${avecAnalytics})["production"].keys`), [
      "primary",
      "analytics",
    ]);
  },
);

test(
  "une réplique est élaguée ; un nom d'infrastructure aux migrations métier ne l'est pas",
  { skip: SANS_RUBY },
  () => {
    assert.equal(
      ruby(`VaultEnvironnement.repliable?("primary_replica", { "replica" => true })`),
      true,
    );
    assert.equal(
      ruby(`VaultEnvironnement.repliable?("cache", { "migrations_paths" => "db/metier" })`),
      false,
    );
    assert.equal(ruby(`VaultEnvironnement.repliable?("cache", {})`), true);
    assert.equal(ruby(`VaultEnvironnement.repliable?("analytics", {})`), false);
  },
);

test(
  "la primaire est primary, sinon la première base, comme Rails la choisit",
  { skip: SANS_RUBY },
  () => {
    const primaryEnSecond = `{ "production" => {
    "cache" => { "adapter" => "postgresql" }, "primary" => { "adapter" => "postgresql" } } }`;
    assert.deepEqual(ruby(`VaultEnvironnement.elaguer(${primaryEnSecond})["production"].keys`), [
      "primary",
    ]);
    const sansPrimary = `{ "production" => {
    "principale" => { "adapter" => "postgresql" }, "queue" => { "adapter" => "postgresql" } } }`;
    assert.deepEqual(ruby(`VaultEnvironnement.elaguer(${sansPrimary})["production"].keys`), [
      "principale",
    ]);
  },
);

test("les bases élaguées sont retenues pour le repli de connects_to", { skip: SANS_RUBY }, () => {
  assert.deepEqual(
    ruby(`VaultEnvironnement.elaguer(${RAILS_8}); VaultEnvironnement.repliees.sort`),
    ["cable", "cache", "queue"],
  );
});

test(
  "le database_configuration de l'application est rendu élagué, l'original intact",
  { skip: SANS_RUBY },
  () => {
    const code = `
    application = Class.new do
      def initialize(configurations) = @configurations = configurations
      def database_configuration = @configurations
    end.new(${RAILS_8})
    application.extend(VaultEnvironnement::ConfigurationPrimaire)
    original = application.instance_variable_get(:@configurations)
    [application.database_configuration["production"].keys, original["production"].keys]`;
    assert.deepEqual(ruby(code), [["primary"], ["primary", "cache", "queue", "cable"]]);
  },
);

// --- connects_to : une base repliée retombe sur la primaire ---------------------------------------

/** Un faux modèle abstrait : `connects_to` y enregistre ce qu'il reçoit, comme ActiveRecord. */
const FAUX_MODELE = `
  modele = Class.new do
    def self.recu = @recu
    def self.connects_to(database: {}, shards: {})
      @recu = { "database" => database, "shards" => shards }
      [:pool]
    end
  end
  modele.singleton_class.prepend(VaultEnvironnement::ConnexionsRepliees)
  VaultEnvironnement.elaguer(${RAILS_8})
`;

test(
  "connects_to vers une base repliée retombe sur la primaire (Solid Queue)",
  { skip: SANS_RUBY },
  () => {
    assert.deepEqual(
      ruby(`${FAUX_MODELE}; [modele.connects_to(database: { writing: :queue }), modele.recu]`),
      [[], null],
    );
  },
);

test("connects_to vers une base gardée est transmis intact", { skip: SANS_RUBY }, () => {
  assert.deepEqual(
    ruby(
      `${FAUX_MODELE}; [modele.connects_to(database: { writing: :primary, reading: :primary }), modele.recu]`,
    ),
    [["pool"], { database: { writing: "primary", reading: "primary" }, shards: {} }],
  );
});

test("seuls les rôles repliés sont retirés ; les autres sont transmis", { skip: SANS_RUBY }, () => {
  assert.deepEqual(
    ruby(
      `${FAUX_MODELE}; modele.connects_to(database: { writing: :primary, reading: :cache }); modele.recu`,
    ),
    { database: { writing: "primary" }, shards: {} },
  );
});

test(
  "une base INCONNUE n'est pas repliée en silence : Rails en dira l'absence",
  { skip: SANS_RUBY },
  () => {
    assert.deepEqual(
      ruby(`${FAUX_MODELE}; modele.connects_to(database: { writing: :analytics }); modele.recu`),
      { database: { writing: "analytics" }, shards: {} },
    );
  },
);

test("les shards repliés sont retirés, les autres gardés", { skip: SANS_RUBY }, () => {
  assert.deepEqual(
    ruby(
      `${FAUX_MODELE}; modele.connects_to(shards: { un: { writing: :cache }, deux: { writing: :primary } }); modele.recu`,
    ),
    { database: {}, shards: { deux: { writing: "primary" } } },
  );
});

// --- Les coutures d'infrastructure : remplacées si elles demandent ce que le coffre n'a pas --------

test(
  "le cache Solid, Redis ou Memcache devient :memory_store ; un cache local est gardé",
  { skip: SANS_RUBY },
  () => {
    const memoire = ["memory_store", { size: 33554432 }];
    assert.deepEqual(ruby("VaultEnvironnement.magasin_de_cache(:solid_cache_store)"), memoire);
    assert.deepEqual(
      ruby(`VaultEnvironnement.magasin_de_cache([:redis_cache_store, { url: "redis://x" }])`),
      memoire,
    );
    assert.deepEqual(ruby("VaultEnvironnement.magasin_de_cache(:mem_cache_store)"), memoire);
    assert.deepEqual(ruby("VaultEnvironnement.magasin_de_cache(:null_store)"), "null_store");
    assert.deepEqual(ruby(`VaultEnvironnement.magasin_de_cache([:file_store, "tmp/cache"])`), [
      "file_store",
      "tmp/cache",
    ]);
    assert.deepEqual(ruby("VaultEnvironnement.magasin_de_cache(:memory_store)"), "memory_store");
  },
);

test(
  "les jobs Solid Queue ou Sidekiq passent en :async ; :inline et :async sont gardés",
  { skip: SANS_RUBY },
  () => {
    assert.equal(ruby("VaultEnvironnement.adaptateur_de_jobs(:solid_queue)"), "async");
    assert.equal(ruby("VaultEnvironnement.adaptateur_de_jobs(:sidekiq)"), "async");
    assert.equal(ruby("VaultEnvironnement.adaptateur_de_jobs(nil)"), "async");
    assert.equal(ruby("VaultEnvironnement.adaptateur_de_jobs(:inline)"), "inline");
    assert.equal(ruby(`VaultEnvironnement.adaptateur_de_jobs("async")`), "async");
  },
);

test(
  "le courrier SMTP, fichier ou sendmail bascule dans la boîte du coffre",
  { skip: SANS_RUBY },
  () => {
    for (const methode of [":smtp", ":file", ":sendmail", "nil"]) {
      assert.equal(
        ruby(`VaultEnvironnement.methode_de_courrier(${methode}).name`),
        "VaultEnvironnement::DepotCourriels",
      );
    }
    assert.equal(ruby("VaultEnvironnement.methode_de_courrier(:test)"), "test");
  },
);

test("la boîte est sous le tmpfs /run", { skip: SANS_RUBY }, () => {
  assert.equal(ruby("VaultEnvironnement::COURRIER"), "/run/vault-courriels");
  const init = readFileSync(join(GUEST, "guest-init.sh"), "utf8");
  assert.match(init, /mount -t tmpfs tmpfs \/run/);
  assert.match(init, /[ ]*\$2 == "\/run" && \$3 == "tmpfs"/);
  assert.ok(init.indexOf("mkdir -m 0700 /run/vault-courriels") > init.indexOf(' $3 == "tmpfs"'));
  assert.equal(
    DOCKERFILE.match(/tools\/build-reference-image\/guest\/depot-courriels\.rb/g)?.length,
    2,
  );
});

test("la préparation et le préchauffage fabriquent leurs courriels sur tmpfs", () => {
  const monte = "RUN --mount=type=tmpfs,target=/run/vault-courriels";
  const prepare = DOCKERFILE.indexOf("    linux32 ruby bin/rails db:prepare;");
  assert.equal(
    DOCKERFILE.slice(DOCKERFILE.lastIndexOf("\nRUN ", prepare) + 1, prepare).split("\n")[0],
    `${monte} set -eu; \\`,
  );
  assert.ok(DOCKERFILE.includes(`${monte} <<'CACHE_BOOTSNAP'`));
});

const MESSAGE_TEMOIN = `
  Message = Struct.new(:from, :to, :cc, :bcc, :subject, :contenu) do
    def mime_type = "text/plain"
    def charset = "UTF-8"
    def decoded = contenu
    def multipart? = false
    def attachments = ["piece"]
  end
  message = Message.new(["a@exemple.invalid"], %w[b c d], %w[e f], ["g"], "objet", "é" * 8193)
`;

test(
  "la projection borne et signale les destinataires, le texte et les pièces jointes",
  { skip: SANS_RUBY },
  () => {
    const projection = ruby(
      `${MESSAGE_TEMOIN}; VaultEnvironnement::DepotCourriels.projeter(message)`,
    );
    assert.equal(projection.expediteur, "a@exemple.invalid");
    assert.equal(projection.objet, "objet");
    assert.deepEqual(projection.destinataires, ["b", "c", "d", "e", "f"]);
    assert.equal(projection.texte, "é".repeat(8192));
    assert.deepEqual(projection.retraits.sort(), ["destinataires", "pieces_jointes", "texte"]);
  },
);

const NOKOGIRI = spawnSync("ruby", ["-rnokogiri", "-e", ""], { encoding: "utf8" }).status === 0;
test(
  "un courriel HTML perd les balises et conserve les adresses des liens",
  {
    skip: !NOKOGIRI && "Nokogiri absent du poste",
  },
  () => {
    const projection = ruby(`
    ${MESSAGE_TEMOIN}
    message.define_singleton_method(:mime_type) { "text/html" }
    message.contenu = '<p>Bonjour <a href="https://exemple.invalid/a?b=1&amp;c=2">ici</a></p><script>secret</script>'
    VaultEnvironnement::DepotCourriels.projeter(message)
  `);
    assert.equal(projection.texte.trim(), "Bonjour ici (https://exemple.invalid/a?b=1&c=2)");
    assert.ok(projection.retraits.includes("html"));
  },
);

test("une conversion HTML vide signale la perte de contenu", { skip: !NOKOGIRI }, () => {
  const projection = ruby(`
    ${MESSAGE_TEMOIN}
    message.define_singleton_method(:mime_type) { "text/html" }
    message.contenu = "<script>secret</script>"
    VaultEnvironnement::DepotCourriels.projeter(message)
  `);
  assert.equal(projection.texte, "");
  assert.ok(projection.retraits.includes("contenu"));
});

test(
  "la boîte garde vingt messages distincts et signale chaque retrait",
  { skip: SANS_RUBY },
  () => {
    assert.deepEqual(
      ruby(`
    ${MESSAGE_TEMOIN}
    require "tmpdir"
    Dir.mktmpdir do |dossier|
      boite = VaultEnvironnement::DepotCourriels.new(location: dossier)
      22.times { |rang| message.subject = rang.to_s; boite.deliver!(message) }
      fichiers = Dir.glob(File.join(dossier, "*.json")).sort
      messages = fichiers.map { |fichier| JSON.parse(File.read(fichier)) }
      [messages.map { |courriel| courriel.fetch("objet").to_i },
       messages.last.fetch("anciens_retires"),
       Dir.children(dossier).size]
    end
  `),
      [Array.from({ length: 20 }, (_, i) => i + 2), 1, 20],
    );
  },
);

test("le dépôt tient le verrou du dossier pendant l'encodage", { skip: SANS_RUBY }, () => {
  assert.equal(
    ruby(`
    ${MESSAGE_TEMOIN}
    require "tmpdir"
    Dir.mktmpdir do |dossier|
      classe = VaultEnvironnement::DepotCourriels
      encodeur = classe.method(:encoder)
      verrouille = false
      classe.define_singleton_method(:encoder) do |courriel|
        File.open(dossier) { |verrou| verrouille = !verrou.flock(File::LOCK_EX | File::LOCK_NB) }
        encodeur.call(courriel)
      end
      classe.new(location: dossier).deliver!(message)
      verrouille
    end
  `),
    true,
  );
});

test(
  "la boîte borne le JSON après échappement et conserve un enregistrement mal formé",
  { skip: SANS_RUBY },
  () => {
    assert.deepEqual(
      ruby(`
    ${MESSAGE_TEMOIN}
    require "tmpdir"
    Dir.mktmpdir do |dossier|
      boite = VaultEnvironnement::DepotCourriels.new(location: dossier)
      message.contenu = 1.chr * 16_384
      boite.deliver!(message)
      message.define_singleton_method(:decoded) { raise ArgumentError, "secret" }
      boite.deliver!(message)
      grand, malforme = Dir.glob(File.join(dossier, "*.json")).sort.map { |fichier| File.read(fichier) }
      [grand.bytesize <= 65_536,
       JSON.parse(grand).fetch("retraits").include?("encodage"),
       JSON.parse(malforme).fetch("retraits").include?("message_malforme"),
       malforme.include?("secret")]
    end
  `),
      [true, true, true, false],
    );
  },
);

test("au démarrage seul l'ancien courrier est retiré, sans suivre les liens", () => {
  const init = readFileSync(join(GUEST, "guest-init.sh"), "utf8");
  const commande = init.match(/^if ! (rm -rf -- .+); then$/m)?.[1];
  assert.equal(commande, "rm -rf -- /app/var/courrier 2>/dev/null");
  const montage = init.indexOf("mount -t ext4 -o barrier=1");
  assert.ok(montage >= 0 && init.indexOf(commande) > montage);
  const garde = init.indexOf("if [ -L /app/var ]; then");
  assert.ok(garde >= 0 && garde < montage);
  assert.ok(init.indexOf(commande) < init.indexOf("SECRET_KEY_BASE="));
  const dossier = mkdtempSync(join(tmpdir(), "vault-anciens-courriels-"));
  try {
    const resultat = spawnSync(
      "sh",
      [
        "-eu",
        "-c",
        `
      cd "$1"
      mkdir courrier courrier-voisin storage
      printf intact > courrier-voisin/note
      printf intact > storage/note
      touch courrier/ancien
      ln -s ../storage courrier/lien
      ${commande.replace("/app/var/", "./")}
      test ! -e courrier
      ln -s courrier-voisin courrier
      ${commande.replace("/app/var/", "./")}
      test ! -L courrier
      ln -s absent courrier
      ${commande.replace("/app/var/", "./")}
      test ! -L courrier
      test "$(cat storage/note)" = intact
      test "$(cat courrier-voisin/note)" = intact
    `,
        "epreuve",
        dossier,
      ],
      { encoding: "utf8" },
    );
    assert.equal(resultat.status, 0, resultat.stderr);
  } finally {
    rmSync(dossier, { recursive: true, force: true });
  }
});

test("un ancien dossier non effaçable laisse le démarrage continuer", () => {
  const init = readFileSync(join(GUEST, "guest-init.sh"), "utf8");
  const bloc = init.slice(init.indexOf("# Anciens courriels,"), init.indexOf("# L'ÉTAT du disque"));
  const resultat = spawnSync(
    "sh",
    [
      "-eu",
      "-c",
      `
    dossier=$(mktemp -d)
    trap 'chmod -R u+w "$dossier"; rm -rf "$dossier"' EXIT
    cd "$dossier"
    mkdir courrier
    touch courrier/nom-confidentiel
    chmod 500 courrier
    ${bloc.replace("/app/var/courrier", "./courrier")}
    test -f courrier/nom-confidentiel
    echo démarrage
  `,
    ],
    { encoding: "utf8", ...(process.getuid?.() === 0 ? { uid: 65534 } : {}) },
  );
  assert.equal(resultat.status, 0, resultat.stderr);
  assert.match(resultat.stdout, /anciens courriels.*démarrage/s);
  assert.doesNotMatch(resultat.stdout + resultat.stderr, /nom-confidentiel/);
});

test("une boîte impossible à créer ne bloque pas le démarrage", () => {
  const init = readFileSync(join(GUEST, "guest-init.sh"), "utf8");
  const lignes = init.split("\n");
  const debut = lignes.findIndex((ligne) => ligne.includes("tmpfs /dev/shm")) + 1;
  const fin = lignes.findIndex((ligne) => ligne.includes("tmpfs /tmp"));
  const bloc = lignes.slice(debut, fin).join("\n");
  for (const tmpfs of [0, 1]) {
    const resultat = spawnSync(
      "sh",
      [
        "-eu",
        "-c",
        `
      mountpoint() { return 0; }
      awk() { return ${tmpfs}; }
      mkdir() { echo création; echo nom-confidentiel >&2; return 1; }
      ${bloc}
      echo démarrage
    `,
      ],
      { encoding: "utf8" },
    );
    assert.equal(resultat.status, 0, resultat.stderr);
    assert.match(resultat.stdout, /boîte.*démarrage/s);
    assert.equal(resultat.stdout.includes("création"), tmpfs === 0);
    assert.doesNotMatch(resultat.stdout + resultat.stderr, /nom-confidentiel/);
  }
});

test("la sonde retrouve le corps dans la boîte et compte les messages", { skip: SANS_RUBY }, () => {
  assert.deepEqual(
    ruby(
      `
    ${MESSAGE_TEMOIN}
    require "tmpdir"
    module ActionMailer
      Base = Class.new { def self.delivery_method = :smtp }
    end
    Dir.mktmpdir do |dossier|
      VaultEnvironnement.send(:remove_const, :COURRIER)
      VaultEnvironnement.const_set(:COURRIER, dossier)
      boite = VaultEnvironnement::DepotCourriels.new(location: dossier)
      message.contenu = "jeton"
      boite.deliver!(message)
      message.contenu = "jeton-2"
      boite.deliver!(message)
      sonde = VaultEnvironnement::Sonde
      [sonde.courrier_retenu?("jeton"), sonde.courrier_retenu?("jet"), sonde.courrier.fetch(:retenus)]
    end
  `,
      { VAULT_SONDE: "1" },
    ),
    [true, false, 2],
  );
});

const GEMMES_COURRIEL =
  'gem "mail", "2.9.1"; gem "actionmailer", "8.1.4.1"; gem "railties", "8.1.4.1"';
const RAILS_COURRIEL = spawnSync("ruby", ["-e", GEMMES_COURRIEL]).status === 0;
test(
  "Rails livre les codes en mémoire, sans les journaliser même avec un job propre",
  {
    skip: !RAILS_COURRIEL && process.env.VAULT_EXIGER_RAILS !== "1" && "Rails 8.1.4.1 absent",
  },
  () => {
    for (const niveau of ["INFO", "DEBUG"]) {
      for (const mode of ["deliver_all_later", "deliver_all_later!"]) {
        const constats = ruby(
          `
    ${GEMMES_COURRIEL}
    require "action_mailer/railtie"
    require "stringio"
    require "timeout"
    require "tmpdir"
    journal = StringIO.new
    Dir.mktmpdir do |racine|
      dossier = File.join(racine, "courriels")
      Dir.mkdir(dossier)
      VaultEnvironnement.send(:remove_const, :COURRIER)
      VaultEnvironnement.const_set(:COURRIER, dossier)
      class ApplicationCourriels < Rails::Application; end
      ApplicationCourriels.config.root = racine
      ApplicationCourriels.config.eager_load = false
      ApplicationCourriels.config.secret_key_base = "secret-de-l-epreuve"
      ApplicationCourriels.config.logger = ActiveSupport::Logger.new(journal)
      ApplicationCourriels.config.active_job.queue_adapter = :async
      ApplicationCourriels.initialize!

      class CourrierDeConnexion < ActionMailer::Base
        def code(jeton = params.fetch(:jeton))
          mail(from: "coffre@example.invalid", to: "lecteur@example.invalid",
               subject: "Connexion", body: jeton)
        end
      end
      class LivraisonDuLogiciel < ActiveJob::Base
        self.log_arguments = true
        def perform(mailer, action, livraison, params: nil, args:)
          classe = mailer.constantize
          (params ? classe.with(params) : classe).public_send(action, *args).public_send(livraison)
        end
      end
      class TravailOrdinaire < ActiveJob::Base
        def perform(argument); end
      end
      class CourrierDuLogiciel < CourrierDeConnexion
        self.delivery_job = LivraisonDuLogiciel
      end

      class LivraisonParMethode < LivraisonDuLogiciel
        self.log_arguments = true
      end
      class CourrierAvecJobParMethode < CourrierDeConnexion
        def self.delivery_job = LivraisonParMethode
      end

      travaux = Queue.new
      ActiveSupport::Notifications.subscribe("perform.active_job") do |*arguments|
        travaux << arguments.last[:exception_object]
      end

      begin
        Rails.logger.level = Logger::${niveau}
        journal.truncate(0)
        journal.rewind
        lot = %w[code-lot-343251 code-lot-propre-162147 code-lot-methode-583367]
        ActionMailer.${mode}(
          CourrierDeConnexion.code(lot[0]),
          CourrierDuLogiciel.with(jeton: lot[1]).code,
          CourrierAvecJobParMethode.code(lot[2])
        )
        Timeout.timeout(5) { 3.times { erreur = travaux.pop; raise erreur if erreur } }
        lot_masque = lot.none? { |code| journal.string.include?(code) }
        codes = %w[code-direct-517691 code-rails-617291 code-application-528291 code-parametre-983127 code-methode-517624]
        CourrierDeConnexion.code(codes[0]).deliver_now
        CourrierDeConnexion.code(codes[1]).deliver_later
        CourrierDuLogiciel.code(codes[2]).deliver_later
        CourrierDuLogiciel.with(jeton: codes[3]).code.deliver_later
        CourrierAvecJobParMethode.code(codes[4]).deliver_later
        TravailOrdinaire.perform_later("argument-ordinaire-183256")
        Timeout.timeout(5) do
          5.times do
            erreur = travaux.pop
            raise erreur if erreur
          end
        end
        textes = Dir.glob(File.join(dossier, "*.json")).map { |nom| JSON.parse(File.read(nom)).fetch("texte").strip }
        [lot_masque, codes.none? { |code| journal.string.include?(code) },
         (codes + lot).all? { |code| textes.include?(code) },
         journal.string.include?("argument-ordinaire-183256"),
         journal.string.include?("Performed LivraisonDuLogiciel")]
      end
    end
  `,
          { RAILS_ENV: "production" },
        );
        assert.deepEqual(constats, [true, true, true, true, true], `${mode} en ${niveau}`);
      }
    }
  },
);

test(
  "la boîte retient aussi les courriels quand le mailer choisit le transport :test",
  { skip: SANS_RUBY },
  () => {
    assert.deepEqual(
      ruby(`
    ${MESSAGE_TEMOIN}
    require "tmpdir"
    module Mail
      class TestMailer
        def self.deliveries = (@deliveries ||= [])
      end
    end
    Dir.mktmpdir do |dossier|
      boite = VaultEnvironnement::DepotCourriels.new(location: dossier, test: true)
      boite.deliver!(message)
      [Dir.glob(File.join(dossier, "*.json")).size, Mail::TestMailer.deliveries == [message]]
    end
  `),
      [1, true],
    );
  },
);

test(
  "Mail décode une partie texte avec le jeu de caractères déclaré",
  {
    skip: !RAILS_COURRIEL && process.env.VAULT_EXIGER_RAILS !== "1" && "Mail 2.9.1 absent",
  },
  () => {
    assert.equal(
      ruby(`
    ${GEMMES_COURRIEL}
    require "mail"
    message = Mail.new
    message.content_type = "text/plain; charset=ISO-8859-1"
    message.body = [67, 97, 102, 233].pack("C*")
    VaultEnvironnement::DepotCourriels.projeter(message).fetch(:texte)
  `),
      "Café",
    );
  },
);

const FAUX_RAILTIE = `
  module ActiveSupport
    def self.on_load(nom, &bloc)
      (@crochets ||= {})[nom] = bloc
    end
    def self.charger(nom, base)
      base.class_exec(&@crochets.fetch(nom))
    end
  end
  module Rails
    class Railtie
      def self.config = self
      def self.before_configuration(*) = nil
      def self.initializer(*) = nil
    end
  end
`;

test("le setter hérité des jobs replie un adaptateur distant", { skip: SANS_RUBY }, () => {
  assert.deepEqual(
    ruby(`
      ${FAUX_RAILTIE}
      class Rails::Application; end
      base = Class.new { class << self; attr_accessor :queue_adapter; end }
      ActiveSupport.charger(:active_job, base)
      job = Class.new(base)
      base.queue_adapter = :solid_queue
      job.queue_adapter = "test"
      [base.queue_adapter, job.queue_adapter]
    `),
    ["async", "test"],
  );
});

test(
  "la couture du mailer protège les arguments du job choisi et les données de livraison",
  { skip: SANS_RUBY },
  () => {
    assert.deepEqual(
      ruby(`
    ${FAUX_RAILTIE}
    module Mail
      class Message; end
    end
    module ActionMailer
      class Base
        def self.delivery_job = const_get(:Job)
        def self.set_payload_for_mail(payload, mail) = payload.merge!(mail: mail)
      end
    end
    class Rails::Application; end
    ActiveSupport.charger(:action_mailer, ActionMailer::Base)
    travail = Class.new { class << self; attr_accessor :log_arguments; end }
    travail.log_arguments = true
    mailer = Class.new(ActionMailer::Base)
    mailer.const_set(:Job, Class.new(travail))
    mailer::Job.log_arguments = true
    payload = {}
    message = Struct.new(:perform_deliveries).new(true)
    mailer.send(:set_payload_for_mail, payload, message)
    [mailer.delivery_job.log_arguments, travail.log_arguments, payload]
  `),
      [
        false,
        true,
        {
          mail: "",
          mailer: "",
          message_id: "",
          subject: "",
          to: ["courrier@coffre.invalid"],
          from: [],
          cc: [],
          bcc: [],
          date: "1970-01-01 00:00:00 UTC",
          perform_deliveries: true,
        },
      ],
    );
  },
);

test("le courrier prend le chemin du coffre après les intercepteurs", { skip: SANS_RUBY }, () => {
  assert.deepEqual(
    ruby(`
      ${FAUX_RAILTIE}
      module ActionMailer
        class Base; end
      end
      module Mail
        FileDelivery = Struct.new(:settings)
        class TestMailer; end
        class Message
          attr_accessor :raise_delivery_errors
          def initialize(test:, rails:)
            @test, @rails = test, rails
          end
          def delivery_handler = (@rails ? ActionMailer::Base : nil)
          def inform_interceptors
            @methode = @test ? TestMailer.new : :smtp
            self.raise_delivery_errors = false
          end
          def delivery_method(classe = nil, options = {})
            @methode = classe.new(options) if classe
            @methode
          end
        end
      end
      class Rails::Application; end
      ActiveSupport.charger(:action_mailer, ActionMailer::Base)
      [[false, true], [true, true], [false, false]].map do |test, rails|
        message = Mail::Message.new(test: test, rails: rails)
        message.inform_interceptors
        methode = message.delivery_method
        [methode.class.name, methode.respond_to?(:settings) && methode.settings, message.raise_delivery_errors]
      end
    `),
    [
      [
        "VaultEnvironnement::DepotCourriels",
        { location: "/run/vault-courriels", test: false },
        true,
      ],
      [
        "VaultEnvironnement::DepotCourriels",
        { location: "/run/vault-courriels", test: true },
        true,
      ],
      ["Symbol", false, false],
    ],
  );
});

test(
  "un stockage distant devient Disk sous /app/var/storage ; un service local est gardé",
  { skip: SANS_RUBY },
  () => {
    const services = `{ "amazon" => { "service" => "S3" }, "local" => { "service" => "Disk", "root" => "x" },
    "durable" => { "service" => "DurableDisk" }, "miroir" => { "service" => "Mirror" } }`;
    assert.equal(ruby(`VaultEnvironnement.stockage_a_remplacer?("amazon", ${services})`), true);
    assert.equal(ruby(`VaultEnvironnement.stockage_a_remplacer?("miroir", ${services})`), true);
    assert.equal(ruby(`VaultEnvironnement.stockage_a_remplacer?("absent", ${services})`), true);
    assert.equal(ruby(`VaultEnvironnement.stockage_a_remplacer?("local", ${services})`), false);
    assert.equal(ruby(`VaultEnvironnement.stockage_a_remplacer?("durable", ${services})`), false);
    assert.equal(ruby(`VaultEnvironnement.stockage_a_remplacer?(nil, ${services})`), false);
    assert.deepEqual(ruby("VaultEnvironnement::SERVICE_LOCAL"), {
      service: "Disk",
      root: "/app/var/storage",
    });
  },
);

// --- La sonde du banc : absente du produit --------------------------------------------------------

test("la sonde du banc n'est chargée que sous VAULT_SONDE=1", { skip: SANS_RUBY }, () => {
  assert.equal(ruby(`defined?(VaultEnvironnement::Sonde) ? "oui" : "non"`), "non");
  assert.equal(
    ruby(`defined?(VaultEnvironnement::Sonde) ? "oui" : "non"`, { VAULT_SONDE: "0" }),
    "non",
  );
  assert.equal(
    ruby(`defined?(VaultEnvironnement::Sonde) ? "oui" : "non"`, { VAULT_SONDE: "1" }),
    "oui",
  );
});

test("la ligne de commande du noyau publiée ne monte jamais la sonde", () => {
  const manifeste = JSON.parse(
    readFileSync(join(RACINE, "tools", "build-reference-image", "manifest.json"), "utf8"),
  );
  assert.doesNotMatch(manifeste.boot.cmdline, /VAULT_SONDE/);
  assert.doesNotMatch(readFileSync(COUCHE, "utf8"), /def self\.constat|perform_later|deliver_now/);
});

// --- Le chargement : dans le guest ET à la fabrication --------------------------------------------

const RUBYOPT = "-r/opt/vault/durabilite-rails.rb -r/opt/vault/environnement-vault.rb";

test("la couche est chargée par RUBYOPT dans tout processus Ruby du guest", () => {
  assert.ok(
    DOCKERFILE.includes(`      echo 'export RUBYOPT="${RUBYOPT}"'; \\\n`),
    "env.sh exporte les deux couches",
  );
  assert.match(
    DOCKERFILE,
    /COPY tools\/build-reference-image\/guest\/environnement-vault\.rb \/opt\/vault\/environnement-vault\.rb/,
  );
  assert.match(
    DOCKERFILE,
    /COPY tools\/build-reference-image\/guest\/sonde-environnement\.rb \/opt\/vault\/sonde-environnement\.rb/,
  );
});

test("db:prepare ne voit que la base primaire : la couche est chargée dans le même RUN", () => {
  const prepare = DOCKERFILE.indexOf("    linux32 ruby bin/rails db:prepare; \\\n");
  const debut = DOCKERFILE.lastIndexOf(
    "RUN --mount=type=tmpfs,target=/run/vault-courriels set -eu;",
    prepare,
  );
  const charge = DOCKERFILE.indexOf(`    export RUBYOPT="${RUBYOPT}"; \\\n`, debut);
  assert.ok(prepare > 0, "db:prepare est joué");
  assert.ok(
    charge > debut && charge < prepare,
    "la couche est chargée avant db:prepare, dans son RUN",
  );
  const copie = DOCKERFILE.lastIndexOf("guest/environnement-vault.rb", debut);
  assert.ok(
    copie > DOCKERFILE.lastIndexOf("AS disque-app"),
    "la couche est copiée dans l'étage du paquet",
  );
});

test("le cache Bootsnap est chauffé avec la couche que le guest chargera", () => {
  assert.ok(
    DOCKERFILE.includes(
      `SECRET_KEY_BASE_DUMMY=1 RUBYOPT="${RUBYOPT}" linux32 ruby <<'RUBY'
  require "./config/environment"`,
    ),
  );
});

test(
  "le guest retire TZInfo entre l'ajout par Rails et le préchargement du code",
  { skip: SANS_RUBY },
  () => {
    const code = `
    module TZInfo; end
    module ActiveSupport
      def self.on_load(*) = nil
    end
    module Rails
      class Railtie
        def self.config = self
        def self.before_configuration(*) = nil
        def self.initializer(nom, **ordre, &bloc)
          (@initialiseurs ||= []) << [nom, ordre, bloc]
        end
        def self.initialiseurs = @initialiseurs || []
      end
      class Application; end
    end
    config = Struct.new(:eager_load_namespaces, :eager_load).new([ActiveSupport, TZInfo], true)
    application = Struct.new(:config).new(config)
    # L'application l'a ajoutée elle aussi. Un autre espace de noms reste à précharger.
    config.eager_load_namespaces << TZInfo
    VaultEnvironnement::Railtie.initialiseurs.each do |_, ordre, bloc|
      if ordre[:after] == "active_support.initialize_time_zone" && ordre[:before] == :eager_load!
        bloc.call(application)
      end
    end
    [config.eager_load_namespaces.map(&:name), config.eager_load]
  `;
    assert.deepEqual(
      ruby(code),
      [["ActiveSupport"], true],
      "TZInfo figure encore dans le préchargement",
    );
  },
);

test("le retrait des fuseaux garde les autres espaces dans leur ordre", { skip: SANS_RUBY }, () => {
  assert.deepEqual(
    ruby(`
      fuseaux, autre, dernier = Object.new, Object.new, Object.new
      espaces = [autre, fuseaux, dernier, fuseaux]
      gardes = VaultEnvironnement.espaces_sans_fuseaux(espaces, fuseaux)
      [gardes == [autre, dernier], espaces.size, VaultEnvironnement.espaces_sans_fuseaux(gardes, fuseaux) == gardes]
    `),
    [true, 4, true],
  );
});

test(
  "Bundler garde les données du coffre derrière celles de l'application",
  { skip: SANS_RUBY },
  () => {
    for (const dependance of [false, true]) {
      assert.deepEqual(
        ruby(`
        require "fileutils"
        require "tmpdir"
        Dir.mktmpdir do |dossier|
          coffre = File.join(dossier, "coffre")
          gemme = File.join(dossier, "gemme")
          lib = File.join(gemme, "lib")
          [coffre, lib].each do |chemin|
            FileUtils.mkdir_p(File.join(chemin, "tzinfo"))
            File.write(File.join(chemin, "tzinfo/data.rb"), "ORIGINE = #{chemin.inspect}")
          end
          File.write(File.join(gemme, "tzinfo-data.gemspec"), <<~SPEC)
            Gem::Specification.new do |spec|
              spec.name = "tzinfo-data"
              spec.version = "1.2026.2"
              spec.summary = "Données d'essai de l'application"
              spec.authors = ["RailsBox Vault"]
              spec.files = ["lib/tzinfo/data.rb"]
            end
          SPEC
          Dir.chdir(dossier) do
            File.write("Gemfile", ${dependance ? `'gem "tzinfo-data", path: "gemme"'` : '""'})
            ENV["BUNDLE_GEMFILE"] = File.join(dossier, "Gemfile")
            VaultEnvironnement.ajouter_donnees_fuseaux(coffre)
            require "bundler/setup"
            require "tzinfo/data"
            [$LOAD_PATH.include?(coffre), ORIGINE == ${dependance ? "lib" : "coffre"}]
          end
        end
      `),
        [true, true],
      );
    }
  },
);

test("le produit ne demande pas le relevé des fuseaux", { skip: SANS_RUBY }, () => {
  const manifeste = JSON.parse(
    readFileSync(join(RACINE, "tools", "build-reference-image", "manifest.json"), "utf8"),
  );
  assert.doesNotMatch(manifeste.boot.cmdline, /VAULT_RELEVE_FUSEAUX/);
  const lanceur = readFileSync(join(GUEST, "start-app.sh"), "utf8");
  const gardes = lanceur.match(
    /^if \[ "\$\{VAULT_RELEVE_FUSEAUX:-0\}" = 1 \]; then\n[\s\S]*?^fi$/gm,
  );
  assert.ok(gardes, "Le relevé dépend du paramètre réservé aux épreuves.");
  const codeSansReleve = gardes.reduce((code, garde) => code.replace(garde, ""), lanceur);
  assert.match(gardes.join("\n"), /RUBYOPT="-r\/opt\/vault\/releve-fuseaux\.rb \$RUBYOPT"/);
  assert.doesNotMatch(codeSansReleve, /releve-fuseaux\.rb|\/run\/vault-releve-/);
  assert.equal(ruby("defined?(ReleveFuseaux)"), null);
});

/** Joue le code Ruby exact du Dockerfile, avec les interfaces des différentes versions de Bootsnap. */
function chaufferLesFuseaux(mode) {
  const code = DOCKERFILE.match(/linux32 ruby <<'RUBY'\n([\s\S]*?)\nRUBY\n/)?.[1];
  assert.ok(code, "étape de préchauffage introuvable");
  const dossier = mkdtempSync(join(tmpdir(), "vault-bootsnap-"));
  try {
    mkdirSync(join(dossier, "config"));
    mkdirSync(join(dossier, "donnees", "tzinfo", "data", "definitions"), { recursive: true });
    writeFileSync(join(dossier, "donnees", "tzinfo", "data", "definitions", "Abidjan.rb"), "");
    writeFileSync(
      join(dossier, "config", "environment.rb"),
      `
        module VaultEnvironnement
          DONNEES_FUSEAUX = File.expand_path("donnees")
        end
        $LOAD_PATH << VaultEnvironnement::DONNEES_FUSEAUX

        module Bootsnap
          class << self
            attr_accessor :instrumentation
          end
          module CompileCache
            module ISeq
              def self.cache_dir = ("cache" unless ENV["CAS_BOOTSNAP"] == "désactivé")
              def self.precompile(_) = ENV["CAS_BOOTSNAP"] != "permission"
            end
            module Native
              class << self
                attr_accessor :readonly unless ENV["CAS_BOOTSNAP"] == "sans lecture seule"
              end
            end
          end
        end

        class << RubyVM::InstructionSequence
          def load_iseq(fichier)
            cas = ENV.fetch("CAS_BOOTSNAP")
            if cas == "permission"
              raise Errno::EPERM, fichier
            end
            unless cas == "sans hit" || cas == "sans lecture seule"
              raise "Le cache a été relu en écriture" unless Bootsnap::CompileCache::Native.readonly
              evenement = %w[miss stale].include?(cas) ? cas.to_sym : :hit
              Bootsnap.instrumentation.call(evenement, fichier)
            end
            Object.new
          end
        end

        if ENV["CAS_BOOTSNAP"] == "permission"
          Gem.loaded_specs["bootsnap"] = Gem::Specification.new("bootsnap", "1.18.0")
        end
      `,
    );
    return spawnSync("ruby", ["-e", code], {
      cwd: dossier,
      env: { ...process.env, CAS_BOOTSNAP: mode },
      encoding: "utf8",
    });
  } finally {
    rmSync(dossier, { recursive: true, force: true });
  }
}

test("un cache lisible sans événement hit est accepté", { skip: SANS_RUBY }, () => {
  const resultat = chaufferLesFuseaux("sans hit");
  assert.equal(resultat.status, 0, resultat.stderr);
  assert.match(resultat.stdout, /1 entrées vérifiées/);
});

test(
  "la fabrication avertit quand Bootsnap ne permet pas la vérification habituelle",
  { skip: SANS_RUBY },
  () => {
    for (const mode of ["sans lecture seule", "désactivé", "permission"]) {
      const resultat = chaufferLesFuseaux(mode);
      assert.equal(resultat.status, 0, `${mode} : ${resultat.stderr}`);
      assert.match(resultat.stderr, /AVERTISSEMENT.*Bootsnap/);
    }
  },
);

test("la fabrication refuse une entrée réellement absente ou périmée", { skip: SANS_RUBY }, () => {
  for (const mode of ["miss", "stale"]) {
    const resultat = chaufferLesFuseaux(mode);
    assert.notEqual(resultat.status, 0, mode);
    assert.match(resultat.stderr, /absente|périmée/);
  }
});

test(
  "vider puis redéposer ne réutilise pas l’identifiant d’un message",
  { skip: SANS_RUBY },
  () => {
    assert.equal(
      ruby(`
    ${MESSAGE_TEMOIN}
    require "tmpdir"
    Dir.mktmpdir do |racine|
      boite = VaultEnvironnement::DepotCourriels.new(location: racine)
      boite.deliver!(message)
      ancien = Dir.children(racine).fetch(0)
      File.unlink(File.join(racine, ancien))
      boite.deliver!(message)
      ancien != Dir.children(racine).fetch(0)
    end
  `),
      true,
    );
  },
);

test(
  "la sonde ne voit ni le témoin ni le vrai courriel avant leur publication",
  {
    skip: !RAILS_COURRIEL && process.env.VAULT_EXIGER_RAILS !== "1" && "Rails 8.1.4.1 absent",
  },
  () => {
    assert.deepEqual(
      ruby(
        `
    ${GEMMES_COURRIEL}
    require "active_job"
    require "tmpdir"
    ${MESSAGE_TEMOIN}
    Dir.mktmpdir do |racine|
      VaultEnvironnement.send(:remove_const, :COURRIER)
      VaultEnvironnement.const_set(:COURRIER, racine)
      sonde = VaultEnvironnement::Sonde
      observations = []
      File.singleton_class.prepend(Module.new do
        define_method(:binwrite) do |chemin, contenu, **options|
          mode = options.fetch(:mode, File::WRONLY | File::CREAT | File::TRUNC)
          File.open(chemin, mode, 0o600) { |fichier| fichier.binmode; fichier.write(contenu) }
        end
        define_method(:open) do |chemin, *options, &bloc|
          next super(chemin, *options) unless bloc

          super(chemin, *options) do |fichier|
            if File.dirname(chemin) == racine && options.first.is_a?(Integer) &&
               (options.first & File::WRONLY) != 0
              observations << [sonde.courrier_retenu?("témoin"), sonde.courrier_retenu?("courriel")]
            end
            bloc.call(fichier)
          end
        end
      end)
      sonde.ecrire_temoin(1, "témoin")
      message.contenu = "courriel"
      VaultEnvironnement::DepotCourriels.new(location: racine).deliver!(message)
      [observations, sonde.courrier_retenu?("témoin"), sonde.courrier_retenu?("courriel")]
    end
  `,
        { VAULT_SONDE: "1" },
      ),
      [
        [
          [false, false],
          [true, false],
        ],
        true,
        true,
      ],
    );
  },
);

test(
  "la sonde laisse un job en file jusqu’à la levée de sa barrière",
  {
    skip: !RAILS_COURRIEL && process.env.VAULT_EXIGER_RAILS !== "1" && "Rails 8.1.4.1 absent",
  },
  () => {
    assert.deepEqual(
      ruby(
        `
    ${GEMMES_COURRIEL}
    require "active_job"
    require "tmpdir"
    require "securerandom"
    Dir.mktmpdir do |racine|
      VaultEnvironnement.send(:remove_const, :COURRIER)
      VaultEnvironnement.const_set(:COURRIER, racine)
      sonde = VaultEnvironnement::Sonde
      avant = sonde.constat_controle(sonde::CHEMIN_CONTROLE + "/ajouter")
      apres = sonde.constat_controle(sonde::CHEMIN_CONTROLE + "/reprendre")
      [avant, apres]
    end
  `,
        { VAULT_SONDE: "1" },
      ),
      [{ en_attente: true }, { repris: true }],
    );
  },
);
