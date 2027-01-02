// La FRONTIÈRE APPLICATIVE (#175 : scission de `public/main.mjs`) : le cadre, le port restreint
// accordé au document applicatif, et les refus qui gardent l'un et l'autre.
//
// Ce module ADMET ou REFUSE, il ne décide jamais lui-même de la forme du refus : `evaluerAnnonce` et
// `evaluerRequete` (`src/coquille/admission-applicative.mjs`) restent seuls maîtres de la liste
// d'admission. Il ne parle aux trois autres modules de branchement que par le RELEVÉ et par le pont
// que `main.mjs` lui passe.

import { evaluerAnnonce, evaluerRequete } from "/src/coquille/admission-applicative.mjs";
import {
  TYPES_APPLICATIFS,
  decoderMessage,
  enveloppeDeMessage,
  sansCapacite,
} from "/src/coquille/contrat-de-messages.mjs";
import {
  CODES_REFUS_COQUILLE,
  codeDeRefusAdmis,
  messageDeRefus,
} from "/src/coquille/refus-de-coquille.mjs";
import {
  DELAI_RELAIS_COQUILLE_MS,
  evaluerRequeteRelayee,
  relaisAbandonne,
} from "/src/coquille/relais-http.mjs";
import { creerLaVeilleDuCourtier } from "./presence-du-courtier.mjs";

// ADR 0038, § File d'attente. La taille d'une chaîne base64 est comptée en UTF-16.
const REQUETES_EN_VOL_MAXIMUM = 32;
const REQUETES_EN_ATTENTE_MAXIMUM = 160;
const OCTETS_DE_CORPS_EN_ATTENTE_MAXIMUM = 4 * 1024 * 1024;

/**
 * Compte un refus, par code. Le même choix que celui du canal privilégié, motivé par le même
 * incident (revue de la PR #166) : jamais de recopie, seulement un compte.
 *
 * @param {Record<string, number>} compteurs
 * @param {string} code
 */
function compter(compteurs, code) {
  compteurs[code] = (compteurs[code] ?? 0) + 1;
}

/**
 * @param {object} config
 * @param {object} config.rapport
 * @param {() => void} config.publier
 * @param {(nom: string) => void} config.mesurer
 * @param {Element} config.emplacementDuCadre
 * @param {{ canal: { demanderLEtat(): Promise<unknown> }, cycle: { estMort(): boolean }, verrouillage: { signalerActivite(nom: string): void } }} config.pont
 */
