#!/usr/bin/env node
// CAMPAGNE DE MUTATION de l'environnement d'hébergement du coffre (#360, ADR 0057).
//
//     node tools/muter-gardes-environnement-hebergeur.mjs [--json]
//
// Le coffre est l'hébergeur : une seule base, et les coutures de Rails mappées sur des équivalents
// locaux. Trois gardes portent le poids :
//
//  - le REPLI de `connects_to` : un modèle qui vise une base retirée (Solid Queue, Solid Cache)
//    retombe sur la primaire, et SEULEMENT celui-là — une base inconnue n'est pas repliée en silence ;
//  - l'ÉLAGAGE : la primaire est gardée, les bases d'infrastructure et les répliques sont retirées,
//    une base de données ne l'est jamais ;
//  - le REFUS, à la fabrication, d'une base secondaire qui porte de vraies données.
//
// Les mutants de la couche Ruby ne rougissent que là où `ruby` est installé : sans lui, l'épreuve
// les SAUTE, et la campagne les compte survivants. La CI (Ubuntu, Ruby préinstallé) les tue.
//
// ## Ce que la campagne ne peut PAS mesurer
//
// Que Rails appelle vraiment `database_configuration` et `connects_to` par ces coutures, et dans cet
// ordre d'initialiseurs : c'est le banc v86 (`tools/vm/banc-environnement-hebergeur.mjs`) qui le dit.

import { fileURLToPath } from "node:url";

import { campagneDeMutation } from "./moteur-de-mutation.mjs";

const COUCHE = "tools/build-reference-image/guest/environnement-vault.rb";
const BASES = "tools/paquet/bases-secondaires.mjs";
const FABRIQUE = "tools/paquet/fabriquer-paquet.mjs";

const EPREUVE_COUCHE = "tests/unit/environnement-hebergeur.test.mjs";
const EPREUVE_RAILS = "tests/unit/environnement-hebergeur-rails.test.mjs";
const EPREUVE_BASES = "tests/unit/paquet-bases-secondaires.test.mjs";

// Le nom exact a été relevé sur l’épreuve qui rougit pour chaque mutation.
const nomExact = (nom) => `^${nom.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`;

const REPLI = [
  {
    nom: "un connects_to qui ne vise que des bases retirées retombe sur la primaire",
    filtre: nomExact("connects_to vers une base repliée retombe sur la primaire (Solid Queue)"),
    garde: "ConnexionsRepliees — aucun rôle restant, aucun appel à Rails",
    fichier: COUCHE,
    avant: "      return [] if gardee.empty? && gardes.empty?\n",
    apres: "",
    epreuves: [EPREUVE_COUCHE],
  },
  {
    nom: "le rôle qui vise une base retirée est retiré",
    filtre: nomExact("connects_to vers une base repliée retombe sur la primaire (Solid Queue)"),
    garde: "sans_bases_repliees — le filtre des rôles",
    fichier: COUCHE,
    avant: "    roles.reject { |_, nom| repliees.include?(nom.to_s) }\n",
    apres: "    roles\n",
    epreuves: [EPREUVE_COUCHE],
  },
  {
    nom: "une base INCONNUE n'est pas repliée en silence",
    filtre: nomExact("une base INCONNUE n'est pas repliée en silence : Rails en dira l'absence"),
    garde: "ConnexionsRepliees — seules les bases retirées sont repliées",
    fichier: COUCHE,
    avant: "      gardee = VaultEnvironnement.sans_bases_repliees(database, repliees)\n",
    apres: '      gardee = database.select { |_, nom| nom.to_s == "primary" }\n',
    epreuves: [EPREUVE_COUCHE],
  },
  {
    nom: "un shard sans rôle restant est retiré",
    filtre: nomExact("les shards repliés sont retirés, les autres gardés"),
    garde: "ConnexionsRepliees — les shards vides",
    fichier: COUCHE,
    avant: "                     .reject { |_, roles| roles.empty? }\n",
    apres: "\n",
    epreuves: [EPREUVE_COUCHE],
  },
  {
    nom: "les bases retirées sont retenues pour le repli",
    filtre: nomExact("les bases élaguées sont retenues pour le repli de connects_to"),
    garde: "elaguer — retenir",
    fichier: COUCHE,
    avant: "      retenir(environnement, retirees.map { |nom, _| nom.to_s })\n",
    apres: "",
    epreuves: [EPREUVE_COUCHE],
  },
];

