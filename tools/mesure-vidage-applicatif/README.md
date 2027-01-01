# Mesure #603 — vider le stockage de l'adresse applicative

Banc de mesure, pas du produit. Il dit si l'on peut vider, sous Chromium, Firefox et WebKit, ce
qu'une application laisse dans le stockage de l'adresse applicative avant d'en ouvrir une autre. Le
compte rendu est dans
[`docs/mesures/2027-01-01-vidage-stockage-applicatif.md`](../../docs/mesures/2027-01-01-vidage-stockage-applicatif.md).

## Rejouer

```sh
npm ci
npx playwright install --with-deps chromium firefox webkit
node tools/mesure-vidage-applicatif/mesurer.mjs --sortie=/tmp/mesure.json            # tout
node tools/mesure-vidage-applicatif/mesurer.mjs --moteurs=webkit --cas=deux          # une partie
MESURE_603_SUIVI_AVANT_MS=420000 node tools/mesure-vidage-applicatif/mesurer.mjs \
  --moteurs=chromium --cas=worker-prolonge                                          # fin de vie
node tools/mesure-vidage-applicatif/mesurer.mjs --moteurs=firefox --cas=gel-livre \
  --repeter=3                                                                       # blocage
```

Les trois moteurs tournent en parallèle. `openssl` est nécessaire : le certificat est fabriqué à
chaque exécution et jamais gardé.

## Ce qui est réel, ce qui est joué

- **Réel** : l'arbre publié par `tools/publier.mjs`, ses `_headers`, le courtier, le Service Worker
  du cadre, le bac à sable du cadre, les deux noms `pages.dev` en HTTPS. Un mandataire local répond
  à la place d'Internet et refuse tout autre nom.
- **Joué** : la coquille et la machine virtuelle (`pages/coquille.mjs`), les deux applications
  (`pages/sonde.mjs`), la page de vidage (`pages/vidage.mjs`).
- **Réglages** : Playwright coupe le cloisonnement du stockage par site dans Chromium et Firefox.
  `mesurer.mjs` le remet. Le cas `onglet-direct` le vérifie. Il coupe aussi l'isolation des sites
  par processus dans Firefox : les cas `gel-*` la remettent, sauf `gel-playwright` et
  `gel-parade-sans-isolation`. Ces cas ne jouent que si on les demande par leur préfixe.

Le WebKit de Playwright n'est pas Safari.

## Fichiers

| Fichier       | Rôle                                                                         |
| ------------- | ---------------------------------------------------------------------------- |
| `mesurer.mjs` | lance les moteurs et écrit le relevé JSON                                    |
| `banc.mjs`    | sert les deux adresses et ajoute les pages de la mesure sans toucher l'arbre |
| `cas.mjs`     | les cas, chacun avec son témoin                                              |
| `gel.mjs`     | le blocage de Firefox : qui se fige, et s'en relève-t-on                     |
| `pages/`      | ce qui s'exécute dans les navigateurs                                        |
