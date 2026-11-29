// Détection indicative de ressources qui peuvent être refusées par la politique du cadre.
import { readFileSync } from "node:fs";
import { join } from "node:path";

const FICHIER_CONCERNE = /^(?:app\/(?:views|assets|javascript)\/|public\/|config\/importmap\.rb$)/;
const EXTENSION_TEXTE = /\.(?:erb|html?|css|scss|sass|js|mjs|rb)$/i;
const BALISE =
  /<(?:img|script|source|video|audio|link)\b[^>]*?\b(?:src|href|poster)\s*=\s*["']\s*(?:https?:)?\/\//i;
const CSS = /\burl\(\s*["']?\s*(?:https?:)?\/\//i;
const HELPER =
  /\b(?:image_tag|image_url|image_path|video_tag|audio_tag|javascript_include_tag|stylesheet_link_tag)\s*(?:\(\s*)?["']\s*(?:https?:)?\/\//i;
const IMPORTMAP = /\bpin\s+[^\n]*?\bto:\s*["']\s*(?:https?:)?\/\//i;
const IMPORT_JS = /\b(?:from\s*|import\s*(?:\(\s*)?)["']\s*(?:https?:)?\/\//i;

/** Rend les chemins concernés, sans recopier les adresses ni leurs éventuels paramètres. */
export function fichiersAvecRessourcesDistantes({ source, fichiers }) {
  const trouves = new Set();
  for (const fichier of fichiers) {
    if (!FICHIER_CONCERNE.test(fichier) || !EXTENSION_TEXTE.test(fichier)) continue;
    const texte = readFileSync(join(source, fichier), "utf8");
    if (
      BALISE.test(texte) ||
      CSS.test(texte) ||
      HELPER.test(texte) ||
      IMPORTMAP.test(texte) ||
      IMPORT_JS.test(texte)
    )
      trouves.add(fichier);
  }
  return [...trouves].sort();
}
