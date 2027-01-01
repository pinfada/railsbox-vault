// Le VIDAGE de l'adresse applicative, côté coquille (#603, ADR 0069).
//
// La coquille ne peut pas effacer elle-même ce qui appartient à une autre origine. Elle encadre donc une
// page publiée de cette origine, lui transfère un port neuf, et attend « vide » sous sa propre borne.
//
// Tout ce qui n'est pas cette réponse vaut un échec : page non atteinte (un autre onglet tient encore
// l'application, l'adresse ne répond pas), navigateur figé, relecture qui retrouve quelque chose.

import {
  CHEMIN_DU_VIDAGE,
  DELAI_DU_VIDAGE_MS,
  TYPES_DU_VIDAGE,
} from "/src/coquille/contrat-du-vidage.mjs";

/**
 * VIDE, puis inscrit la NAISSANCE, avant que le Worker écrive le coffre. Sans ce repère, un onglet laissé
 * ouvert prendrait le nouveau coffre pour le précédent et garderait son `sessionStorage` : pas de coffre.
 *
 * @param {{ origineApplicative: string, emplacement: Element, naitre: () => Promise<boolean>,
 *           document?: Document, delaiMs?: number }} liaison
 * @returns {Promise<{ vide: boolean, motif?: string, reste?: string[] }>} jamais un rejet
 */
export async function viderLAdresseApplicative({ naitre, ...liaison }) {
  const rendu = await demanderLeVidage(liaison);
  if (rendu.vide && !(await naitre())) return { vide: false, motif: "repere-non-ecrit" };
  return rendu;
}

function demanderLeVidage({
  origineApplicative,
  emplacement,
  document = globalThis.document,
  delaiMs = DELAI_DU_VIDAGE_MS,
}) {
  return new Promise((rendre) => {
    const cadre = document.createElement("iframe");
    const canal = new MessageChannel();
    const conclure = (rendu) => {
      clearTimeout(borne);
      canal.port1.close();
      cadre.remove();
      rendre(rendu);
    };
    const borne = setTimeout(() => conclure({ vide: false, motif: "sans-reponse" }), delaiMs);
    canal.port1.onmessage = ({ data }) => {
      if (data?.type !== TYPES_DU_VIDAGE.rendu) return;
      conclure({ vide: data.vide === true, motif: data.motif, reste: data.reste });
    };
    cadre.title = "effacement du stockage de l'application précédente";
    cadre.hidden = true;
    // Le bac à sable de l'application, moins les formulaires : rien ici n'en soumet.
    cadre.setAttribute("sandbox", "allow-scripts allow-same-origin");
    cadre.addEventListener(
      "load",
      () =>
        cadre.contentWindow.postMessage({ type: TYPES_DU_VIDAGE.demande }, origineApplicative, [
          canal.port2,
        ]),
      { once: true },
    );
    cadre.src = `${origineApplicative}${CHEMIN_DU_VIDAGE}`;
    emplacement.append(cadre);
  });
}
