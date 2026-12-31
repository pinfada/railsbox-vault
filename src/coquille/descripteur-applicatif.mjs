// Le DESCRIPTEUR APPLICATIF servi par l'origine de confiance : sa LECTURE et sa FORME (#236).
//
// Scindé de `application-de-reference.mjs` quand le descripteur est passé en v2 (ADR 0041) : ce
// module ne connaît ni volume, ni clé, ni boot — il lit un document servi et dit, champ par champ,
// ce qui l'empêche d'être admis. C'est la frontière que la revue de la PR #171 (constat 11) a
// demandée : une donnée qui traverse une frontière se contrôle à l'entrée, et ce contrôle se relit
// mieux d'un seul bloc que dispersé dans le chemin de démarrage.

/**
 * Où l'origine de CONFIANCE sert le descripteur de son application.
 *
 * Il est écrit par `tools/build-reference-image/manifest.mjs`, dérivé du manifeste d'image, et il ne
 * porte que du public : des noms d'artefacts, des tailles, une ligne de commande. La coquille ne
 * peut pas lire `tools/` — son origine ne sert que `public/`, `src/`, `vendor/` et `artifacts/` —,
 * et le lui faire passer par un paramètre d'URL rouvrirait exactement la porte que #162 a fermée.
 */
import { DISQUE_SYSTEME_MAX_OCTETS } from "../vm/disque-compose.mjs";
import { COMPRESSION_GZIP } from "../vm/flux-d-artefact.mjs";
import { SCHEMA_APPLICATIF } from "../vm/volume-manifest.mjs";
import { formeDeLInstantane } from "../vm/instantane-distribue/liaison.mjs";
import { declarationParametresValide } from "../vm/parametres-applicatifs.mjs";
import { comparerSchemas, comparerVersions, estUneVersion } from "./dephasage.mjs";
import { estUnTagValide } from "./identite-editeur.mjs";
import { estUnPrefixeDeDistribution, resoudreFragment } from "./lien-distribution.mjs";
import { recupererParRelais } from "./relais-distribution.mjs";

export const ADRESSE_DESCRIPTEUR = "/artifacts/application.json";

/**
 * « Injoignable » : un `TypeError` levé par `fetch`, et RIEN d'autre (décision du superviseur du
 * 04/10/2026, n° 3 ; ADR 0044 § 6). `fetch` lève un `TypeError` quand il n'a obtenu aucune réponse ;
 * un délai (`AbortError`), une réponse HTTP — 5xx comprise — ou du HTML de portail captif n'en sont pas.
 */
export const estInjoignable = (erreur) => erreur instanceof TypeError;

/**
 * Une REDIRECTION, vue du navigateur ou de Node : `opaqueredirect` (statut 0) en mode manuel côté
 * navigateur, un statut 3xx côté Node. Dans les deux cas l'origine a répondu (ADR 0042).
 */
export const estUneRedirection = (reponse) =>
  reponse.type === "opaqueredirect" || (reponse.status >= 300 && reponse.status < 400);

/**
 * Version de descripteur que ce module sait lire. Une autre est refusée, jamais devinée.
 *
 * **v3 depuis #298 (ADR 0046 § 6), et les v1 et v2 ne sont PAS portées.** La v1 décrivait UN disque sans
 * empreinte (#236). La v2 décrit trois morceaux avec leurs empreintes, mais `boot.empreintes` — le noyau,
 * l'initrd et les deux BIOS — y était absent ou facultatif ; la v3 le rend OBLIGATOIRE. Le numéro change
 * parce que le contrat change : un lecteur d'avant, qui accepte la v2 et ignore `boot.empreintes`, aurait
 * démarré sans la vérification que le nouveau contrat exige. Il refuse la v3 (« version de descripteur
 * inconnue »), ce que `tests/unit/coquille-compatibilite-ancien-lecteur.test.mjs` éprouve avec le lecteur
 * d'avant importé tel quel. Un descripteur v2 rangé et scellé avant la règle est refusé à l'ouverture.
 */
export const DESCRIPTEUR_VERSION_ATTENDUE = 3;

/**
 * Le NOM d'un artefact servi : une lettre ou un chiffre, puis des caractères de nom de fichier.
 *
 * Il entre dans une URL que le Worker de confiance va chercher. La CSP `connect-src 'self'` est la
 * SECONDE barrière — elle refuserait une origine étrangère —, mais une garde qui n'existe que dans
 * l'en-tête n'est pas une garde du produit : un nom porteur de `..` ou d'une barre oblique ferait
 * sortir la requête de son préfixe sans que la politique y voie quoi que ce soit.
 */
