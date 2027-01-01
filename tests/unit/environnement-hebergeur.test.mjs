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

test("le courrier SMTP devient :file ; :file et :test sont gardés", { skip: SANS_RUBY }, () => {
  assert.equal(ruby("VaultEnvironnement.methode_de_courrier(:smtp)"), "file");
  assert.equal(ruby("VaultEnvironnement.methode_de_courrier(nil)"), "file");
  assert.equal(ruby("VaultEnvironnement.methode_de_courrier(:sendmail)"), "file");
  assert.equal(ruby("VaultEnvironnement.methode_de_courrier(:test)"), "test");
});

test("le courrier est retenu sur le disque de données", { skip: SANS_RUBY }, () => {
  assert.equal(ruby("VaultEnvironnement::COURRIER"), "/app/var/courrier");
});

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
      ["Mail::FileDelivery", { location: "/app/var/courrier" }, true],
      ["Mail::TestMailer", false, false],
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
  const debut = DOCKERFILE.lastIndexOf("RUN set -eu;", prepare);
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
