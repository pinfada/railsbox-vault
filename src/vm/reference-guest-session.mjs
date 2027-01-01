// Session de guest de l'IMAGE DE RÉFÉRENCE (#5) pilotée par le pont série HTTP `@VLT1`.
//
// C'est la pièce que la reprise (#7) ajoute aux acquis : le harnais Node du boot de référence
// (`tools/vm/boot-reference.mjs`) sert des disques URL en LECTURE et n'installe aucun pont de
// durabilité ; le Worker de la barrière (#14) installe le pont mais boote un guest minimal sur
// `linux4.iso`. Ici les deux se rejoignent : le noyau, l'initrd et le rootfs sont fournis en
// tampons, le DISQUE APPLICATIF (hdb, `/dev/sdb`) est adossé au backend OPFS en écriture par
// l'adaptateur de v86, et le pont de durabilité propage jusqu'à OPFS les barrières `fsync` que
// SQLite et ActiveStorage émettent. Une écriture de Rails atterrit ainsi réellement dans OPFS.
//
// La classe `V86`, les tampons et l'adaptateur sont INJECTÉS : ce module ne sait ni télécharger ni
// ouvrir de handle, ce qui le garde vérifiable sans réseau ni support.

import { JOURNAL_OPERATIONS } from "./block-journal.mjs";
import { creerTamponCompose } from "./instantane/tampon-compose.mjs";
import { estLectureVerifiee } from "./lecture-verifiee.mjs";
import { creerTamponRootfs } from "./instantane/tampon-rootfs.mjs";
import { cadencer } from "./scheduling-loop.mjs";
import { creerCanalParametres } from "./canal-parametres.mjs";
import { createSerialHttpClient } from "./serial-http-client.mjs";
import { DemarrageSansReponse, attendreQueRailsReponde } from "./sonde-de-demarrage.mjs";
import { creerSuiviDActivite } from "./signe-de-vie.mjs";

/**
 * Le SIGNE DE VIE du guest (#351, `signe-de-vie.mjs`) : ses lignes, ses instructions exécutées et
 * les entrées-sorties de son disque de données, que le journal de blocs a comptées.
 */
function suiviDuGuest(lireEmulateur, journal) {
  return creerSuiviDActivite({
    lireInstructions: () => lireEmulateur()?.get_instruction_counter?.() ?? null,
    lireEntreesSorties: () => {
      const comptes = journal?.counts?.() ?? {};
      return (comptes.read ?? 0) + (comptes.write ?? 0) + (comptes.flush ?? 0);
    },
  });
}
import { BRIDGE_MODES, installDurabilityBridge } from "./v86-flush-bridge.mjs";

const POLL_INTERVAL_MS = 20;
const DEFAULT_IDE_TIMEOUT_MS = 60_000;

/** Les lignes du journal applicatif gardées pour dire la cause d'un échec de démarrage (#351). */
const LIGNES_RECENTES_GARDEES = 40;

/**
 * Ce qu'une série de guest jointe à un délai de boot a le droit de peser, en caractères.
 *
 * Le plafond n'est pas là pour économiser : il est là pour qu'une boucle pathologique du guest —
 * un `sh` qui recrache une ligne par milliseconde pendant cinq minutes — ne produise pas un message
 * d'erreur de plusieurs dizaines de mébioctets qu'aucun rapport n'afficherait. Une série d'échec
 * mesurée le 6 septembre 2026 pèse environ 20 000 caractères, boot du noyau compris : le plafond
 * est vingt-cinq fois au-dessus du cas réel, et il est franchi par un défaut, pas par un boot.
 */
export const PLAFOND_SERIE_DU_GUEST = 500_000;

/** Ce que la TÊTE garde quand le plafond est franchi : c'est là que le boot se joue. */
const TETE_SERIE_DU_GUEST = 300_000;

