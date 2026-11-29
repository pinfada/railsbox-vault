import { formeDuDescripteur } from "./descripteur-applicatif.mjs";
import { VERSION_DESCRIPTEUR_MULTIBASES } from "./declaration-multibases.mjs";

/** La version multi-bases reste expérimentale tant que le runtime et l'import ne sont pas publiés. */
export const VERSION_DESCRIPTEUR_EXPERIMENTAL = VERSION_DESCRIPTEUR_MULTIBASES;

export function formeDuDescripteurExperimental(descripteur) {
  if (descripteur?.descripteurVersion !== VERSION_DESCRIPTEUR_EXPERIMENTAL)
    return { valide: false, motif: "version expérimentale absente" };
  return formeDuDescripteur(descripteur);
}
