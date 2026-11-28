// La SONDE DE DÉMARRAGE : la VM est prête quand RAILS RÉPOND (#351, ADR 0055).
//
// La coquille attendait `/vault/health` en 200 et en JSON. Seule l'application de référence porte
// cette route : une application extérieure n'était JAMAIS prête, et la personne lisait après cinq
// minutes « L'opération n'a pas abouti, sans cause identifiée ». C'est l'outil qui s'adapte à
// l'application, jamais l'inverse (#272).
//
// ## Ce qui vaut « prêt »
//
// TOUTE réponse HTTP. Le pont série (`serial-bridge.py`) ne rend une réponse que si Puma en a rendu
// une : quand rien n'écoute, il rend une ERREUR (`application-injoignable`, `delai-depasse`). Or
// Puma, en mode simple, charge l'application AVANT d'ouvrir son port. Une réponse, quel que soit son
// statut, dit donc que Rails est chargé et qu'il sert. RailsBox (même propriétaire, MIT) juge de même :
// il attend une réponse HTTP, pas une route.
//
// Le chemin sondé reste `/vault/health` : pour une application qui ne le porte pas, Rails rend sa
// 404 sans passer par aucun contrôleur, ce qui en fait la requête la moins coûteuse qu'on puisse lui
// faire ; et l'application de RÉFÉRENCE y rend sa santé (Ruby, Rails, schéma), que ses épreuves
// relisent. Cette santé est un SUPPLÉMENT, lu quand il est là : rien n'en dépend pour démarrer.
//
// ## Ce qu'un échec dit
//
// La cause RÉELLE, en clair : la dernière erreur de la sonde et ce que l'application a imprimé en
// dernier. Un arrêt de l'application (`[vault] application arretee`, écrit par `guest-init.sh`) fait
// échouer TOUT DE SUITE, sans attendre le délai : attendre cinq minutes une application morte ne
// laisse à la personne que le temps de croire qu'elle est lente.

/** Le chemin sondé : la santé de la référence, une 404 de Rails pour toute autre application. */
export const CHEMIN_DE_LA_SONDE = "/vault/health";

/** La ligne que `guest-init.sh` écrit dans le journal de l'application quand elle s'arrête. */
export const MARQUE_D_ARRET = "[vault] application arretee";

/**
 * La FENÊTRE DE SILENCE : un guest qui ne dit RIEN pendant ce temps est déclaré en échec (#351).
 *
 * Le plus long silence d'un démarrage sain est le chargement de Rails, entre le `PID` de Puma et son
 * `Listening` : Puma n'écrit rien pendant. Mesuré le 28/11/2026 sur upkeep (Rails 8.1, PostgreSQL)
 * sous le banc Node : 43 s (49,0 → 92,2 s). Le même boot sous Chrome a mis environ 4,3 fois plus
 * longtemps jusqu'au `PID` (≈ 210 s contre 49 s), d'où ≈ 185 s attendus sous Chrome. 240 s laissent
 * une marge d'un tiers ; un guest vraiment muet échoue ainsi avant les 300 s d'hier.
 */
export const SILENCE_MAX_MS = 240_000;

/**
 * Ce qui n'est PAS un signe de vie : l'ÉCHO de nos propres trames `@VLT1`. Tant que le pont n'a pas
 * passé le terminal en mode brut — ou si le guest est resté à l'invite `(initramfs)` —, le tty renvoie
 * chaque requête de la sonde : la compter ferait tenir pour vivant un guest qui ne fait que l'écho.
 */
export const ECHO_DE_LA_SONDE = /VLT1/;

/** Ce qu'une cause peut peser : elle s'affiche dans une alerte, pas dans un journal. */
export const LONGUEUR_MAX_DE_LA_CAUSE = 600;

const LONGUEUR_MAX_D_UNE_LIGNE = 240;

/**
 * Les signatures d'échec qu'une application Rails rencontre en arrivant dans un coffre, du plus
 * précis au plus général. Le texte dit ce qui manque, pas ce que Ruby a imprimé.
 */
