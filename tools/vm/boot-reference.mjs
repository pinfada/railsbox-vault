// Harnais d'intégration : boote l'image de référence sous Node avec v86 et
// parle à Rails par le port série.
//
// Il n'y a pas de réseau émulé : le seul canal est ttyS0, et le protocole est
// celui de `tools/build-reference-image/guest/serial-bridge.py`. Le codec est
// partagé avec `tools/vm/serial-protocol.mjs`, dont la suite unitaire couvre le
// réassemblage — ce qui laisse à ce module la seule responsabilité du démarrage
// de la machine.
import { existsSync, statSync } from "node:fs";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname, join, resolve } from "node:path";

import { composerLeDisqueSysteme } from "./composer-hda.mjs";
import {
  construireTramesRequete,
  creerAssembleurLignes,
  creerAssembleurReponses,
  decouperReponseHttp,
} from "../../src/vm/serial-protocol.mjs";

export const RACINE_DEPOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
export const DOSSIER_ARTEFACTS = join(RACINE_DEPOT, "artifacts", "reference-image");
export const CHEMIN_MANIFESTE = join(
  RACINE_DEPOT,
  "tools",
  "build-reference-image",
  "manifest.json",
);

const DELAI_REQUETE_MS = 120_000;
const INTERVALLE_SONDE_MS = 5_000;

/**
 * Décrit ce qui manque pour booter. Rend `null` quand tout est là.
 *
 * @param {{ dossierArtefacts?: string, cheminManifeste?: string }} [options]
 * @returns {string | null}
 */
export function raisonDIndisponibilite(options = {}) {
  const cheminManifeste = options.cheminManifeste ?? CHEMIN_MANIFESTE;
  const dossierArtefacts = options.dossierArtefacts ?? DOSSIER_ARTEFACTS;

  if (!existsSync(cheminManifeste)) {
    return `manifeste absent (${cheminManifeste}) : construire l'image avec « npm run image:build »`;
  }
  if (!existsSync(dossierArtefacts)) {
    return `artefacts absents (${dossierArtefacts}) : construire l'image avec « npm run image:build »`;
  }
  return null;
}

/**
 * @param {Record<string, any>} manifeste
 * @param {string} [dossierArtefacts]
 * @returns {Map<string, { byteSize: number, sha256: string }>}
 */
export async function empreintesObservees(manifeste, dossierArtefacts = DOSSIER_ARTEFACTS) {
  /** @type {Map<string, { byteSize: number, sha256: string }>} */
  const observes = new Map();
  for (const artefact of manifeste.artifacts) {
    const chemin = join(dossierArtefacts, artefact.name);
    if (!existsSync(chemin)) continue;
    const contenu = await readFile(chemin);
    observes.set(artefact.name, {
      byteSize: statSync(chemin).size,
      sha256: createHash("sha256").update(contenu).digest("hex"),
    });
  }
  return observes;
}

/**
 * Démarre la VM et rend un client HTTP série.
 *
 * `autostart` vaut `false` pour la REPRISE PAR INSTANTANÉ (#65) : l'émulateur doit être construit,
 * puis attendu prêt, puis restauré, et seulement ensuite lancé. Le lancer d'abord ferait battre un
 * guest à froid que la restauration écraserait aussitôt — la mesure porterait alors sur deux boots
 * au lieu d'un.
 *
 * @param {{
 *   manifeste: Record<string, any>,
 *   dossierArtefacts?: string,
 *   surJournal?: (ligne: string) => void,
 *   autostart?: boolean,
 * }} options
 */
