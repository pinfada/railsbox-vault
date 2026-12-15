import { DOMAINES } from "./derivation/cle-de-domaine.mjs";
import { RANG_MAX } from "./format-chiffre/identite-logique.mjs";
import { egalesEnTempsConstant } from "./format-chiffre/octets.mjs";
import { PAGE_HOTE_OCTETS } from "./generation-format.mjs";
import {
  clairRacineV5Octets,
  clairTemoinV5Octets,
  decoderRacineV5,
  ecrireEntier,
  encoderRacineV5,
  entier,
  MARQUE_TEMOIN_V5,
  racineV5Octets,
  refuserV5,
  temoinV5Octets,
} from "./generation-v5-format.mjs";
import { STORAGE_ERROR_CODES } from "./storage-errors.mjs";

const empreinte = async (octets) => new Uint8Array(await crypto.subtle.digest("SHA-256", octets));

export class PublicationV5 {
  #volume;
  #taille;
  #journal;
  #temoin;
  #chiffre;
  #largeurRacine;
  #empreinte = new Uint8Array(32);
  #sequence = -1;

  constructor({ volume, taille, journal, temoin, chiffre }) {
    this.#volume = volume;
    this.#taille = taille;
    this.#journal = journal;
    this.#temoin = temoin;
    this.#chiffre = chiffre;
    this.#largeurRacine = Math.ceil(racineV5Octets(taille) / PAGE_HOTE_OCTETS) * PAGE_HOTE_OCTETS;
  }

  get debutCharge() {
    return 2 * this.#largeurRacine;
  }

  get sequence() {
    return this.#sequence;
  }

  offset(sequence) {
    return (sequence % 2) * this.#largeurRacine;
  }

  initialiserEmplacements() {
    if (this.#journal.taille() !== 0 || this.#temoin.taille() !== 0) {
      throw refuserV5(this.#volume, "Le support vide a déjà un journal ou un témoin.");
    }
    this.#journal.tronquer(this.debutCharge);
  }

  async #ouvrirRacine(sequence, scelle) {
    return decoderRacineV5(
      await this.#chiffre.ouvrir(
        DOMAINES.racineCreuse,
        sequence,
        scelle,
        clairRacineV5Octets(this.#taille),
      ),
      this.#taille,
      this.#volume,
    );
  }

  async recuperer() {
    if (this.#journal.taille() < this.debutCharge || this.#temoin.taille() !== temoinV5Octets) {
      throw refuserV5(this.#volume, "Carte, racine ou témoin absent ou tronqué.");
    }
    const temoin = this.#temoin.lire(0, temoinV5Octets);
    if (temoin.length !== temoinV5Octets) throw refuserV5(this.#volume, "Témoin tronqué.");
    if (!egalesEnTempsConstant(temoin.subarray(0, 8), MARQUE_TEMOIN_V5)) {
      throw refuserV5(this.#volume, "Marque du témoin invalide.");
    }
    const sequence = entier(temoin, 8);
    if (sequence > RANG_MAX) {
      throw refuserV5(this.#volume, "Séquence du témoin hors bornes.");
    }
    this.#empreinte = await this.#chiffre.ouvrir(
      DOMAINES.temoinCreux,
      sequence,
      temoin.subarray(16),
      clairTemoinV5Octets,
    );
    this.#sequence = sequence;
    const longueur = racineV5Octets(this.#taille);
    const scelle = this.#journal.lire(this.offset(sequence), longueur);
    if (!egalesEnTempsConstant(await empreinte(scelle), this.#empreinte)) {
      throw refuserV5(this.#volume, "La carte et sa racine ne correspondent pas au témoin.");
    }

    const racine = await this.#ouvrirRacine(sequence, scelle);
    if (sequence === RANG_MAX) return { racine, temoinEnRetard: false };
    // Le seul successeur possible a été scellé avant la coupure du témoin. Une écriture
    // déchirée dans cet emplacement ne peut jamais invalider la racine pointée par le témoin.
    const suivant = this.#journal.lire(this.offset(sequence + 1), longueur);
    let candidate;
    try {
      candidate = await this.#ouvrirRacine(sequence + 1, suivant);
    } catch (cause) {
      if (cause?.code !== STORAGE_ERROR_CODES.sceauRefuse) throw cause;
      return { racine, temoinEnRetard: false };
    }
    if (!egalesEnTempsConstant(candidate.precedente, this.#empreinte)) {
      throw refuserV5(this.#volume, "La racine suivante appartient à une autre suite.");
    }
    this.#sequence += 1;
    this.#empreinte = await empreinte(suivant);
    return { racine: candidate, temoinEnRetard: true };
  }

  async publier(racine) {
    const sequence = this.#sequence + 1;
    if (sequence > RANG_MAX) {
      throw refuserV5(this.#volume, "Séquence de la racine hors bornes.");
    }
    const scelle = await this.#chiffre.sceller(
      DOMAINES.racineCreuse,
      sequence,
      encoderRacineV5({ ...racine, precedente: this.#empreinte }),
    );
    this.#journal.ecrire(this.offset(sequence), scelle);
    await this.#journal.barriere();
    this.#sequence = sequence;
    this.#empreinte = await empreinte(scelle);
    await this.dater();
  }

  async dater() {
    const scelle = await this.#chiffre.sceller(
      DOMAINES.temoinCreux,
      this.#sequence,
      this.#empreinte,
    );
    const octets = new Uint8Array(temoinV5Octets);
    octets.set(MARQUE_TEMOIN_V5);
    ecrireEntier(octets, 8, this.#sequence);
    octets.set(scelle, 16);
    this.#temoin.ecrire(0, octets);
    await this.#temoin.barriere();
  }
}