const NOM_DARTEFACT = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

/**
 * Le PRÉFIXE servi : sous `/artifacts/`, sans remontée, sans schéma, sans autorité.
 *
 * Il n'était borné qu'au « chemin servi » en général, si bien que `/src/` et
 * `/vendor/v86/artefacts/` étaient admis : le Worker de confiance serait allé chercher les morceaux
 * du disque système au milieu du CODE de la coquille ou des artefacts épinglés de l'émulateur
 * (revue de sécurité de la PR #237, constat 6). Les artefacts d'une application vivent sous
 * `/artifacts/`, et nulle part ailleurs.
 */
const PREFIXE_SERVI = /^\/artifacts\/[A-Za-z0-9][A-Za-z0-9._-]{0,63}\/$/;

/**
 * Un identifiant d'application dans le catalogue de l'origine (#368) : la règle exacte du segment
 * de `PREFIXE_SERVI` (`^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$`, sans `..`). Aucune autre origine, aucune
 * URL complète, aucune remontée de chemin.
 *
 * @param {unknown} valeur
 * @returns {boolean}
 */
export function estIdentifiantDuCatalogue(valeur) {
  return typeof valeur === "string" && NOM_DARTEFACT.test(valeur) && !valeur.includes("..");
}

/**
 * Extrait l'identifiant demandé par `#ouvrir=<id>`, ou `null` sans fragment, avec un autre
 * fragment, ou avec une valeur hors de la règle du catalogue (#368).
 *
 * @param {unknown} hash la valeur de `location.hash`
 * @returns {string | null}
 */
export function identifiantDuCatalogue(hash) {
  if (typeof hash !== "string") return null;
  const contenu = hash.startsWith("#") ? hash.slice(1) : hash;
  if (!contenu.startsWith("ouvrir=")) return null;
  const id = contenu.slice("ouvrir=".length);
  return estIdentifiantDuCatalogue(id) ? id : null;
}

/**
 * L'adresse du descripteur à lire sur l'origine de la coquille (#368) :
 * `/artifacts/<id>/application.json` si `#ouvrir=<id>` porte un identifiant valide du catalogue,
 * sinon `/artifacts/application.json` (`ADRESSE_DESCRIPTEUR`), inchangé.
 *
 * @param {unknown} [hash]
 * @returns {string}
 */
export function adresseDuDescripteur(hash = "") {
  const resolu = resoudreFragment(hash);
  if (resolu.mode === "distribution") return resolu.lien.adresseDescripteur;
  if (resolu.mode === "catalogue") return `/artifacts/${resolu.id}/application.json`;
  return ADRESSE_DESCRIPTEUR;
}

/**
 * Le préfixe d'artefacts EXIGÉ d'un descripteur chargé par `#ouvrir=<id>` (`/artifacts/<id>/`),
 * ou `null` hors catalogue (#368).
 *
 * @param {unknown} [hash]
 * @returns {string | null}
 */
export function prefixeDuCatalogue(hash = "") {
  const id = identifiantDuCatalogue(hash);
  return id === null ? null : `/artifacts/${id}/`;
}

/**
 * La LIGNE DE COMMANDE du guest : l'alphabet NE SUFFIT PAS, c'est la ligne qui est contrôlée.
 *
 * Elle est passée telle quelle à l'émulateur, qui la donne au noyau. L'expression ne bornait que
 * l'alphabet, et le commentaire promettait l'inverse : `init=/bin/sh` — un shell à la place de
 * l'init du guest — et `root=/dev/sdb` — le volume de DONNÉES monté comme racine — la traversaient
 * (revue de sécurité de la PR #237, constat 7).
 *
 * Deux paramètres sont donc EXIGÉS mot pour mot, et le reste doit rester sur l'alphabet clos :
 * la racine est la première partition du disque système, l'init est celui de l'image.
 */
const LIGNE_DE_COMMANDE = /^[A-Za-z0-9 ._:/=,+-]{1,512}$/;

/** La racine du guest : la partition 1 du disque composé, jamais le disque de données. */
const RACINE_EXIGEE = "root=/dev/sda1";

/** L'init du guest : celui de l'image, jamais un exécutable que le descripteur choisirait. */
const INIT_EXIGE = "init=/opt/vault/guest-init.sh";

