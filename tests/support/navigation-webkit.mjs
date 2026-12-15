// Contournement MESURÉ du blocage Playwright ↔ WebKit suivi dans #217.
//
// Deux signatures ont été relevées sur des traces CI réelles (run 35027189101 sur
// `tests/apparence/parcours.spec.mjs`, PR #323 sur `reserve-demarrage.spec.mjs`, run 49653229546
// sur `enveloppe-frontiere.spec.mjs`) :
//  1. le document est déjà chargé (`readyState === "complete"` à l'URL demandée) tandis que
//     `page.goto` n'émet jamais `load` ;
//  2. sur un contexte WebKit neuf, la première requête vers un serveur local sain (`127.0.0.1` ou
//     `localhost`) reste sans réponse (`status: -1`, page restée sur `about:blank`) alors que le
//     serveur local répond immédiatement en `HEAD`.
//
// On ne fait jamais une reprise d'épreuve ici : on ne récupère que ces deux signatures exactes,
// après une sonde serveur pour la seconde afin de ne jamais masquer un serveur arrêté (tests hors
// ligne `reserve-*.spec.mjs`) ou en erreur, et on annote chaque récupération pour que le relevé CI
// la compte au lieu de la cacher.

export const ANNOTATION_RECUPERATION_WEBKIT = "navigation-webkit-recuperee";
export const DELAI_SONDE_WEBKIT_MS = 10_000;
const DELAI_SONDE_DOCUMENT_MS = 2_000;
const DELAI_SONDE_SERVEUR_MS = 2_000;

const PAGE_INSTRUMENTEE = Symbol("navigation WebKit instrumentée");

function apres(delaiMs) {
  let id;
  const promesse = new Promise((resolve) => {
    id = globalThis.setTimeout(resolve, delaiMs);
  });
  promesse.annuler = () => globalThis.clearTimeout(id);
  return promesse;
}

function rendre(issue) {
  if (issue.reussie) return issue.valeur;
  throw issue.erreur;
}

function urlAbsolue(cible, baseURL) {
  try {
    return new globalThis.URL(cible, baseURL).href;
  } catch {
    return null;
  }
}

function estBouclageLocal(cibleAbsolue) {
  try {
    const url = new globalThis.URL(cibleAbsolue);
    if (url.protocol !== "http:" && url.protocol !== "https:") return false;
    return url.hostname === "127.0.0.1" || url.hostname === "localhost" || url.hostname === "::1";
  } catch {
    return false;
  }
}

async function lireEtatDocument(page) {
  const borne = apres(DELAI_SONDE_DOCUMENT_MS);
  try {
    return await Promise.race([
      page
        .evaluate(() => ({
          url: globalThis.location.href,
          pret: globalThis.document.readyState,
        }))
        .catch(() => null),
      borne.then(() => null),
    ]);
  } finally {
    borne.annuler();
  }
}

/**
 * Vérifie depuis Node que le serveur local de test répond bien sur cette URL.
 * Un serveur arrêté (tests hors ligne) ou en erreur 5xx rend `false` : le `goto` original garde
 * alors la main et son erreur reste probante.
 */
async function sonderServeurLocalParDefaut(cibleAbsolue) {
  if (!estBouclageLocal(cibleAbsolue) || typeof globalThis.fetch !== "function") return false;
  const controleur = new globalThis.AbortController();
  const minuterie = globalThis.setTimeout(() => controleur.abort(), DELAI_SONDE_SERVEUR_MS);
  try {
    const reponse = await globalThis.fetch(cibleAbsolue, {
      method: "HEAD",
      redirect: "manual",
      signal: controleur.signal,
    });
    return reponse.status < 500;
  } catch {
    return false;
  } finally {
    globalThis.clearTimeout(minuterie);
  }
}

/**
 * Instrumente les navigations d'une page WebKit. Les dépendances temporelles et réseau sont
 * injectables pour éprouver chaque garde sans faire attendre les tests unitaires.
 */
export function instrumenterNavigationWebkit(
  page,
  {
    browserName,
    baseURL,
    annoter = () => {},
    journaliser = (message) => globalThis.console.warn(message),
    attendre = apres,
    sonderServeurLocal = sonderServeurLocalParDefaut,
    delaiMs = DELAI_SONDE_WEBKIT_MS,
  },
) {
  if (browserName !== "webkit" || page[PAGE_INSTRUMENTEE]) return false;

  const gotoOriginal = page.goto.bind(page);
  Object.defineProperty(page, PAGE_INSTRUMENTEE, { value: true });

  page.goto = async (cible, options) => {
    // Un délai court explicitement demandé par une épreuve garde toute son autorité.
    if (typeof options?.timeout === "number" && options.timeout <= delaiMs) {
      return gotoOriginal(cible, options);
    }

    let issue = null;
    const navigation = gotoOriginal(cible, options).then(
      (valeur) => {
        issue = { reussie: true, valeur };
        return issue;
      },
      (erreur) => {
        issue = { reussie: false, erreur };
        return issue;
      },
    );

    const attente = attendre(delaiMs);
    try {
      await Promise.race([navigation, attente]);
    } finally {
      attente?.annuler?.();
    }
    if (issue) return rendre(issue);

    const cibleAbsolue = urlAbsolue(cible, baseURL || page.url());
    const etat = cibleAbsolue ? await lireEtatDocument(page) : null;
    if (issue) return rendre(issue);
    if (!etat) return rendre(await navigation);

    let motif = null;
    if (etat.url === cibleAbsolue && etat.pret === "complete") {
      motif = `page complète mais page.goto sans réponse après ${delaiMs} ms`;
    } else if (
      etat.url === "about:blank" &&
      cibleAbsolue !== "about:blank" &&
      estBouclageLocal(cibleAbsolue) &&
      (await sonderServeurLocal(cibleAbsolue))
    ) {
      motif = `navigation restée sur about:blank après ${delaiMs} ms malgré un serveur local sain`;
    }

    if (issue) return rendre(issue);
    if (!motif) return rendre(await navigation);

    const description = `${cibleAbsolue} — ${motif}`;
    annoter({ type: ANNOTATION_RECUPERATION_WEBKIT, description });
    journaliser(`[WebKit navigation récupérée] ${description}`);

    // `navigation` possède déjà ses deux gestionnaires : son rejet d'interruption n'est pas orphelin.
    return gotoOriginal(cible, options);
  };
  return true;
}
