/* global self */
// Banc isolé : le vrai guest et le backend OPFS chiffré, sans profil utilisateur.
import { installerBoucleOrdonnancement } from "/src/vm/scheduling-loop.mjs";
import { openOpfsVolume, daterLaCreation } from "/src/vm/opfs-block-backend.mjs";
import { removeOpfsVolume } from "/src/vm/opfs-sync-access.mjs";
import { verserFluxDansVolume } from "/src/vm/versement-de-disque.mjs";
import { createV86BufferAdapter } from "/src/vm/v86-buffer-adapter.mjs";
import { createReferenceGuestSession } from "/src/vm/reference-guest-session.mjs";
import { BlockJournal } from "/src/vm/block-journal.mjs";
import { creerCourtierDeParametres } from "/src/coquille/courtier-de-parametres.mjs";
import { trameDesParametres } from "/src/vm/parametres-applicatifs.mjs";

const portPromesse = new Promise((resolve) => {
  self.addEventListener("message", ({ ports }) => resolve(ports[0]), { once: true });
});
const boucle = installerBoucleOrdonnancement();
const { V86 } = await import("/v86/libv86.mjs");
const port = await portPromesse;
const courtier = creerCourtierDeParametres({ notifier: (message) => port.postMessage(message) });
port.onmessage = ({ data }) => {
  if (data.annule) courtier.annuler(data.id);
  else courtier.recevoir(data.id, data.valeurs);
};
const nom = `essai-guest-${crypto.randomUUID()}`;
const cle = crypto.getRandomValues(new Uint8Array(32));
let valeur;
let backend;
let session;
let demandes = 0;
const progres = (phase) => self.postMessage({ phase });
const lire = async (url) => {
  const reponse = await fetch(url);
  if (!reponse.ok) throw new Error(`Artefact indisponible : ${url}`);
  return reponse.arrayBuffer();
};

async function connexion() {
  const headers = [
    ["Host", "127.0.0.1"],
    ["Accept", "text/html"],
    ["X-Forwarded-Proto", "https"],
  ];
  const formulaire = await session.request("GET", "/session/new", { headers });
  const html = new TextDecoder().decode(formulaire.corps);
  const jeton = html.match(/name="authenticity_token" value="([^"]+)"/)?.[1];
  if (formulaire.statut !== 200 || !jeton) throw new Error("Formulaire de connexion inaccessible.");
  const cookies = formulaire.entetesRepetees
    .filter(([nom]) => nom === "set-cookie")
    .map(([, contenu]) => contenu.split(";")[0]);
  const reponse = await session.request("POST", "/session", {
    headers: [
      ...headers,
      ["Content-Type", "application/x-www-form-urlencoded"],
      ["Cookie", cookies.join("; ")],
    ],
    body: new TextEncoder().encode(
      new URLSearchParams({ authenticity_token: jeton, password: valeur }).toString(),
    ),
  });
  if (![302, 303].includes(reponse.statut))
    throw new Error(`Connexion refusée : HTTP ${reponse.statut}.`);
}

async function demarrer(artifacts, configuration) {
  const journal = new BlockJournal();
  backend = await openOpfsVolume({ name: nom, cle, journal });
  const adapter = createV86BufferAdapter({
    backend,
    onFatal: (erreur) => {
      throw erreur;
    },
  });
  session = createReferenceGuestSession({
    V86,
    artifacts,
    appAdapter: adapter,
    journal,
    boucle,
    cmdline: `${configuration.cmdline} vault.experience-multibases=1 vault.experience-parametres=1`,
    memoryBytes: configuration.memoryBytes,
    parametresDemarrage: {
      autorises: ["UPKEEP_PASSWORD"],
      obtenirValeurs: async (noms) => {
        demandes += 1;
        const valeurs = await courtier.demander(noms);
        valeur = valeurs.UPKEEP_PASSWORD;
        return valeurs;
      },
    },
  });
  await session.boot();
  const etat = await Promise.race([
    session.attendreInitialisation().then(([parametres]) => parametres),
    new Promise((_, rejeter) =>
      setTimeout(() => rejeter(new Error("Délai paramètres dépassé.")), 600000),
    ),
  ]);
  await session.awaitHealth({ totalTimeoutMs: 600000 });
  await connexion();
  const trame = trameDesParametres({ UPKEEP_PASSWORD: valeur }, ["UPKEEP_PASSWORD"]).trim();
  const serieSaine =
    !session.transcript().includes(valeur) &&
    !session.transcript().includes(btoa(valeur)) &&
    !session.transcript().includes(trame);
  session.stop();
  session = null;
  await backend.close();
  backend = null;
  return { etat, serieSaine };
}

try {
  progres("préparation du volume chiffré");
  const configuration = await (await fetch("/configuration")).json();
  backend = await openOpfsVolume({
    name: nom,
    size: configuration.tailleGraine,
    cle,
    transactionnel: false,
    clotureParDatation: true,
  });
  const identifiantVolume = backend.identifiantVolume;
  const verse = await verserFluxDansVolume(backend, "/graine", { sauterLesBlocsNuls: true });
  await backend.close();
  backend = null;
  await daterLaCreation({
    name: nom,
    cle,
    identifiantVolume,
    empreinteVersee: verse.empreinte,
    scellementsVerses: verse.scellements,
  });
  progres("chargement de la VM");
  const roles = ["wasm", "bios", "vgaBios", "kernel", "initrd", "disqueSysteme"];
  const octets = await Promise.all(roles.map((role) => lire(`/artefact/${role}`)));
  const artifacts = Object.fromEntries(roles.map((role, index) => [role, octets[index]]));
  progres("premier démarrage et connexion");
  const premier = await demarrer(artifacts, configuration);
  progres("réouverture et connexion");
  // Le premier guest a modifié son disque système en mémoire : repartir d'une image vierge.
  artifacts.disqueSysteme = await lire("/artefact/disqueSysteme");
  const second = await demarrer(artifacts, configuration);
  progres("contrôle des fichiers chiffrés");
  const racine = await (await navigator.storage.getDirectory()).getDirectoryHandle("vault-volumes");
  let clairAbsent = true;
  let fichiers = 0;
  const trame = trameDesParametres({ UPKEEP_PASSWORD: valeur }, ["UPKEEP_PASSWORD"]).trim();
  for await (const [nomFichier, handle] of racine.entries()) {
    if (handle.kind !== "file" || !nomFichier.startsWith(nom)) continue;
    fichiers += 1;
    const lecteur = (await handle.getFile()).stream().getReader();
    const decodeur = new TextDecoder("latin1");
    let queue = "";
    for (;;) {
      const { value, done } = await lecteur.read();
      if (done) break;
      const texte = queue + decodeur.decode(value, { stream: true });
      if (texte.includes(valeur) || texte.includes(btoa(valeur)) || texte.includes(trame))
        clairAbsent = false;
      queue = texte.slice(-128);
    }
  }
  self.postMessage({ resultat: { premier, second, demandes, clairAbsent, fichiers } });
} catch (erreur) {
  self.postMessage({ erreur: `${erreur?.message ?? "Échec"}` });
} finally {
  session?.stop();
  await backend?.close();
  await removeOpfsVolume(nom);
}