/**
 * Série du guest JOINTE à un délai de boot, en ENTIER tant qu'elle tient sous le plafond.
 *
 * **C'est la correction d'une perte de preuve mesurée sur #165.** La version précédente joignait
 * `transcript.slice(-4000)` : la FIN de la série. Or le mode d'échec observé deux fois — le guest
 * reste à l'invite `(initramfs)` et Rails ne répond jamais — se joue AU DÉBUT, entre l'amorce du
 * noyau et le montage du rootfs ; la fin ne montre que les sondes de santé qui rebondissent sur le
 * shell de secours, c'est-à-dire la conséquence, jamais la cause. Les deux occurrences (runs
 * 34054146291 et 34419243044, tentatives 1) ont rendu 4 152 caractères IDENTIQUES à la numérotation
 * des requêtes près : la fin ne distingue même pas deux scénarios différents.
 *
 * Quand le plafond est franchi, la tête est gardée de préférence à la fin, et ce qui manque est
 * NOMMÉ — un extrait dont on ignore ce qu'il omet vaut à peine mieux que rien.
 *
 * @param {string} transcript
 * @param {{ plafond?: number, tete?: number }} [reglages]
 * @returns {string}
 */
export function serieDeDiagnostic(
  transcript,
  { plafond = PLAFOND_SERIE_DU_GUEST, tete = TETE_SERIE_DU_GUEST } = {},
) {
  const serie = typeof transcript === "string" ? transcript : "";
  if (serie.length <= plafond) return serie;
  const gardeEnTete = Math.min(tete, plafond);
  const gardeEnFin = plafond - gardeEnTete;
  const fin = gardeEnFin === 0 ? "" : serie.slice(serie.length - gardeEnFin);
  return encadrerLaCoupure(serie.slice(0, gardeEnTete), fin, serie.length, plafond);
}

function encadrerLaCoupure(tete, fin, total, plafond) {
  return `${tete}\n[… ${total - plafond} caractères omis : la série pesait ${total} caractères, le plafond en garde ${plafond} …]\n${fin}`;
}

function lireLesCaracteres(tampon, debut, fin) {
  let texte = "";
  for (let index = debut; index < fin; index += 4096) {
    texte += String.fromCharCode(...tampon.subarray(index, Math.min(fin, index + 4096)));
  }
  return texte;
}

/** Garde le début et fait tourner la fin, sans recopier la transcription à chaque octet. */
function creerTranscriptDeDemarrage() {
  const tampon = new Uint16Array(PLAFOND_SERIE_DU_GUEST);
  let total = 0;
  let position = 0;

  return {
    ajouter(fragment) {
      for (let index = 0; index < fragment.length; index += 1) {
        tampon[position] = fragment.charCodeAt(index);
        position += 1;
        if (position === PLAFOND_SERIE_DU_GUEST) position = TETE_SERIE_DU_GUEST;
      }
      total += fragment.length;
    },
    lire() {
      if (total <= PLAFOND_SERIE_DU_GUEST) return lireLesCaracteres(tampon, 0, total);
      const tete = lireLesCaracteres(tampon, 0, TETE_SERIE_DU_GUEST);
      const fin =
        lireLesCaracteres(tampon, position, PLAFOND_SERIE_DU_GUEST) +
        lireLesCaracteres(tampon, TETE_SERIE_DU_GUEST, position);
      return encadrerLaCoupure(tete, fin, total, PLAFOND_SERIE_DU_GUEST);
    },
  };
}

/** Garde les observateurs et leurs données jusqu'à la première réponse de Rails. */
function creerObservateursDuDemarrage({ onSerial, onJournal, activite }) {
  const transcript = creerTranscriptDeDemarrage();
  let pontPret = false;
  let lignesRecentes = [];
  let observateurs = { onSerial, onJournal };

  return {
    serie(fragment) {
      if (observateurs === null) return;
      transcript.ajouter(fragment);
      observateurs.onSerial(fragment);
    },
    journal(texte) {
      if (observateurs === null) return;
      if (texte === "pont serie pret") pontPret = true;
      lignesRecentes = [...lignesRecentes.slice(1 - LIGNES_RECENTES_GARDEES), texte];
      activite.ligne(texte);
      observateurs.onJournal(texte);
    },
    detacher() {
      observateurs = null;
      lignesRecentes = [];
    },
    pontPret: () => pontPret,
    lignes: () => lignesRecentes,
    transcript: transcript.lire,
  };
}

/** Erreur de démarrage portant le journal série pour diagnostic — jamais un échec muet. */
export class BootTimeout extends Error {
  constructor(message, transcript) {
    super(message);
    this.name = "BootTimeout";
    this.transcript = transcript;
  }
}

