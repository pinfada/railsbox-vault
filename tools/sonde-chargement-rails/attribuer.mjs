import { percentile } from "../mesurer-premier-demarrage.mjs";

const JALONS = [
  "lancement",
  "ruby",
  "bundler",
  "debut-initialisation",
  "initialisee",
  "debut-ecoute",
  "ecoute",
  "sante",
];

export function lireTrace(trace) {
  const jalons = {};
  const socle = new Map();
  const gemmes = new Map();
  const fichiers = [];
  const appels = [];
  let versions;
  let statut;
  for (const ligne of trace.trimEnd().split("\n")) {
    const [nom, a, b, c, d, e] = ligne.split("\t");
    if (
      ["require", "load", "initialiseur", "eager-load", "appel-ouvert", "passage-lanceur"].includes(
        nom,
      )
    ) {
      const parent = a === "" ? null : Number(a);
      const debut = Number(b);
      const fin = Number(c);
      if (
        b === "" ||
        c === "" ||
        !Number.isFinite(debut) ||
        !Number.isFinite(fin) ||
        fin < debut ||
        (parent !== null && (!Number.isInteger(parent) || parent < 0 || parent >= appels.length))
      ) {
        throw new Error(`appel incohérent : ${nom}`);
      }
      appels.push({ type: nom, parent, debut, fin, chemin: d, fibre: e ?? "principale" });
    } else if (nom === "socle") {
      socle.set(a, b);
    } else if (nom === "gemme") {
      gemmes.set(a, { version: b, dossier: c });
    } else if (nom === "fichier") {
      fichiers.push(a);
    } else if (nom === "versions") {
      if (versions !== undefined) throw new Error("versions répétées");
      versions = { ruby: a, bundler: b };
    } else if (JALONS.includes(nom) && !Object.hasOwn(jalons, nom)) {
      jalons[nom] = Number(a) * (nom === "lancement" ? 1_000_000 : 1);
      if (nom === "sante") statut = Number(b);
    } else {
      throw new Error(`entrée de trace inconnue ou répétée : ${nom}`);
    }
  }
  for (const [rang, nom] of JALONS.entries()) {
    const precedent = jalons[JALONS[rang - 1]];
    if (!Number.isFinite(jalons[nom]) || jalons[nom] < precedent) {
      throw new Error(`jalon absent ou hors ordre : ${nom}`);
    }
  }
  if (!versions?.ruby || !versions.bundler || !socle.has("railties") || !socle.has("puma")) {
    throw new Error("versions de Ruby, Bundler, Rails ou Puma absentes");
  }
  if (!Number.isInteger(statut) || statut < 100 || statut > 599) {
    throw new Error("statut de la réponse de santé invalide");
  }
  return { jalons, versions, statut, socle, gemmes, fichiers, appels };
}