/**
 * Contrôle la ligne de commande : l'alphabet, la racine, l'init. Rend le MOTIF ou `null`.
 *
 * @param {unknown} cmdline
 */
function formeDeLaLigneDeCommande(cmdline) {
  const ligne = String(cmdline ?? "");
  if (!LIGNE_DE_COMMANDE.test(ligne)) return "ligne de commande du guest refusée";
  const parametres = ligne.split(/\s+/);
  for (const exige of [RACINE_EXIGEE, INIT_EXIGE]) {
    if (!parametres.includes(exige)) {
      return `ligne de commande du guest refusée : « ${exige} » est exigé`;
    }
  }
  // L'espace `vault.*` appartient au Worker de confiance, qui y pose le schéma attendu et
  // l'autorisation de migrer APRÈS ce contrôle : une ligne SERVIE qui en porte un imposerait sa valeur
  // au guest (revue de sécurité de la PR #249, constat 2).
  if (parametres.some((parametre) => parametre.startsWith("vault."))) {
    return "ligne de commande du guest refusée : l'espace « vault.* » est réservé au Worker";
  }
  // Un SEUL `root=` et un SEUL `init=` : le noyau retient le dernier, et deux valeurs laisseraient
  // passer celle qui compte derrière celle qu'on contrôle.
  for (const cle of ["root=", "init="]) {
    if (parametres.filter((parametre) => parametre.startsWith(cle)).length !== 1) {
      return `ligne de commande du guest refusée : un seul « ${cle} » est admis`;
    }
  }
  return null;
}

/** Bornes des deux grandeurs. Elles sont larges, et leur seul rôle est de refuser l'absurde. */
const TAILLE_DISQUE_MAX = 8 * 1024 * 1024 * 1024;
const MEMOIRE_MAX = 4 * 1024 * 1024 * 1024;

/** @param {unknown} valeur @param {number} plafond */
function entierBorne(valeur, plafond) {
  return Number.isInteger(valeur) && valeur > 0 && valeur <= plafond;
}

function verifierPrefixeServi(descripteur, prefixeAttendu, refus) {
  if (!PREFIXE_SERVI.test(String(descripteur.prefixeDesArtefacts ?? ""))) {
    return refus("préfixe d'artefacts hors du chemin servi");
  }
  if (String(descripteur.prefixeDesArtefacts).includes("..")) {
    return refus("préfixe d'artefacts porteur d'une remontée");
  }
  if (prefixeAttendu !== null && descripteur.prefixeDesArtefacts !== prefixeAttendu) {
    return refus(
      `préfixe d'artefacts hors du catalogue : attendu « ${prefixeAttendu} », reçu « ${descripteur.prefixeDesArtefacts} »`,
    );
  }
  return null;
}

function verifierLaVersionDuDescripteur(descripteur, autoriserParametres, refus) {
  if (descripteur.descripteurVersion !== DESCRIPTEUR_VERSION_ATTENDUE) {
    if (descripteur.descripteurVersion !== 4 || autoriserParametres !== true) {
      return refus(`version de descripteur inconnue : ${String(descripteur.descripteurVersion)}`);
    }
    if (!declarationParametresValide(descripteur.parametres)) {
      return refus("déclaration des paramètres refusée");
    }
  } else if (descripteur.parametres !== undefined) {
    return refus("les paramètres exigent un descripteur de version 4");
  }
  return null;
}

/**
 * Contrôle les champs qui traversent la frontière du Worker, même de l'origine de confiance (#171).
 *
 * @param {unknown} descripteur
 * @param {{ prefixeAttendu?: string | null, autoriserParametres?: boolean }} [options]
 * @returns {{ valide: boolean, motif: string | null }}
 */
