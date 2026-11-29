// Banc de fabrication : le résultat expérimental n'est pas publié ni ouvert par le produit.
import { fabriquerLePaquet } from "../paquet/fabriquer-paquet.mjs";

if (!process.env.VAULT_PAQUET_SORTIE)
  throw new Error("Un dossier de sortie isolé est requis pour cette expérience.");

await fabriquerLePaquet(process.argv.slice(2), { experimentalMultibases: true });