function composant(chemin) {
  if (!chemin) return null;
  const gemme = chemin.match(/\/gems\/([^/]+?)-\d[^/]*\//);
  if (gemme !== null) return gemme[1];
  const gemmeStandard = chemin.match(/\/ruby\/[^/]+\/(?:[^/]+\/)?([^/.]+)(?:[/.]|$)/);
  if (chemin.startsWith("/usr/local/lib/ruby/") && gemmeStandard !== null) {
    return /\/bundler(?:\/|\.rb$)/.test(chemin) ? "bundler" : "bibliotheque-standard";
  }
  return "application";
}

function releverVersions(traces, champ) {
  return new Set(traces.map((trace) => trace.versions[champ]));
}

export function socleObserve(traces) {
  const chargees = traces.map(
    (trace) =>
      new Set(trace.appels.filter((a) => a.type === "require").map((a) => composant(a.chemin))),
  );
  const gemmes = new Map();
  for (const [nom] of traces[0].socle) {
    if (traces.every((trace, rang) => trace.socle.has(nom) && chargees[rang].has(nom))) {
      gemmes.set(nom, new Set(traces.map((trace) => trace.socle.get(nom))));
    }
  }
  // Bundler peut être chargé par le lanceur avant que les require observés ne commencent.
  gemmes.set("bundler", releverVersions(traces, "bundler"));
  gemmes.set("bibliotheque-standard", releverVersions(traces, "ruby"));
  return { gemmes, ruby: releverVersions(traces, "ruby") };
}

function partDuSegment({ instant, jalons, appel, socle, ascendancePropre }) {
  if (instant < jalons.ruby) return [true, socle.ruby.size === 1];
  if (instant < jalons.bundler) return [true, socle.gemmes.get("bundler").size === 1];
  if (instant >= jalons.ecoute) return [false, false];
  const initialise = instant >= jalons["debut-initialisation"] && instant < jalons.initialisee;
  if (appel !== undefined) {
    const versions = socle.gemmes.get(appel.composant);
    return [versions !== undefined, versions?.size === 1 && !initialise && !ascendancePropre];
  }
  if (instant >= jalons["debut-ecoute"]) {
    return [true, socle.gemmes.get("puma")?.size === 1];
  }
  return [false, false];
}

function* intervalles(appels, jalons, identifier, debutMesure) {
  const bornes = Object.values(jalons).map((t) => ({ t }));
  for (const [rang, appel] of appels.entries()) {
    const nom = identifier(appel);
    const debut = Math.max(appel.debut, debutMesure);
    const fin = Math.min(appel.fin, jalons.ecoute);
    if (nom === null || debut >= fin) continue;
    bornes.push({ t: debut, rang, appel: { ...appel, composant: nom } }, { t: fin, rang });
  }
  const actifs = new Map();
  let instant = jalons.lancement;
  for (const borne of bornes.sort((a, b) => a.t - b.t)) {
    const dureeMs = (borne.t - instant) / 1000;
    if (dureeMs > 0) yield { instant, dureeMs, pile: [...actifs.values()] };
    if (borne.appel !== undefined) actifs.set(borne.rang, borne.appel);
    else actifs.delete(borne.rang);
    instant = borne.t;
  }
}

function releverFinDesChargements(appels, jalons, socle) {
  let gemmesDuSocle = null;
  let gemmesPropres = null;
  for (const { chemin, fin } of appels) {
    const nom = composant(chemin);
    if (nom === null || nom === "application" || fin < jalons.bundler || fin > jalons.ecoute) {
      continue;
    }
    if (socle.gemmes.has(nom)) gemmesDuSocle = Math.max(gemmesDuSocle ?? 0, fin);
    else gemmesPropres = Math.max(gemmesPropres ?? 0, fin);
  }
  return { gemmesDuSocle, gemmesPropres };
}

export function verifierHorloge({ jalons }, navigateurMs) {
  const totalMs = (jalons.sante - jalons.lancement) / 1000;
  const ecartHorlogesMs = totalMs - navigateurMs;
  if (Math.abs(ecartHorlogesMs) > Math.max(2000, navigateurMs * 0.03)) {
    throw new Error(`écart des horloges : ${ecartHorlogesMs.toFixed(1)} ms`);
  }
  return { totalMs, ecartHorlogesMs };
}

export function attribuer(trace, socle, navigateurMs) {
  const { jalons } = trace;
  const appels = trace.appels.filter((appel) => appel.type === "require");
  const fins = releverFinDesChargements(appels, jalons, socle);
  const { totalMs, ecartHorlogesMs } = verifierHorloge(trace, navigateurMs);
  const lectures = ["parComposant", "stricte"];
  const parts = lectures.map(() => ({ communMs: 0, propreMs: 0, communApresPropre: false }));
  const identifier = (appel) => composant(appel.chemin);
  for (const { instant, dureeMs, pile } of intervalles(
    appels,
    jalons,
    identifier,
    jalons.bundler,
  )) {
    const appel = pile.pop();
    const ascendancePropre = pile.some(
      (a) => a.composant !== "application" && !socle.gemmes.has(a.composant),
    );
    const verdicts = partDuSegment({ instant, jalons, appel, socle, ascendancePropre });
    for (const [rang, part] of parts.entries()) {
      if (verdicts[rang]) {
        part.communMs += dureeMs;
        part.communApresPropre ||= part.propreMs > 0;
      } else part.propreMs += dureeMs;
    }
  }
  return {
    jalons: { ...jalons, ...fins },
    statut: trace.statut,
    totalMs,
    ecartHorlogesMs,
    ecartHorlogesPourcent: (ecartHorlogesMs / navigateurMs) * 100,
    avantRubyMs: (jalons.ruby - jalons.lancement) / 1000,
    attenteSanteMs: (jalons.sante - jalons.ecoute) / 1000,
    lectures: Object.fromEntries(
      lectures.map((nom, rang) => {
        const part = parts[rang];
        return [
          nom,
          {
            ...part,
            communPourcent: (part.communMs / totalMs) * 100,
            proprePourcent: (part.propreMs / totalMs) * 100,
          },
        ];
      }),
    ),
  };
}

function identifierSource(trace) {
  const dossiers = [...trace.gemmes.entries()].sort(
    ([, a], [, b]) => b.dossier.length - a.dossier.length,
  );
  const dejaVus = new Map();
  return (chemin) => {
    if (!chemin) return null;
    if (dejaVus.has(chemin)) return dejaVus.get(chemin);
    const entree = dossiers.find(([, gemme]) => chemin.startsWith(`${gemme.dossier}/`));
    const nom = entree?.[0] ?? composant(chemin);
    const version = entree?.[1].version ?? trace.gemmes.get(nom)?.version;
    let origine = null;
    if (version !== undefined) origine = { nom, version };
    else if (nom === "bundler") origine = { nom, version: trace.versions.bundler };
    else if (nom === "bibliotheque-standard")
      origine = { nom: "ruby", version: trace.versions.ruby };
    else if (chemin.startsWith("/app/") && !chemin.startsWith("/app/vendor/bundle/"))
      origine = { nom: "application" };
    dejaVus.set(chemin, origine);
    return origine;
  };
}

export function inventaireVierge(traces) {
  const inventaires = traces.map((trace) => {
    const identifier = identifierSource(trace);
    const vus = new Map([
      ["ruby", trace.versions.ruby],
      ["bundler", trace.versions.bundler],
    ]);
    const chemins = [...trace.fichiers, ...trace.appels.map(({ chemin }) => chemin)];
    for (const chemin of chemins) {
      const origine = identifier(chemin);
      if (origine?.version !== undefined) vus.set(origine.nom, origine.version);
    }
    return vus;
  });
  return new Map(
    [...(inventaires[0] ?? [])].filter(([nom, version]) =>
      inventaires.every((catalogue) => catalogue.get(nom) === version),
    ),
  );
}

function partSelonVierge({ instant, pile }, { jalons, versions, gemmes }, inventaire) {
  if (new Set(pile.map((appel) => appel.fibre)).size > 1) return "nonAttribue";
  let origine = pile.at(-1)?.composant;
  if (origine === undefined) {
    if (instant < jalons.ruby) origine = { nom: "ruby", version: versions.ruby };
    else if (instant < jalons.bundler) origine = { nom: "bundler", version: versions.bundler };
    else if (instant >= jalons["debut-ecoute"] && instant < jalons.ecoute)
      origine = { nom: "puma", version: gemmes.get("puma")?.version };
  }
  if (origine?.nom === undefined) return "nonAttribue";
  if (origine.nom === "application") return "propre";
  if (origine.version === undefined) return "nonAttribue";
  return inventaire.get(origine.nom) === origine.version ? "commun" : "propre";
}

export function attribuerSelonVierge(trace, inventaire) {
  const { appels, jalons } = trace;
  const identifier = identifierSource(trace);
  const qualifier = (appel) => {
    if (appel.type === "appel-ouvert") return null;
    const origine = identifier(appel.chemin);
    return origine ?? (appel.type !== "require" || appel.chemin ? {} : null);
  };
  const temps = { commun: 0, propre: 0, nonAttribue: 0 };
  const eagerLoadMs = { application: 0, gemmes: 0, reste: 0 };
  const trousAvantEcoute = [];
  let communAvantPropre = false;
  let communApresPropre = false;
  for (const intervalle of intervalles(appels, jalons, qualifier, jalons.lancement)) {
    const part = partSelonVierge(intervalle, trace, inventaire);
    const { instant, dureeMs, pile } = intervalle;
    if (part === "nonAttribue" && instant < jalons.ecoute) {
      const fin = instant + dureeMs * 1000;
      const precedent = trousAvantEcoute.at(-1);
      if (precedent && Math.abs(precedent.fin - instant) < 0.01) precedent.fin = fin;
      else trousAvantEcoute.push({ debut: instant, fin });
    }
    if (pile.some((appel) => appel.type === "eager-load")) {
      const dernier = pile.at(-1);
      const origine = dernier.composant;
      if (dernier.type === "eager-load" || !origine?.nom || origine.nom === "ruby")
        eagerLoadMs.reste += dureeMs;
      else if (origine.nom === "application") eagerLoadMs.application += dureeMs;
      else eagerLoadMs.gemmes += dureeMs;
    }
    communAvantPropre ||= part === "propre" && temps.commun > 0;
    communApresPropre ||= part === "commun" && temps.propre > 0;
    temps[part] += intervalle.dureeMs;
  }
  const totalMs = (jalons.sante - jalons.lancement) / 1000;
  const detail = Object.entries(temps).flatMap(([part, ms]) => [
    [`${part}Ms`, ms],
    [`${part}Pourcent`, (ms / totalMs) * 100],
  ]);
  return {
    ...Object.fromEntries(detail),
    communAvantPropre,
    communApresPropre,
    eagerLoadMs,
    trousAvantEcoute: trousAvantEcoute.map(({ debut, fin }) => ({
      debutMs: (debut - jalons.lancement) / 1000,
      dureeMs: (fin - debut) / 1000,
    })),
  };
}

export function statistiques(valeurs) {
  const triees = [...valeurs].sort((a, b) => a - b);
  const rang = Math.floor(triees.length / 2);
  const mediane = triees.length % 2 === 0 ? (triees[rang - 1] + triees[rang]) / 2 : triees[rang];
  return { min: triees[0], mediane, p95: percentile(triees, 95), max: triees.at(-1) };
}

export function verdictBornes(bornes, seuil) {
  if (bornes.length !== 6) return "indéterminé";
  if (bornes.every((borne) => borne.min >= seuil)) return "atteint";
  if (bornes.every((borne) => borne.max < seuil)) return "manqué";
  return "indéterminé";
}

export function verdictSeuil(paires, lecture, seuil) {
  if (paires.length !== 6) return "indéterminé";
  const cout = Math.max(...paires.map((paire) => Math.abs(paire.coutMs)));
  const bornes = paires.map(({ attribution }) => {
    const marge = (cout / attribution.totalMs) * 100;
    const { communPourcent, nonAttribuePourcent = 0 } = attribution.lectures[lecture];
    return { min: communPourcent - marge, max: communPourcent + nonAttribuePourcent + marge };
  });
  return verdictBornes(bornes, seuil);
}
