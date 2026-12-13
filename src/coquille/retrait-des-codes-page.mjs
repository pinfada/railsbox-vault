// Le CONTRÔLEUR DE PAGE du retrait des autres codes de récupération (#218, ADR 0061).
//
// Il vit dans `src/coquille/` — DOM injecté via `racine` — pour être éprouvable et mutable sous
// Node. Contrôle en direct (`etatDeLaSaisie`), confirmation en deux temps (modèle #265), effacement
// du champ avant envoi, `modifierEtAttendre` (C2-3), fermeture du lien `blob:` (MEDIUM-1) et
// annonce du nouveau numéro de feuille à noter (`versionANoter`).

import { versionANoter } from "./feuille-de-recuperation.mjs";
import { conduiteDePortabilite } from "./gestes-de-portabilite.mjs";
import { modifierEtAttendre } from "./modification-d-enveloppe.mjs";
import { CODES_REFUS_COQUILLE } from "./refus-de-coquille.mjs";
import { VERDICTS, etatDeLaSaisie } from "./saisie-du-code.mjs";

export const CONFIRMATION_RETRAIT_CODES =
  "Retiré : tous les autres codes de récupération de ce coffre. " +
  "Gardé : le code que vous venez de taper, votre phrase secrète et votre passkey. " +
  "Après le retrait, un nouveau numéro de feuille s'affichera : notez-le sur la feuille que vous " +
  "gardez. Les sauvegardes déjà faites restent ouvrables par les anciens codes : détruisez-les si " +
  "une feuille a été égarée, puis faites une nouvelle sauvegarde.";

function reflerLaSaisie(ctx) {
  const etat = etatDeLaSaisie(ctx.champ.value);
  ctx.dire("retirer-codes-decoupe", etat.decoupe);
  ctx.dire("retirer-codes-verdict", etat.message);
  if (etat.verdict === VERDICTS.malRecopie) ctx.champ.setAttribute("aria-invalid", "true");
  else ctx.champ.removeAttribute("aria-invalid");
  return etat;
}

function refuserLaSaisie(ctx, etat) {
  const code = etat.code ?? CODES_REFUS_COQUILLE.etapeHorsOrdre;
  ctx.dire("retrait-codes-refus", `${etat.message} (${code})`);
  ctx.dire("retrait-codes-etat", `retrait-codes:refuse:${code}`);
}

function appliquerSucces(ctx, rendu) {
  const { liaison } = ctx;
  // MEDIUM-1 : fermer tout lien `blob:` d'archive encore offert sur la page.
  liaison.retirerLeLien();
  liaison.rapport.portabilite.retraitDesCodes = {
    versionEnveloppe: rendu.versionEnveloppe,
    nombreRetires: rendu.nombreRetires,
    nombreRestants: rendu.nombreRestants,
    restants: rendu.restants,
    retires: rendu.retires,
    copieDeSauvegardeRetiree: rendu.copieDeSauvegardeRetiree,
    copieDeSauvegardeEnErreur: rendu.copieDeSauvegardeEnErreur,
    preuveInscrite: rendu.preuveInscrite,
  };
  ctx.dire(
    "version-a-noter",
    versionANoter({
      version: rendu.versionEnveloppe,
      geste: "Retrait des autres codes de récupération",
    }),
  );
  liaison.publier();
  ctx.dire(
    "retrait-codes-etat",
    `retrait-codes:fait:version-${rendu.versionEnveloppe}:retires-${rendu.nombreRetires}`,
  );
}

function appliquerEchec(ctx, erreur) {
  const code = erreur?.code ?? CODES_REFUS_COQUILLE.gesteRompu;
  ctx.liaison.rapport.portabilite.retraitDesCodes = { refus: code };
  ctx.liaison.publier();
  ctx.dire("retrait-codes-refus", conduiteDePortabilite(erreur));
  ctx.dire("retrait-codes-etat", `retrait-codes:refuse:${code}`);
}

