// Le SIGNE DE VIE d'un guest qui démarre : ce que l'hôte peut MESURER, et pas seulement ce qu'il dit
// (#351, ADR 0055).
//
// Le chargement de Rails est MUET : Puma n'écrit rien entre son `PID` et son `Listening`. Sous le banc
// Node, upkeep (Rails 8.1, PostgreSQL) y passe 43 à 51 s ; le coordinateur l'a vu durer plus de
// 4 min 30 sous Chrome. Une fenêtre de silence fondée sur les seules lignes déclarerait l'échec
// pendant un chargement légitime. Trois signes de vie, tous lus côté hôte, sans rien demander au
// guest :
//
//  1. les INSTRUCTIONS exécutées, par `get_instruction_counter` de v86. C'est le signe le plus
//     fiable d'un guest qui calcule : mesuré le 28/11/2026 sur upkeep, 80 à 170 M par seconde pendant
//     le chargement de Rails, sous Node comme sous Chromium, contre 0,6 à 1 M par seconde au repos.
//     Le seuil est placé à 10 M par seconde, un ordre de grandeur de chaque côté. Le compteur est un
//     entier 32 bits qui reboucle (toutes les 25 s à 170 M/s) : il est lu par DIFFÉRENCE non signée,
//     ce qui exige une lecture plus fréquente que le rebouclage — la sonde lit toutes les 2 à 7 s ;
//  2. les ENTRÉES-SORTIES du disque de données (le journal de blocs de l'adaptateur OPFS) : un guest
//     qui attend son disque ne calcule pas, mais il avance ;
//  3. les LIGNES du guest — série et journal de l'application —, sauf l'ÉCHO des trames `@VLT1` de la
//     sonde, que renvoie un terminal pas encore en mode brut ou un guest resté à l'invite
//     `(initramfs)` : le compter ferait vivre un guest qui ne fait que l'écho.
//
// Ce qui n'est PAS un signe de vie : les lectures du disque SYSTÈME (rootfs et paquet). Il est tenu
// en mémoire par la coquille (`creerTamponRootfs`) : ses lectures ne coûtent ni n'attendent rien, et
// elles sont couvertes par les instructions qui les demandent.

/** En deçà, le guest est au repos : il ne fait que ses interruptions d'horloge. */
export const SEUIL_D_ACTIVITE_PAR_SECONDE = 10_000_000;

/** Ce qui n'est pas un signe de vie : l'écho de nos propres trames. */
export const ECHO_DE_LA_SONDE = /VLT1/;

const MAX_32_BITS = 0x1_0000_0000;

/**
 * Crée le suivi d'activité d'un guest. `derniereActivite()` ÉCHANTILLONNE les compteurs à chaque
 * appel, et rend l'instant du dernier signe de vie selon `maintenant`.
 *
 * @param {{ lireInstructions: () => number | null, lireEntreesSorties: () => number,
 *           maintenant?: () => number }} sources
 */
export function creerSuiviDActivite({
  lireInstructions,
  lireEntreesSorties,
  maintenant = () => Date.now(),
}) {
  let derniere = maintenant();
  let echantillon = {
    instant: derniere,
    instructions: lireInstructions(),
    entreesSorties: lireEntreesSorties(),
  };

  const calcule = (avant, apres, duree) => {
    if (typeof avant !== "number" || typeof apres !== "number" || duree <= 0) return false;
    const executees = (apres - avant + MAX_32_BITS) % MAX_32_BITS;
    return (executees * 1000) / duree >= SEUIL_D_ACTIVITE_PAR_SECONDE;
  };

  return {
    /** Une ligne du guest : un signe de vie, sauf l'écho de la sonde. */
    ligne(texte) {
      if (!ECHO_DE_LA_SONDE.test(String(texte))) derniere = maintenant();
    },
    derniereActivite() {
      const instant = maintenant();
      const instructions = lireInstructions();
      const entreesSorties = lireEntreesSorties();
      const duree = instant - echantillon.instant;
      if (
        calcule(echantillon.instructions, instructions, duree) ||
        entreesSorties !== echantillon.entreesSorties
      ) {
        derniere = instant;
      }
      echantillon = { instant, instructions, entreesSorties };
      return derniere;
    },
  };
}