export async function demarrerVm({
  manifeste,
  dossierArtefacts = DOSSIER_ARTEFACTS,
  surJournal = () => {},
  surSerie = () => {},
  autostart = true,
  paquet = null,
  donnees: donneesEnMemoire = null,
  cmdlineEnPlus = "",
}) {
  const { V86 } = await import("v86");
  const chemin = (nom) => join(dossierArtefacts, nom);
  const disque = (nom) => ({ url: chemin(nom), size: statSync(chemin(nom)).size, async: true });
  // `hda` est COMPOSÉ depuis #236 : table de partitions, rootfs en partition 1, paquet applicatif
  // en partition 2. Le navigateur le compose en mémoire ; ici, il faut un fichier — v86 sert ses
  // disques par URL sous Node. La géométrie vient du MÊME module pur des deux côtés.
  // Un AUTRE paquet que celui du manifeste (#236 T2 : le précédent de la rétention 1) : seul le rôle
  // change, la composition et ses empreintes restent celles de `composer-hda.mjs`.
  const manifesteDuBoot =
    paquet === null ? manifeste : { ...manifeste, boot: { ...manifeste.boot, paquet } };
  const compose = await composerLeDisqueSysteme({ manifeste: manifesteDuBoot, dossierArtefacts });
  // Le disque de DONNÉES : la graine, telle quelle. Sous Node, elle n'est pas versée dans un volume
  // chiffré — le harnais boote l'image, il ne joue pas le coffre. EN MÉMOIRE quand l'épreuve doit le
  // relire après une coupure (#236 T2) : v86 écrit alors dans ce tampon même, et ce qu'il porte à
  // l'arrêt est ce qu'une coupure de courant laisserait.
  const donnees =
    donneesEnMemoire === null ? disque(manifeste.boot.graine) : { buffer: donneesEnMemoire.buffer };

  const emulateur = new V86({
    wasm_path: join(RACINE_DEPOT, "node_modules", "v86", "build", "v86.wasm"),
    memory_size: manifeste.boot.memoryMiB * 1024 * 1024,
    vga_memory_size: 2 * 1024 * 1024,
    bios: { url: chemin(manifeste.boot.bios) },
    vga_bios: { url: chemin(manifeste.boot.vgaBios) },
    bzimage: { url: chemin(manifeste.boot.kernel) },
    initrd: { url: chemin(manifeste.boot.initrd) },
    cmdline: [manifeste.boot.cmdline, cmdlineEnPlus].filter((partie) => partie !== "").join(" "),
    hda: { url: compose.chemin, size: compose.octets, async: true },
    hdb: donnees,
    autostart,
    disable_speaker: true,
    disable_keyboard: true,
    disable_mouse: true,
  });

  const assembleurReponses = creerAssembleurReponses();
  /** @type {Map<string, { resoudre: (valeur: any) => void, rejeter: (erreur: Error) => void }>} */
  const enAttente = new Map();
  /** @type {Map<string, () => void>} */
  const acquittements = new Map();

  const assembleurLignes = creerAssembleurLignes((ligne) => {
    const evenement = assembleurReponses.traiterLigne(ligne);
    if (evenement === null) return;
    if (evenement.type === "journal") {
      surJournal(evenement.texte);
      return;
    }
    if (evenement.type === "ack") {
      acquittements.get(evenement.id)?.();
      return;
    }
    const attente = enAttente.get(evenement.id);
    if (attente === undefined) return;
    enAttente.delete(evenement.id);
    if (evenement.type === "erreur") {
      attente.rejeter(
        new Error(`le pont a refusé la requête : ${evenement.libelle} (code ${evenement.code})`),
      );
    } else {
      attente.resoudre(decouperReponseHttp(evenement.octets));
    }
  });

  const decodeur = new TextDecoder("utf-8", { fatal: false });
  emulateur.add_listener("serial0-output-byte", (octet) => {
    const texte = decodeur.decode(new Uint8Array([octet]), { stream: true });
    surSerie(texte);
    assembleurLignes.ajouter(texte);
  });

  let compteur = 0;
  let arretee = false;

  /**
   * `entetes` s'AJOUTENT aux trois en-têtes du harnais (un `Accept` fourni remplace le sien), et
   * `corps` part en tranches acquittées : c'est ce qu'il faut pour SOUMETTRE un formulaire Rails
   * (jeton CSRF, cookie de session), comme le fait l'épreuve de coupure de PostgreSQL (#343).
   *
   * @param {string} methode
   * @param {string} chemin_
   * @param {{ delaiMs?: number, entetes?: [string, string][], corps?: Uint8Array }} [reglages]
   */
  async function requete(methode, chemin_, reglages = {}) {
    if (arretee) throw new Error("la machine virtuelle a été arrêtée");
    const identifiant = `r${(compteur += 1)}`;
    const entetesEnPlus = reglages.entetes ?? [];
    const remplaces = new Set(entetesEnPlus.map(([nom]) => nom.toLowerCase()));
    const trames = construireTramesRequete(identifiant, {
      method: methode,
      path: chemin_,
      headers: [
        ...[
          ["Host", "127.0.0.1"],
          ["Accept", "application/json"],
          ["User-Agent", "railsbox-vault-vm-harness"],
        ].filter(([nom]) => !remplaces.has(nom.toLowerCase())),
        ...entetesEnPlus,
      ],
      body: reglages.corps,
    });

    const promesse = new Promise((resoudre, rejeter) => {
      const minuterie = setTimeout(() => {
        enAttente.delete(identifiant);
        acquittements.delete(identifiant);
        rejeter(
          new Error(
            `aucune réponse à ${methode} ${chemin_} en ${reglages.delaiMs ?? DELAI_REQUETE_MS} ms`,
          ),
        );
      }, reglages.delaiMs ?? DELAI_REQUETE_MS);
      enAttente.set(identifiant, {
        resoudre: (valeur) => {
          clearTimeout(minuterie);
          resoudre(valeur);
        },
        rejeter: (erreur) => {
          clearTimeout(minuterie);
          rejeter(erreur);
        },
      });
    });

    const envoyer = async () => {
      emulateur.serial0_send(`${trames.ouverture}\n`);
      for (const tranche of trames.tranches) {
        const acquitte = new Promise((resoudre) => acquittements.set(identifiant, resoudre));
        emulateur.serial0_send(`${tranche}\n`);
        await acquitte;
        acquittements.delete(identifiant);
      }
      emulateur.serial0_send(`${trames.cloture}\n`);
      return promesse;
    };
    return Promise.race([promesse, envoyer()]);
  }

  /**
   * Attend que la route de santé réponde. Sonde le vrai service : la VM est
   * « prête » quand Rails répond, pas quand le noyau a démarré.
   *
   * @param {{ delaiTotalMs: number }} reglages
   * @returns {Promise<{ dureeMs: number, sante: Record<string, any> }>}
   */
  async function attendreSante({ delaiTotalMs }) {
    const debut = Date.now();
    let derniereErreur = null;
    while (Date.now() - debut < delaiTotalMs) {
      try {
        const reponse = await requete("GET", "/vault/health", { delaiMs: INTERVALLE_SONDE_MS });
        if (reponse.statut === 200) {
          return {
            dureeMs: Date.now() - debut,
            sante: JSON.parse(new TextDecoder().decode(reponse.corps)),
          };
        }
        derniereErreur = new Error(`/vault/health a répondu ${reponse.statut}`);
      } catch (erreur) {
        if (arretee) throw erreur;
        derniereErreur = erreur instanceof Error ? erreur : new Error(String(erreur));
      }
      await pause(INTERVALLE_SONDE_MS);
    }
    throw new Error(
      `la route de santé n'a pas répondu en ${Math.round(delaiTotalMs / 1000)} s ; ` +
        `dernière erreur : ${derniereErreur?.message ?? "aucune"}`,
    );
  }

  async function arreter() {
    arretee = true;
    for (const attente of enAttente.values()) {
      attente.rejeter(new Error("la machine virtuelle a été arrêtée"));
    }
    enAttente.clear();
    acquittements.clear();
    if (typeof emulateur.destroy === "function") await emulateur.destroy();
    else emulateur.stop();
  }

  /**
   * Attend que l'émulateur soit CONSTRUIT. Il n'a alors rien exécuté : c'est l'instant où un état
   * peut être restauré sans qu'un guest à froid ait déjà battu.
   *
   * L'attente est bornée : sans borne, un `emulator-ready` jamais émis suspendrait la mesure sans
   * dire pourquoi — le silence que #52 combat.
   */
  function attendrePret({ delaiMs = 60_000 } = {}) {
    return new Promise((resoudre, rejeter) => {
      const minuterie = setTimeout(
        () => rejeter(new Error(`l'émulateur n'a pas été prêt en ${delaiMs} ms`)),
        delaiMs,
      );
      emulateur.add_listener("emulator-ready", () => {
        clearTimeout(minuterie);
        resoudre();
      });
    });
  }

  /**
   * Capture l'état v86. À n'appeler que sur un émulateur ARRÊTÉ : l'ADR 0024 exige la quiescence, et
   * capturer un émulateur qui bat donnerait un état que rien ne décrit.
   */
  async function capturerEtat() {
    emulateur.stop();
    return new Uint8Array(await emulateur.save_state());
  }

  /** RESTAURE un état, puis lance la boucle. L'ordre est le contrat : restaurer, puis battre. */
  async function restaurerEtat(etat) {
    await emulateur.restore_state(etat.buffer ?? etat);
    emulateur.run();
  }

  return { emulateur, requete, attendreSante, arreter, attendrePret, capturerEtat, restaurerEtat };
}

/**
 * @param {number} millisecondes
 * @returns {Promise<void>}
 */
export function pause(millisecondes) {
  return new Promise((resoudre) => setTimeout(resoudre, millisecondes));
}
