#!/usr/bin/env node
// CAMPAGNE DE MUTATION du VÉRIFICATEUR de la distribution signée (#347, tranche 2 ; ADR 0059 §§ 2, 7, 9).
//
//     node tools/muter-gardes-distribution-signee.mjs [--json]
//
// Le moteur est celui de `tools/moteur-de-mutation.mjs`. Ce fichier ne tient que sa TABLE : les gardes du
// substitut cryptographique (`crypto-sigstore-synchrone.mjs`), de la lecture DER, du classement « racine
// dépassée » (`racine-sigstore.mjs`), du vérificateur (`verificateur-sigstore.mjs`) et de la composition
// (`distribution-signee.mjs`), chacune RETIRÉE ou inversée DANS LE SOURCE ; l'épreuve NOMMÉE qui la porte
// doit rougir. Les épreuves rejouent de VRAIS bundles Sigstore (provenances npm) : aucune n'est textuelle.
//
// ## Règle des mutants
//
// Zéro mutant pertinent survivant. Un mutant est tué s'il rougit une épreuve NOMMÉE. Un mutant allégué
// ÉQUIVALENT exige une preuve ; il n'y en a AUCUN dans cette table : tous sont tués.
//
// ## Ce que la campagne ne mesure pas
//
//  - le module VENDU (`vendor/sigstore/verificateur-sigstore.mjs`) : c'est du code tiers, épinglé par
//    empreinte et reconstruit par `tests/unit/vendor-sigstore.test.mjs` ; on n'y mute rien ;
//  - la vérification dans un vrai navigateur (Firefox, WebKit) : hors périmètre de cette tranche.

import { fileURLToPath } from "node:url";

import { campagneDeMutation } from "./moteur-de-mutation.mjs";

const CRYPTO = "src/coquille/crypto-sigstore-synchrone.mjs";
const DER = "src/coquille/der-sigstore.mjs";
const EGALITE = "src/coquille/egalite-profonde-sigstore.mjs";
const RACINE = "src/coquille/racine-sigstore.mjs";
const VERIFICATEUR = "src/coquille/verificateur-sigstore.mjs";
const DISTRIBUTION = "src/coquille/distribution-signee.mjs";

const T = {
  crypto: "tests/unit/coquille-crypto-sigstore.test.mjs",
  egalite: "tests/unit/coquille-egalite-profonde-sigstore.test.mjs",
  racine: "tests/unit/coquille-racine-sigstore.test.mjs",
  verificateur: "tests/unit/coquille-verificateur-sigstore.test.mjs",
  distribution: "tests/unit/coquille-distribution-signee.test.mjs",
};