const ELAGAGE = [
  {
    nom: "une base secondaire de données n'est jamais élaguée",
    filtre: nomExact(
      "une base secondaire de DONNÉES n'est pas élaguée : elle échouera bruyamment, jamais repliée",
    ),
    garde: "elaguer — la partition garde ce qui n'est pas repliable",
    fichier: COUCHE,
    avant: "        nom.to_s == primaire || !repliable?(nom, reglages)\n",
    apres: "        nom.to_s == primaire\n",
    epreuves: [EPREUVE_COUCHE],
  },
  {
    nom: "un nom d'infrastructure aux migrations métier n'est pas repliable",
    filtre: nomExact(
      "une réplique est élaguée ; un nom d'infrastructure aux migrations métier ne l'est pas",
    ),
    garde: "repliable? — le chemin de migrations de Rails",
    fichier: COUCHE,
    avant: '    chemins.empty? || chemins == ["db/#{nom}_migrate"]\n',
    apres: "    true\n",
    epreuves: [EPREUVE_COUCHE],
  },
  {
    nom: "une réplique est repliable",
    filtre: nomExact(
      "une réplique est élaguée ; un nom d'infrastructure aux migrations métier ne l'est pas",
    ),
    garde: "repliable? — replica: true",
    fichier: COUCHE,
    avant: '    return true if valeur(reglages, "replica").to_s == "true"\n',
    apres: "",
    epreuves: [EPREUVE_COUCHE],
  },
  {
    nom: "la primaire est primary, pas la première base venue",
    filtre: nomExact("la primaire est primary, sinon la première base, comme Rails la choisit"),
    garde: "nom_de_la_primaire — primary d'abord",
    fichier: COUCHE,
    avant:
      '    (configuration.keys.find { |nom| nom.to_s == "primary" } || configuration.keys.first).to_s\n',
    apres: "    configuration.keys.first.to_s\n",
    epreuves: [EPREUVE_COUCHE],
  },
  {
    nom: "database_configuration est rendu élagué",
    filtre: nomExact(
      "le database_configuration de l'application est rendu élagué, l'original intact",
    ),
    garde: "ConfigurationPrimaire — elaguer(super)",
    fichier: COUCHE,
    avant: "      VaultEnvironnement.elaguer(super)\n",
    apres: "      super\n",
    epreuves: [EPREUVE_COUCHE],
  },
];

const REFUS = [
  {
    nom: "une base secondaire hors infrastructure est refusée",
    filtre: nomExact("une base secondaire qui porte de vraies données est REFUSÉE, pas repliée"),
    garde: "repliable — BASES_D_INFRASTRUCTURE",
    fichier: BASES,
    avant: "  if (!BASES_D_INFRASTRUCTURE.includes(nom)) return false;\n",
    apres: "",
    epreuves: [EPREUVE_BASES],
  },
  {
    nom: "une base d'infrastructure aux migrations métier est refusée",
    filtre: nomExact(
      "un nom d'infrastructure qui range ses migrations ailleurs porte des données : refusé",
    ),
    garde: "repliable — le chemin de migrations de Rails",
    fichier: BASES,
    avant: "  return migrationsPaths === null || migrationsPaths === `db/${nom}_migrate`;\n",
    apres: "  return true;\n",
    epreuves: [EPREUVE_BASES],
  },
  {
    nom: "la primaire est primary, pas la première base venue (fabrication)",
    filtre: nomExact(
      "la primaire est la base nommée primary, sinon la première, comme Rails la choisit",
    ),
    garde: "basesSecondaires — primary d'abord",
    fichier: BASES,
    avant: '  const primaire = (bases.find(({ nom }) => nom === "primary") ?? bases[0]).nom;\n',
    apres: "  const primaire = bases[0].nom;\n",
    epreuves: [EPREUVE_BASES],
  },
  {
    nom: "le refus est branché sur la fabrication, avant le premier docker build",
    filtre: nomExact(
      "la fabrication rapporte le refus des bases secondaires avec les autres gardes",
    ),
    garde: "fabriquerDepuisLaSource — anomaliesDesBasesSecondaires",
    fichier: FABRIQUE,
    avant: "  anomalies.push(...anomaliesDesBasesSecondaires({ databaseYml }));\n",
    apres: "",
    epreuves: [EPREUVE_BASES],
  },
];

