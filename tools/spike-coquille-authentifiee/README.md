# Exploration #571 — ce que la coquille installée peut vérifier de sa propre mise à jour

Rien ici n'est du produit. Ce dossier contient un banc d'essai jetable, dont le compte rendu vit
sous `docs/mesures/`. Il ne modifie ni `public/coquille/`, ni `tools/reserve/`, ni `src/coquille/`.

## Protocole

L'attaquant est un hébergeur compromis **après** la création du coffre. Il sert ce qu'il veut : un
autre script de Service Worker, une autre page d'accueil, d'autres en-têtes, `Clear-Site-Data`. Il
peut répondre autrement selon la requête.

Chaque épreuve a un témoin : une version signée passe. Une épreuve sans témoin ne compte pas.