export function formeDuDescripteur(
  descripteur,
  { prefixeAttendu = null, autoriserParametres = false } = {},
) {
  const refus = (motif) => ({ valide: false, motif });
  if (typeof descripteur !== "object" || descripteur === null)
    return refus("descripteur illisible");
  const problemeVersion = verifierLaVersionDuDescripteur(descripteur, autoriserParametres, refus);
  if (problemeVersion !== null) return problemeVersion;
  if (typeof descripteur.application?.id !== "string" || descripteur.application.id.length === 0) {
    return refus("identité d'application absente");
  }
  const application = formeDeLApplication(descripteur.application);
  if (application !== null) return refus(application);
  if (typeof descripteur.runtime?.version !== "string") return refus("version de runtime absente");
  if (prefixeAttendu !== null && estUnPrefixeDeDistribution(prefixeAttendu)) {
    if (descripteur.prefixeDesArtefacts !== prefixeAttendu) {
      return refus(
        `préfixe d'artefacts hors de la distribution : attendu « ${prefixeAttendu} », reçu « ${descripteur.prefixeDesArtefacts} »`,
      );
    }
  } else {
    const problemePrefixe = verifierPrefixeServi(descripteur, prefixeAttendu, refus);
    if (problemePrefixe !== null) return problemePrefixe;
  }
  const morceau = formeDesMorceaux(descripteur);
  if (morceau !== null) return refus(morceau);
  if (!entierBorne(descripteur.boot?.memoireOctets, MEMOIRE_MAX)) {
    return refus("mémoire du guest hors bornes");
  }
  const ligne = formeDeLaLigneDeCommande(descripteur.boot?.cmdline);
  if (ligne !== null) return refus(ligne);
  for (const cle of ["kernel", "initrd", "bios", "vgaBios"]) {
    if (!NOM_DARTEFACT.test(String(descripteur.boot?.[cle] ?? ""))) {
      return refus(`nom d'artefact refusé : ${cle}`);
    }
  }
  const empreintes = formeDesEmpreintesDuBoot(descripteur.boot.empreintes);
  if (empreintes !== null) return refus(empreintes);
  // L'INSTANTANÉ DISTRIBUÉ, facultatif (#349, ADR 0058) : absent, la distribution démarre à froid ;
  // présent, il est contrôlé ici comme tout ce qui traverse la frontière.
  if (descripteur.instantane !== undefined) {
    const instantane = formeDeLInstantane(descripteur.instantane);
    if (instantane !== null) return refus(`instantané distribué refusé : ${instantane}`);
  }
  return { valide: true, motif: null };
}

/** Une EMPREINTE SHA-256, en hexadécimal minuscule. Sans elle, un morceau n'est pas vérifiable. */
const EMPREINTE = /^[0-9a-f]{64}$/;

/** Plafond d'un artefact du démarrage hors disque (noyau, initrd, BIOS) : large, il ne refuse que l'absurde. */
const ARTEFACT_DE_BOOT_MAX = 256 * 1024 * 1024;

/**
 * Les EMPREINTES du noyau, de l'initrd et des deux BIOS (#247, D1g), OBLIGATOIRES et TOUT OU RIEN :
 * **aucun octet n'atteint le guest sans empreinte épinglée** (revue de sécurité de #298, constat 2 ;
 * ADR 0046). Un descripteur qui n'en porte pas n'est pas une application : il est refusé ICI, avant
 * tout boot — il n'y a plus de « descripteur ancien » toléré, et un descripteur scellé avant cette
 * règle est refusé à l'ouverture (`ouvrirLeDescripteurScelle` rejoue cette forme). Un champ de plus,
 * ou une URL, est refusé : l'adresse d'un artefact vient du NOM, jamais d'ici.
 *
 * @param {unknown} empreintes @returns {string | null} le motif, ou `null`
 */
function formeDesEmpreintesDuBoot(empreintes) {
  if (empreintes === undefined) return "empreintes du boot absentes : aucun octet sans épingle";
  const cles = ["kernel", "initrd", "bios", "vgaBios"];
  if (typeof empreintes !== "object" || empreintes === null || Array.isArray(empreintes)) {
    return "empreintes du boot illisibles";
  }
  if (Object.keys(empreintes).some((cle) => !cles.includes(cle))) {
    return "empreintes du boot : un artefact inconnu";
  }
  for (const cle of cles) {
    const pin = empreintes[cle];
    if (typeof pin !== "object" || pin === null) return `empreinte du boot absente : ${cle}`;
    if (Object.keys(pin).some((champ) => champ !== "sha256" && champ !== "octets")) {
      return `empreinte du boot : champ inconnu : ${cle}`;
    }
    if (!EMPREINTE.test(String(pin.sha256 ?? ""))) return `empreinte du boot mal formée : ${cle}`;
    if (!entierBorne(pin.octets, ARTEFACT_DE_BOOT_MAX))
      return `taille du boot hors bornes : ${cle}`;
  }
  return null;
}