//
// Chaque motif vise le MESSAGE D'ERREUR que Ruby, Bundler ou Rails impriment, jamais un mot : le
// motif `database` de la première rédaction s'éveillait sur toute ligne qui nommait une base, et
// `secret_key_base` sur la ligne de l'outil qui venait justement de la fournir (essai réel du 28/11).
const CAUSES_CONNUES = Object.freeze([
  {
    motif: /Missing `?secret_key_base/,
    texte: "Rails exige une clé secrète (secret_key_base) et ne l'a pas trouvée.",
  },
  {
    motif: /\r': No such file|bad interpreter/,
    texte: "Un script de l'application a des fins de ligne Windows (CRLF).",
  },
  {
    motif:
      /Bundler::GemNotFound|Could not find .* in (locally installed gems|any of the sources)|Run `bundle install`/,
    texte: "Une gemme du Gemfile.lock manque dans le paquet.",
  },
  {
    motif:
      /ActiveRecord::(ConnectionNotEstablished|NoDatabaseError|DatabaseConnectionError|StatementInvalid)|SQLite3::\w+Exception|PG::\w+(Error|Bad)/,
    texte: "Rails n'a pas pu ouvrir sa base de données.",
  },
]);

/**
 * Les lignes que l'OUTIL écrit lui-même dans le journal de l'application (`guest-init.sh`,
 * `secret-du-coffre.sh`, `schema-du-volume.sh`) : elles disent ce que le coffre a fait, jamais ce que
 * l'application a rencontré. Elles ne sont ni une cause ni « la dernière ligne de l'application ».
 */
const LIGNE_DE_L_OUTIL = /^\[(vault|init|schema)\]/;

/** Une ligne lisible : sans caractère de contrôle, et bornée. */
function lisible(ligne) {
  const propre = String(ligne)
    // eslint-disable-next-line no-control-regex
    .replace(/\u001b\[[0-9;]*[A-Za-z]/g, "")
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return propre.length <= LONGUEUR_MAX_D_UNE_LIGNE
    ? propre
    : `${propre.slice(0, LONGUEUR_MAX_D_UNE_LIGNE - 1)}…`;
}

/** Ce que la dernière erreur de la sonde dit, en clair. */
function sondeEnClair(derniereErreur) {
  const message = derniereErreur?.message ?? "";
  if (/application-injoignable/.test(message)) return "rien n'écoutait sur son port";
  if (/delai|aucune réponse/i.test(message)) return "elle ne répondait pas à temps";
  return message === "" ? null : lisible(message);
}

/**
 * La CAUSE d'un démarrage qui n'a pas abouti, en une ou deux phrases qu'une personne peut lire.
 *
 * @param {{ arretee?: boolean, delaiS?: number, derniereErreur?: Error | null,
 *           lignes?: readonly string[] }} constat
 * @returns {string}
 */
export function causeDuDemarrage({
  arretee = false,
  delaiS = null,
  silenceS = null,
  derniereErreur = null,
  lignes = [],
}) {
  const deLApplication = lignes.filter((ligne) => !LIGNE_DE_L_OUTIL.test(String(ligne).trim()));
  const parlantes = deLApplication.map(lisible).filter((ligne) => ligne !== "");
  const phrases = [];
  if (arretee) {
    phrases.push("L'application s'est arrêtée pendant son démarrage.");
  } else if (silenceS !== null) {
    const sonde = sondeEnClair(derniereErreur);
    phrases.push(
      `L'application ne donne plus signe de vie depuis ${silenceS} s` +
        `${sonde === null ? "" : ` : ${sonde}`}.`,
    );
  } else {
    const sonde = sondeEnClair(derniereErreur);
    const duree = delaiS === null ? "" : ` en ${delaiS} s`;
    phrases.push(`L'application n'a pas répondu${duree}${sonde === null ? "" : ` : ${sonde}`}.`);
  }
  const connue = CAUSES_CONNUES.find(({ motif }) =>
    deLApplication.some((ligne) => motif.test(ligne)),
  );
  if (connue !== undefined) phrases.push(connue.texte);
  const derniere = parlantes.at(-1);
  if (derniere !== undefined) phrases.push(`Dernière ligne de l'application : « ${derniere} ».`);
  const cause = phrases.join(" ");
  return cause.length <= LONGUEUR_MAX_DE_LA_CAUSE
    ? cause
    : `${cause.slice(0, LONGUEUR_MAX_DE_LA_CAUSE - 1)}…`;
}

/** Un échec de démarrage qui porte sa cause en clair. */
export class DemarrageSansReponse extends Error {
  constructor(message, causeEnClair) {
    super(message);
    this.name = "DemarrageSansReponse";
    this.causeEnClair = causeEnClair;
  }
}

