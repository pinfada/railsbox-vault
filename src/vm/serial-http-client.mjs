// Client HTTP au-dessus du pont série `@VLT1`. Le guest de l'image de référence n'a pas de réseau
// émulé : une requête vers Rails traverse ttyS0 sous forme de lignes ASCII, dont le codec vit dans
// `serial-protocol.mjs`. Ce module y ajoute la seule chose que le codec ne porte pas : la CONDUITE
// d'un échange — ouverture, acquittement de chaque tranche de corps, clôture, puis attente de la
// réponse, avec un délai de garde.
//
// Il ne connaît ni v86 ni Node : il reçoit une fonction `send(ligne)` et se nourrit du texte série
// par `ingest(texte)`. Le harnais Node du boot de référence et le Worker de la preuve de reprise
// (#7) partagent ainsi exactement le même code d'échange, vérifiable sans démarrer de VM.
//
// Depuis #349 (ADR 0058), il porte aussi le canal de CONTRÔLE (`@VLT1 CTL`) et la BARRIÈRE : après
// la restauration d'un instantané distribué, aucune requête ne part tant que les crochets qui
// rendent le coffre unique n'ont pas été joués.

import { CODES_REFUS_COQUILLE } from "../coquille/refus-de-coquille.mjs";
import {
  CODE_HTTP_SERIE_INVALIDE,
  PLAFOND_TRAME_HTTP_OCTETS,
  base64Depuis,
  construireTramesRequete,
  creerAssembleurLignes,
  creerAssembleurReponses,
  decouperReponseHttp,
} from "./serial-protocol.mjs";

/** Délai de garde par défaut d'une requête, en millisecondes. */
export const DEFAULT_REQUEST_TIMEOUT_MS = 120_000;

const CODE_TRAME_INVALIDE = "VAULT_SERIE_TRAME_INVALIDE";

function erreurSerie(code, message) {
  return Object.assign(new Error(message), { code });
}

/** Le code d'une requête refusée par la barrière. */
export const CODE_REQUETE_RETENUE = "VAULT_REQUETE_AVANT_REENSEMENCEMENT";

/** Le refus d'une requête présentée pendant la barrière. Typé : la coquille le reconnaît. */
function requeteRetenue(methode, chemin) {
  return Object.assign(
    new Error(
      `Requête ${methode} ${chemin} refusée : le coffre restauré n'est pas encore réensemencé, aucune requête n'atteint Rails avant ses crochets.`,
    ),
    { code: CODE_REQUETE_RETENUE },
  );
}

/** Traduit les motifs du codec en erreurs locales de code et de texte fixes. */
function erreurDuPont(evenement) {
  if (evenement.refusDuPont) {
    return erreurSerie(
      "VAULT_SERIE_PONT_REFUS",
      `le pont a refusé la requête : ${evenement.libelle} (code ${evenement.code})`,
    );
  }
  if (evenement.libelle === "reponse-trop-grande") {
    return erreurSerie(CODES_REFUS_COQUILLE.reponseHttpTropGrande, "Réponse HTTP trop grande.");
  }
  return erreurSerie(CODE_TRAME_INVALIDE, "Trame de réponse série mal formée.");
}

/** Possède les attentes et leurs tampons jusqu'à leur règlement. */
function creerEchanges() {
  const enAttente = new Map();
  const reponses = creerAssembleurReponses((id) => enAttente.get(id)?.plafond);

  /** Un seul règlement libère la minuterie, l'assemblage et l'envoi éventuellement suspendu. */
  function terminer(id, erreur, reponse) {
    const attente = enAttente.get(id);
    if (attente === undefined) return;
    enAttente.delete(id);
    clearTimeout(attente.minuterie);
    reponses.abandonner(id);
    attente.acquitter?.();
    if (erreur) attente.reject(erreur);
    else attente.resolve(reponse);
  }

  function echanger(id, delaiMs, libelle, plafond, emettre) {
    let emission;
    const resultat = new Promise((resolve, reject) => {
      const attente = {
        resolve,
        reject,
        plafond,
        acquitter: null,
        minuterie: setTimeout(() => {
          terminer(id, new Error(`aucune réponse à ${libelle} en ${delaiMs} ms`));
        }, delaiMs),
      };
      enAttente.set(id, attente);
      const echecEnvoi = () =>
        terminer(id, erreurSerie("VAULT_SERIE_ENVOI_ROMPU", "Envoi série interrompu."));
      try {
        emission = emettre(attente)?.catch(echecEnvoi);
      } catch {
        echecEnvoi();
      }
    });
    return resultat.finally(() => emission);
  }

  return { enAttente, reponses, terminer, echanger };
}

