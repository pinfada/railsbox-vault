#!/usr/bin/env node
// CAMPAGNE DE MUTATION de l'outillage de CI (#328, relecture 3 de #329) : un mutant par garde de
// `tools/attestations-ci.mjs` (le vérificateur des lots et des tranches), du refus des tranches et des
// tables vides (`tools/moteur-de-mutation.mjs`) et du refus des sélections et campagnes vides
// (`tools/rejouer-les-campagnes.mjs`). Un vérificateur que rien ne fait rougir, ce n'est pas un garde.
//
//     node tools/muter-gardes-outillage-ci.mjs [--json]

import { fileURLToPath } from "node:url";

import { campagneDeMutation } from "./moteur-de-mutation.mjs";

const ATTESTATIONS = "tools/attestations-ci.mjs";
const MOTEUR = "tools/moteur-de-mutation.mjs";
const LANCEUR = "tools/rejouer-les-campagnes.mjs";
const E_ATTESTATIONS = "tests/unit/attestations-ci.test.mjs";
const LIMITES = "tools/publier-limites-hebergeur.mjs";
const ENVOI = "tools/publier-envoi.mjs";
const IMAGE = "tools/publier-image.mjs";
const PUBLIER = "tools/publier.mjs";
const E_LIMITES = "tests/unit/publication-limites-hebergeur.test.mjs";
const E_ENVOI = "tests/unit/publication-envoi.test.mjs";
const E_IMAGE = "tests/unit/publication-image.test.mjs";
const PUBLICATION = ".github/workflows/publication.yml";
const GARDE_ENV = "tools/publier-garde-environnement.mjs";
const E_WORKFLOW_ENVOI = "tests/unit/workflows-publication-envoi.test.mjs";
const E_GARDE_ENV = "tests/unit/publication-garde-environnement.test.mjs";
const E_REPARTITION = "tests/unit/campagnes-de-mutation-repartition.test.mjs";
const DISTRIBUTION = "tools/publier-distribution-signee.mjs";
const WORKFLOW_TIERS = ".github/workflows/ouvrir-dans-un-coffre.yml";
const E_DISTRIBUTION = "tests/unit/publication-distribution-signee.test.mjs";
const E_WORKFLOWS_SIGNES = "tests/unit/workflows-distribution-signee.test.mjs";