export function creerFrontiereApplicative({ rapport, publier, mesurer, emplacementDuCadre, pont }) {
  let cadre = null;
  let portRestreint = null;
  let observerLeCadre = null;
  /** Le `sessionStorage` de cet onglet est-il à effacer avant de servir ? Décidé avant le cadre (ADR 0069). */
  let sessionAVider = true;
  /**
   * Le relais est-il ABANDONNÉ ? Posé par le verrouillage et les fins d'onglet, jamais retiré : une
   * coquille qui a cessé de servir ne recommence pas sans un rechargement.
   */
  let relaisRetire = false;
  /** Le courtier a-t-il répondu ? Un constat pour la page (#640), jamais une condition d'octroi. */
  const veille = creerLaVeilleDuCourtier({ rapport, publier });

  window.addEventListener("message", (event) => {
    // Une annonce ne TRANSFÈRE rien (voir le raisonnement dans l'historique de `main.mjs` avant
    // #175, tiré de la revue de la PR #166).
    if (event.ports.length > 0) {
      return refuserLAnnonce(CODES_REFUS_COQUILLE.capaciteDansUnMessage);
    }
    const decode = decoderMessage(event.data);
    const verdict = evaluerAnnonce({
      canalPrivilegiePret: rapport.canalPrivilegie === "etabli",
      type: decode.ok ? decode.type : null,
      origine: event.origin,
      fenetreEstLeCadre: cadre !== null && event.source === cadre.contentWindow,
      origineAttendue: rapport.origineApplicative,
      dejaOctroye: rapport.portOctroye,
    });
    if (!verdict.accepte) return refuserLAnnonce(verdict.code);
    if (sessionAVider) {
      // Sans port, aucune application ne s'affiche : un document qui n'efface pas n'obtient rien.
      if (decode.message.sessionVide !== true) return demanderDeViderLaSession(event.source);
      sessionAVider = false;
      pont.repere.retenir();
    }
    octroyerLePortRestreint(event.source, rapport.origineApplicative);
  });

  /** @param {WindowProxy} destinataire */
  function demanderDeViderLaSession(destinataire) {
    destinataire.postMessage(
      enveloppeDeMessage(TYPES_APPLICATIFS.sessionAVider),
      rapport.origineApplicative,
    );
  }

  /** @param {string} code */
  function refuserLAnnonce(code) {
    rapport.annoncesRefusees += 1;
    compter(rapport.refusDAnnonce, code);
    publier();
  }

  /**
   * Octroie le port restreint une seule fois. La vérification de l'annonce refuse un nouvel octroi,
   * même après un rechargement du cadre. Le port privilégié n'est jamais transmis et le message
   * d'octroi ne porte que le port restreint.
   *
   * @param {WindowProxy} destinataire
   * @param {string} origineCible
   */
  function octroyerLePortRestreint(destinataire, origineCible) {
    const restreint = new MessageChannel();
    restreint.port1.addEventListener("message", (event) =>
      surRequeteApplicative(restreint.port1, event),
    );
    restreint.port1.start();
    portRestreint = restreint.port1;
    destinataire.postMessage(enveloppeDeMessage(TYPES_APPLICATIFS.octroi), origineCible, [
      restreint.port2,
    ]);
    rapport.portOctroye = true;
    rapport.journal.push("port-restreint-octroye");
    veille.repondue();
  }

  const correlationsEnVol = new Set();
  // L'ordre d'insertion de la Map est l'ordre de service. Les entrées ne détiennent aucun port.
  const enAttente = new Map();
  let octetsDeCorpsEnAttente = 0;

  /** Juge le message entier avant de lui réserver une place. */
  function surRequeteApplicative(port, event) {
    if (event.ports.length > 0) {
      return refuserLaRequete(port, CODES_REFUS_COQUILLE.capaciteDansUnMessage, null, null);
    }
    const verdict = evaluerRequete(event.data);
    if (!verdict.admise) {
      return refuserLaRequete(port, verdict.code, verdict.recu, verdict.correlation);
    }
    const { type, correlation } = verdict;
    if (correlationsEnVol.has(correlation) || enAttente.has(correlation)) {
      return refuserLaRequete(port, CODES_REFUS_COQUILLE.correlationDupliquee, type, correlation);
    }
    const http = type === TYPES_APPLICATIFS.requeteHttp ? evaluerRequeteRelayee(event.data) : null;
    if (http?.ok === false) {
      return refuserLaRequete(port, CODES_REFUS_COQUILLE.requeteHttpRefusee, type, correlation);
    }
    if (requeteAbandonnee(type)) return compterLAbandon();

    const echeance = performance.now() + DELAI_RELAIS_COQUILLE_MS;
    // Réunit avant l'attente les variantes de casse d'un même en-tête, comme avant le relais.
    const requete =
      http === null
        ? null
        : {
            methode: http.methode,
            chemin: http.chemin,
            entetes: Object.fromEntries(http.entetes),
            corps: http.corps,
          };
    if (correlationsEnVol.size < REQUETES_EN_VOL_MAXIMUM) {
      return servir(port, { type, correlation, requete, echeance });
    }

    const octets = (requete?.corps?.length ?? 0) * 2;
    if (
      enAttente.size >= REQUETES_EN_ATTENTE_MAXIMUM ||
      octetsDeCorpsEnAttente + octets > OCTETS_DE_CORPS_EN_ATTENTE_MAXIMUM
    ) {
      return refuserLaRequete(port, CODES_REFUS_COQUILLE.tropDeRequetes, type, correlation);
    }
    octetsDeCorpsEnAttente += octets;
    const minuterie = armerLAttente(correlation, echeance);
    enAttente.set(correlation, { type, correlation, requete, echeance, octets, minuterie });
  }

  function armerLAttente(correlation, echeance) {
    return setTimeout(() => expirerLAttente(correlation), echeance - performance.now());
  }

  function retirerDeLaFile(correlation) {
    const entree = enAttente.get(correlation);
    enAttente.delete(correlation);
    clearTimeout(entree.minuterie);
    octetsDeCorpsEnAttente -= entree.octets;
    return entree;
  }

  function expirerLAttente(correlation) {
    const { type } = retirerDeLaFile(correlation);
    if (requeteAbandonnee(type)) return compterLAbandon();
    refuserLaRequete(portRestreint, CODES_REFUS_COQUILLE.gesteRompu, type, correlation);
  }

  function terminerLeService(correlation) {
    correlationsEnVol.delete(correlation);
    if (abandonne()) abandonnerLesAttentes();
    while (enAttente.size > 0 && correlationsEnVol.size < REQUETES_EN_VOL_MAXIMUM) {
      const correlationSuivante = enAttente.keys().next().value;
      if (enAttente.get(correlationSuivante).echeance <= performance.now()) {
        expirerLAttente(correlationSuivante);
      } else {
        servir(portRestreint, retirerDeLaFile(correlationSuivante));
      }
    }
  }

  function abandonnerLesAttentes() {
    for (const [correlation, { type }] of enAttente) {
      if (requeteAbandonnee(type)) {
        retirerDeLaFile(correlation);
        compterLAbandon();
      }
    }
  }

  function requeteAbandonnee(type) {
    // Un cadre qui reste en place après la mort du Worker peut encore lire l'état du coffre.
    return relaisRetire || (type === TYPES_APPLICATIFS.requeteHttp && pont.cycle.estMort());
  }

  function servir(port, { type, correlation, requete, echeance }) {
    correlationsEnVol.add(correlation);
    pont.verrouillage.signalerActivite("message-du-cadre");
    if (type === TYPES_APPLICATIFS.requeteHttp) {
      return servirLaRequeteRelayee(port, requete, correlation, echeance);
    }
    pont.canal
      .demanderLEtat()
      .then((charge) => {
        if (relaisRetire) return;
        port.postMessage(
          enveloppeDeMessage(
            TYPES_APPLICATIFS.etatReponse,
            sansCapacite({ correlation, ...charge }),
          ),
        );
      })
      .finally(() => terminerLeService(correlation));
  }

  /**
   * Relaie une requête admise avec le temps qu'il lui reste après l'attente. Le relevé n'en garde
   * que des comptes. Aucun octet du trafic relayé n'y figure.
   */
  async function servirLaRequeteRelayee(port, requete, correlation, echeance) {
    rapport.relais.demandees += 1;
    publier();

    // Le canal de confiance garde sa propre borne. Même si la réponse a expiré pour le cadre, la
    // place en vol reste occupée jusqu'au retour du canal : le Worker travaille peut-être encore.
    let delaiDepasse = false;
    const type = TYPES_APPLICATIFS.requeteHttp;
    const expirer = () => {
      if (delaiDepasse || abandonne()) return;
      delaiDepasse = true;
      refuserLaRequete(port, CODES_REFUS_COQUILLE.gesteRompu, type, correlation);
    };
    const minuterie = setTimeout(expirer, echeance - performance.now());
    try {
      const reponse = await pont.canal.relayerRequete(requete);
      if (performance.now() >= echeance) expirer();
      if (!delaiDepasse) rendreLaReponseRelayee(port, correlation, reponse);
    } catch (erreur) {
      if (performance.now() >= echeance) expirer();
      if (delaiDepasse) return;
      if (abandonne()) return compterLAbandon();
      refuserLaRequete(port, erreur?.code ?? CODES_REFUS_COQUILLE.gesteRompu, type, correlation);
    } finally {
      clearTimeout(minuterie);
      terminerLeService(correlation);
    }
  }

  /**
   * REND au cadre ce que le guest a répondu — sauf si la coquille a cessé de servir entre-temps.
   *
   * C'est la garde du VERROUILLAGE (#169, ADR 0031), appliquée au chemin neuf : le verrouillage
   * retire le cadre, et une réponse en vol qui le rattraperait dessinerait des pixels du coffre
   * après sa fermeture. Elle est contrôlée ICI, à l'instant de poster, et non à l'instant de
   * demander : entre les deux il y a le guest, et c'est justement là que le geste de l'utilisateur
   * tombe.
   */
  function rendreLaReponseRelayee(port, correlation, reponse) {
    if (abandonne()) return compterLAbandon();
    rapport.relais.servies += 1;
    rapport.relais.octetsRendus += reponse.corps?.length ?? 0;
    port.postMessage(
      enveloppeDeMessage(
        TYPES_APPLICATIFS.requeteHttpReponse,
        sansCapacite({
          correlation,
          statut: reponse.statut,
          entetes: reponse.entetes,
          corps: reponse.corps,
        }),
      ),
    );
    // Le boot et les refus ne comptent pas. Une première page servie ou une redirection Rails
    // (par exemple après un enregistrement) suffisent, sans lecture du corps ni du chemin.
    if (reponse.statut >= 200 && reponse.statut < 400) rapport.relais.premiereReussite = true;
    publier();
  }

  /** La coquille a-t-elle cessé de servir ? Mort du Worker, ou relais explicitement abandonné. */
  function abandonne() {
    return relaisAbandonne({ relaisAbandonne: relaisRetire, workerMort: pont.cycle.estMort() });
  }

  /** COMPTE un abandon. Rien n'est posté : le cadre n'existe plus, ou ne doit plus rien recevoir. */
  function compterLAbandon() {
    rapport.relais.abandonnees += 1;
    compter(rapport.refusDeRequete, CODES_REFUS_COQUILLE.relaisAbandonne);
    publier();
  }

  /**
   * Rend un refus TYPÉ à l'application, et le COMPTE.
   *
   * @param {MessagePort} port
   * @param {string} code
   * @param {string | null} recu
   * @param {string | null} correlation
   */
  function refuserLaRequete(port, codeRecu, recu, correlation) {
    // L'ensemble CLOS du § 10.5, et rien d'autre, entre dans le relevé et sur le port.
    const code = codeDeRefusAdmis(codeRecu);
    rapport.requetesRefusees += 1;
    compter(rapport.refusDeRequete, code);
    publier();
    const message =
      code === CODES_REFUS_COQUILLE.tropDeRequetes
        ? "Le coffre a trop de demandes en cours. Réessayez dans un instant."
        : messageDeRefus(code);
    const corps = { code, message };
    if (recu !== null) corps.recu = recu;
    if (correlation !== null) corps.correlation = correlation;
    port.postMessage(enveloppeDeMessage(TYPES_APPLICATIFS.refus, corps));
  }

  /** Pousse l'annonce de barrière vers l'application, si un port lui a été octroyé. */
  function pousserLaBarriere() {
    // La MÊME garde que les réponses relayées : un cadre retiré ne reçoit plus d'annonce (revue de
    // sécurité de la PR #203, constat 14).
    if (abandonne()) return;
    if (portRestreint === null) return;
    portRestreint.postMessage(
      enveloppeDeMessage(TYPES_APPLICATIFS.barriere, { barrieres: rapport.barrieres }),
    );
  }

  /**
   * Crée le cadre applicatif. Appelé UNIQUEMENT après l'établissement du canal privilégié.
   *
   * @param {string} url
   * @param {{ sessionAVider: boolean }} onglet seul un `false` franc dispense d'effacer la session
   */
  function creerLeCadre(url, onglet) {
    sessionAVider = onglet?.sessionAVider !== false;
    const element = document.createElement("iframe");
    element.id = "document-applicatif";
    element.title = "document applicatif";
    // La SANDBOX, jeton par jeton, et rien de plus (#192, ADR 0038) :
    //
    //  - `allow-scripts` — sans lui, rien de ce que le guest rend ne s'exécute ;
    //  - `allow-same-origin` — conservé sur une iframe INTER-ORIGINE : il ne rend pas la sandbox
    //    contournable, il rend à l'application son propre stockage (ADR 0002, conséquence 3) ;
    //  - `allow-forms` — NEUF. Un contexte sandboxé qui ne le porte pas voit toute soumission de
    //    formulaire BLOQUÉE par le moteur, avant qu'aucune requête ne parte : « Blocked form
    //    submission … because the form's frame is sandboxed ». Mesuré le 12 septembre 2026 sur
    //    Chromium, sur le scénario de bout en bout — le formulaire de l'application de référence ne
    //    produisait AUCUNE requête, donc aucune interception, donc aucun relais.
    //
    // Ce que `allow-forms` ajoute, exactement : soumettre un formulaire. Il n'ajoute ni popup, ni
    // navigation du sommet, ni modale, ni téléchargement, ni verrouillage du pointeur — et une
    // application qui pouvait déjà émettre un `fetch` (par `allow-scripts`) pouvait déjà atteindre
    // tout ce qu'un formulaire atteint. Ce qu'il rend possible n'est donc pas une capacité neuve,
    // c'est la capacité de le faire comme une application ordinaire l'écrit.
    //
    // Ce qui reste REFUSÉ, et qui compte : `allow-top-navigation` (le cadre ne déplace pas la
    // coquille), `allow-popups` (ADR 0002), `allow-downloads`, `allow-modals`.
    element.setAttribute("sandbox", "allow-scripts allow-same-origin allow-forms");
    element.src = url;
    // Un nouveau document dans cette fenêtre n'hérite pas du port du premier.
    let premierChargement = true;
    element.addEventListener("load", () => {
      if (!premierChargement) {
        cesserDeServir();
        return veille.remplacee();
      }
      premierChargement = false;
      rapport.cadreApplicatif = "charge";
      mesurer("cadreApplicatifMs");
      veille.chargee();
      publier();
    });
    cadre = element;
    veille.commencer();
    rapport.journal.push("cadre-applicatif-cree");
    emplacementDuCadre.append(element);
    observerLeCadre = new MutationObserver(() => {
      if (element.parentNode === emplacementDuCadre) return;
      cesserDeServir();
      // Retiré par un tiers : plus de cadre, donc plus d'alerte à venir sur son adresse (#640).
      veille.cesser();
      publier();
    });
    observerLeCadre.observe(emplacementDuCadre, { childList: true });
  }

  /** Défait l'octroi et libère immédiatement tout ce qui attend. */
  function cesserDeServir() {
    relaisRetire = true;
    observerLeCadre?.disconnect();
    observerLeCadre = null;
    abandonnerLesAttentes();
    portRestreint?.close();
    portRestreint = null;
  }

  /** Au verrouillage, arrêter le relais et retirer ses pixels dans le même geste. */
  function retirerLeCadre() {
    cesserDeServir();
    veille.cesser();
    cadre?.remove();
    cadre = null;
    rapport.cadreApplicatif = "retire";
  }

  return { creerLeCadre, retirerLeCadre, pousserLaBarriere };
}