/** Distribue les événements série aux demandes correspondantes. */
function creerLectureSerie({ enAttente, reponses, terminer, onLog, onHttpResponse }) {
  function lireLigne(ligne) {
    const evenement = reponses.traiterLigne(ligne);
    if (evenement === null) return;
    if (evenement.type === "journal") {
      onLog(evenement.texte);
      return;
    }
    const attente = enAttente.get(evenement.id);
    if (attente === undefined) return;
    if (evenement.type === "ack") {
      attente.acquitter?.();
      return;
    }
    if (evenement.type === "erreur") {
      terminer(evenement.id, erreurDuPont(evenement));
      return;
    }

    let reponse;
    try {
      reponse = decouperReponseHttp(evenement.octets);
    } catch {
      terminer(evenement.id, erreurSerie(CODE_HTTP_SERIE_INVALIDE, "Réponse HTTP mal formée."));
      return;
    }
    terminer(evenement.id, null, reponse);
    if (evenement.id.startsWith("r")) onHttpResponse();
  }

  return creerAssembleurLignes(lireLigne, (prefixe) => {
    const correspondance = /^@VLT1 (?:ACK|RSB|DAT|END|ERR) ([cr]\d+)(?: |\r|$)/.exec(prefixe);
    if (correspondance !== null) {
      terminer(
        correspondance[1],
        erreurSerie(CODE_TRAME_INVALIDE, "Trame de réponse série trop longue."),
      );
    }
  });
}

/**
 * @param {{ send: (ligne: string) => void, onLog?: (texte: string) => void,
 *           onHttpResponse?: () => void }} options
 *   `send` émet une ligne (sans le `\n` final, ajouté ici) vers le guest.
 */
export function createSerialHttpClient({ send, onLog = () => {}, onHttpResponse = () => {} }) {
  if (typeof send !== "function") {
    throw new TypeError("createSerialHttpClient exige une fonction send.");
  }

  const { enAttente, reponses, terminer, echanger } = creerEchanges();
  let compteur = 0;
  /** La barrière : tant qu'elle est posée, aucune trame REQ ne part. Les trames CTL passent. */
  let retenu = false;

  const lignes = creerLectureSerie({ enAttente, reponses, terminer, onLog, onHttpResponse });

  return {
    /** Nourrit le client d'un fragment de texte série déjà décodé. */
    ingest(texte) {
      lignes.ajouter(texte);
    },

    /** Nombre de requêtes encore en vol. */
    pendingCount() {
      return enAttente.size;
    },

    /** Total des octets réservés pour les réponses partielles en vol. */
    bufferedResponseBytes() {
      return reponses.octetsEnAttente();
    },

    /** POSE la barrière : toute requête est refusée, sans qu'une trame ne parte. */
    retenir() {
      retenu = true;
    },

    /** LÈVE la barrière. Seul le dernier crochet après restauration l'appelle. */
    liberer() {
      retenu = false;
    },

    estRetenu() {
      return retenu;
    },

    /**
     * Émet une trame de CONTRÔLE `@VLT1 CTL` et rend le JSON du guest après un succès HTTP.
     *
     * @param {string} op @param {Record<string, unknown>} [args]
     * @param {{ timeoutMs?: number }} [reglages]
     */
    async controle(op, args = {}, { timeoutMs = DEFAULT_REQUEST_TIMEOUT_MS } = {}) {
      const identifiant = `c${(compteur += 1)}`;
      const charge = base64Depuis(new TextEncoder().encode(JSON.stringify({ op, ...args })));
      const reponse = await echanger(
        identifiant,
        timeoutMs,
        `CTL ${op}`,
        PLAFOND_TRAME_HTTP_OCTETS,
        () => {
          send(`@VLT1 CTL ${identifiant} ${charge}\n`);
        },
      );
      if (reponse.statut !== 200) {
        throw erreurSerie("VAULT_SERIE_CONTROLE_REFUSE", "Le pont a refusé le contrôle.");
      }
      try {
        return JSON.parse(new TextDecoder().decode(reponse.corps));
      } catch {
        throw erreurSerie("VAULT_SERIE_JSON_INVALIDE", "Réponse de contrôle JSON illisible.");
      }
    },

    /**
     * Émet une requête HTTP et rend la réponse décodée.
     *
     * @param {string} methode
     * @param {string} chemin
     * @param {{ headers?: [string, string][], body?: Uint8Array | null, timeoutMs?: number, maxResponseBytes?: number }} [reglages]
     * @returns {Promise<{ statut: number, message: string, entetes: Record<string, string>, corps: Uint8Array }>}
     */
    async request(methode, chemin, reglages = {}) {
      if (retenu) throw requeteRetenue(methode, chemin);
      const identifiant = `r${(compteur += 1)}`;
      const delaiMs = reglages.timeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;
      const trames = construireTramesRequete(identifiant, {
        method: methode,
        path: chemin,
        headers: reglages.headers ?? [
          ["Host", "127.0.0.1"],
          ["Accept", "application/json"],
          ["User-Agent", "railsbox-vault-reprise"],
        ],
        body: reglages.body ?? null,
      });

      const maximum = reglages.maxResponseBytes ?? PLAFOND_TRAME_HTTP_OCTETS;
      if (!Number.isSafeInteger(maximum) || maximum < 0) {
        throw new TypeError("Plafond de trame HTTP invalide.");
      }
      const plafond = Math.min(maximum, PLAFOND_TRAME_HTTP_OCTETS);
      return echanger(identifiant, delaiMs, `${methode} ${chemin}`, plafond, async (attente) => {
        send(`${trames.ouverture}\n`);
        for (const tranche of trames.tranches) {
          if (!enAttente.has(identifiant)) return;
          await new Promise((resolve) => {
            attente.acquitter = resolve;
            send(`${tranche}\n`);
          });
          attente.acquitter = null;
        }
        if (enAttente.has(identifiant)) send(`${trames.cloture}\n`);
      });
    },
  };
}