/**
 * Le SCHÉMA et la VERSION d'une application servie (#236 T2, ADR 0042) : la décision de déphasage
 * les compare à ceux du coffre AVANT le boot, et une grandeur absente ou mal formée la rendrait
 * aveugle. Le schéma est la version de la dernière migration, en chiffres.
 */
function formeDeLApplication(application) {
  if (!estUneVersion(application?.version)) return "version d'application absente ou non SemVer";
  if (!SCHEMA_APPLICATIF.test(String(application.schema ?? ""))) {
    return "schéma d'application absent ou mal formé";
  }
  return null;
}

/**
 * Le contrôle commun d'un morceau servi : nom, taille bornée, empreinte — et, s'il est COMPRESSÉ
 * (#236 T2), sa compression et sa taille transférée. `octets` et `sha256` restent ceux de l'image
 * DÉCOMPRESSÉE ; `transfertOctets` est ce qui voyage, exigé à l'octet par le flux.
 */
function formeDUnMorceau(morceau, cle) {
  if (!NOM_DARTEFACT.test(String(morceau?.nom ?? ""))) return `nom d'artefact refusé : ${cle}`;
  if (!entierBorne(morceau?.octets, TAILLE_DISQUE_MAX)) return `taille hors bornes : ${cle}`;
  if (!EMPREINTE.test(String(morceau?.sha256 ?? ""))) {
    return `empreinte absente ou mal formée : ${cle}`;
  }
  // La RACINE des tranches de 8 Mio (#247), facultative : sans elle, le magasin vérifie le sha256
  // entier ; avec elle, il vérifie par tranches CONTRE ELLE, jamais contre une liste rangée en OPFS.
  if (morceau.racine !== undefined && !EMPREINTE.test(String(morceau.racine))) {
    return `racine des tranches mal formée : ${cle}`;
  }
  if (morceau.compression === undefined) return null;
  if (morceau.compression !== COMPRESSION_GZIP) return `compression inconnue : ${cle}`;
  if (!entierBorne(morceau.transfertOctets, TAILLE_DISQUE_MAX)) {
    return `taille transférée hors bornes : ${cle}`;
  }
  return null;
}

/**
 * Le PAQUET PRÉCÉDENT, facultatif : la RÉTENTION 1 du descripteur (#236 T2, ADR 0042).
 *
 * « Plus tard » doit ouvrir un coffre sur SA version quand l'origine sert déjà la suivante ; sans le
 * paquet précédent servable, « jamais automatiquement » ne laisserait le choix qu'entre mettre à
 * jour et ne pas ouvrir. Il porte sa version, son schéma et son paquet sous empreinte — le rootfs,
 * la graine et le boot sont ceux du courant : une rétention de l'APPLICATION, pas de l'image.
 *
 * Il ne peut être ni la même version que le courant, ni d'un schéma PLUS RÉCENT : ce ne serait pas
 * un précédent, et la décision qui s'y fierait ouvrirait du vieux code sous un nom neuf.
 */
function formeDuPrecedent(descripteur) {
  const precedent = descripteur.precedent;
  if (precedent === undefined) return null;
  const application = formeDeLApplication(precedent?.application);
  if (application !== null) return `précédent : ${application}`;
  // Un précédent est une version ANTÉRIEURE de la MÊME application (ADR 0042, § 4 ; QA de #249, Q4).
  if (precedent.application.id !== descripteur.application.id) {
    return "précédent : une autre application que le paquet courant (identifiant absent ou différent)";
  }
  const paquet = formeDUnMorceau(precedent.paquet, "precedent.paquet");
  if (paquet !== null) return paquet;
  if (comparerVersions(precedent.application.version, descripteur.application.version) >= 0) {
    return "précédent : version égale ou plus récente que celle du paquet courant";
  }
  if (comparerSchemas(precedent.application.schema, descripteur.application.schema) > 0) {
    return "précédent : schéma plus récent que celui du paquet courant";
  }
  if (descripteur.rootfs.octets + precedent.paquet.octets > DISQUE_SYSTEME_MAX_OCTETS) {
    return "disque système hors budget : rootfs + paquet précédent";
  }
  return null;
}