async function executerRetrait(ctx) {
  if (ctx.enCours) return;
  const etat = reflerLaSaisie(ctx);
  if (!etat.envoyable) {
    ctx.fermerLaConfirmation();
    refuserLaSaisie(ctx, etat);
    return;
  }
  const codeSaisi = ctx.champ.value;
  ctx.champ.value = "";
  ctx.dire("retirer-codes-decoupe", "");
  ctx.dire("retirer-codes-verdict", "");
  ctx.dire("retrait-codes-refus", "");
  ctx.fermerLaConfirmation();
  ctx.enCours = true;
  try {
    const lance = modifierEtAttendre(ctx.liaison.portes.modifier, async () => {
      ctx.dire("retrait-codes-etat", "retrait-codes:en-cours");
      return ctx.liaison.demander("retirerAutresCodes", { code: codeSaisi });
    });
    if (!lance.accepte) {
      ctx.dire(
        "retrait-codes-refus",
        `Un autre geste sur le coffre est déjà en cours : patientez un instant, puis réessayez. (${CODES_REFUS_COQUILLE.etapeHorsOrdre})`,
      );
      ctx.dire("retrait-codes-etat", `retrait-codes:refuse:${CODES_REFUS_COQUILLE.etapeHorsOrdre}`);
      return;
    }
    const { rendu, erreur } = await lance.issue;
    if (erreur !== null) throw erreur;
    appliquerSucces(ctx, rendu);
  } catch (erreur) {
    appliquerEchec(ctx, erreur);
  } finally {
    ctx.enCours = false;
  }
}

/**
 * Branche le formulaire et la confirmation en deux temps de « Retirer les autres codes ».
 */
export function monterLeRetraitDesCodes(liaison) {
  const noeud = (id) => liaison.racine.querySelector(`#${id}`);
  const champ = noeud("saisie-code-garde");
  const boutonDemander = noeud("demander-retrait-codes");
  const panneau = noeud("retrait-codes-confirmation");
  const boutonAnnuler = noeud("retrait-codes-annuler");
  const boutonOui = noeud("retrait-codes-oui");
  if (!champ || !boutonDemander || !panneau || !boutonAnnuler || !boutonOui) {
    return Object.freeze({ fermerLaConfirmation: () => {} });
  }
  liaison.rapport.portabilite ??= {
    sauvegarde: null,
    restauration: null,
    revocation: null,
    retraitDesCodes: null,
  };
  const dire = (id, texte) => {
    const cible = noeud(id);
    if (cible !== null) cible.textContent = texte;
  };
  const fermerLaConfirmation = ({ rendreFocus = false } = {}) => {
    panneau.hidden = true;
    if (rendreFocus) boutonDemander.focus();
  };
  const ctx = { liaison, champ, dire, fermerLaConfirmation, enCours: false };
  const ouvrirLaConfirmation = () => {
    if (ctx.enCours) return;
    dire("retrait-codes-refus", "");
    const etat = reflerLaSaisie(ctx);
    if (!etat.envoyable) return refuserLaSaisie(ctx, etat);
    panneau.hidden = false;
    boutonAnnuler.focus();
  };
  const executer = () => executerRetrait(ctx);
  dire("retrait-codes-confirmation-texte", CONFIRMATION_RETRAIT_CODES);
  champ.addEventListener("input", () => {
    if (!panneau.hidden) fermerLaConfirmation();
    reflerLaSaisie(ctx);
  });
  boutonDemander.addEventListener("click", () => ouvrirLaConfirmation());
  boutonAnnuler.addEventListener("click", () => fermerLaConfirmation({ rendreFocus: true }));
  panneau.addEventListener("keydown", (evenement) => {
    if (evenement.key !== "Escape" || panneau.hidden) return;
    evenement.preventDefault();
    fermerLaConfirmation({ rendreFocus: true });
  });
  boutonOui.addEventListener("click", () => void executer());
  return Object.freeze({ fermerLaConfirmation });
}