const COUTURES = [
  {
    nom: "un cache local est gardé",
    filtre: nomExact(
      "le cache Solid, Redis ou Memcache devient :memory_store ; un cache local est gardé",
    ),
    garde: "magasin_de_cache — CACHES_LOCAUX",
    fichier: COUCHE,
    avant: "    local ? declare : memoire\n",
    apres: "    memoire\n",
    epreuves: [EPREUVE_COUCHE],
  },
  {
    nom: "des jobs :inline sont gardés",
    filtre: nomExact(
      "les jobs Solid Queue ou Sidekiq passent en :async ; :inline et :async sont gardés",
    ),
    garde: "adaptateur_de_jobs — JOBS_LOCAUX",
    fichier: COUCHE,
    avant: "    JOBS_LOCAUX.include?(nom) ? nom : :async\n",
    apres: "    :async\n",
    epreuves: [EPREUVE_COUCHE],
  },
  {
    nom: "une affectation tardive de l'adaptateur de jobs reste locale",
    filtre: nomExact("le setter hérité des jobs replie un adaptateur distant"),
    garde: "active_job — installation de JobsLocaux",
    fichier: COUCHE,
    avant: "    ActiveSupport.on_load(:active_job) { singleton_class.prepend(JobsLocaux) }\n",
    apres: "",
    epreuves: [EPREUVE_COUCHE, EPREUVE_RAILS],
  },
  {
    nom: "un intercepteur de courrier ne peut pas rétablir SMTP",
    filtre: nomExact("le courrier prend le chemin du coffre après les intercepteurs"),
    garde: "CourrierLocal — choix du transport après les intercepteurs",
    fichier: COUCHE,
    avant: "      super\n      return unless delivery_handler.is_a?(Class)",
    apres: "      return unless delivery_handler.is_a?(Class)",
    epreuves: [EPREUVE_COUCHE, EPREUVE_RAILS],
  },
  {
    nom: "un échec d'écriture du courrier remonte à Rails",
    filtre: nomExact("le courrier prend le chemin du coffre après les intercepteurs"),
    garde: "CourrierLocal — raise_delivery_errors",
    fichier: COUCHE,
    avant: "      self.raise_delivery_errors = true\n",
    apres: "",
    epreuves: [EPREUVE_COUCHE, EPREUVE_RAILS],
  },
  {
    nom: "un stockage distant est remplacé",
    filtre: nomExact(
      "un stockage distant devient Disk sous /app/var/storage ; un service local est gardé",
    ),
    garde: "stockage_a_remplacer? — STOCKAGES_DISTANTS",
    fichier: COUCHE,
    avant: '    reglages.nil? || STOCKAGES_DISTANTS.include?(valeur(reglages, "service").to_s)\n',
    apres: "    reglages.nil?\n",
    epreuves: [EPREUVE_COUCHE],
  },
  {
    nom: "la sonde du banc n'est chargée que sous VAULT_SONDE=1",
    filtre: nomExact("la sonde du banc n'est chargée que sous VAULT_SONDE=1"),
    garde: "environnement-vault.rb — require_relative gardé",
    fichier: COUCHE,
    avant: 'require_relative "sonde-environnement" if ENV["VAULT_SONDE"] == "1"\n',
    apres: 'require_relative "sonde-environnement"\n',
    epreuves: [EPREUVE_COUCHE],
  },
];

const DEPOT = "tools/build-reference-image/guest/depot-courriels.rb";
const INIT = "tools/build-reference-image/guest/guest-init.sh";