/**
 * CONTRÔLE les trois morceaux du paquet : le `rootfs` et le `paquet`, que la coquille range dans le
 * disque composé, et la `graine`, qu'elle verse dans le volume de données.
 *
 * Chacun porte un nom d'artefact, une taille bornée et une EMPREINTE. C'est la différence de fond
 * avec la v1 : ce que l'installation écrit et ce que le guest boote sont désormais confrontés aux
 * octets reçus, pas seulement comptés.
 *
 * Rend le MOTIF du premier manque, ou `null`.
 *
 * @param {Record<string, any>} descripteur
 * @returns {string | null}
 */
function formeDesMorceaux(descripteur) {
  for (const cle of ["rootfs", "paquet", "graine"]) {
    const motif = formeDUnMorceau(descripteur[cle], cle);
    if (motif !== null) return motif;
  }
  if (!entierBorne(descripteur.graine?.disqueOctets, TAILLE_DISQUE_MAX)) {
    return "taille du disque de données hors bornes";
  }
  // La graine EST l'image du disque de données : les deux tailles sont la même grandeur, vue deux
  // fois. Les admettre différentes laissait installer un ext4 TRONQUÉ dans un volume qui se
  // déclarait complet — le versement écrivait ce que la graine pesait, le volume naissait à la
  // taille annoncée, le manifeste était inscrit (revue de sécurité de la PR #237, constat 3).
  if (descripteur.graine.octets !== descripteur.graine.disqueOctets) {
    return (
      `taille de la graine incohérente : le fichier pèse ${descripteur.graine.octets} octets, ` +
      `le disque de données en déclare ${descripteur.graine.disqueOctets}`
    );
  }
  // La SOMME, et pas seulement chaque morceau : le tampon du disque système est alloué AVANT le
  // premier octet reçu (`acquisition-du-disque-systeme.mjs`), et deux morceaux chacun sous la borne
  // rendaient un `RangeError` nu, hors de tout budget de mémoire (#67, ADR 0010).
  const disqueSysteme = descripteur.rootfs.octets + descripteur.paquet.octets;
  if (disqueSysteme > DISQUE_SYSTEME_MAX_OCTETS) {
    return (
      `disque système hors budget : rootfs + paquet = ${disqueSysteme} octets, ` +
      `le plafond est ${DISQUE_SYSTEME_MAX_OCTETS}`
    );
  }
  return formeDuPrecedent(descripteur);
}

/**
 * LIT le descripteur servi, ou dit ce qui manque.
 *
 * L'absence n'est PAS une erreur : `npm run check` tourne sans les artefacts de l'image de
 * référence, et la coquille doit alors se déclarer sans application plutôt qu'échouer. C'est la même
 * règle que l'état `indisponible` — nommer l'absence au lieu de la traiter comme une panne.
 *
 * **Injoignable = un `TypeError` de `fetch`, et rien d'autre** (#247, D1g ; ADR 0044 § 6) : seul ce cas
 * appelle `repliHorsConnexion`, qui rend le descripteur rangé et vérifié (`hors-connexion.mjs`). Un
 * délai, une réponse HTTP — 5xx comprise — ou du HTML de portail captif n'y mènent jamais : l'origine
 * fait foi. Sans repli fourni, le comportement est celui d'avant : « inatteignable », rien à démarrer.
 *
 * **`distribution` (#347)** : la signature d'une distribution couvre des OCTETS, pas un objet. Avec cette
 * option, le descripteur est lu de ses octets exacts (`lu.octets`, d'où l'objet est tiré — jamais d'une
 * seconde requête), et le bundle voisin `<adresse>.sigstore.json` est lu (`lu.bundle`, `null` s'il
 * manque, est redirigé, en erreur ou n'est pas un objet JSON : l'absence est dite par la vérification,
 * pas ici). Sans l'option, la lecture est celle d'avant, au geste près.
 *
 * @param {{ recuperer?: typeof fetch, repliHorsConnexion?: () => Promise<object>,
 *           fragment?: string, distribution?: boolean }} [options]
 * @returns {Promise<{ present: boolean, descripteur?: object, motif?: string,
 *                     horsConnexion?: object | boolean, code?: string,
 *                     octets?: Uint8Array, bundle?: object | null }>}
 */
export async function lireLeDescripteur({
  recuperer = globalThis.fetch,
  repliHorsConnexion,
  fragment = "",
  distribution = false,
  origine = globalThis.location?.origin ?? null,
} = {}) {
  const resolu = resoudreFragment(fragment);
  if (resolu.mode === "refus") {
    return { present: false, motif: "lien de distribution refusé", refusLien: true };
  }
  if (resolu.mode === "distribution") {
    return lireLeDescripteurDeDistribution({
      lien: resolu.lien,
      recuperer,
      repliHorsConnexion,
      distribution,
      origine,
    });
  }
  return lireLeDescripteurLocal({ recuperer, repliHorsConnexion, fragment, distribution });
}