const asArrayBuffer = (source) =>
  source instanceof ArrayBuffer
    ? source
    : source.buffer.slice(source.byteOffset, source.byteOffset + source.byteLength);

/**
 * Refuse les injections manquantes AVANT de construire quoi que ce soit : une fabrique qui rendrait
 * son contrat sans elles ne romprait qu'au premier appel, loin de l'appelant fautif. Cousue à part
 * de la fabrique (#93) pour que le corps de celle-ci reste une suite de gestes, et non un préambule
 * de contrôles.
 */
function verifierLesInjections({ V86, appAdapter, cmdline }) {
  if (typeof V86 !== "function")
    throw new TypeError("createReferenceGuestSession exige la classe V86.");
  if (!appAdapter)
    throw new TypeError("createReferenceGuestSession exige un adaptateur applicatif.");
  if (typeof cmdline !== "string" || cmdline.length === 0) {
    throw new TypeError("createReferenceGuestSession exige une ligne de commande noyau.");
  }
}

/**
 * CONSTRUIT l'émulateur. Extrait de `boot` (#65) : la déclaration d'une machine — six artefacts,
 * deux disques, quatre périphériques désactivés — n'est pas un enchaînement de décisions, et la
 * mêler au protocole de démarrage rendait `boot` illisible autant que trop longue.
 *
 * `autostart` reste FAUX : la boucle est lancée par `boot`, après le pont et après l'éventuelle
 * restauration. C'est l'ordre qui fait la correction, et le garder ici le rendrait invisible.
 */
function construireEmulateur({ V86, artifacts, wasm, rootfs, appAdapter, cmdline, memoryBytes }) {
  return new V86({
    wasm_fn: async (env) => (await WebAssembly.instantiate(wasm, env)).instance.exports,
    bios: { buffer: asArrayBuffer(artifacts.bios) },
    vga_bios: { buffer: asArrayBuffer(artifacts.vgaBios) },
    bzimage: { buffer: asArrayBuffer(artifacts.kernel) },
    initrd: { buffer: asArrayBuffer(artifacts.initrd) },
    cmdline,
    // hda = disque système composé — partition 1 le rootfs, partition 2 le paquet applicatif — en
    // lecture/écriture ÉPHÉMÈRE : les écritures du guest y restent en RAM, et le tampon n'en publie
    // que le DELTA dans un instantané. hdb = disque de DONNÉES adossé à OPFS, où atterrissent
    // SQLite et les pièces jointes, et lui seul survit au boot à froid (#236, ADR 0041).
    hda: rootfs,
    hdb: appAdapter,
    memory_size: memoryBytes,
    vga_memory_size: 2 * 1024 * 1024,
    autostart: false,
    disable_speaker: true,
    disable_keyboard: true,
    disable_mouse: true,
  });
}

/**
 * Branche le flux série BRUT du guest : le transcript, le repérage des jalons, et le pont `@VLT1`.
 *
 * `onSerial` reçoit les octets tels qu'ils sortent du guest — BIOS, noyau, init —, avant que le
 * pont ne démarre. C'est ce que `onJournal` ne peut pas donner : il ne voit que les lignes
 * applicatives relayées par le pont. Le banc de reprise s'en sert pour horodater les jalons de boot
 * et décomposer le temps de reprise. Aucun effet sur le démarrage.
 */
function brancherLaSerie(emulator, { decoder, onSerial, client, filtrer }) {
  emulator.add_listener("serial0-output-byte", (byte) => {
    const fragment = filtrer(decoder.decode(new Uint8Array([byte]), { stream: true }));
    if (fragment === "") return;
    onSerial(fragment);
    client.ingest(fragment);
  });
}

/** Signale un échec dans restore_state, après la lecture et avant le premier run. */
export class RestaurationInstantaneRefusee extends Error {}

/**
 * RESTAURE un instantané, s'il y en a un à restaurer. Appelée APRÈS le pont et AVANT `run()`.
 *
 *  - après le pont, parce que `restore_state` rend au guest un paquet IDENTIFY déjà lu : le guest
 *    capturé savait son disque en « write back », et un pont posé ensuite n'aurait plus d'IDENTIFY
 *    à corriger ;
 *  - avant `run()`, parce qu'un guest lancé à froid puis écrasé par une restauration aurait battu
 *    pour rien, et la mesure porterait sur deux boots au lieu d'un.
 *
 * `set_state` de l'adaptateur confronte alors la liaison au volume réellement ouvert, avant que la
 * moindre instruction n'ait été exécutée.
 */