/** La santé publiée par la réponse, si c'est un 200 en JSON ; `null` sinon. */
function santeDe(reponse) {
  if (reponse.statut !== 200) return null;
  try {
    const sante = JSON.parse(new TextDecoder().decode(reponse.corps));
    return sante !== null && typeof sante === "object" ? sante : null;
  } catch {
    // Un 200 qui n'est pas du JSON est une RÉPONSE de Rails : prêt, sans santé à relire.
    return null;
  }
}

/**
 * LÈVE si le guest se tait depuis plus de `silenceMs` : rien de neuf sur sa série ni dans le journal
 * de l'application. Sans `derniereActivite`, le silence se compte depuis le début de l'attente.
 */
function exigerUnSigneDeVie({
  maintenant,
  derniereActivite,
  debut,
  silenceMs,
  derniereErreur,
  lignes,
}) {
  const depuis = derniereActivite === null ? debut : Math.max(debut, derniereActivite());
  const silence = maintenant() - depuis;
  if (silence <= silenceMs) return;
  const silenceS = Math.round(silence / 1000);
  throw new DemarrageSansReponse(
    `Le guest se tait depuis ${silenceS} s ; dernière erreur de la sonde : ${derniereErreur.message}`,
    causeDuDemarrage({ silenceS, derniereErreur, lignes: lignes() }),
  );
}

/**
 * ATTEND que Rails réponde, et rend la durée mesurée et la santé éventuelle.
 *
 * Deux bornes, et non plus une (essai réel du 28/11, #351) : la FENÊTRE DE SILENCE — le guest qui ne
 * dit plus rien pendant `silenceMs` est déclaré en échec — et le PLAFOND absolu `totalTimeoutMs`, pour
 * qu'un guest qui boucle en écrivant ne tienne pas indéfiniment. `derniereActivite` rend l'instant de
 * la dernière ligne du guest, selon la même horloge que `maintenant`.
 *
 * @param {{ requete: (methode: string, chemin: string, reglages?: object) => Promise<{
 *             statut: number, corps: Uint8Array }>,
 *           lignes: () => readonly string[],
 *           totalTimeoutMs: number, probeTimeoutMs?: number, intervalMs?: number,
 *           pause?: (ms: number) => Promise<void>, maintenant?: () => number,
 *           silenceMs?: number, derniereActivite?: (() => number) | null }} reglages
 * @returns {Promise<{ durationMs: number, sante: Record<string, any> | null, statut: number }>}
 */
export async function attendreQueRailsReponde({
  requete,
  lignes,
  totalTimeoutMs,
  probeTimeoutMs = 5_000,
  intervalMs = 2_000,
  pause = (ms) => new Promise((resoudre) => setTimeout(resoudre, ms)),
  maintenant = () => Date.now(),
  silenceMs = SILENCE_MAX_MS,
  derniereActivite = null,
}) {
  const debut = maintenant();
  const estArretee = () => lignes().some((ligne) => String(ligne).includes(MARQUE_D_ARRET));
  let derniereErreur;
  do {
    try {
      const reponse = await requete("GET", CHEMIN_DE_LA_SONDE, { timeoutMs: probeTimeoutMs });
      return { durationMs: maintenant() - debut, sante: santeDe(reponse), statut: reponse.statut };
    } catch (erreur) {
      derniereErreur = erreur instanceof Error ? erreur : new Error(String(erreur));
    }
    if (estArretee()) {
      throw new DemarrageSansReponse(
        `L'application s'est arrêtée ; dernière erreur de la sonde : ${derniereErreur.message}`,
        causeDuDemarrage({ arretee: true, derniereErreur, lignes: lignes() }),
      );
    }
    await pause(intervalMs);
    exigerUnSigneDeVie({ maintenant, derniereActivite, debut, silenceMs, derniereErreur, lignes });
  } while (maintenant() - debut < totalTimeoutMs);
  const delaiS = Math.round(totalTimeoutMs / 1000);
  throw new DemarrageSansReponse(
    `Rails n'a pas répondu à ${CHEMIN_DE_LA_SONDE} en ${delaiS} s ; dernière erreur : ` +
      `${derniereErreur?.message ?? "aucune"}`,
    causeDuDemarrage({ delaiS, derniereErreur, lignes: lignes() }),
  );
}
