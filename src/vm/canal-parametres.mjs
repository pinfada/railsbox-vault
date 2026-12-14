import { declarationParametresValide, preparerParametres } from "./parametres-applicatifs.mjs";

const PREFIXE = "@VLP2 ";
const MAX_LIGNE = 16384;
const TAILLE_TRANCHE = 1024;

export const DELAI_SAISIE_PARAMETRES_MS = 120_000;

function encoder(valeur) {
  return btoa(
    Array.from(new TextEncoder().encode(valeur), (octet) => String.fromCharCode(octet)).join(""),
  );
}

function decoderNoms(texte, declarations) {
  const brut = atob(texte);
  if (btoa(brut) !== texte) throw new Error("Annonce invalide.");
  const noms = JSON.parse(brut);
  if (
    !Array.isArray(noms) ||
    noms.length > declarations.length ||
    new Set(noms).size !== noms.length ||
    noms.some((nom) => !declarations.some((declaration) => declaration.nom === nom))
  )
    throw new Error("Annonce invalide.");
  return declarations.filter(({ nom }) => noms.includes(nom));
}

// Une trame logique par valeur. L'encodage UTF-8 évite que l'échappement JSON d'une
// valeur de 4 Kio la fasse dépasser 16 Kio. FIN clôt l'ensemble avant l'écriture durable.
function* tranches(document) {
  const base64 = encoder(JSON.stringify(document));
  if (base64.length > MAX_LIGNE) throw new Error("Trame invalide.");
  for (let debut = 0; debut < base64.length; debut += TAILLE_TRANCHE) {
    const fin = debut + TAILLE_TRANCHE;
    yield PREFIXE + (fin < base64.length ? "+" : "=") + base64.slice(debut, fin) + "\n";
  }
}

function* ajouts(valeurs) {
  for (const [nom, valeur] of Object.entries(valeurs)) yield* tranches([nom, encoder(valeur)]);
  yield PREFIXE + "FIN\n";
}

function annuler(canal, repli = false) {
  if (canal.etat === "termine" || canal.etat === "refuse") return;
  canal.etat = "refuse";
  canal.transmission = null;
  canal.ligne = "";
  clearTimeout(canal.minuterie);
  canal.rejeter(
    Object.assign(
      new Error(
        repli
          ? "Arrêt du Puma public impossible après l'écriture des paramètres."
          : "Échange privé des paramètres refusé ou interrompu.",
      ),
      { parametresRefuses: !repli },
    ),
  );
}

function suivant(canal) {
  const prochain = canal.transmission.next();
  if (prochain.done) throw new Error("Acquittement inattendu.");
  if (canal.etat === "declaration" && prochain.value.startsWith(PREFIXE + "=")) canal.etat = "noms";
  if (prochain.value === PREFIXE + "FIN\n") canal.etat = "validation";
  canal.envoyer(prochain.value);
}

async function demander(canal, manquants) {
  canal.etat = "saisie";
  try {
    const externes = manquants.filter(({ mode }) => mode === "fourni");
    const saisies = externes.length === 0 ? {} : await canal.obtenirValeurs(externes);
    if (canal.etat !== "saisie") return;
    if (performance.now() >= canal.echeance) return annuler(canal);
    const { valeurs } = preparerParametres(manquants, {}, saisies, canal.tirer);
    canal.transmission = ajouts(valeurs);
    canal.etat = "ajouts";
    suivant(canal);
  } catch {
    annuler(canal);
  }
}

function traiter(canal, contenu) {
  if (!contenu.startsWith(PREFIXE)) return;
  const commande = contenu.slice(PREFIXE.length);
  if (performance.now() >= canal.echeance || commande === "REFUS") return annuler(canal);
  if (canal.etat === "validation" && commande === "REPLI") return annuler(canal, true);
  if (canal.etat === "pret" && commande === "PRET") {
    canal.transmission = tranches(canal.declarations.map(({ nom, mode }) => ({ nom, mode })));
    canal.etat = "declaration";
    suivant(canal);
  } else if (["declaration", "ajouts"].includes(canal.etat) && commande === "ACK") {
    suivant(canal);
  } else if (canal.etat === "noms" && commande.startsWith("NOMS ")) {
    void demander(canal, decoderNoms(commande.slice(5), canal.declarations));
  } else if (canal.etat === "validation" && commande === "OK") {
    canal.etat = "termine";
    canal.transmission = null;
    clearTimeout(canal.minuterie);
    canal.resoudre();
  } else {
    annuler(canal);
  }
}

function filtrer(canal, fragment) {
  let visible = "";
  for (const caractere of fragment) {
    if (canal.etat === "termine") {
      visible += caractere;
      continue;
    }
    if (canal.etat === "refuse") continue;
    if (caractere === "\n") {
      const contenu = canal.ligne.replace(/\r$/, "");
      canal.ligne = "";
      try {
        traiter(canal, contenu);
      } catch {
        annuler(canal);
      }
    } else if (canal.ligne.length >= MAX_LIGNE) annuler(canal);
    else canal.ligne += caractere;
  }
  return visible;
}

/** Le flux série est réservé à cet échange du premier octet de INIT jusqu'à OK. */
export function creerCanalParametres({
  declarations,
  envoyer,
  obtenirValeurs,
  tirer,
  delaiMs = 145_000,
}) {
  if (
    !declarationParametresValide(declarations) ||
    typeof envoyer !== "function" ||
    typeof obtenirValeurs !== "function" ||
    !Number.isSafeInteger(delaiMs) ||
    delaiMs < 1
  )
    throw new TypeError("Canal invalide.");

  const canal = {
    declarations: declarations.map((declaration) => ({ ...declaration })),
    envoyer,
    obtenirValeurs,
    tirer,
    etat: "pret",
    ligne: "",
    transmission: null,
    echeance: performance.now() + delaiMs,
  };
  const resultat = new Promise((resoudre, rejeter) => Object.assign(canal, { resoudre, rejeter }));
  resultat.catch(() => {});
  canal.minuterie = setTimeout(() => annuler(canal), delaiMs);

  return {
    resultat,
    demarrer: () => envoyer(PREFIXE + "INIT\n"),
    annuler: () => annuler(canal),
    filtrer: (fragment) => filtrer(canal, fragment),
  };
}