const COURRIELS = [
  {
    nom: "les destinataires au-delà du cinquième sont retirés",
    filtre: nomExact(
      "la projection borne et signale les destinataires, le texte et les pièces jointes",
    ),
    garde: "DepotCourriels — DESTINATAIRES_MAX",
    fichier: DEPOT,
    avant: "    DESTINATAIRES_MAX = 5",
    apres: "    DESTINATAIRES_MAX = 6",
  },
  {
    nom: "le texte au-delà de 16 Kio est coupé",
    filtre: nomExact(
      "la projection borne et signale les destinataires, le texte et les pièces jointes",
    ),
    garde: "DepotCourriels — TEXTE_MAX",
    fichier: DEPOT,
    avant: "    TEXTE_MAX = 16 * 1024",
    apres: "    TEXTE_MAX = 32 * 1024",
  },
  {
    nom: "la présence de pièces jointes retirées est signalée",
    filtre: nomExact(
      "la projection borne et signale les destinataires, le texte et les pièces jointes",
    ),
    garde: "DepotCourriels — signal des pièces jointes",
    fichier: DEPOT,
    avant: '      retraits << "pieces_jointes" if message.attachments.any?\n',
    apres: "",
  },
  {
    nom: "les liens HTML gardent leur adresse en texte",
    filtre: nomExact("un courriel HTML perd les balises et conserve les adresses des liens"),
    garde: "DepotCourriels — extraction des liens HTML",
    fichier: DEPOT,
    avant: 'document.css("a[href]")',
    apres: 'document.css("a[data-href]")',
  },
  {
    nom: "les caractères sont déjà décodés par Mail",
    filtre: nomExact("Mail décode une partie texte avec le jeu de caractères déclaré"),
    garde: "DepotCourriels — encodage de la partie texte",
    fichier: DEPOT,
    avant: "      return texte.decoded if texte",
    apres: "      return texte.decoded.dup.force_encoding(texte.charset) if texte",
  },
  {
    nom: "le vingt-et-unième message retire le plus ancien",
    filtre: nomExact("la boîte garde vingt messages distincts et signale chaque retrait"),
    garde: "DepotCourriels — NOMBRE_MAX",
    fichier: DEPOT,
    avant: "    NOMBRE_MAX = 20",
    apres: "    NOMBRE_MAX = 21",
  },
  {
    nom: "le plafond s'applique aussi après l'échappement JSON",
    filtre: nomExact(
      "la boîte borne le JSON après échappement et conserve un enregistrement mal formé",
    ),
    garde: "DepotCourriels — ENCODAGE_MAX",
    fichier: DEPOT,
    avant: "    ENCODAGE_MAX = 64 * 1024",
    apres: "    ENCODAGE_MAX = 128 * 1024",
  },
  {
    nom: "un message mal formé devient un constat sans contenu",
    filtre: nomExact(
      "la boîte borne le JSON après échappement et conserve un enregistrement mal formé",
    ),
    garde: "DepotCourriels — repli de la projection",
    fichier: DEPOT,
    avant: "    rescue StandardError\n",
    apres: "    rescue IOError\n",
  },
  {
    nom: "la boîte est créée uniquement sur un tmpfs",
    filtre: nomExact("la boîte est sous le tmpfs /run"),
    garde: "guest-init.sh — type du montage /run",
    fichier: INIT,
    avant: ' && $3 == "tmpfs"',
    apres: "",
  },
  {
    nom: "les dépôts concurrents tiennent le verrou de la boîte",
    filtre: nomExact("le dépôt tient le verrou du dossier pendant l'encodage"),
    garde: "DepotCourriels — verrou exclusif",
    fichier: DEPOT,
    avant: "        verrou.flock(File::LOCK_EX)\n",
    apres: "",
  },
  {
    nom: "le transport de test conserve la capture de Mail",
    filtre: nomExact(
      "la boîte retient aussi les courriels quand le mailer choisit le transport :test",
    ),
    garde: "DepotCourriels — capture de Mail en mode test",
    fichier: DEPOT,
    avant: "      Mail::TestMailer.deliveries << message if settings[:test]\n",
    apres: "",
  },
  {
    nom: "la préparation du paquet écrit le courrier sur tmpfs",
    filtre: nomExact("la préparation et le préchauffage fabriquent leurs courriels sur tmpfs"),
    garde: "guest.Dockerfile — montage de db:prepare",
    fichier: "tools/build-reference-image/guest.Dockerfile",
    avant: "RUN --mount=type=tmpfs,target=/run/vault-courriels set -eu;",
    apres: "RUN set -eu;",
  },
  {
    nom: "le préchauffage du paquet écrit le courrier sur tmpfs",
    filtre: nomExact("la préparation et le préchauffage fabriquent leurs courriels sur tmpfs"),
    garde: "guest.Dockerfile — montage de Bootsnap",
    fichier: "tools/build-reference-image/guest.Dockerfile",
    avant: "RUN --mount=type=tmpfs,target=/run/vault-courriels <<'CACHE_BOOTSNAP'",
    apres: "RUN <<'CACHE_BOOTSNAP'",
  },
  {
    nom: "le montage de données refuse un point de montage symbolique",
    filtre: nomExact("au démarrage seul l'ancien courrier est retiré, sans suivre les liens"),
    garde: "guest-init.sh — refus du lien /app/var",
    fichier: INIT,
    avant: "if [ -L /app/var ]; then",
    apres: "if false; then",
  },
  {
    nom: "le dossier de courrier restauré disparaît et ses voisins restent intacts",
    filtre: nomExact("au démarrage seul l'ancien courrier est retiré, sans suivre les liens"),
    garde: "guest-init.sh — suppression ciblée",
    fichier: INIT,
    avant: "if ! rm -rf -- /app/var/courrier 2>/dev/null; then",
    apres: "if false; then",
  },
  {
    nom: "la suppression du courrier ne peut pas inclure un dossier voisin",
    filtre: nomExact("au démarrage seul l'ancien courrier est retiré, sans suivre les liens"),
    garde: "guest-init.sh — opérande voisin",
    fichier: INIT,
    avant: "rm -rf -- /app/var/courrier 2>/dev/null",
    apres: "rm -rf -- /app/var/courrier /app/var/storage 2>/dev/null",
  },
  {
    nom: "le chemin du courrier ne peut pas se terminer par une barre oblique",
    filtre: nomExact("au démarrage seul l'ancien courrier est retiré, sans suivre les liens"),
    garde: "guest-init.sh — barre finale",
    fichier: INIT,
    avant: "rm -rf -- /app/var/courrier 2>/dev/null",
    apres: "rm -rf -- /app/var/courrier/ 2>/dev/null",
  },
  {
    nom: "un ancien dossier non effaçable laisse poursuivre le démarrage",
    filtre: nomExact("au démarrage seul l'ancien courrier est retiré, sans suivre les liens"),
    garde: "guest-init.sh — échec du nettoyage",
    fichier: INIT,
    avant:
      'if ! rm -rf -- /app/var/courrier 2>/dev/null; then\n  echo "[init] échec de la suppression des anciens courriels"\nfi',
    apres: "rm -rf -- /app/var/courrier",
  },
  {
    nom: "une boîte impossible à créer laisse poursuivre le démarrage",
    filtre: nomExact("une boîte impossible à créer ne bloque pas le démarrage"),
    garde: "guest-init.sh — échec de création de la boîte",
    fichier: INIT,
    avant: '  echo "[init] boîte de courriels en mémoire indisponible"',
    apres: "  exit 1",
  },
  {
    nom: "un job de livraison garde ses arguments hors du journal, en lot aussi",
    filtre: nomExact(
      "la couture du mailer protège les arguments du job choisi et les données de livraison",
    ),
    garde: "MiseEnFileSansArguments — masquage des arguments",
    fichier: COUCHE,
    avant: "      super.tap { |job| job.log_arguments = false }",
    apres: "      super",
  },
  {
    nom: "un envoi différé par ActionMailer::Base garde ses arguments hors du journal",
    filtre: nomExact("ActionMailer::Base.mail masque le code dès le premier envoi différé"),
    garde: "MiseEnFileSansArguments — getter de base",
    fichier: COUCHE,
    avant: "      singleton_class.prepend(MiseEnFileSansArguments)\n",
    apres: "",
    epreuves: [EPREUVE_RAILS],
  },
  {
    nom: "le getter redéfini par un mailer garde les arguments hors du journal",
    filtre: nomExact(
      "Rails livre les codes en mémoire, sans les journaliser même avec un job propre",
    ),
    garde: "CourrierSansContenuDansLesJournaux — protection du getter redéfini",
    fichier: COUCHE,
    avant: "      mailer.singleton_class.prepend(MiseEnFileSansArguments)\n",
    apres: "",
  },
  {
    nom: "l'instrumentation Rails reçoit un constat sans contenu du courriel",
    filtre: nomExact(
      "la couture du mailer protège les arguments du job choisi et les données de livraison",
    ),
    garde: "CourrierSansContenuDansLesJournaux — set_payload_for_mail",
    fichier: COUCHE,
    avant:
      '      payload.merge!(mail: "", mailer: "", message_id: "", subject: "",\n                     to: ["courrier@coffre.invalid"], from: [], cc: [], bcc: [], date: Time.utc(1970),\n                     perform_deliveries: mail.perform_deliveries)',
    apres: "      super",
  },
  {
    nom: "un abonné peut lire le premier destinataire neutralisé",
    filtre: nomExact("un abonné à deliver.action_mailer reçoit les clés usuelles sans contenu"),
    garde: "CourrierSansContenuDansLesJournaux — destinataire neutre",
    fichier: COUCHE,
    avant: 'to: ["courrier@coffre.invalid"]',
    apres: "to: []",
    epreuves: [EPREUVE_RAILS],
  },
  {
    nom: "un abonné peut employer la date neutralisée",
    filtre: nomExact("un abonné à deliver.action_mailer reçoit les clés usuelles sans contenu"),
    garde: "CourrierSansContenuDansLesJournaux — date neutre",
    fichier: COUCHE,
    avant: "date: Time.utc(1970)",
    apres: "date: nil",
    epreuves: [EPREUVE_RAILS],
  },
  {
    nom: "une conversion HTML vide signale la perte de contenu",
    filtre: nomExact("une conversion HTML vide signale la perte de contenu"),
    garde: "DepotCourriels — perte de contenu HTML",
    fichier: DEPOT,
    avant: '        retraits << "contenu" if texte.strip.empty?\n',
    apres: "",
  },
].map((mutation) => ({ epreuves: [EPREUVE_COUCHE], ...mutation }));

