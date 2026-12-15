// La promesse de l'entrée (ADR 0043), écrite depuis les textes du parcours — scindée de
// `parcours-de-la-page.mjs` pour le garder sous le seuil d'alerte de taille (#266).

import { LIMITES, limitesPourLaCreation } from "/src/coquille/limites-de-cette-version.mjs";
import { PROMESSE } from "/src/coquille/textes-du-parcours.mjs";

/** Met à jour la liste des limites selon ce qui est réellement ouvert (distribution signée ou non). */
export function ecrireLesLimites({ doc, noeud, distributionCreation = null }) {
  const liste = noeud("limites-liste");
  if (liste === null) return;
  const limites = limitesPourLaCreation(distributionCreation);
  liste.replaceChildren(
    ...limites.map(({ titre, texte }) => {
      const item = doc.createElement("li");
      const fort = doc.createElement("strong");
      fort.textContent = titre;
      const corps = doc.createElement("span");
      corps.textContent = texte;
      item.append(fort, corps);
      return item;
    }),
  );
}

/** @param {{ doc: Document, noeud: (id: string) => HTMLElement | null }} page */
export function ecrireLaPromesse({ doc, noeud }) {
  noeud("promesse-phrase").textContent = PROMESSE.phrase;
  const liste = noeud("promesse-garanties");
  liste.replaceChildren(
    ...PROMESSE.garanties.map(({ titre, preuve }) => {
      const item = doc.createElement("li");
      const fort = doc.createElement("strong");
      fort.textContent = titre;
      const texte = doc.createElement("span");
      texte.textContent = preuve;
      item.append(fort, texte);
      return item;
    }),
  );
  noeud("limites-titre").textContent = LIMITES.titre;
  ecrireLesLimites({ doc, noeud, distributionCreation: null });
  const lien = noeud("limites-detail");
  lien.textContent = LIMITES.detail.libelle;
  lien.href = LIMITES.detail.lien;
}
