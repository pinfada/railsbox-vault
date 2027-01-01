# Exploration #571 — ce que la coquille installée peut vérifier de sa propre mise à jour

Un banc d'essai jetable. Rien ici n'est du produit : il ne modifie ni `public/coquille/`, ni
`tools/reserve/`, ni `src/coquille/`. La cible est une maquette, pas la coquille publiée.

- **Compte rendu** :
  [`docs/mesures/2027-01-01-coquille-authentifiee-voie-1.md`](../../docs/mesures/2027-01-01-coquille-authentifiee-voie-1.md)
- **Relevés bruts**, dans `docs/mesures/` :
  - [`2027-01-01-coquille-authentifiee-chromium.json`](../../docs/mesures/2027-01-01-coquille-authentifiee-chromium.json)
  - [`2027-01-01-coquille-authentifiee-firefox-webkit.json`](../../docs/mesures/2027-01-01-coquille-authentifiee-firefox-webkit.json)
  - [`2027-01-01-coquille-authentifiee-longues-chromium.json`](../../docs/mesures/2027-01-01-coquille-authentifiee-longues-chromium.json)
    (`G8`, `H3`)

## Rejouer

Depuis la racine du dépôt, après `npm ci` et `npx playwright install chromium firefox webkit` :

```sh
# Toutes les épreuves ordinaires
node tools/spike-coquille-authentifiee/rejouer.mjs --moteurs=chromium
node tools/spike-coquille-authentifiee/rejouer.mjs --moteurs=firefox,webkit

# Quelques épreuves
node tools/spike-coquille-authentifiee/rejouer.mjs --moteurs=chromium,firefox,webkit --epreuves=A4,C3

# Les deux épreuves longues, jouées seulement si on les nomme
node tools/spike-coquille-authentifiee/rejouer.mjs --moteurs=chromium --epreuves=G8,H3
```

- `--sortie=fichier.json` écrit le relevé ; `--paralleles=3` règle le nombre de navigateurs.
- `PORT_571` change le premier port (4593 par défaut).
- `G8` dure cinq minutes. `H3` avance l'horloge du navigateur : elle demande Linux x86-64 et le
  paquet système `faketime`.

## Protocole

L'attaquant est un hébergeur compromis **après** la création du coffre. Il sert ce qu'il veut : un
autre script de Service Worker, une autre page, d'autres en-têtes, `Clear-Site-Data`. Il peut
répondre autrement selon la requête.

`OK` veut dire « le constat écrit est exact ». Il est souvent défavorable. Chaque épreuve a un
témoin, pour montrer qu'elle distingue bien les deux cas.

## Carte des épreuves

- `A1` à `A9` (`epreuves/attaques.mjs`) : ce que fait l'hébergeur, sans aucune garde.
- `G1` à `G8` (`epreuves/gardes.mjs`) : les gardes posées dans la coquille, et comment elles
  tombent.
- `C1` à `C3` (`epreuves/coffre.mjs`) : le Worker de confiance, et la liaison du coffre à la
  coquille.
- `J1` (`epreuves/journal.mjs`) : le journal public des empreintes.
- `H1` à `H4` (`epreuves/horloge.mjs`) : le cache HTTP, les 24 heures, le nom portant l'empreinte.
- `P1` à `P3` (`epreuves/produit.mjs`) : lecture de l'inscription (#558) et attaques de base.

Quelques épreuves ne se jouent que sous Chromium ; leur champ `moteurs` le dit.
