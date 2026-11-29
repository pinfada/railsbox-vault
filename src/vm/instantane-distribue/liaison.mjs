// La FORME et la LIAISON d'un instantané distribué (#349, ADR 0057, décision 2).
//
// Un instantané distribué est une mémoire de guest prise APRÈS un boot de fabrication, sur la graine
// et avant tout déverrouillage. Il ne vaut que pour la machine exacte qui l'a produite. Il est donc
// lié à dix grandeurs, et un seul écart l'écarte — la coquille démarre alors à froid, sans avoir
// écrit un octet du volume :
//
//  - les empreintes du rootfs, du paquet et de la GRAINE : ce que les disques portaient ;
//  - celles de `libv86.mjs` et de `v86.wasm` : l'émulateur qui relit l'état ;
//  - celles du noyau, de l'initrd et des deux BIOS : ce que la mémoire a chargé ;
//  - la taille de la mémoire et la LIGNE DE COMMANDE du noyau, à l'octet : un paramètre ajouté par
//    le Worker (`vault.schema=…`) décrit un autre démarrage que celui de la fabrication.
//
// Ces grandeurs sont confrontées à ce que la coquille a RÉELLEMENT acquis et vérifié, jamais à ce
// que le descripteur affirme ailleurs : la liaison présente est construite ici depuis le descripteur
// contrôlé, la ligne de commande préparée et le manifeste v86 épinglé.

/** La marque que le disque de données de la fabrication rend dans l'état v86, à la place des octets. */
export const MARQUE_DISTRIBUEE = "vault-instantane-distribue";

/** Les grandeurs de la liaison, dans l'ordre où l'écart est cherché. */
export const CLES_DE_LIAISON = Object.freeze([
  "rootfs",
  "paquet",
  "graine",
  "libv86",
  "wasm",
  "kernel",
  "initrd",
  "bios",
  "vgaBios",
  "memoireOctets",
  "cmdline",
]);

const EMPREINTE = /^[0-9a-f]{64}$/;
const NOM_DARTEFACT = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const MORCEAU_MAX_OCTETS = 2 * 1024 * 1024 * 1024;
const CLES_DU_MORCEAU = ["nom", "octets", "sha256", "compression", "transfertOctets"];

const entierBorne = (valeur) =>
  Number.isInteger(valeur) && valeur > 0 && valeur <= MORCEAU_MAX_OCTETS;

/** Un fichier servi : nom, tailles, empreinte de l'image DÉCOMPRESSÉE, gzip obligatoire. */
function formeDuMorceau(morceau, cle) {
  if (typeof morceau !== "object" || morceau === null) return `${cle} absent`;
  if (Object.keys(morceau).some((champ) => !CLES_DU_MORCEAU.includes(champ))) {
    return `${cle} : champ inconnu`;
  }
  if (!NOM_DARTEFACT.test(String(morceau.nom ?? ""))) return `${cle} : nom refusé`;
  if (!entierBorne(morceau.octets)) return `${cle} : taille hors bornes`;
  if (!EMPREINTE.test(String(morceau.sha256 ?? ""))) return `${cle} : empreinte mal formée`;
  if (morceau.compression !== "gzip") return `${cle} : seule la compression gzip est admise`;
  if (!entierBorne(morceau.transfertOctets)) return `${cle} : taille transférée hors bornes`;
  return null;
}

function formeDeLaLiaisonDeclaree(liaison) {
  if (typeof liaison !== "object" || liaison === null) return "liaison absente";
  if (Object.keys(liaison).some((cle) => !CLES_DE_LIAISON.includes(cle))) {
    return "liaison : champ inconnu";
  }
  for (const cle of CLES_DE_LIAISON.slice(0, 9)) {
    if (!EMPREINTE.test(String(liaison[cle] ?? ""))) return `liaison : ${cle} mal formée`;
  }
  if (!entierBorne(liaison.memoireOctets)) return "liaison : memoireOctets hors bornes";
  if (typeof liaison.cmdline !== "string" || liaison.cmdline.length === 0) {
    return "liaison : cmdline absente";
  }
  return null;
}

/**
 * CONTRÔLE la forme d'un instantané déclaré par le descripteur. Rend le MOTIF, ou `null`.
 *
 * @param {unknown} instantane
 */
export function formeDeLInstantane(instantane) {
  if (typeof instantane !== "object" || instantane === null) return "instantané illisible";
  if (Object.keys(instantane).some((cle) => !["etat", "delta", "liaison"].includes(cle))) {
    return "instantané : champ inconnu";
  }
  return (
    formeDuMorceau(instantane.etat, "etat") ??
    formeDuMorceau(instantane.delta, "delta") ??
    formeDeLaLiaisonDeclaree(instantane.liaison)
  );
}

/** L'empreinte d'un artefact du manifeste v86, ou `null`. */
function empreinteV86(manifeste, nom) {
  return manifeste?.artifacts?.find((artefact) => artefact.name === nom)?.sha256 ?? null;
}

/**
 * La liaison PRÉSENTE : ce que CE démarrage va réellement booter.
 *
 * @param {{ descripteur: Record<string, any>, cmdline: string,
 *           manifesteV86: { artifacts: { name: string, sha256: string }[] } }} entrees
 */
export function liaisonPresente({ descripteur, cmdline, manifesteV86 }) {
  const empreintes = descripteur.boot?.empreintes ?? {};
  return {
    rootfs: descripteur.rootfs?.sha256 ?? null,
    paquet: descripteur.paquet?.sha256 ?? null,
    graine: descripteur.graine?.sha256 ?? null,
    libv86: empreinteV86(manifesteV86, "libv86.mjs"),
    wasm: empreinteV86(manifesteV86, "v86.wasm"),
    kernel: empreintes.kernel?.sha256 ?? null,
    initrd: empreintes.initrd?.sha256 ?? null,
    bios: empreintes.bios?.sha256 ?? null,
    vgaBios: empreintes.vgaBios?.sha256 ?? null,
    memoireOctets: descripteur.boot?.memoireOctets ?? null,
    cmdline,
  };
}

/**
 * CONFRONTE la liaison déclarée à la liaison présente, grandeur par grandeur. Rend le MOTIF du
 * premier écart, ou `null`. Une grandeur absente d'un côté est un écart : rien n'est complété.
 *
 * @param {Record<string, unknown>} declaree @param {Record<string, unknown>} presente
 */
export function confronterLaLiaison(declaree, presente) {
  for (const cle of CLES_DE_LIAISON) {
    const attendue = declaree?.[cle];
    const observee = presente?.[cle];
    if (attendue === undefined || attendue === null || attendue !== observee) {
      return `liaison : ${cle} diffère (instantané ${String(attendue)}, démarrage ${String(observee)})`;
    }
  }
  return null;
}
