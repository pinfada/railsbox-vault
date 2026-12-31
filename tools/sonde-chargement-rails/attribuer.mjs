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
  const appels = [];
  let versions;
  let statut;
  for (const ligne of trace.trimEnd().split("\n")) {
    const [nom, a, b, c, d] = ligne.split("\t");
    if (nom === "require") {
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
        throw new Error("appel à require incohérent");
      }
      appels.push({ parent, debut, fin, chemin: d });
    } else if (nom === "socle") {
      socle.set(a, b);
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
  return { jalons, versions, statut, socle, appels };
}

function composant(chemin) {
  if (!chemin) return null;
  const gemme = chemin.match(/\/gems\/([^/]+?)-\d[^/]*\//);
  if (gemme !== null) return gemme[1];
  const gemmeStandard = chemin.match(/\/ruby\/[^/]+\/(?:[^/]+\/)?([^/.]+)(?:[/.]|$)/);
  if (chemin.startsWith("/usr/local/lib/ruby/") && gemmeStandard !== null) {
    return gemmeStandard[1] === "bundler" ? "bundler" : "bibliotheque-standard";
  }
  return "application";
}

function releverVersions(traces, champ) {
  return new Set(traces.map((trace) => trace.versions[champ]));
}

export function socleObserve(traces) {
  const chargees = traces.map((trace) => new Set(trace.appels.map((a) => composant(a.chemin))));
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

function bornesDesAppels(appels, jalons) {
  const bornes = Object.values(jalons).map((t) => ({ t }));
  for (const [rang, appel] of appels.entries()) {
    const nom = composant(appel.chemin);
    const debut = Math.max(appel.debut, jalons.bundler);
    const fin = Math.min(appel.fin, jalons.ecoute);
    if (nom === null || debut >= fin) continue;
    bornes.push({ t: debut, rang, appel: { ...appel, composant: nom } }, { t: fin, rang });
  }
  return bornes.sort((a, b) => a.t - b.t);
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

export function attribuer(trace, socle, navigateurMs) {
  const { appels, jalons } = trace;
  const fins = releverFinDesChargements(appels, jalons, socle);
  if (fins.gemmesDuSocle === null || fins.gemmesPropres === null) {
    throw new Error("fin des chargements du socle ou des gemmes propres absente");
  }
  const totalMs = (jalons.sante - jalons.lancement) / 1000;
  const ecartHorlogesMs = totalMs - navigateurMs;
  if (Math.abs(ecartHorlogesMs) > Math.max(2000, navigateurMs * 0.03)) {
    throw new Error(`écart des horloges : ${ecartHorlogesMs.toFixed(1)} ms`);
  }
  const lectures = ["parComposant", "stricte"];
  const parts = lectures.map(() => ({ communMs: 0, propreMs: 0, communApresPropre: false }));
  const actifs = new Map();
  let instant = jalons.lancement;
  for (const borne of bornesDesAppels(appels, jalons)) {
    const dureeMs = (borne.t - instant) / 1000;
    if (dureeMs > 0) {
      const pile = [...actifs.values()];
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
    if (borne.appel !== undefined) actifs.set(borne.rang, borne.appel);
    else actifs.delete(borne.rang);
    instant = borne.t;
  }
  return {
    jalons: { ...jalons, ...fins },
    statut: trace.statut,
    totalMs,
    ecartHorlogesMs,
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

export function statistiques(valeurs) {
  const triees = [...valeurs].sort((a, b) => a - b);
  const rang = Math.floor(triees.length / 2);
  const mediane = triees.length % 2 === 0 ? (triees[rang - 1] + triees[rang]) / 2 : triees[rang];
  return { min: triees[0], mediane, p95: percentile(triees, 95), max: triees.at(-1) };
}

export function verdictSeuil(paires, lecture, seuil) {
  if (paires.length !== 6) return "indéterminé";
  const cout = Math.max(...paires.map((paire) => Math.abs(paire.coutMs)));
  const bornes = paires.map(({ attribution }) => {
    const marge = (cout / attribution.totalMs) * 100;
    const commun = attribution.lectures[lecture].communPourcent;
    return { min: commun - marge, max: commun + marge };
  });
  if (bornes.every((borne) => borne.min >= seuil)) return "atteint";
  if (bornes.every((borne) => borne.max < seuil)) return "manqué";
  return "indéterminé";
}