async function lireLeDescripteurLocal({ recuperer, repliHorsConnexion, fragment, distribution }) {
  const adresse = adresseDuDescripteur(fragment);
  const prefixeAttendu = prefixeDuCatalogue(fragment);
  let reponse;
  try {
    // `redirect: "manual"` : une redirection est une RÉPONSE de l'origine, jamais suivie. Suivie, une
    // boucle lèverait un `TypeError` — le signal de « pas de réseau » — et ouvrirait le repli alors
    // que l'origine a répondu ; un 301 vers une autre origine ferait lire le descripteur d'ailleurs.
    reponse = await recuperer(adresse, { cache: "no-store", redirect: "manual" });
  } catch (erreur) {
    if (estInjoignable(erreur) && repliHorsConnexion !== undefined) {
      const repli = await repliHorsConnexion();
      if (
        repli.present === true &&
        prefixeAttendu !== null &&
        repli.descripteur?.prefixeDesArtefacts !== prefixeAttendu
      ) {
        return {
          present: false,
          motif: `préfixe d'artefacts hors du catalogue : attendu « ${prefixeAttendu} », reçu « ${repli.descripteur?.prefixeDesArtefacts} »`,
        };
      }
      return repli;
    }
    return { present: false, motif: `descripteur inatteignable : ${erreur.message}` };
  }
  if (estUneRedirection(reponse)) {
    return {
      present: false,
      motif: "descripteur redirigé : l'origine a répondu par une redirection",
    };
  }
  if (!reponse.ok) {
    return { present: false, motif: `aucun descripteur servi (${reponse.status})` };
  }
  const corps = await corpsDuDescripteur(reponse, distribution);
  if (corps === null) return { present: false, motif: "descripteur illisible" };
  const { descripteur, octets } = corps;
  const forme = formeDuDescripteur(descripteur, { prefixeAttendu, autoriserParametres: true });
  if (!forme.valide) return { present: false, motif: forme.motif };
  if (!distribution) return { present: true, descripteur };
  return { present: true, descripteur, octets, bundle: await lireLeBundle(recuperer, adresse) };
}

/**
 * Le descripteur de la réponse, ou `null` s'il est illisible. Avec `distribution`, il est tiré des
 * OCTETS exacts (UTF-8 strict), rendus avec lui : la signature couvre des octets, pas un objet.
 */
async function corpsDuDescripteur(reponse, distribution) {
  try {
    if (!distribution) return { descripteur: await reponse.json() };
    const octets = new Uint8Array(await reponse.arrayBuffer());
    const descripteur = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(octets));
    return { descripteur, octets };
  } catch {
    return null;
  }
}

/** Le suffixe du bundle Sigstore, servi à côté du descripteur qu'il signe (#347, ADR 0059 § 9). */
export const SUFFIXE_DU_BUNDLE = ".sigstore.json";

const TAILLE_MAX_JSON_DISTRIBUTION = 1024 * 1024;
const TAILLE_MAX_BUNDLE_DISTRIBUTION = 2 * TAILLE_MAX_JSON_DISTRIBUTION;
const jsonDeDistribution = (octets) =>
  JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(octets));

/**
 * Le bundle Sigstore voisin du descripteur, ou `null` : absent, redirigé, en erreur, injoignable ou
 * qui n'est pas un OBJET JSON. Le verdict est celui de la vérification, jamais d'ici.
 */
async function lireLeBundle(recuperer, adresseDuDescripteur) {
  try {
    const reponse = await recuperer(adresseDuDescripteur + SUFFIXE_DU_BUNDLE, {
      cache: "no-store",
      redirect: "manual",
    });
    // Une redirection (`opaqueredirect`, 3xx) n'est jamais `ok` : `!ok` la refuse.
    if (!reponse.ok) return null;
    const bundle = JSON.parse(await reponse.text());
    // `null` (typeof « object ») est rendu tel quel : c'est déjà « pas de bundle ».
    return typeof bundle === "object" && !Array.isArray(bundle) ? bundle : null;
  } catch {
    return null;
  }
}

