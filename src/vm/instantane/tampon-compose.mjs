// HDA composé (#238) : rootfs en RAM, source du paquet immuable et écritures COW éphémères.
// Le delta conserve le format historique [taille HDA, granularité, blocs] (ADR 0024).
import { BLOC_OCTETS, creerTamponRootfs } from "./tampon-rootfs.mjs";
import { BUDGET_DELTA_PAQUET, creerDeltaPaquet, verifierDelta } from "./delta-paquet.mjs";
import { creerFileDisque } from "./operations-disque.mjs";
import { TRANCHE_OCTETS } from "../magasin-d-artefacts.mjs";

function verifierPlage(debut, longueur, fin) {
  if (
    !Number.isSafeInteger(debut) ||
    !Number.isSafeInteger(longueur) ||
    debut < 0 ||
    longueur < 0 ||
    debut + longueur > fin
  )
    throw new RangeError("HDA : plage invalide");
}

async function lireCompose(image, plan, paquet, debut, longueur) {
  // Le lecteur rend déjà une copie privée : éviter un second tampon pour le cas courant IDE.
  if (
    paquet &&
    debut >= plan.paquet.debut &&
    debut + longueur <= plan.paquet.debut + plan.paquet.octets &&
    longueur <= TRANCHE_OCTETS
  ) {
    return paquet.lire(debut - plan.paquet.debut, longueur);
  }
  const sortie = new Uint8Array(longueur);
  const fin = debut + longueur;
  if (debut < image.length) sortie.set(image.subarray(debut, Math.min(fin, image.length)));
  if (!paquet) return sortie;
  const depuis = Math.max(debut, plan.paquet.debut);
  const jusqua = Math.min(fin, plan.paquet.debut + plan.paquet.octets);
  // ATA48 peut demander plus d'une tranche : bornage de chaque lecture, sans retenir les tranches.
  for (let position = depuis; position < jusqua; position += TRANCHE_OCTETS) {
    const taille = Math.min(TRANCHE_OCTETS, jusqua - position);
    sortie.set(await paquet.lire(position - plan.paquet.debut, taille), position - debut);
  }
  return sortie;
}

function restaurer(etat, { file, ram, delta, plan, image }) {
  file.verifierCapture();
  verifierDelta(etat, plan);
  if (ram.deltaOctets() || delta.octets()) throw new Error("Delta HDA : tampon déjà écrit");
  const prefixe = etat[2].filter(([index]) => index * BLOC_OCTETS < plan.paquet.debut);
  const paquet = etat[2].filter(([index]) => index * BLOC_OCTETS >= plan.paquet.debut);
  delta.verifierRestauration(paquet);
  ram.set_state([image.length, BLOC_OCTETS, prefixe]);
  delta.restaurer(paquet);
}

export function creerTamponCompose(
  image,
  plan,
  paquet,
  arreter = () => {},
  { budgetDeltaPaquet = BUDGET_DELTA_PAQUET } = {},
) {
  const ram = creerTamponRootfs(image);
  const file = creerFileDisque(arreter);
  const lireBase = (debut, longueur) => lireCompose(image, plan, paquet, debut, longueur);
  const delta = creerDeltaPaquet(plan, lireBase, budgetDeltaPaquet);
  return {
    ...ram,
    byteLength: plan.octets,
    get(debut, longueur, rappeler) {
      file.verifier();
      verifierPlage(debut, longueur, plan.octets);
      if (!file.occupe() && debut + longueur <= plan.paquet.debut)
        return ram.get(debut, longueur, rappeler);
      file.executer(async () => {
        const sortie = await lireBase(debut, longueur);
        delta.appliquer(debut, sortie);
        return sortie;
      }, rappeler);
    },
    set(debut, octets, rappeler) {
      file.verifier();
      verifierPlage(debut, octets.length, plan.octets);
      if (!file.occupe() && debut + octets.length <= plan.paquet.debut)
        return ram.set(debut, octets, rappeler);
      // v86 peut réutiliser sa plage après l'appel : adopter une copie pour cette E/S.
      const copie = octets.slice();
      file.executer(async () => {
        const offset = Math.max(0, plan.paquet.debut - debut);
        if (offset < copie.length) await delta.ecrire(debut + offset, copie.subarray(offset));
        if (offset > 0) ram.set(debut, copie.subarray(0, offset), () => {});
      }, rappeler);
    },
    get_buffer() {
      throw new Error("HDA : matérialisation complète interdite");
    },
    get_state() {
      file.verifierCapture();
      return [plan.octets, BLOC_OCTETS, [...ram.get_state()[2], ...delta.capturer()]];
    },
    set_state(etat) {
      restaurer(etat, { file, ram, delta, plan, image });
    },
    deltaOctets: () => ram.deltaOctets() + delta.octets(),
    deltaPaquetOctets: () => delta.octets(),
    attendreLeRepos: () => file.attendreLeRepos(),
    proteger: (operation) => file.proteger(operation),
  };
}