async function restaurerSiDemande(emulator, journal, etat) {
  if (etat === null) return;
  try {
    await emulator.restore_state(etat.buffer ?? etat);
  } catch (cause) {
    throw new RestaurationInstantaneRefusee(
      "La restauration a échoué. Rouvrez le coffre pour démarrer à froid.",
      { cause },
    );
  }
  journal.record(JOURNAL_OPERATIONS.mark, { label: "instantane-restaure" });
}

/**
 * Attente CADENCÉE : elle avance depuis la minuterie ET depuis les battements de la boucle
 * d'ordonnancement. Sous un moteur qui affame ses minuteries pendant que la boucle tourne
 * (WebKit, mesuré le 2026-08-26), une attente scrutée par un `setInterval` ne s'exécuterait pas
 * pendant la plage qu'elle borne : un boot qui n'aboutit pas resterait suspendu, sans
 * `BootTimeout` — le silence que #52 combat.
 *
 * Cousue hors de la fabrique (#93). Le journal série est donc lu par `lireTranscript`, et non
 * capturé : il grandit pendant l'attente, et c'est son état À L'INSTANT DU REJET qui doit
 * accompagner l'erreur.
 */
function creerAttenteCadencee({ cadence, lireTranscript }) {
  return (predicate, timeout, description) =>
    new Promise((resolve, reject) => {
      const started = Date.now();
      let fini = false;
      let arreter = () => {};
      const verifier = () => {
        if (fini) return;
        if (predicate()) {
          fini = true;
          arreter();
          resolve();
        } else if (Date.now() - started > timeout) {
          fini = true;
          arreter();
          reject(new BootTimeout(`Délai dépassé : ${description}`, lireTranscript().slice(-4000)));
        }
      };
      arreter = cadence(verifier);
      if (fini) arreter();
    });
}

function adopterDisqueSysteme(artifacts, arreter) {
  const octetsDuDisque = artifacts.disqueSysteme ?? artifacts.rootfs;
  const image =
    octetsDuDisque instanceof Uint8Array
      ? octetsDuDisque
      : new Uint8Array(asArrayBuffer(octetsDuDisque));
  return artifacts.planDisqueSysteme
    ? creerTamponCompose(
        image,
        artifacts.planDisqueSysteme,
        estLectureVerifiee(artifacts.paquet) ? artifacts.paquet : null,
        arreter,
      )
    : creerTamponRootfs(image);
}

const DELAI_DRAIN_FERMETURE_MS = 15_000;

/** Attend que `estAuRepos()` devienne vrai ou que `delaiMs` expire. */
function attendreDrain({ estAuRepos, attentes, delaiMs }) {
  return new Promise((resoudre) => {
    const verifier = () => {
      if (!estAuRepos()) return;
      clearTimeout(minuterie);
      attentes.delete(verifier);
      resoudre(true);
    };
    const minuterie = setTimeout(() => {
      attentes.delete(verifier);
      resoudre(estAuRepos());
    }, delaiMs);
    attentes.add(verifier);
    verifier();
  });
}

/**
 * @param {{
 *   V86: Function,
 *   artifacts: { wasm: BufferSource, bios: BufferSource, vgaBios: BufferSource,
 *                kernel: BufferSource, initrd: BufferSource, disqueSysteme: BufferSource },
 *   appAdapter: object,
 *   journal: import("./block-journal.mjs").BlockJournal,
 *   cmdline: string,
 *   memoryBytes?: number,
 *   mode?: string,
 *   onJournal?: (ligne: string) => void,
 *   onSerial?: (fragment: string) => void,
 * }} options
 */