/** `avant` doit apparaître EXACTEMENT UNE FOIS dans son fichier. */
export const MUTATIONS = Object.freeze([
  // --- Le substitut synchrone de node:crypto --------------------------------------------------------
  {
    nom: "S1 · ECDSA : un S haut est refusé (lowS: true)",
    garde: "verify — lowS: false",
    fichier: CRYPTO,
    avant: "      lowS: false,\n",
    apres: "      lowS: true,\n",
    epreuves: [T.crypto],
  },
  {
    nom: "S2 · ECDSA : le condensé est haché une seconde fois (prehash: true)",
    garde: "verify — prehash: false",
    fichier: CRYPTO,
    avant: "      prehash: false,\n",
    apres: "      prehash: true,\n",
    epreuves: [T.crypto],
  },
  {
    nom: "S3 · ECDSA : sans algorithme, plus de repli sur SHA-256",
    garde: "verify — (hache ?? sha256)",
    fichier: CRYPTO,
    avant: "    const condense = (hache ?? sha256)(donnees);\n",
    apres: "    const condense = (hache ?? sha384)(donnees);\n",
    epreuves: [T.crypto],
  },
  {
    nom: "S4 · Ed25519 : un encodage non canonique est accepté (ZIP-215)",
    garde: "verify — zip215: false",
    fichier: CRYPTO,
    avant: "{ zip215: false }",
    apres: "{ zip215: true }",
    epreuves: [T.crypto],
  },
  {
    nom: "S5 · Ed25519 : un algorithme de hachage nommé est accepté",
    garde: "verify — Ed25519 sans pré-hachage",
    fichier: CRYPTO,
    avant: "      if (hache !== null) return false;\n",
    apres: "",
    epreuves: [T.crypto],
  },
  {
    nom: "S6 · RSA et courbes inconnues ne sont plus refusées d'emblée",
    garde: "verify — type ec, courbe connue, hash connu",
    fichier: CRYPTO,
    avant:
      '    if (interne.type !== "ec" || interne.courbe === null || hache === undefined) return false;\n',
    apres: '    if (interne.type === "rsa") return true;\n',
    epreuves: [T.crypto],
  },
  {
    nom: "S7 · verify rend true quand la vérification lève",
    garde: "verify — échec fermé",
    fichier: CRYPTO,
    avant: "  } catch {\n    return false;\n  }\n}\n\n/** `crypto.createHash",
    apres: "  } catch {\n    return true;\n  }\n}\n\n/** `crypto.createHash",
    epreuves: [T.crypto],
  },
  {
    nom: "S9 · un SPKI suivi d'octets en trop est lu",
    garde: "lireSpki — racine.fin === spki.length",
    fichier: CRYPTO,
    avant:
      '  if (racine.tag !== TAG_SEQUENCE || racine.fin !== spki.length) throw new Error("SPKI invalide");\n',
    apres: '  if (racine.tag !== TAG_SEQUENCE) throw new Error("SPKI invalide");\n',
    epreuves: [T.crypto],
  },
  {
    nom: "S10 · l'algorithme de clé inconnu n'est plus refusé",
    garde: "lireSpki — algorithme de clé non géré",
    fichier: CRYPTO,
    avant: '  if (type !== OID_EC) throw new Error("algorithme de clé publique non géré");\n',
    apres: "",
    epreuves: [T.crypto],
  },
  {
    nom: "S11 · createHash accepte un algorithme inconnu",
    garde: "createHash — SHA-2 seulement",
    fichier: CRYPTO,
    avant: '  if (typeof algorithme !== "string" || !Object.hasOwn(HACHAGES, algorithme)) {\n',
    apres: "  if (false) {\n",
    epreuves: [T.crypto],
  },
  {
    nom: "S12 · timingSafeEqual ne compare plus que le dernier octet",
    garde: "timingSafeEqual — tous les octets",
    fichier: CRYPTO,
    avant: "difference |= a[i] ^ b[i];",
    apres: "difference = a[i] ^ b[i];",
    epreuves: [T.crypto],
  },
  {
    nom: "S13 · timingSafeEqual accepte deux longueurs différentes",
    garde: "timingSafeEqual — longueurs",
    fichier: CRYPTO,
    avant: '  if (a.length !== b.length) throw new RangeError("longueurs différentes");\n',
    apres: "",
    epreuves: [T.crypto],
  },
  {
    nom: "S14 · l'export d'une clé accepte n'importe quel format",
    garde: "KeyObject.export — der/spki seulement",
    fichier: CRYPTO,
    avant: '    if (options?.format !== "der" || options?.type !== "spki" || spki === null) {\n',
    apres: "    if (spki === null) {\n",
    epreuves: [T.crypto],
  },
  {
    nom: "S17 · un BIT STRING SPKI à bits inutilisés non nuls est lu",
    garde: "lireSpki — bits inutilisés = 0",
    fichier: CRYPTO,
    avant: '  if (spki[bits.debutContenu] !== 0) throw new Error("SPKI invalide");\n',
    apres: "",
    epreuves: [T.crypto],
  },
  {
    nom: "S15 · l'égalité profonde ignore le prototype",
    garde: "isDeepStrictEqual — prototypes",
    fichier: EGALITE,
    avant: "  if (Object.getPrototypeOf(a) !== Object.getPrototypeOf(b)) return false;\n",
    apres: "",
    epreuves: [T.egalite],
  },
  {
    nom: "S16 · l'égalité profonde ignore les clés en plus",
    garde: "isDeepStrictEqual — nombre de clés",
    fichier: EGALITE,
    avant: "  if (clesA.length !== clesB.length) return false;\n",
    apres: "",
    epreuves: [T.egalite],
  },
  // --- DER ------------------------------------------------------------------------------------------
  {
    nom: "L1 · DER : une longueur qui dépasse le contenu est lue",
    garde: "lireTLV — fin > octets.length",
    fichier: DER,
    avant: '  if (fin > octets.length) throw new Error("DER tronqué");\n',
    apres: "",
    epreuves: [T.racine],
  },
  {
    nom: "L2 · DER : une longueur indéfinie (0x80) est lue",
    garde: "lireTLV — longueur invalide",
    fichier: DER,
    avant: "    if (nombre === 0 || nombre > 4 || debutContenu + nombre > octets.length) {\n",
    apres: "    if (nombre > 4 || debutContenu + nombre > octets.length) {\n",
    epreuves: [T.racine],
  },
  {
    nom: "L3 · DER : une chaîne UTF8 plus courte que sa valeur est lue",
    garde: "lireChaineUtf8 — tlv.fin === octets.length",
    fichier: DER,
    avant: "    if (tlv.tag !== TAG_UTF8_STRING || tlv.fin !== octets.length) return null;\n",
    apres: "    if (tlv.tag !== TAG_UTF8_STRING) return null;\n",
    epreuves: [T.racine],
  },
  {
    nom: "L4 · DER : une PrintableString passe pour une UTF8String",
    garde: "lireChaineUtf8 — tag 0x0c",
    fichier: DER,
    avant: "    if (tlv.tag !== TAG_UTF8_STRING || tlv.fin !== octets.length) return null;\n",
    apres: "    if (tlv.fin !== octets.length) return null;\n",
    epreuves: [T.racine],
  },
  {
    nom: "L5 · DER : un OID à dernier arc tronqué est lu",
    garde: "lireOID — arc tronqué",
    fichier: DER,
    avant: '  if (contenu[contenu.length - 1] & 0x80) throw new Error("OID tronqué");\n',
    apres: "",
    epreuves: [T.racine],
  },
  {
    nom: "L6 · DER : un arc d'OID non minimal (0x80 en tête) est lu",
    garde: "lireOID — arc minimal",
    fichier: DER,
    avant:
      '    if (debutDeSousIdentifiant && octet === 0x80) throw new Error("OID non minimal");\n',
    apres: "",
    epreuves: [T.racine],
  },
  {
    nom: "L7 · DER : un arc d'OID supérieur à 2³² − 1 est lu",
    garde: "lireOID — arc borné",
    fichier: DER,
    avant: '    if (valeur > ARC_MAXIMAL) throw new Error("OID démesuré");\n',
    apres: "",
    epreuves: [T.racine],
  },
  {
    nom: "L8 · DER : le premier arc 2.x est lu comme 1.x",
    garde: "lireOID — deux premiers arcs",
    fichier: DER,
    avant: "premier < 80 ? 1 : 2",
    apres: "premier < 80 ? 1 : 1",
    epreuves: [T.racine],
  },
  // --- Le classement « racine dépassée » ------------------------------------------------------------
  {
    nom: "R1 · racine : une AC qui ne commence qu'après le bundle est valide",
    garde: "estValide — instant < début",
    fichier: RACINE,
    avant: "  if (!Number.isFinite(debut) || instant < debut) return false;\n",
    apres: "  if (!Number.isFinite(debut)) return false;\n",
    epreuves: [T.racine, T.verificateur],
  },
  {
    nom: "R2 · racine : la borne de fin n'est plus incluse",
    garde: "estValide — instant <= fin",
    fichier: RACINE,
    avant: "  return Number.isFinite(fin) && instant <= fin;\n",
    apres: "  return Number.isFinite(fin) && instant < fin;\n",
    epreuves: [T.racine],
  },
  {
    nom: "R3 · racine : une fin illisible vaut « sans fin »",
    garde: "estValide — fin finie",
    fichier: RACINE,
    avant: "  return Number.isFinite(fin) && instant <= fin;\n",
    apres: "  return !(instant > fin);\n",
    epreuves: [T.racine],
  },
  {
    nom: "R4 · racine : l'instant pris est le plus récent des entrées Rekor",
    garde: "raisonDeRacineDepassee — instant le plus ancien",
    fichier: RACINE,
    avant: "  const instant = Math.min(...instants);\n",
    apres: "  const instant = Math.max(...instants);\n",
    epreuves: [T.racine],
  },
  {
    nom: "R5 · racine : l'absence d'AC n'est plus un retard",
    garde: "raisonDeRacineDepassee — AC",
    fichier: RACINE,
    avant:
      "  if (!Array.isArray(autorites) || !autorites.some((ac) => estValide(ac?.validFor, instant))) {\n",
    apres: "  if (false) {\n",
    epreuves: [T.racine, T.verificateur],
  },
  {
    nom: "R6 · racine : le journal Rekor inconnu n'est plus un retard",
    garde: "raisonDeRacineDepassee — Rekor",
    fichier: RACINE,
    avant: "  if (!idsRekor.some((id) => journalConnu(racine.tlogs, id, instant))) {\n",
    apres: "  if (false) {\n",
    epreuves: [T.racine, T.verificateur],
  },
  {
    nom: "R7 · racine : le journal CT inconnu n'est plus un retard",
    garde: "raisonDeRacineDepassee — CT",
    fichier: RACINE,
    avant:
      "  if (idsCT.length > 0 && !idsCT.some((id) => journalConnu(racine.ctlogs, id, instant))) {\n",
    apres: "  if (false) {\n",
    epreuves: [T.racine, T.verificateur],
  },
  {
    nom: "R8 · racine : sans SCT lisible, le journal CT est quand même reproché",
    garde: "raisonDeRacineDepassee — idsCT.length > 0",
    fichier: RACINE,
    avant: "  if (idsCT.length > 0 && !idsCT.some(",
    apres: "  if (!idsCT.some(",
    epreuves: [T.racine],
  },
  {
    nom: "R9 · racine : la validité du journal n'est plus examinée",
    garde: "journalConnu — validFor",
    fichier: RACINE,
    avant:
      "    journaux.some((j) => j?.logId?.keyId === id && estValide(j?.publicKey?.validFor, instant))\n",
    apres: "    journaux.some((j) => j?.logId?.keyId === id)\n",
    epreuves: [T.racine, T.verificateur],
  },
  {
    nom: "R10 · racine : l'identifiant du journal n'est plus comparé",
    garde: "journalConnu — logId",
    fichier: RACINE,
    avant:
      "    journaux.some((j) => j?.logId?.keyId === id && estValide(j?.publicKey?.validFor, instant))\n",
    apres: "    journaux.some((j) => estValide(j?.publicKey?.validFor, instant))\n",
    epreuves: [T.racine, T.verificateur],
  },
  {
    nom: "R11 · racine : un SCT trop court pour porter un identifiant est lu",
    garde: "idsDeJournauxDuSCT — taille",
    fichier: RACINE,
    avant: "    if (taille < 1 + TAILLE_ID_JOURNAL || debut + taille > liste.length) break;\n",
    apres: "    if (debut + taille > liste.length) break;\n",
    epreuves: [T.racine],
  },
  // --- Le vérificateur ------------------------------------------------------------------------------
  {
    nom: "V1 · une racine incomplète est utilisée (some au lieu de every)",
    garde: "racineBienFormee — trois listes",
    fichier: VERIFICATEUR,
    avant: '["certificateAuthorities", "tlogs", "ctlogs"].every(',
    apres: '["certificateAuthorities", "tlogs", "ctlogs"].some(',
    epreuves: [T.verificateur],
  },
  {
    nom: "V2 · un bundle sans la promesse OU sans la preuve d'inclusion est accepté",
    garde: "raisonDeForme — SET ET preuve",
    fichier: VERIFICATEUR,
    avant: "estUnObjet(e?.inclusionPromise) && estUnObjet(e?.inclusionProof)",
    apres: "estUnObjet(e?.inclusionPromise) || estUnObjet(e?.inclusionProof)",
    epreuves: [T.verificateur],
  },
  {
    nom: "V3 · un bundle sans entrée Rekor passe la forme",
    garde: "raisonDeForme — entrées non vides",
    fichier: VERIFICATEUR,
    avant: "    entrees.length > 0 &&\n",
    apres: "",
    epreuves: [T.verificateur],
  },
  {
    nom: "V4 · le type d'enveloppe n'est plus exigé",
    garde: "raisonDeForme — application/vnd.in-toto+json",
    fichier: VERIFICATEUR,
    avant:
      '  if (brut.dsseEnvelope?.payloadType !== TYPE_ENVELOPPE) return "enveloppe-in-toto-attendue";\n',
    apres: "",
    epreuves: [T.verificateur],
  },
  {
    nom: "V5 · un bundle à clé publique passe la forme",
    garde: "raisonDeForme — certificat Fulcio",
    fichier: VERIFICATEUR,
    avant:
      "  if (!estUnObjet(materiel?.certificate) && !estUnObjet(materiel?.x509CertificateChain)) {\n",
    apres: "  if (false) {\n",
    epreuves: [T.verificateur],
  },
  {
    nom: "V6 · le SCT n'est plus exigé (ctlogThreshold: 0)",
    garde: "Verifier — ctlogThreshold: 1",
    fichier: VERIFICATEUR,
    avant: "      ctlogThreshold: 1,\n",
    apres: "      ctlogThreshold: 0,\n",
    epreuves: [T.verificateur],
  },
  {
    nom: "V7 · l'entrée Rekor n'est plus exigée (tlogThreshold: 0)",
    garde: "Verifier — tlogThreshold: 1",
    fichier: VERIFICATEUR,
    avant: "      tlogThreshold: 1,\n",
    apres: "      tlogThreshold: 0,\n",
    epreuves: [T.verificateur],
  },
  {
    nom: "V8 · l'horodatage n'est plus exigé (timestampThreshold: 0)",
    garde: "Verifier — timestampThreshold: 1",
    fichier: VERIFICATEUR,
    avant: "      timestampThreshold: 1,\n",
    apres: "      timestampThreshold: 0,\n",
    epreuves: [T.verificateur],
  },
  {
    nom: "V9 · un échec de la bibliothèque est toujours une racine dépassée",
    garde: "refusDeVerification — signature invalide",
    fichier: VERIFICATEUR,
    avant: '    ? refuser(C.distributionNonSignee, "signature-invalide")\n',
    apres: '    ? refuser(C.racineDeConfianceDepassee, "signature-invalide")\n',
    epreuves: [T.verificateur],
  },
  {
    nom: "V10 · deux extensions de même OID : la première est crue",
    garde: "valeurDExtension — une seule occurrence",
    fichier: VERIFICATEUR,
    avant: "  return trouvees.length === 1 ? lireChaineUtf8(trouvees[0].value) : null;\n",
    apres: "  return trouvees.length >= 1 ? lireChaineUtf8(trouvees[0].value) : null;\n",
    epreuves: [T.verificateur],
  },
  {
    nom: "V11 · l'identifiant numérique du dépôt est lu dans l'extension 1.17",
    garde: "OID — idDepot (1.15)",
    fichier: VERIFICATEUR,
    avant: '  idDepot: "1.3.6.1.4.1.57264.1.15",\n',
    apres: '  idDepot: "1.3.6.1.4.1.57264.1.17",\n',
    epreuves: [T.verificateur],
  },
  {
    nom: "V12 · la référence est lue dans l'extension 1.6 (non DER) au lieu de 1.14",
    garde: "OID — reference (1.14)",
    fichier: VERIFICATEUR,
    avant: '  reference: "1.3.6.1.4.1.57264.1.14",\n',
    apres: '  reference: "1.3.6.1.4.1.57264.1.6",\n',
    epreuves: [T.verificateur],
  },
  {
    nom: "V13 · l'URL du dépôt est lue dans l'extension 1.18",
    garde: "OID — urlDepot (1.12)",
    fichier: VERIFICATEUR,
    avant: '  urlDepot: "1.3.6.1.4.1.57264.1.12",\n',
    apres: '  urlDepot: "1.3.6.1.4.1.57264.1.18",\n',
    epreuves: [T.verificateur],
  },
  {
    nom: "V14 · le runner est lu dans l'extension 1.10",
    garde: "OID — runner (1.11)",
    fichier: VERIFICATEUR,
    avant: '  runner: "1.3.6.1.4.1.57264.1.11",\n',
    apres: '  runner: "1.3.6.1.4.1.57264.1.10",\n',
    epreuves: [T.verificateur],
  },
  {
    nom: "V15 · le Build Signer URI est lu dans l'extension 1.18",
    garde: "OID — buildSignerUri (1.9)",
    fichier: VERIFICATEUR,
    avant: '  buildSignerUri: "1.3.6.1.4.1.57264.1.9",\n',
    apres: '  buildSignerUri: "1.3.6.1.4.1.57264.1.18",\n',
    epreuves: [T.verificateur],
  },
  {
    nom: "V16 · l'émetteur est lu dans l'extension 1.1",
    garde: "OID — emetteur (1.8)",
    fichier: VERIFICATEUR,
    avant: '  emetteur: "1.3.6.1.4.1.57264.1.8",\n',
    apres: '  emetteur: "1.3.6.1.4.1.57264.1.1",\n',
    epreuves: [T.verificateur],
  },
  {
    nom: "V17 · un énoncé d'un autre type passe pour un in-toto v1",
    garde: "sujetsDeLEnonce — _type",
    fichier: VERIFICATEUR,
    avant: "      enonce?._type !== TYPE_ENONCE ||\n",
    apres: "",
    epreuves: [T.verificateur],
  },
  {
    nom: "V18 · un énoncé sans sujet passe",
    garde: "sujetsDeLEnonce — au moins un sujet",
    fichier: VERIFICATEUR,
    avant: "      enonce.subject.length === 0\n",
    apres: "      false\n",
    epreuves: [T.verificateur],
  },
  {
    nom: "V19 · une promesse d'inclusion `null` passe pour présente",
    garde: "raisonDeForme — promesse objet non nul",
    fichier: VERIFICATEUR,
    avant: "estUnObjet(e?.inclusionPromise)",
    apres: "e?.inclusionPromise !== undefined",
    epreuves: [T.verificateur],
  },
  {
    nom: "V20 · une preuve d'inclusion `null` passe pour présente",
    garde: "raisonDeForme — preuve objet non nul",
    fichier: VERIFICATEUR,
    avant: "estUnObjet(e?.inclusionProof)",
    apres: "e?.inclusionProof !== undefined",
    epreuves: [T.verificateur],
  },
  {
    nom: "V21 · un certificat `null` passe pour un certificat",
    garde: "raisonDeForme — certificat objet non nul",
    fichier: VERIFICATEUR,
    avant: "!estUnObjet(materiel?.certificate) && !estUnObjet(materiel?.x509CertificateChain)",
    apres: "materiel?.certificate === undefined && materiel?.x509CertificateChain === undefined",
    epreuves: [T.verificateur],
  },
  {
    nom: "V22 · `estUnObjet` accepte `null`",
    garde: "estUnObjet — non nul",
    fichier: VERIFICATEUR,
    avant: '  valeur !== null && typeof valeur === "object"',
    apres: '  typeof valeur === "object"',
    epreuves: [T.verificateur],
  },
  {
    nom: "V23 · `estUnObjet` accepte un tableau",
    garde: "estUnObjet — pas un tableau",
    fichier: VERIFICATEUR,
    avant: 'typeof valeur === "object" && !Array.isArray(valeur);',
    apres: 'typeof valeur === "object";',
    epreuves: [T.verificateur],
  },
  // --- La composition -------------------------------------------------------------------------------
  {
    nom: "C1 · le sujet n'est plus lié aux octets reçus",
    garde: "verifierDistributionSignee — sujet",
    fichier: DISTRIBUTION,
    avant: "  if (!(await unSujetNommeCesOctets(crypto.sujets, octets))) {\n",
    apres: "  if (false) {\n",
    epreuves: [T.distribution],
  },
  {
    nom: "C2 · un sujet sans empreinte connue correspond à tout",
    garde: "unSujetNommeCesOctets — au moins une empreinte",
    fichier: DISTRIBUTION,
    avant: "    return connues.length > 0 && connues.every(",
    apres: "    return connues.every(",
    epreuves: [T.distribution],
  },
  {
    nom: "C3 · une seule des empreintes nommées suffit",
    garde: "unSujetNommeCesOctets — toutes concordent",
    fichier: DISTRIBUTION,
    avant: "connues.every((algo) => sujet.digest[algo] === calculees[algo])",
    apres: "connues.some((algo) => sujet.digest[algo] === calculees[algo])",
    epreuves: [T.distribution],
  },
  {
    nom: "C4 · l'identité de l'éditeur n'est plus liée",
    garde: "verifierDistributionSignee — identité",
    fichier: DISTRIBUTION,
    avant:
      "  if (!identite.ok && !versionSansDescripteur) return refuser(identite.code, identite.raison);\n",
    apres: "",
    epreuves: [T.distribution],
  },
  {
    nom: "C5 · un descripteur illisible masque n'importe quel refus d'identité",
    garde: "verifierDistributionSignee — versionSansDescripteur",
    fichier: DISTRIBUTION,
    avant:
      '  const versionSansDescripteur = descripteur === null && identite.raison === "version-tag";\n',
    apres: "  const versionSansDescripteur = descripteur === null;\n",
    epreuves: [T.distribution],
  },
  {
    nom: "C6 · un descripteur illisible est accepté",
    garde: "verifierDistributionSignee — descripteur-illisible",
    fichier: DISTRIBUTION,
    avant:
      '  if (descripteur === null) return refuser(C.distributionNonSignee, "descripteur-illisible");\n',
    apres: "",
    epreuves: [T.distribution],
  },
  {
    nom: "C7 · le plancher signé n'est plus appliqué",
    garde: "verifierDistributionSignee — plancher",
    fichier: DISTRIBUTION,
    avant: "  if (!plancher.ok) {\n",
    apres: "  if (false) {\n",
    epreuves: [T.distribution],
  },
  {
    nom: "C8 · le plancher vu n'est pas transmis (rejeu accepté)",
    garde: "verifierDistributionSignee — plancherVu",
    fichier: DISTRIBUTION,
    avant: "    plancherVu,\n    plancherDescripteur: descripteur.plancher,\n",
    apres: "    plancherVu: null,\n    plancherDescripteur: descripteur.plancher,\n",
    epreuves: [T.distribution],
  },
  {
    nom: "C9 · le plancher du descripteur signé est ignoré",
    garde: "verifierDistributionSignee — plancher du descripteur",
    fichier: DISTRIBUTION,
    avant: "    plancherDescripteur: descripteur.plancher,\n",
    apres: "    plancherDescripteur: null,\n",
    epreuves: [T.distribution],
  },
  {
    nom: "C10 · un refus cryptographique est ignoré",
    garde: "verifierDistributionSignee — cryptographie d'abord",
    fichier: DISTRIBUTION,
    avant: "  if (!crypto.ok) return refuser(crypto.code, crypto.raison);\n",
    apres: "",
    epreuves: [T.distribution],
  },
  {
    nom: "C11 · le nouveau plancher n'est pas rendu",
    garde: "verifierDistributionSignee — nouveauPlancher",
    fichier: DISTRIBUTION,
    avant: "    nouveauPlancher: plancher.nouveauPlancher,\n  });\n}",
    apres: "    nouveauPlancher: null,\n  });\n}",
    epreuves: [T.distribution],
  },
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
    campagneDeMutation({
      mutations: MUTATIONS,
      etiquette: "distribution-signee",
      avecModules: true,
    }),
    process.argv.includes("--json"),
  );
  process.exitCode = resultats.every(({ tue }) => tue) ? 0 : 1;
}