/** `avant` doit apparaître EXACTEMENT UNE FOIS dans le fichier (le moteur refuse sinon). */
export const MUTATIONS = Object.freeze([
  {
    nom: "un lot hors de 1..N est inattendu",
    garde: "verifierMutations — la borne haute du numéro de lot",
    fichier: ATTESTATIONS,
    avant: " || a.lot > LOTS.length || a.sur !== LOTS.length",
    apres: " || a.sur !== LOTS.length",
    epreuves: [E_ATTESTATIONS],
  },
  {
    nom: "un lot absent est un écart",
    garde: "verifierMutations — attestation absente",
    fichier: ATTESTATIONS,
    avant: "if (trouvees.length === 0) ecarts.push(`lot ${i} : attestation absente.`);",
    apres: "if (false) ecarts.push(`lot ${i} : attestation absente.`);",
    epreuves: [E_ATTESTATIONS],
  },
  {
    nom: "un lot en double est un écart",
    garde: "verifierMutations — attestation présente plusieurs fois",
    fichier: ATTESTATIONS,
    avant: "if (trouvees.length > 1)\n      ecarts.push(`lot ${i} :",
    apres: "if (trouvees.length > 99)\n      ecarts.push(`lot ${i} :",
    epreuves: [E_ATTESTATIONS],
  },
  {
    nom: "un lot qui n'a pas joué ses entrées est refusé",
    garde: "verifierMutations — entrées jouées égales à LOTS",
    fichier: ATTESTATIONS,
    avant: "if (JSON.stringify(a.entrees) !== JSON.stringify(LOTS[i - 1])) {",
    apres: "if (false) {",
    epreuves: [E_ATTESTATIONS],
  },
  {
    nom: "un lot sans aucun mutant est vide",
    garde: "verifierMutations — compte du lot non vide",
    fichier: ATTESTATIONS,
    avant: "const vide = !(a.mutants > 0) || ",
    apres: "const vide = ",
    epreuves: [E_ATTESTATIONS],
  },
  {
    nom: "une campagne sans mutant dans un lot non vide est vide",
    garde: "verifierMutations — compte de CHAQUE entrée non vide",
    fichier: ATTESTATIONS,
    avant: " || (a.campagnes ?? []).some((c) => !(c.mutants > 0));",
    apres: ";",
    epreuves: [E_ATTESTATIONS],
  },
  {
    nom: "le `ok` global d'un lot en échec est refusé",
    garde: "verifierMutations — a.ok",
    fichier: ATTESTATIONS,
    avant: "if (a.ok !== true) ecarts.push(`lot ${i} : en échec.`);",
    apres: "if (false) ecarts.push(`lot ${i} : en échec.`);",
    epreuves: [E_ATTESTATIONS],
  },
  {
    nom: "un survivant est refusé",
    garde: "verifierMutations — survivants",
    fichier: ATTESTATIONS,
    avant: "if (a.survivants > 0 || (a.campagnes ?? []).some((c) => c.survivants > 0)) {",
    apres: "if (false) {",
    epreuves: [E_ATTESTATIONS],
  },
  {
    nom: "les tués du lot égalent ses mutants",
    garde: "verifierMutations — tués ≠ mutants du lot",
    fichier: ATTESTATIONS,
    avant: "if (a.tues !== a.mutants) ecarts.push(",
    apres: "if (false) ecarts.push(",
    epreuves: [E_ATTESTATIONS],
  },
  {
    nom: "chaque campagne doit avoir réussi",
    garde: "verifierMutations — c.ok de chaque campagne",
    fichier: ATTESTATIONS,
    avant: "if (c.ok !== true) ecarts.push(",
    apres: "if (false) ecarts.push(",
    epreuves: [E_ATTESTATIONS],
  },
  {
    nom: "chaque campagne a tué tous ses mutants",
    garde: "verifierMutations — tués ≠ mutants par campagne",
    fichier: ATTESTATIONS,
    avant: "if (c.tues !== c.mutants) {",
    apres: "if (false) {",
    epreuves: [E_ATTESTATIONS],
  },
  {
    nom: "les comptes d'une campagne se tiennent",
    garde: "verifierMutations — tués + survivants = mutants par campagne",
    fichier: ATTESTATIONS,
    avant: "if (c.mutants !== c.tues + c.survivants) {",
    apres: "if (false) {",
    epreuves: [E_ATTESTATIONS],
  },
  {
    nom: "les comptes du lot égalent la somme des campagnes",
    garde: "verifierMutations — somme des comptes par campagne",
    fichier: ATTESTATIONS,
    avant:
      'a.mutants !== somme("mutants") ||\n      a.tues !== somme("tues") ||\n      a.survivants !== somme("survivants")',
    apres: "false",
    epreuves: [E_ATTESTATIONS],
  },
  {
    nom: "une tranche navigateur hors de 1..N est inattendue",
    garde: "verifierNavigateur — la borne haute du numéro de tranche",
    fichier: ATTESTATIONS,
    avant: "      a.tranche > TRANCHES_NAVIGATEUR ||\n",
    apres: "",
    epreuves: [E_ATTESTATIONS],
  },
  {
    nom: "une tranche navigateur absente est un écart",
    garde: "verifierNavigateur — attestation absente",
    fichier: ATTESTATIONS,
    avant: "if (trouvees.length === 0) ecarts.push(`tranche ${i} : attestation absente.`);",
    apres: "if (false) ecarts.push(`tranche ${i} : attestation absente.`);",
    epreuves: [E_ATTESTATIONS],
  },
  {
    nom: "une tranche navigateur en double est un écart",
    garde: "verifierNavigateur — attestation présente plusieurs fois",
    fichier: ATTESTATIONS,
    avant: "if (trouvees.length > 1)\n      ecarts.push(`tranche ${i} :",
    apres: "if (trouvees.length > 99)\n      ecarts.push(`tranche ${i} :",
    epreuves: [E_ATTESTATIONS],
  },
  {
    nom: "une tranche navigateur sans épreuve réussie est vide",
    garde: "verifierNavigateur — attendus > 0",
    fichier: ATTESTATIONS,
    avant: "if (!(a.attendus > 0)) ecarts.push(",
    apres: "if (false) ecarts.push(",
    epreuves: [E_ATTESTATIONS],
  },
  {
    nom: "une épreuve navigateur en échec est refusée",
    garde: "verifierNavigateur — inattendus",
    fichier: ATTESTATIONS,
    avant: "if (a.inattendus > 0) ecarts.push(",
    apres: "if (false) ecarts.push(",
    epreuves: [E_ATTESTATIONS],
  },
  {
    nom: "une reprise navigateur est refusée",
    garde: "verifierNavigateur — flaky",
    fichier: ATTESTATIONS,
    avant: "if (a.flaky > 0) ecarts.push(",
    apres: "if (false) ecarts.push(",
    epreuves: [E_ATTESTATIONS],
  },
  {
    nom: "un rapport Playwright sans stats est refusé",
    garde: "attestationNavigateur — pas de `stats`",
    fichier: ATTESTATIONS,
    avant: 'if (!stats) throw new Error("rapport Playwright illisible : pas de `stats`.");',
    apres: "",
    epreuves: [E_ATTESTATIONS],
  },
  {
    nom: "un dossier d'attestations illisible fait échouer le CLI",
    garde: "principal — le catch de lireDossier",
    fichier: ATTESTATIONS,
    avant:
      "console.error(`Dossier d'attestations illisible : ${erreur.message}`);\n      return 1;",
    apres:
      "console.error(`Dossier d'attestations illisible : ${erreur.message}`);\n      return 0;",
    epreuves: [E_ATTESTATIONS],
  },
  {
    nom: "des écarts font sortir le CLI en code 1",
    garde: "principal — le code de sortie de verifier",
    fichier: ATTESTATIONS,
    avant: "return ecarts.length === 0 ? 0 : 1;",
    apres: "return 0;",
    epreuves: [E_ATTESTATIONS],
  },
  {
    nom: "une table de mutations vide est refusée",
    garde: "filtrerParTranche — table vide",
    fichier: MOTEUR,
    avant: 'if (mutations.length === 0) throw new Error("table de mutations vide',
    apres: 'if (false) throw new Error("table de mutations vide',
    epreuves: [E_REPARTITION],
  },
  {
    nom: "une tranche i > n est invalide",
    garde: "filtrerParTranche — i ≤ n",
    fichier: MOTEUR,
    avant: "if (!lue || i > n) {",
    apres: "if (!lue) {",
    epreuves: [E_REPARTITION],
  },
  {
    nom: "une tranche valide mais vide est refusée",
    garde: "filtrerParTranche — tranche vide",
    fichier: MOTEUR,
    avant: "if (retenues.length === 0) {",
    apres: "if (false) {",
    epreuves: [E_REPARTITION],
  },
  {
    nom: "une liste de campagnes vide est refusée",
    garde: "selectionner — --campagnes vide",
    fichier: LANCEUR,
    avant: "if (noms.length === 0) throw",
    apres: "if (false) throw",
    epreuves: [E_REPARTITION],
  },
  {
    nom: "une campagne qui ne rend aucun mutant échoue",
    garde: "jouer — résultats vides",
    fichier: LANCEUR,
    avant: "if (resultats.length === 0) {",
    apres: "if (false) {",
    epreuves: [E_ATTESTATIONS],
  },
  {
    nom: "limites — 25 Mio pile passe (borne par fichier)",
    garde: "mesurerLesLimites — octets par fichier",
    fichier: LIMITES,
    avant: "      if (octets > profil.octetsParFichier) {",
    apres: "      if (octets >= profil.octetsParFichier) {",
    epreuves: [E_LIMITES],
  },
  {
    nom: "limites — 20 000 fichiers pile passe",
    garde: "mesurerLesLimites — nombre de fichiers",
    fichier: LIMITES,
    avant: "fichiers.length > profil.fichiers",
    apres: "fichiers.length >= profil.fichiers",
    epreuves: [E_LIMITES],
  },
  {
    nom: "limites — 100 règles pile passe",
    garde: "mesurerLesLimites — règles _headers",
    fichier: LIMITES,
    avant: "regles.length > profil.reglesHeaders",
    apres: "regles.length >= profil.reglesHeaders",
    epreuves: [E_LIMITES],
  },
  {
    nom: "limites — les en-têtes indentés ne sont pas des règles",
    garde: "reglesDuFichierHeaders — lignes indentées",
    fichier: LIMITES,
    avant: " && !/^\\s/.test(ligne)",
    apres: "",
    epreuves: [E_LIMITES],
  },
  {
    nom: "limites — une ligne _headers trop longue dépasse",
    garde: "mesurerLesLimites — longueur de ligne",
    fichier: LIMITES,
    avant: "if (ligne.length > profil.longueurLigneHeaders) {",
    apres: "if (false) {",
    epreuves: [E_LIMITES],
  },
  {
    nom: "limites — netlify avertit au-delà de 10 Mio",
    garde: "mesurerLesLimites — avertissement",
    fichier: LIMITES,
    avant: "if (octets > profil.avertirAuDela) {",
    apres: "if (false) {",
    epreuves: [E_LIMITES],
  },
  {
    nom: "--verifier rend 7 sur un dépassement",
    garde: "verdictDesLimites — code dédié",
    fichier: PUBLIER,
    avant: "if (resultat.depassements.length === 0) return CODES.conforme;",
    apres: "return CODES.conforme;",
    epreuves: [E_LIMITES],
  },
  {
    nom: "--verifier transmet le profil à la vérification",
    garde: "principal — profil de --verifier",
    fichier: PUBLIER,
    avant: "return verifier(resolve(aVerifier), { tolererIncomplet, profil });",
    apres: "return verifier(resolve(aVerifier), { tolererIncomplet, profil: null });",
    epreuves: [E_LIMITES],
  },
  {
    nom: "envoi — des secrets absents n'envoient pas",
    garde: "decider — secrets manquants",
    fichier: ENVOI,
    avant: "if (manquants.length > 0) {",
    apres: "if (false) {",
    epreuves: [E_ENVOI],
  },
  {
    nom: "envoi — --repetition n'envoie jamais",
    garde: "decider — répétition demandée",
    fichier: ENVOI,
    avant: "if (!envoyer) {",
    apres: "if (false) {",
    epreuves: [E_ENVOI],
  },
  {
    nom: "envoi — un dépassement refuse l'envoi réel",
    garde: "principal — refus avant wrangler",
    fichier: ENVOI,
    avant: "  if (depassements > 0) {\n    process.stderr.write(",
    apres: "  if (false) {\n    process.stderr.write(",
    epreuves: [E_ENVOI],
  },
  {
    nom: "envoi — wrangler est épinglé à une version exacte",
    garde: "VERSION_DE_WRANGLER",
    fichier: ENVOI,
    avant: 'export const VERSION_DE_WRANGLER = "4.168.0";',
    apres: 'export const VERSION_DE_WRANGLER = "latest";',
    epreuves: [E_ENVOI],
  },
  {
    nom: "envoi — un nom de projet douteux est refusé",
    garde: "commandeDeWrangler — nom de projet",
    fichier: ENVOI,
    avant: 'if (!NOM_DE_PROJET.test(projet ?? "")) {',
    apres: "if (false) {",
    epreuves: [E_ENVOI],
  },
  {
    nom: "image — une taille qui diverge du descripteur est refusée",
    garde: "copierLImage — taille",
    fichier: IMAGE,
    avant: "if (metadonnees.size !== fichier.octets) {",
    apres: "if (false) {",
    epreuves: [E_IMAGE],
  },
  {
    nom: "image — une empreinte de boot qui diverge est refusée",
    garde: "copierLImage — empreinte",
    fichier: IMAGE,
    avant: "if (mesure !== fichier.sha256) {",
    apres: "if (false) {",
    epreuves: [E_IMAGE],
  },
  {
    nom: "image — un artefact nommé et absent est refusé",
    garde: "copierLImage — présence",
    fichier: IMAGE,
    avant: "if (!metadonnees?.isFile()) {",
    apres: "if (false) {",
    epreuves: [E_IMAGE],
  },
  {
    nom: "workflow — deployer exige l'environnement production",
    garde: "deployer — environnement",
    fichier: PUBLICATION,
    avant: "    environment: production\n",
    apres: "",
    epreuves: [E_WORKFLOW_ENVOI],
  },
  {
    nom: "workflow — deployer ne part que sur `envoyer`",
    garde: "deployer — inerte par défaut",
    fichier: PUBLICATION,
    avant: "    if: ${{ inputs.envoyer }}\n",
    apres: "    if: ${{ true }}\n",
    epreuves: [E_WORKFLOW_ENVOI],
  },
  {
    nom: "workflow — la répétition à blanc ne porte aucun secret",
    garde: "repetition — pas de secret",
    fichier: PUBLICATION,
    avant:
      "      VAULT_PROJET_COQUILLE: ${{ inputs.projet-pages-coquille || 'projet-coquille-a-definir' }}",
    apres:
      "      VAULT_PROJET_COQUILLE: ${{ inputs.projet-pages-coquille || 'projet-coquille-a-definir' }}\n      CLOUDFLARE_API_TOKEN: ${{ secrets.CLOUDFLARE_API_TOKEN }}",
    epreuves: [E_WORKFLOW_ENVOI],
  },
  {
    nom: "workflow — la chaîne construit AVEC l'image",
    garde: "publier — --avec-image",
    fichier: PUBLICATION,
    avant: "            --avec-image \\\n",
    apres: "",
    epreuves: [E_WORKFLOW_ENVOI],
  },
  {
    nom: "workflow — wrangler n'est appelé que par l'outil",
    garde: "deployer — wrangler direct",
    fichier: PUBLICATION,
    avant: "          node tools/publier-envoi-pages-r2.mjs --envoyer artifacts/pages-r2 \\\n",
    apres:
      "          npx wrangler pages deploy x\n          node tools/publier-envoi-pages-r2.mjs --envoyer artifacts/pages-r2 \\\n",
    epreuves: [E_WORKFLOW_ENVOI],
  },
  {
    nom: "workflow — la garde de l'environnement précède l'envoi",
    garde: "deployer — garde supprimée",
    fichier: PUBLICATION,
    avant:
      "          node tools/publier-garde-environnement.mjs environnement.json approbations.json\n",
    apres: "          true\n",
    epreuves: [E_WORKFLOW_ENVOI],
  },
  {
    nom: "workflow — l'E2E compare l'image à l'arbre du job",
    garde: "publier — VAULT_ARBRE_PUBLIE",
    fichier: PUBLICATION,
    avant: "          VAULT_ARBRE_PUBLIE: artifacts/publication/coquille\n",
    apres: "",
    epreuves: [E_WORKFLOW_ENVOI],
  },
  {
    nom: "garde — un environnement sans relecteur est refusé",
    garde: "relecteursRequis — type de règle",
    fichier: GARDE_ENV,
    avant: 'regle?.type === "required_reviewers"',
    apres: 'regle?.type !== "wait_timer"',
    epreuves: [E_GARDE_ENV],
  },
  {
    nom: "garde — une réponse illisible est refusée",
    garde: "garde — échec fermé",
    fichier: GARDE_ENV,
    avant: "if (relecteursRequis(environnement) < 1) {",
    apres: "if (environnement !== null && relecteursRequis(environnement) < 1) {",
    epreuves: [E_GARDE_ENV],
  },
  {
    nom: "envoi — le profil d'envoi n'est pas un choix",
    garde: "principal — --profil refusé",
    fichier: ENVOI,
    avant: 'if (argv.includes("--profil")) {',
    apres: "if (false) {",
    epreuves: [E_ENVOI],
  },
  {
    nom: "envoi — un échec d'envoi n'est pas un succès",
    garde: "principal — statut de wrangler",
    fichier: ENVOI,
    avant: "if (fils.status !== 0) return CODES_ENVOI.echec;",
    apres: "",
    epreuves: [E_ENVOI],
  },
  {
    nom: "image — l'empreinte décompressée est vérifiée",
    garde: "copierLImage — empreinte décompressée",
    fichier: IMAGE,
    avant: "mesure.sha256 !== fichier.decompresse.sha256",
    apres: "false",
    epreuves: [E_IMAGE],
  },
  {
    nom: "image — la vérification décompressée a lieu pour chaque morceau gzip",
    garde: "copierLImage — décompression",
    fichier: IMAGE,
    avant: "if (fichier.decompresse !== null) {",
    apres: "if (false) {",
    epreuves: [E_IMAGE],
  },
  {
    nom: "image — le paquet précédent est publié ET vérifié",
    garde: "fichiersDeLImage — précédent",
    fichier: IMAGE,
    avant:
      "if (descripteur.precedent !== undefined) liste.push(servi(descripteur.precedent.paquet));",
    apres: "",
    epreuves: [E_IMAGE],
  },
  {
    nom: "workflow — la lecture des approbations qui échoue refuse",
    garde: "deployer — approbations: échec fermé",
    fichier: PUBLICATION,
    avant: "|| echo '[]' > approbations.json",
    apres:
      '|| echo \'[{"state":"approved","environments":[{"name":"production"}]}]\' > approbations.json',
    epreuves: [E_WORKFLOW_ENVOI],
  },
  {
    nom: "workflow — la garde lit les approbations de CE run",
    garde: "deployer — approbations ignorées",
    fichier: PUBLICATION,
    avant: "environnement.json approbations.json\n",
    apres: "environnement.json environnement.json\n",
    epreuves: [E_WORKFLOW_ENVOI],
  },
  {
    nom: "workflow — le job ne reçoit aucune permission de plus",
    garde: "deployer — permissions",
    fichier: PUBLICATION,
    avant: "    environment: production\n",
    apres: "    environment: production\n    permissions:\n      contents: write\n",
    epreuves: [E_WORKFLOW_ENVOI],
  },
  {
    nom: "garde — une approbation doit être `approved`",
    garde: "approbationDeCeRun — état",
    fichier: GARDE_ENV,
    avant: 'approbation?.state === "approved" &&',
    apres: "true &&",
    epreuves: [E_GARDE_ENV],
  },
  {
    nom: "garde — l'approbation vise production",
    garde: "approbationDeCeRun — environnement",
    fichier: GARDE_ENV,
    avant: "({ name }) => name === nomDEnvironnement",
    apres: "() => true",
    epreuves: [E_GARDE_ENV],
  },
  {
    nom: "garde — l'absence d'approbation refuse",
    garde: "garde — approbation de ce run",
    fichier: GARDE_ENV,
    avant: 'if (!approbationDeCeRun(approbations, "production")) {',
    apres: "if (false) {",
    epreuves: [E_GARDE_ENV],
  },
  {
    nom: "garde — un fichier d'approbations absent refuse",
    garde: "garde — approbations absentes",
    fichier: GARDE_ENV,
    avant:
      "const approbations = fichierApprobations === undefined ? null : lireJson(fichierApprobations);",
    apres:
      'const approbations = fichierApprobations === undefined ? [{ state: "approved", environments: [{ name: "production" }] }] : lireJson(fichierApprobations);',
    epreuves: [E_GARDE_ENV],
  },
  {
    nom: "image — des déclarations contradictoires sont refusées",
    garde: "fichiersDeLImage — contradiction",
    fichier: IMAGE,
    avant: "if (deja !== undefined && deja !== signature) {",
    apres: "if (false) {",
    epreuves: [E_IMAGE],
  },
  {
    nom: "image — la contradiction porte sur l'empreinte décompressée",
    garde: "fichiersDeLImage — signature sans empreinte",
    fichier: IMAGE,
    avant: "JSON.stringify([fichier.octets, fichier.sha256, fichier.decompresse])",
    apres: "JSON.stringify([fichier.octets, fichier.sha256])",
    epreuves: [E_IMAGE],
  },
  {
    nom: "image — la contradiction porte sur la taille servie",
    garde: "fichiersDeLImage — signature sans taille",
    fichier: IMAGE,
    avant: "JSON.stringify([fichier.octets, fichier.sha256, fichier.decompresse])",
    apres: "JSON.stringify([fichier.sha256, fichier.decompresse])",
    epreuves: [E_IMAGE],
  },
  {
    nom: "distribution — la signature attend la preuve de démarrage",
    garde: "distribution-signee — dépendance publier",
    fichier: PUBLICATION,
    avant: "    needs: [audits, image, publier]\n",
    apres: "    needs: [audits, image]\n",
    epreuves: [E_WORKFLOWS_SIGNES],
  },
  {
    nom: "distribution — la signature exige une approbation humaine",
    garde: "distribution-signee — environnement protégé",
    fichier: PUBLICATION,
    avant: "    environment: distribution-signee\n",
    apres: "",
    epreuves: [E_WORKFLOWS_SIGNES],
  },
  {
    nom: "distribution — la signature refuse un dépôt tiers",
    garde: "distribution-signee — dépôt de référence",
    fichier: PUBLICATION,
    avant: '"$GITHUB_REPOSITORY" != "pinfada/railsbox-vault" ||\n                ',
    apres: "",
    epreuves: [E_WORKFLOWS_SIGNES],
  },
  {
    nom: "distribution — la signature refuse une branche",
    garde: "distribution-signee — type de ref",
    fichier: PUBLICATION,
    avant: '"$GITHUB_REF_TYPE" != tag || ',
    apres: "",
    epreuves: [E_WORKFLOWS_SIGNES],
  },
  {
    nom: "distribution — la signature refuse un commit explicite",
    garde: "distribution-signee — commit vide",
    fichier: PUBLICATION,
    avant: ' || -n "$COMMIT_DEMANDE" ]]; then',
    apres: " ]]; then",
    epreuves: [E_WORKFLOWS_SIGNES],
  },
  {
    nom: "distribution — un commit explicite fait échouer le job image",
    garde: "image — statut de la garde",
    fichier: PUBLICATION,
    avant:
      '          if [[ -n "$COMMIT_DEMANDE" ]]; then\n            echo "Lancer Publication sur l\'étiquette, sans saisir de commit." >&2\n            exit 1',
    apres:
      '          if [[ -n "$COMMIT_DEMANDE" ]]; then\n            echo "Lancer Publication sur l\'étiquette, sans saisir de commit." >&2\n            exit 0',
    epreuves: [E_WORKFLOWS_SIGNES],
  },
  {
    nom: "distribution — le workflow des forks exclut le dépôt de référence",
    garde: "fabrication — dépôt tiers",
    fichier: WORKFLOW_TIERS,
    avant: "    if: github.repository != 'pinfada/railsbox-vault'\n",
    apres: "",
    epreuves: [E_WORKFLOWS_SIGNES],
  },
  {
    nom: "distribution — les permissions de signature sont fermées",
    garde: "distribution — permissions",
    fichier: WORKFLOW_TIERS,
    avant: "      attestations: write\n      pages: write\n",
    apres: "      attestations: write\n      pages: write\n      actions: write\n",
    epreuves: [E_WORKFLOWS_SIGNES],
  },
  {
    nom: "distribution — les octets vérifiés sont déposés sans écriture intermédiaire",
    garde: "distribution — continuité jusqu'à Pages",
    fichier: WORKFLOW_TIERS,
    avant: "          node tools/publier-distribution-signee.mjs verifier\n",
    apres:
      '          node tools/publier-distribution-signee.mjs verifier\n          echo "{}" > site-distribution/artifacts/application.json\n',
    epreuves: [E_WORKFLOWS_SIGNES],
  },
  {
    nom: "distribution — le contexte exige un dépôt admis par le relais",
    garde: "contexteDePublication — dépôt",
    fichier: DISTRIBUTION,
    avant: "    !estUnDepotDeDistribution(depot) ||\n",
    apres: "",
    epreuves: [E_DISTRIBUTION],
  },
  {
    nom: "distribution — le contexte exige un idDepot valable",
    garde: "contexteDePublication — grammaire idDepot",
    fichier: DISTRIBUTION,
    avant: "    !estUnIdentifiantDeDepot(env.GITHUB_REPOSITORY_ID) ||\n",
    apres: "",
    epreuves: [E_DISTRIBUTION],
  },
  {
    nom: "distribution — le contexte exige l'idDepot épinglé de référence",
    garde: "contexteDePublication — égalité idDepot",
    fichier: DISTRIBUTION,
    avant: "    env.GITHUB_REPOSITORY_ID !== epinglage.idDepot ||\n",
    apres: "",
    epreuves: [E_DISTRIBUTION],
  },
  {
    nom: "distribution — le contexte exige un tag SemVer",
    garde: "contexteDePublication — tag",
    fichier: DISTRIBUTION,
    avant: "    !estUnTagValide(tag) ||\n",
    apres: "",
    epreuves: [E_DISTRIBUTION],
  },
  {
    nom: "distribution — le contexte exige une ref qui désigne ce tag",
    garde: "contexteDePublication — ref",
    fichier: DISTRIBUTION,
    avant: "    reference !== `refs/tags/${tag}` ||\n",
    apres: "",
    epreuves: [E_DISTRIBUTION],
  },
  {
    nom: "distribution — le contexte exige le workflow prévu pour ce dépôt et ce tag",
    garde: "contexteDePublication — workflow ref",
    fichier: DISTRIBUTION,
    avant: "    env.GITHUB_WORKFLOW_REF !== `${depot}/${epinglage.workflow}@${reference}`\n",
    apres: "    false\n",
    epreuves: [E_DISTRIBUTION],
  },
  {
    nom: "distribution — la vérification exige le préfixe du dépôt signé",
    garde: "verifierDistribution — préfixe du relais",
    fichier: DISTRIBUTION,
    avant: "    prefixeAttendu: prefixeDuDepot(depot),\n",
    apres: "    prefixeAttendu: descripteur.prefixeDesArtefacts,\n",
    epreuves: [E_DISTRIBUTION],
  },
  {
    nom: "distribution — latest.json doit correspondre à la version signée",
    garde: "verifierDistribution — cohérence du pointeur",
    fichier: DISTRIBUTION,
    avant: "  if (latest !== `${JSON.stringify(pointeurLatest(verdict.version, tag))}\\n`) {",
    apres: "  if (false) {",
    epreuves: [E_DISTRIBUTION],
  },
]);

function principal() {
  const { resultats } = campagneDeMutation({ mutations: MUTATIONS, etiquette: "outillage-ci" });
  if (process.argv.includes("--json")) {
    console.log(JSON.stringify({ resultats }, null, 2));
  } else {
    for (const resultat of resultats) {
      console.log(`${resultat.tue ? "TUÉ    " : "SURVIT "} ${resultat.nom} — ${resultat.garde}`);
      if (resultat.raison !== null) console.log(`         ${resultat.raison}`);
    }
    const survivants = resultats.filter((resultat) => !resultat.tue).length;
    console.log(`\n${resultats.length - survivants}/${resultats.length} mutants tués.`);
  }
  process.exit(resultats.some((resultat) => !resultat.tue) ? 1 : 0);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) principal();