const CONTROLE = "tools/build-reference-image/guest/controle_du_coffre.py";
const EPREUVE_CONTROLE = "tests/unit/guest-controle-du-coffre.test.mjs";
const LECTURE_COURRIELS = [
  {
    nom: "une adresse de fichier ne peut pas servir d'identifiant de courriel",
    filtre: nomExact(
      "le contrôle lit un identifiant stable, sans divulguer le contenu ni suivre les liens",
    ),
    garde: "courriels-lire — validation de l'identifiant",
    fichier: CONTROLE,
    avant: '    if op == "courriels-lire" and (',
    apres: "    if False and (",
  },
  {
    nom: "un message symbolique ne donne pas accès à sa cible",
    filtre: nomExact(
      "le contrôle lit un identifiant stable, sans divulguer le contenu ni suivre les liens",
    ),
    garde: "courriels-lire — refus des liens symboliques",
    fichier: CONTROLE,
    avant: "os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK",
    apres: "os.O_RDONLY | os.O_NONBLOCK",
  },
  {
    nom: "un lien physique ne permet pas de lire un fichier hors de la boîte",
    filtre: nomExact(
      "le contrôle lit un identifiant stable, sans divulguer le contenu ni suivre les liens",
    ),
    garde: "courriels-lire — refus des liens physiques",
    fichier: CONTROLE,
    avant: "stat.S_ISREG(etat.st_mode) and etat.st_nlink == 1",
    apres: "stat.S_ISREG(etat.st_mode)",
  },
  {
    nom: "le pont refuse un message trop grand",
    filtre: nomExact("une réponse CTL transporte exactement les 64 Kio du message"),
    garde: "courriels-lire — plafond du message émis",
    fichier: CONTROLE,
    avant: "    if len(message) > TAILLE_COURRIEL:",
    apres: "    if False:",
  },
  {
    nom: "un dossier partiellement vidé ne peut pas être confirmé vide",
    filtre: nomExact(
      "le contrôle lit un identifiant stable, sans divulguer le contenu ni suivre les liens",
    ),
    garde: "courriels-vider — échec de la suppression",
    fichier: CONTROLE,
    avant: "                os.unlink(nom, dir_fd=dossier)",
    apres: "                pass",
  },
].map((mutation) => ({ ...mutation, epreuves: [EPREUVE_CONTROLE] }));

export const MUTATIONS = Object.freeze([
  ...REPLI,
  ...ELAGAGE,
  ...REFUS,
  ...COUTURES,
  ...COURRIELS,
  ...LECTURE_COURRIELS,
]);

function rapporter({ resultats }, json) {
  if (json) {
    process.stdout.write(`${JSON.stringify({ resultats }, null, 2)}\n`);
    return resultats;
  }
  for (const resultat of resultats) {
    const verdict = resultat.tue ? "TUÉ" : resultat.applicable ? "SURVIVANT" : "NON APPLICABLE";
    process.stdout.write(`[${verdict}] ${resultat.nom}\n        garde : ${resultat.garde}\n`);
    if (resultat.raison) process.stdout.write(`        ${resultat.raison}\n`);
  }
  const tues = resultats.filter(({ tue }) => tue).length;
  process.stdout.write(`\n${tues}/${resultats.length} mutants tués.\n`);
  return resultats;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const resultats = rapporter(
    campagneDeMutation({ mutations: MUTATIONS, etiquette: "environnement-hebergeur" }),
    process.argv.includes("--json"),
  );
  process.exitCode = resultats.every(({ tue }) => tue) ? 0 : 1;
}