/**
 * Lit le pointeur `latest.json` (non signé, ADR 0059 § 6) quand `&tag=` est omis, et exige une
 * étiquette SemVer stricte `vX.Y.Z`. Ne suit aucune redirection, refuse toute origine tierce ou type
 * exécutable.
 */
async function lireLePointeurLatest({ lien, recuperer, origine }) {
  const recu = await recupererParRelais({
    chemin: lien.adresseLatest,
    origine,
    recuperer,
    tailleMax: TAILLE_MAX_JSON_DISTRIBUTION,
  });
  if (!recu.ok) {
    if (recu.raison === "reseau") return { ok: false, erreur: recu.erreur };
    return { ok: false, motif: `pointeur latest.json refusé (${recu.raison})` };
  }
  if (!recu.reponse.ok) {
    return { ok: false, motif: `pointeur latest.json indisponible (${recu.reponse.status})` };
  }
  try {
    const objet = jsonDeDistribution(recu.octets);
    if (!estUnTagValide(objet?.tag)) {
      return { ok: false, motif: "pointeur latest.json invalide" };
    }
    return { ok: true, tag: objet.tag };
  } catch {
    return { ok: false, motif: "pointeur latest.json illisible" };
  }
}

async function repliPourDistribution(erreur, repliHorsConnexion, prefixeAttendu) {
  if (estInjoignable(erreur) && repliHorsConnexion !== undefined) {
    const repli = await repliHorsConnexion();
    if (repli.present === true && repli.descripteur?.prefixeDesArtefacts !== prefixeAttendu) {
      return {
        present: false,
        motif: `préfixe d'artefacts hors de la distribution : attendu « ${prefixeAttendu} », reçu « ${repli.descripteur?.prefixeDesArtefacts} »`,
      };
    }
    return repli;
  }
  return { present: false, motif: `descripteur inatteignable : ${erreur?.message ?? "erreur"}` };
}

/** Lit le bundle Sigstore d'une distribution via le relais, ou rend `null` s'il est absent/illisible. */
async function lireLeBundleDeDistribution({ lien, origine, recuperer }) {
  const bundleRecu = await recupererParRelais({
    chemin: lien.adresseBundle,
    origine,
    recuperer,
    tailleMax: TAILLE_MAX_BUNDLE_DISTRIBUTION,
  });
  if (!bundleRecu.ok || !bundleRecu.reponse.ok) return null;
  try {
    const lu = jsonDeDistribution(bundleRecu.octets);
    return typeof lu === "object" && !Array.isArray(lu) ? lu : null;
  } catch {
    return null;
  }
}

/** Lit `latest.json` (si sans `&tag`), `application.json` et son bundle via le relais de même origine. */
async function lireLeDescripteurDeDistribution({
  lien,
  recuperer,
  repliHorsConnexion,
  distribution,
  origine,
}) {
  let tag = lien.tag;
  if (tag === null) {
    const pointeur = await lireLePointeurLatest({ lien, recuperer, origine });
    if (!pointeur.ok) {
      if (pointeur.erreur !== undefined) {
        return repliPourDistribution(pointeur.erreur, repliHorsConnexion, lien.prefixeRelais);
      }
      return { present: false, motif: pointeur.motif };
    }
    tag = pointeur.tag;
  }
  const recu = await recupererParRelais({
    chemin: lien.adresseDescripteur,
    origine,
    recuperer,
    tailleMax: TAILLE_MAX_JSON_DISTRIBUTION,
  });
  if (!recu.ok) {
    if (recu.raison === "reseau") {
      return repliPourDistribution(recu.erreur, repliHorsConnexion, lien.prefixeRelais);
    }
    return { present: false, motif: `descripteur refusé par le relais (${recu.raison})` };
  }
  if (!recu.reponse.ok) {
    return { present: false, motif: `aucun descripteur servi (${recu.reponse.status})` };
  }
  const { octets } = recu;
  let descripteur;
  try {
    descripteur = jsonDeDistribution(octets);
  } catch {
    return { present: false, motif: "descripteur de distribution illisible" };
  }
  const forme = formeDuDescripteur(descripteur, {
    prefixeAttendu: lien.prefixeRelais,
    autoriserParametres: true,
  });
  if (!forme.valide) return { present: false, motif: forme.motif };
  if (!distribution) return { present: true, descripteur, tag, lien };
  const bundle = await lireLeBundleDeDistribution({ lien, origine, recuperer });
  return { present: true, descripteur, octets, bundle, tag, lien };
}