export function createReferenceGuestSession({
  V86,
  artifacts,
  appAdapter,
  journal,
  cmdline,
  memoryBytes = 512 * 1024 * 1024,
  mode = BRIDGE_MODES.full,
  onJournal = () => {},
  onSerial = () => {},
  boucle = null,
  parametres = null,
  cadence = (rappel) => cadencer(rappel, { periodeMs: POLL_INTERVAL_MS, boucle }),
}) {
  verifierLesInjections({ V86, appAdapter, cmdline });

  let emulator = null;
  let bridge = null;
  // L'état du disque système ne capture que son delta (ADR 0024).
  let disqueSysteme = null;
  // Le SIGNE DE VIE du guest (#351) : un chargement muet de Rails reste vivant.
  const activite = suiviDuGuest(() => emulator, journal);
  const demarrage = creerObservateursDuDemarrage({ onSerial, onJournal, activite });
  const decoder = new TextDecoder("utf-8", { fatal: false });
  let canalParametres = null;
  let requetesEnCours = 0;
  const attentesDeRepos = new Set();
  const estAuRepos = () => client.pendingCount() === 0 && requetesEnCours === 0;
  const client = createSerialHttpClient({
    send: (ligne) => emulator.serial0_send(ligne),
    onHttpResponse: demarrage.detacher,
    onLog: demarrage.journal,
  });

  const wait = creerAttenteCadencee({ cadence, lireTranscript: demarrage.transcript });

  const proteger = (operation) => disqueSysteme?.proteger?.(operation) ?? operation;
  const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  return {
    /**
     * Démarre la VM. Le pont de durabilité est posé AVANT `run()` : le noyau lit le paquet IDENTIFY
     * une seule fois au démarrage, et un pont posé après coup n'obtiendrait aucune barrière.
     */
    async boot({ ideTimeoutMs = DEFAULT_IDE_TIMEOUT_MS, etatARestaurer = null, retenir } = {}) {
      // Les octets du disque système sont ADOPTÉS, non recopiés : l'acquisition vient de les
      // ranger et n'en garde pas d'autre référence. Les recopier coûterait un demi-gibioctet.
      if (emulator !== null || disqueSysteme === null) {
        disqueSysteme = adopterDisqueSysteme(artifacts, () => emulator.stop());
      }
      emulator = construireEmulateur({
        V86,
        artifacts,
        wasm: asArrayBuffer(artifacts.wasm),
        rootfs: disqueSysteme,
        appAdapter,
        cmdline:
          parametres !== null && etatARestaurer === null
            ? cmdline + " vault.parametres=1"
            : cmdline,
        memoryBytes,
      });

      brancherLaSerie(emulator, {
        decoder,
        onSerial: demarrage.serie,
        client,
        filtrer: (fragment) => canalParametres?.filtrer(fragment) ?? fragment,
      });
      await wait(
        () => Boolean(emulator.v86?.cpu?.devices?.ide),
        ideTimeoutMs,
        "initialisation du contrôleur IDE",
      );

      const ideController = emulator.v86.cpu.devices.ide;
      if (parametres !== null && ideController.primary?.slave?.buffer !== appAdapter) {
        throw new Error("Le disque /dev/sdb est dissocié du backend chiffré.");
      }
      bridge = installDurabilityBridge({
        ideController,
        adapter: appAdapter,
        journal,
        mode,
      });

      if (retenir === true) client.retenir();
      await restaurerSiDemande(emulator, journal, etatARestaurer);
      journal.record(JOURNAL_OPERATIONS.mark, { label: "boot-start" });
      emulator.run();
    },

    /** Libère une VM partiellement restaurée avant d'en construire une à froid. */
    async abandonnerRestauration() {
      // Le refus du delta doit précéder toute mutation du HDA. On garde ce tampon qui a déjà
      // adopté l'image, et on recrée la VM : sa mémoire et ses périphériques ont pu être modifiés.
      if (disqueSysteme.deltaOctets() !== 0) throw new Error("Le HDA restauré n'est plus intact");
      disqueSysteme.get_state();
      await emulator.destroy();
      bridge.uninstall();
      bridge = null;
      emulator = null;
    },

    /** Suspend le guest avant le point de contrôle de la capture (ADR 0024). */
    suspendre() {
      return emulator.stop();
    },

    reprendre() {
      return emulator.run();
    },

    /** Capture le guest arrêté en laissant le pont de durabilité installé. */
    async capturer() {
      await emulator.stop();
      await disqueSysteme.attendreLeRepos?.();
      return new Uint8Array(await emulator.save_state());
    },

    /** Cache vérifié et delta COW conservés : le banc mesure leur taille effective. */
    mesuresDuPaquet() {
      return {
        deltaOctets: disqueSysteme?.deltaPaquetOctets?.() ?? 0,
        cacheOctets: artifacts.paquet?.cacheOctets?.() ?? 0,
        lectureDifferee: estLectureVerifiee(artifacts.paquet),
      };
    },

    deltaRootfsOctets() {
      return disqueSysteme === null ? null : disqueSysteme.deltaOctets();
    },

    /** Attend la première réponse de Rails et lit sa santé si le paquet la publie. */
    async awaitHealth({ totalTimeoutMs, probeTimeoutMs = 5_000, intervalMs = 2_000 }) {
      try {
        const pret = await proteger(
          attendreQueRailsReponde({
            requete: (methode, chemin, reglages) => client.request(methode, chemin, reglages),
            lignes: demarrage.lignes,
            derniereActivite: () => activite.derniereActivite(),
            totalTimeoutMs,
            probeTimeoutMs,
            intervalMs,
            pause,
          }),
        );
        journal.record(JOURNAL_OPERATIONS.mark, {
          label: "health-ready",
          milliseconds: pret.durationMs,
        });
        return {
          durationMs: pret.durationMs,
          sante: pret.sante,
          lecturePaquet: artifacts.paquet?.profil?.() ?? null,
        };
      } catch (erreur) {
        if (!(erreur instanceof DemarrageSansReponse)) throw erreur;
        const delai = new BootTimeout(erreur.message, demarrage.transcript());
        // La cause EN CLAIR voyage avec le délai : la coquille la montre à la personne (#351).
        delai.causeEnClair = erreur.causeEnClair;
        throw delai;
      }
    },

    async echangerParametres({ distribue = false, bootTimeoutMs } = {}) {
      if (parametres === null) return;
      if (!distribue) await wait(demarrage.pontPret, bootTimeoutMs, "pont des paramètres");
      canalParametres = creerCanalParametres({
        ...parametres,
        envoyer: (ligne) => emulator.serial0_send(ligne),
      });
      canalParametres.demarrer();
      await canalParametres.resultat;
    },

    /** Émet une trame de CONTRÔLE vers le pont (#349, ADR 0058) : elle traverse la barrière. */
    controle(op, args = {}, reglages = {}) {
      return proteger(client.controle(op, args, reglages));
    },

    /** Pose la barrière dans le même tour que le constat de repos HTTP. */
    retenirLesRequetesAuRepos() {
      if (client.estRetenu() || client.pendingCount() !== 0 || requetesEnCours !== 0) return false;
      client.retenir();
      return true;
    },

    /** Pose la barrière et attend (borné) la fin des échanges déjà en vol avant fermeture. */
    async attendreReposEtRetenir({ delaiMs = DELAI_DRAIN_FERMETURE_MS } = {}) {
      client.retenir();
      if (estAuRepos()) return true;
      return attendreDrain({ estAuRepos, attentes: attentesDeRepos, delaiMs });
    },

    /** Lève la barrière après les crochets de reprise ou après une capture au repos. */
    libererLesRequetes() {
      client.liberer();
    },

    /** Émet une requête HTTP vers Rails par le pont série. */
    request(methode, chemin, reglages = {}) {
      return proteger(
        (async () => {
          // Compte la requête jusqu'au règlement de la réponse et de son envoi.
          requetesEnCours += 1;
          try {
            return await client.request(methode, chemin, reglages);
          } finally {
            requetesEnCours -= 1;
            if (estAuRepos()) {
              for (const verifier of [...attentesDeRepos]) verifier();
            }
          }
        })(),
      );
    },

    /** Arrête la VM et RETIRE le pont : le prototype de v86 est un état global partagé. */
    stop() {
      canalParametres?.annuler();
      if (emulator) emulator.stop();
      if (bridge) bridge.uninstall();
      bridge = null;
    },

    transcript() {
      return demarrage.transcript();
    },

    /** Compteur de tours de v86 utilisé pour surveiller le démarrage (#52). */
    ticks() {
      const compteur = emulator?.v86?.tick_counter;
      return typeof compteur === "number" ? compteur : null;
    },
  };
}
