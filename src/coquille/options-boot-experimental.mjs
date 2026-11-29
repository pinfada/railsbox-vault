import {
  formeDuDescripteurExperimental,
  VERSION_DESCRIPTEUR_EXPERIMENTAL,
} from "./descripteur-experimental.mjs";
import { DESCRIPTEUR_VERSION_ATTENDUE } from "./descripteur-applicatif.mjs";
import { construireAncreMigrations } from "../vm/ancre-migrations.mjs";

/** Prépare uniquement des options internes ; aucune valeur ne passe par la ligne du noyau. */
export function optionsBootExperimental(
  descripteur,
  cmdline,
  obtenirValeurs,
  { manifeste = null } = {},
) {
  if (descripteur.descripteurVersion === DESCRIPTEUR_VERSION_ATTENDUE)
    return { cmdline, parametresDemarrage: null, experimental: false };
  if (descripteur.descripteurVersion !== VERSION_DESCRIPTEUR_EXPERIMENTAL)
    throw new Error("Version de descripteur inconnue.");
  const forme = formeDuDescripteurExperimental(descripteur);
  if (!forme.valide) throw new Error("Descripteur expérimental refusé.");
  if (cmdline.split(/\s+/).includes("vault.migrer=1"))
    throw new Error("Migration multi-bases expérimentale indisponible.");
  const noms = [...descripteur.application.variables];
  const ancreDemarrage = construireAncreMigrations({
    manifeste,
    application: descripteur.application,
  });
  if (noms.length > 0 && typeof obtenirValeurs !== "function")
    throw new Error("Saisie des paramètres indisponible.");
  return {
    cmdline: `${cmdline} vault.experience-multibases=1 vault.experience-ancre=1${noms.length > 0 ? " vault.experience-parametres=1" : ""}`,
    parametresDemarrage: noms.length > 0 ? { autorises: noms, obtenirValeurs } : null,
    ancreDemarrage,
    experimental: true,
  };
}
