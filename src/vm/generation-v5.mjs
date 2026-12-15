import { SECTOR_SIZE, alignerBasSecteur } from "./block-geometry.mjs";
import { egalesEnTempsConstant } from "./format-chiffre/octets.mjs";
import { GENERATION_ETATS } from "./generation-store.mjs";
import { JournalDeGeneration } from "./generation-journal.mjs";
import { PLAFOND_CHARGE_OCTETS, POINT_DE_CONTROLE_OCTETS } from "./generation-plafonds.mjs";
import {
  carteOctets,
  marquerPresent,
  present,
  refuserV5,
  secteursPresents,
} from "./generation-v5-format.mjs";
import { PublicationV5 } from "./generation-v5-publication.mjs";
import { RegionV5 } from "./generation-v5-region.mjs";
import {
  ENTREE_V5_OCTETS,
  empreinteChargeV5,
  empreinteEntreeV5,
  encoderEntreeV5,
  lireEntreeV5,
} from "./journal-v5.mjs";
import { RANG_SECTEUR_DE_VOLUME } from "./scellement.mjs";
import { STORAGE_ERROR_CODES, generationOverflow, outOfRange } from "./storage-errors.mjs";
import { GENERATION_MAX, SCEAU_OCTETS, encoderSceau } from "./volume-chiffre-format.mjs";

const SCEAU_VIERGE = new Uint8Array(SCEAU_OCTETS);

export class GenerationV5 {
  #volume;
  #taille;
  #region;
  #scellement;
  #journal;
  #temoin;
  #publication;
  #seuil;
  #racine;
  #charge = 0;
  #derniers = new Map();
  #precedents = new Map();
  #empreintesEntrees = [];
  #file = Promise.resolve();
  #echec = null;
  #rapport;
  #chargeMaxDeposee = 0;
  #chargeMaxValidee = 0;

