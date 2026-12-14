import { declarationParametresValide, preparerParametres } from "./parametres-applicatifs.mjs";

const PREFIXE = "@VLP2 ";
const MAX_LIGNE = 16384;

function decoderNoms(ligne, declarations) {
  const texte = ligne.slice(PREFIXE.length);
  const brut = atob(texte);
  if (btoa(brut) !== texte) throw new Error("Annonce invalide.");
  const json = new TextDecoder("utf-8", { fatal: true }).decode(
    Uint8Array.from(brut, (c) => c.charCodeAt(0)),
  );
  const noms = JSON.parse(json);
  if (
    !Array.isArray(noms) ||
    noms.length > declarations.length ||
    new Set(noms).size !== noms.length ||
    noms.some(
      (nom) =>
        typeof nom !== "string" || !declarations.some((declaration) => declaration.nom === nom),
    )
  )
    throw new Error("Annonce invalide.");
  return declarations.filter(({ nom }) => noms.includes(nom));
}

function encoderValeurs(valeurs) {
  const octets = new TextEncoder().encode(JSON.stringify(valeurs));
  const trame =
    PREFIXE + btoa(Array.from(octets, (octet) => String.fromCharCode(octet)).join("")) + "\n";
  if (trame.length > MAX_LIGNE) throw new Error("Trame invalide.");
  return trame;
}

function refuser(c) {
  if (c.etat === "termine" || c.etat === "refuse") return;
  c.etat = "refuse";
  c.ligne = "";
  clearTimeout(c.minuterie);
  c.rejeter(new Error("Échange privé des paramètres refusé."));
}

function demander(c, manquants) {
  c.etat = "saisie";
  const externes = manquants.filter(({ mode }) => mode === "fourni");
  Promise.resolve()
    .then(() => (externes.length === 0 ? {} : c.obtenirValeurs(externes)))
    .then((saisies) => {
      if (c.etat !== "saisie") return;
      const { valeurs } = preparerParametres(manquants, {}, saisies, c.tirer);
      const trame = encoderValeurs(valeurs);
      c.etat = "transmission";
      c.envoyer(trame);
    })
    .catch(() => refuser(c));
}

function traiter(c) {
  const contenu = c.ligne.replace(/\r$/, "");
  c.ligne = "";
  c.octetsLigne = 0;
  if (c.etat === "attente" && contenu.startsWith(PREFIXE)) {
    try {
      demander(c, decoderNoms(contenu, c.declarations));
    } catch {
      refuser(c);
    }
    return "";
  }
  if (c.etat === "transmission" && contenu === "@VLP2 OK") {
    c.etat = "termine";
    clearTimeout(c.minuterie);
    c.resoudre();
    return "";
  }
  if (c.etat === "transmission" && contenu === "@VLP2 REFUS") refuser(c);
  return c.etat === "attente" ? contenu + "\n" : "";
}

function octetsDuCaractere(caractere, ligne) {
  const code = caractere.codePointAt(0);
  if (code <= 0x7f) return 1;
  if (code <= 0x7ff) return 2;
  if (code > 0xffff) return 4;
  // Un fragment peut finir au milieu d'une paire UTF-16. Le premier demi-caractère
  // compte déjà trois octets. La paire complète en compte quatre.
  const precedent = ligne.charCodeAt(ligne.length - 1);
  if (code >= 0xdc00 && code <= 0xdfff && precedent >= 0xd800 && precedent <= 0xdbff) return 1;
  return 3;
}

function filtrer(c, fragment) {
  let visible = "";
  for (const caractere of fragment) {
    if (c.etat === "termine") {
      visible += caractere;
      continue;
    }
    if (c.etat === "refuse") continue;
    if (caractere === "\n") {
      visible += traiter(c);
      continue;
    }
    c.octetsLigne += octetsDuCaractere(caractere, c.ligne);
    if (c.octetsLigne > MAX_LIGNE) refuser(c);
    else c.ligne += caractere;
  }
  return visible;
}

/** Protocole de boot réservé au canal privé ; le guest doit désactiver l'écho et acquitter après écriture. */
export function creerCanalParametres({
  declarations,
  envoyer,
  obtenirValeurs,
  tirer,
  delaiMs = 170000,
}) {
  if (
    !declarationParametresValide(declarations) ||
    typeof envoyer !== "function" ||
    typeof obtenirValeurs !== "function" ||
    !Number.isSafeInteger(delaiMs) ||
    delaiMs < 1
  )
    throw new TypeError("Canal invalide.");
  const c = {
    declarations: declarations.map((declaration) => ({ ...declaration })),
    envoyer,
    obtenirValeurs,
    tirer,
    etat: "attente",
    ligne: "",
    octetsLigne: 0,
  };
  const resultat = new Promise((resolve, reject) => {
    c.resoudre = resolve;
    c.rejeter = reject;
  });
  resultat.catch(() => {});
  c.minuterie = setTimeout(() => refuser(c), delaiMs);
  return { resultat, filtrer: (fragment) => filtrer(c, fragment), annuler: () => refuser(c) };
}
