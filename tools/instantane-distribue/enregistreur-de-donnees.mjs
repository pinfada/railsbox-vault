// Le DISQUE DE DONNÉES du boot de fabrication (#349, ADR 0057, décision 1).
//
// Il tient le contrat de tampon de v86 que l'adaptateur OPFS tient dans le navigateur — `get`, `set`,
// et la barrière `flush` que le pont de durabilité appelle sur un FLUSH CACHE —, sur la graine en
// mémoire. Il ENREGISTRE les blocs que le guest écrit : c'est le delta que la coquille appliquera
// au volume avant la restauration.
//
// Son `get_state` ne rend AUCUN octet du disque : il rend la marque distribuée, que seul un
// adaptateur ARMÉ (delta appliqué à ce volume) accepte au moment de `restore_state`. Un instantané
// distribué restauré sur un volume qui n'a pas reçu son delta est ainsi refusé par construction.
//
// Le pont de durabilité est posé comme dans le navigateur : le noyau capturé croit son disque en
// « write back » et émet ses barrières, exactement comme il le fera après la restauration.

import { BLOC_DU_DELTA, encoderLeDelta } from "../../src/vm/instantane-distribue/delta.mjs";
import { MARQUE_DISTRIBUEE } from "../../src/vm/instantane-distribue/liaison.mjs";

/**
 * @param {Uint8Array} image la graine décompressée, adoptée (le guest y écrit)
 */
export function creerEnregistreurDeDonnees(image) {
  const salis = new Set();
  const salir = (debut, longueur) => {
    const premier = Math.floor(debut / BLOC_DU_DELTA);
    const dernier = Math.floor((debut + longueur - 1) / BLOC_DU_DELTA);
    for (let bloc = premier; bloc <= dernier; bloc += 1) salis.add(bloc);
  };
  return {
    byteLength: image.byteLength,
    onload: undefined,
    onprogress: undefined,
    load() {
      if (typeof this.onload === "function") this.onload({});
    },
    get(start, length, fn) {
      fn(image.slice(start, start + length));
    },
    set(start, slice, fn) {
      image.set(slice, start);
      salir(start, slice.byteLength);
      fn();
    },
    flush(fn) {
      fn();
    },
    get_state() {
      return [MARQUE_DISTRIBUEE, image.byteLength, BLOC_DU_DELTA];
    },
    set_state() {
      throw new Error("Le disque de fabrication ne se restaure pas : il ne fait que capturer.");
    },
    /** Le delta : les blocs écrits depuis le chargement, encodés. */
    delta() {
      const blocs = new Map();
      for (const bloc of salis) {
        const debut = bloc * BLOC_DU_DELTA;
        blocs.set(bloc, image.slice(debut, debut + BLOC_DU_DELTA));
      }
      return encoderLeDelta({ disqueOctets: image.byteLength, blocs });
    },
    blocsEcrits: () => salis.size,
  };
}