  constructor({ volume, disposition, scellement, chiffre, handle, journal, temoin, seuil }) {
    this.#volume = volume;
    this.#taille = disposition.tailleLogique;
    this.#scellement = scellement;
    this.#seuil = seuil ?? POINT_DE_CONTROLE_OCTETS;
    this.#journal = new JournalDeGeneration(volume, journal);
    this.#temoin = new JournalDeGeneration(volume, temoin);
    this.#region = new RegionV5({
      volume,
      support: new JournalDeGeneration(volume, handle),
      disposition,
      scellement,
    });
    this.#publication = new PublicationV5({
      volume,
      taille: this.#taille,
      journal: this.#journal,
      temoin: this.#temoin,
      chiffre,
    });
  }

  async ouvrir(naissance) {
    if (naissance) return this.#initialiser();
    const { racine, temoinEnRetard } = await this.#publication.recuperer();
    const { carte, charge, generation, empreinteJournal, empreinteRegion, compteur } = racine;
    this.#racine = racine;
    this.#charge = charge;
    const disponible = this.#journal.taille() - this.#publication.debutCharge;
    if (charge > PLAFOND_CHARGE_OCTETS || charge > disponible || charge % ENTREE_V5_OCTETS !== 0) {
      throw refuserV5(this.#volume, "Charge du journal tronquée ou hors bornes.");
    }
    for (let position = 0; position < charge; position += ENTREE_V5_OCTETS) {
      const octets = this.#lireOctetsEntree(position);
      this.#empreintesEntrees.push(empreinteEntreeV5(octets));
      const entree = lireEntreeV5(octets, this.#taille / SECTOR_SIZE, this.#volume);
      if (entree.generation === 0 || entree.generation > generation) {
        throw refuserV5(this.#volume, "Génération hors bornes dans le journal.");
      }
      this.#dernieresEntrees(entree.index, position, entree.precedent);
    }
    if (!egalesEnTempsConstant(this.#empreinteJournal(charge), empreinteJournal)) {
      throw refuserV5(this.#volume, "Le journal ne correspond pas à la racine.");
    }
    if (!egalesEnTempsConstant(this.#region.empreinte(carte, this.#precedents), empreinteRegion)) {
      throw refuserV5(this.#volume, "La carte ou les sceaux divergent du point de contrôle.");
    }
    this.#region.exigerSceauxAbsents(carte, this.#derniers);
    this.#scellement.reprendreDepuis({ volume: compteur, journal: 0 });
    if (temoinEnRetard) await this.#publication.dater();
    if (charge > 0) await this.#ranger();
    if (disponible > charge && charge === 0) this.#retirerCharge();
    this.#rapport = {
      etat:
        charge > 0
          ? GENERATION_ETATS.rejouee
          : disponible > 0
            ? GENERATION_ETATS.ecartee
            : GENERATION_ETATS.aucune,
      generation,
      sequence: this.sequenceValidee,
      octetsRejoues: charge,
      octetsEcartes: disponible - charge,
    };
  }

  async #initialiser() {
    this.#publication.initialiserEmplacements();
    const carte = new Uint8Array(carteOctets(this.#taille));
    await this.#publier({
      carte,
      generation: 0,
      charge: 0,
      empreinteRegion: this.#region.empreinte(carte),
    });
    this.#rapport = { etat: GENERATION_ETATS.initialisee, racineInitiale: true };
  }

  get scellement() {
    return this.#scellement;
  }

  get rapport() {
    return this.#rapport;
  }

  get sequenceValidee() {
    return this.#publication.sequence;
  }

  get generationValidee() {
    return this.#racine.generation;
  }

  get racineOffset() {
    return this.#publication.offset(this.sequenceValidee);
  }

  get prochaineRacineOffset() {
    return this.#publication.offset(this.sequenceValidee + 1);
  }

  get enAttente() {
    return this.#charge > 0;
  }

  get octetsDeCharge() {
    return this.#charge;
  }

  get chargeMaxValideeOctets() {
    return this.#chargeMaxValidee;
  }

  get chargeMaxDeposeeOctets() {
    return this.#chargeMaxDeposee;
  }

  get rangeable() {
    return this.#echec === null && this.#charge > 0 && this.#charge === this.#racine.charge;
  }

  get pointDeControleDu() {
    return this.rangeable && this.#charge >= this.#seuil;
  }

  #serialiser(geste) {
    const travail = this.#file.then(() => {
      if (this.#echec !== null) throw this.#echec;
      return geste();
    });
    this.#file = travail.catch(() => {});
    return travail;
  }

  racineValidee() {
    return this.#serialiser(() =>
      Object.freeze({
        sequence: this.sequenceValidee,
        generation: this.generationValidee,
        empreinteRegion: this.#racine.empreinteRegion.slice(),
      }),
    );
  }

  #empreinteJournal(charge) {
    return empreinteChargeV5(this.#empreintesEntrees, charge);
  }

  async #publier({ carte, generation, charge, empreinteRegion }) {
    const empreinteJournal = this.#empreinteJournal(charge);
    const racine = {
      carte,
      generation,
      charge,
      empreinteRegion,
      empreinteJournal,
      compteur: this.#scellement.scellementsCumulesVolume,
    };
    await this.#publication.publier(racine);
    this.#racine = racine;
    this.#chargeMaxValidee = Math.max(this.#chargeMaxValidee, charge);
  }

  #lireOctetsEntree(position) {
    const octets = this.#journal.lire(this.#publication.debutCharge + position, ENTREE_V5_OCTETS);
    if (octets.length !== ENTREE_V5_OCTETS)
      throw refuserV5(this.#volume, "Entrée du journal tronquée.");
    return octets;
  }

  #lireEntree(position) {
    const octets = this.#lireOctetsEntree(position);
    if (
      !egalesEnTempsConstant(
        empreinteEntreeV5(octets),
        this.#empreintesEntrees[position / ENTREE_V5_OCTETS],
      )
    ) {
      throw refuserV5(this.#volume, "L'entrée du journal a changé sous le handle.");
    }
    return lireEntreeV5(octets, this.#taille / SECTOR_SIZE, this.#volume);
  }

  #dernieresEntrees(index, position, precedent) {
    this.#derniers.set(index, position);
    if (present(this.#racine.carte, index) && !this.#precedents.has(index)) {
      this.#precedents.set(index, precedent.slice());
    }
  }

  #lireSecteur(index) {
    const position = this.#derniers.get(index);
    const entree = position === undefined ? undefined : this.#lireEntree(position);
    if (entree !== undefined && entree.index !== index) {
      throw refuserV5(this.#volume, "Adresse relue du journal incohérente.");
    }
    return this.#region.lireSecteur(index, this.#racine.carte, entree);
  }

  lireSecteurs(offset, longueur) {
    return this.#serialiser(async () => {
      this.#exigerPlage(offset, longueur);
      const debut = alignerBasSecteur(offset);
      const fin = Math.ceil((offset + longueur) / SECTOR_SIZE) * SECTOR_SIZE;
      const tampon = new Uint8Array(fin - debut);
      for (let adresse = debut; adresse < fin; adresse += SECTOR_SIZE) {
        tampon.set(await this.#lireSecteur(adresse / SECTOR_SIZE), adresse - debut);
      }
      return tampon.subarray(offset - debut, offset - debut + longueur);
    });
  }

  #exigerPlage(offset, longueur) {
    if (
      !Number.isSafeInteger(offset) ||
      offset < 0 ||
      !Number.isSafeInteger(longueur) ||
      longueur < 0 ||
      offset + longueur > this.#taille
    ) {
      throw outOfRange(offset, longueur, this.#taille);
    }
  }

  deposer(offset, octets) {
    const copie = octets.slice();
    return this.#serialiser(async () => {
      this.#exigerPlage(offset, copie.length);
      if (copie.length === 0) return;
      const debut = alignerBasSecteur(offset);
      const fin = Math.ceil((offset + copie.length) / SECTOR_SIZE) * SECTOR_SIZE;
      const ajout = ((fin - debut) / SECTOR_SIZE) * ENTREE_V5_OCTETS;
      if (this.#charge + ajout > PLAFOND_CHARGE_OCTETS) {
        throw generationOverflow(this.#volume, {
          pending: this.#charge,
          requested: ajout,
          limit: PLAFOND_CHARGE_OCTETS,
        });
      }
      const generation = this.generationValidee + 1;
      if (generation > GENERATION_MAX)
        throw refuserV5(this.#volume, "Génération maximale atteinte.");
      await this.#publicationOuRefus(async () => {
        for (let adresse = debut; adresse < fin; adresse += SECTOR_SIZE) {
          const index = adresse / SECTOR_SIZE;
          const premier = Math.max(adresse, offset);
          const dernier = Math.min(adresse + SECTOR_SIZE, offset + copie.length);
          const tranche = copie.subarray(premier - offset, dernier - offset);
          const clair = tranche.length === SECTOR_SIZE ? tranche : await this.#lireSecteur(index);
          if (tranche.length !== SECTOR_SIZE) clair.set(tranche, premier - adresse);
          await this.#scellerEntree({ adresse, index, clair, generation });
        }
      });
      this.#chargeMaxDeposee = Math.max(this.#chargeMaxDeposee, this.#charge);
    });
  }

  async #scellerEntree({ adresse, index, clair, generation }) {
    const precedent =
      this.#precedents.get(index) ??
      (present(this.#racine.carte, index) ? this.#region.lireSceau(index) : SCEAU_VIERGE);
    const scelle = await this.#scellement.scellerBloc(
      {
        adresse,
        generation,
        rang: RANG_SECTEUR_DE_VOLUME,
        longueur: SECTOR_SIZE,
      },
      clair,
    );
    const sceau = encoderSceau({ ...scelle, generation });
    const entree = encoderEntreeV5(index, precedent, sceau, scelle.chiffre);
    this.#journal.ecrire(this.#publication.debutCharge + this.#charge, entree);
    this.#empreintesEntrees.push(empreinteEntreeV5(entree));
    this.#dernieresEntrees(index, this.#charge, precedent);
    this.#charge += ENTREE_V5_OCTETS;
  }

  valider() {
    return this.#serialiser(() =>
      this.#publicationOuRefus(async () => {
        await this.#journal.barriere();
        if (this.#charge !== this.#racine.charge) {
          await this.#publier({
            ...this.#racine,
            generation: this.generationValidee + 1,
            charge: this.#charge,
          });
        }
        return this.generationValidee;
      }),
    );
  }

  pointDeControle() {
    return this.#serialiser(async () => {
      if (this.#charge !== this.#racine.charge) {
        throw refuserV5(
          this.#volume,
          "Charge en attente de validation.",
          STORAGE_ERROR_CODES.generationPending,
        );
      }
      if (this.rangeable) await this.#publicationOuRefus(() => this.#ranger());
    });
  }

  async #publicationOuRefus(geste) {
    try {
      return await geste();
    } catch (cause) {
      this.#echec = cause;
      throw cause;
    }
  }

  async #ranger() {
    const carte = this.#racine.carte.slice();
    if (
      !egalesEnTempsConstant(
        this.#region.empreinte(carte, this.#precedents),
        this.#racine.empreinteRegion,
      )
    ) {
      throw refuserV5(this.#volume, "Les sceaux divergent avant le point de contrôle.");
    }
    for (const [index, position] of this.#derniers) {
      const entree = this.#lireEntree(position);
      if (entree.index !== index)
        throw refuserV5(this.#volume, "Adresse relue du journal incohérente.");
      // Vérifier le secteur avant de produire un nouvel état durable. Le sceau de secteur reste
      // identique entre journal et support et sa copie ne consomme aucun nonce.
      await this.#region.ouvrirSecteur(index, entree);
      this.#region.ecrireSecteur(entree);
      marquerPresent(carte, index);
    }
    await this.#region.barriere();
    const empreinteRegion = this.#region.empreinte(carte);
    await this.#publier({ carte, empreinteRegion, generation: this.generationValidee, charge: 0 });
    this.#retirerCharge();
    this.#derniers.clear();
    this.#precedents.clear();
    this.#empreintesEntrees.length = 0;
    this.#charge = 0;
  }

  #retirerCharge() {
    this.#journal.tronquer(this.#publication.debutCharge);
  }

  parcourirSecteurs({ commencer, secteur }) {
    return this.#serialiser(async () => {
      if (this.enAttente) {
        throw refuserV5(
          this.#volume,
          "L'export exige un point de contrôle.",
          STORAGE_ERROR_CODES.generationPending,
        );
      }
      const { carte, empreinteRegion, generation } = this.#racine;
      await commencer({
        carte: carte.slice(),
        empreinteRegion: empreinteRegion.slice(),
        generation,
      });
      const verifiee = this.#region.empreinte(carte);
      if (!egalesEnTempsConstant(verifiee, empreinteRegion)) {
        throw refuserV5(this.#volume, "Les sceaux de l'export divergent du point de contrôle.");
      }
      for (const index of secteursPresents(carte)) {
        const scelle = this.#region.lireScelle(index);
        await this.#region.ouvrirSecteur(index, scelle);
        await secteur(scelle);
      }
    });
  }

  close() {
    try {
      this.#journal.close();
    } finally {
      this.#temoin.close();
    }
  }
}
