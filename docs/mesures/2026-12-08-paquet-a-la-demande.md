# Lecture du paquet à la demande — mesure du 08/12/2026 (#238)

## Diagnostic du 30/12/2026 après fusion de main

Source :
[« Reprise MVP », run 52738276077, lot 1](https://github.com/pinfada/railsbox-vault/actions/runs/52738276077/job/163230435524),
tête `66c6f1f`. Dans l'artefact `mesures-reprise`, les relevés de `live.json` et de
`reprise-boot-froid.json` donnent le coût cumulé jusqu'à la première réponse de Rails, sous Chromium
sur Linux x64. Les quatre invariants passent et aucun instantané n'est utilisé.

| Passage           | Santé Rails | Lectures OPFS | Vérifications SHA-256 | OPFS cumulé | SHA-256 cumulé |
| ----------------- | ----------: | ------------: | --------------------: | ----------: | -------------: |
| Premier démarrage |     96,32 s |         1 183 |                 1 183 |      3,37 s |        11,20 s |
| Réouverture 1     |     89,21 s |         1 183 |                 1 183 |      2,93 s |        10,41 s |
| Réouverture 2     |     91,72 s |         1 183 |                 1 183 |      2,92 s |        10,44 s |
| Réouverture 3     |     89,25 s |         1 183 |                 1 183 |      3,01 s |        10,56 s |

Chacun des quatre boots accède 2 519 fois à une tranche. Il lit et vérifie 9,23 Gio dans un paquet
dont seulement 11 tranches distinctes sont sollicitées. Sur les 1 183 lectures physiques, 1 172 sont
des relectures. Le SHA-256 cumule environ 77 à 78 % du temps relevé sur les deux opérations. Ces
temps décrivent le travail réalisé par le lecteur. Un écart de durée de bout en bout demande une
comparaison séparée avec le mode RAM sur le même exécutant.

Sur ces mêmes accès, le cache de deux tranches simulé aurait évité 524 lectures et autant de
vérifications par boot (44,3 %), pour un tampon privé supplémentaire de 8 Mio. La correction garde
les deux tranches vérifiées les plus récentes et revérifie tout tampon rechargé. Son contrôle
Chromium compare trois paires sur le même exécutant GitHub, sur un accès OPFS synthétique en
alternance. La mesure de santé Rails et du pic navigateur avant/après exige encore plusieurs
premiers démarrages et réouvertures sur un seul exécutant, en alternant les variantes.

## Relevé historique du 8 décembre

Le pic du premier boot passe de **1 768,9 à 1 689,8 Mio résidents** (−79,1 Mio) et de **1 436,3 à 1
350,4 Mio privés** (−85,9 Mio). La cible de **1,2 Gio = 1 228,8 Mio** n'est pas atteinte : il reste
environ **461 Mio** au pic. Le rootfs demeure intégralement en RAM (#247).

## Protocole reproductible

- Avant : `git archive 716809b`, arbre isolé `/tmp/diag-238/before`.
- Après : implémentation `755c722`, avec les commentaires finaux, arbre isolé `/tmp/diag-238/after`.
- Image publiée du run **47576536440**, sans reconstruction du guest ou des paquets. Descripteur
  `artifacts/application.json` publié : rootfs `9c8dcd27…` (510 Mio), paquet `dc44cc1b…` (91 Mio),
  graine `66c367a2…` (512 Mio). Runtime v86 épinglé du dépôt, RAM invitée 512 Mio.
- Les trois images gzip sont décompressées en fichiers raw comme le banc les attend. Le manifeste
  temporaire reprend les tailles, SHA-256 et racines du descripteur publié ; le helper transmet les
  racines **dans les deux arbres**, sans calculer d'ancre depuis le cache OPFS.
- Node **24.22.1**, Chromium **156.0.8078.4** headless, Linux x64, sans isolation cross-origin.
  Profil persistant **neuf sur disque** à chaque essai, `cookie_controls_mode=0`.
- Dans chaque arbre : `node tools/mesurer-memoire.mjs --essais=1 --intervalle=1000 --port=4188`.
  Préparation, boot, fermeture puis réouverture depuis la réserve ; **aucun instantané utilisé**.
- CDP `SystemInfo.getProcessInfo` + `/proc` chaque seconde. RSS additionnés de tous les processus du
  navigateur (pages partagées recomptées) ; privé = `RssAnon`. Le privé maximal est une grandeur
  distincte du privé à l'échantillon du pic RSS, tous deux conservés dans le JSON.
- Aucun autre banc ni campagne active pendant le relevé final. Navigateurs et profils nettoyés après
  les mesures. Les scripts temporaires restent dans `/tmp/diag-238/`.

## Résultats en Mio

| Phase                 | RSS avant | RSS après | Baisse RSS | Privé max avant | Privé max après | Baisse privé |
| --------------------- | --------: | --------: | ---------: | --------------: | --------------: | -----------: |
| Base                  |     382,4 |     390,3 |       -7,9 |            79,1 |            78,5 |          0,6 |
| Préparation du volume |     874,0 |     840,4 |       33,5 |           544,8 |           506,1 |         38,7 |
| Premier boot          |    1768,9 |    1689,8 |       79,1 |          1436,3 |          1350,4 |         85,9 |
| Réouverture à froid   |    1731,4 |    1666,8 |       64,6 |          1398,8 |          1326,8 |         71,9 |

Les deux invariants sont **conformes**. Le lecteur différé est actif aux deux boots. Le cache
retient **8 Mio** ; le delta COW retient **172 032 octets (168 Kio)** puis **176 128 octets (172
Kio)** à la fin du boot, sous son plafond de 32 Mio.

| Santé du guest (s) | Avant | Après | Écart |
| ------------------ | ----: | ----: | ----: |
| Premier boot       |  79,0 | 100,7 | +21,7 |
| Réouverture        |  79,1 |  96,9 | +17,8 |

Ce temps est celui de la sonde de santé du guest, **pas** le clic jusqu'au formulaire. La baisse
mémoire s'accompagne ici d'une **régression de latence observée**, à arbitrer avant fusion. Une
seule tranche conservée implique des relectures et hachages lorsque le guest change de tranche.

Un seul essai avant et un seul essai final : ce ne sont ni un p95 ni une estimation de dispersion.
Un [essai intermédiaire](2026-12-08-paquet-a-la-demande-intermediaire.json) conservait une copie HDA
supplémentaire pour chaque lecture du paquet ; son pic premier boot était 1 743,7 Mio. Cette copie a
été retirée, puisque le lecteur rend déjà une copie privée. Les variations du GC empêchent
d'attribuer précisément tout l'écart entre ces deux essais à cette seule modification.

Rapports bruts : [avant](2026-12-08-paquet-a-la-demande-avant.json),
[après](2026-12-08-paquet-a-la-demande-apres.json).

## Contrat et limites

La source OPFS est immuable. Chaque tranche nouvellement chargée est confrontée au SHA-256 de la
liste authentifiée contre la racine du descripteur. Une plage traversant plusieurs tranches n'est
rendue qu'après toutes les vérifications. Une erreur condamne le lecteur et arrête la VM. Les
écritures invitées restent un delta COW RAM, conformément à l'ADR 0041 § 2 ; elles ne touchent
jamais l'artefact ni le volume de données chiffré. Le plafond de 32 Mio s'applique aussi aux deltas
restaurés : un ancien delta au-delà du plafond est refusé.

Le premier téléchargement peut encore allouer temporairement le paquet entier pour l'admission,
avant d'allouer le rootfs. Sans racine, sans magasin ou en cas de refus d'admission, le repli garde
le paquet intégral vérifié en RAM. La cible globale reste ouverte : **Ref #238**, pas clôture.

## Vérifications

- Rouge `7e2dc5c` : **8 échecs attendus**, dont l'allocation de 18 874 880 octets au lieu du préfixe
  de 2 097 152 octets. Preuve COW rouge avant son implémentation, puis vert/refactorisation
  `755c722`.
- `npm run lint` : **0 erreur**, 2 avertissements préexistants dans
  `tests/unit/coquille-revocation-executeurs.test.mjs` (148 et 219).
- `npm run format:check` ; tests de taille des fichiers et fonctions : **verts**.
- `npm run test:coverage -- --test-concurrency=2`, Node **24.22.1** et **22.23.5** : chacun **3 868
  tests, 3 850 réussites, 18 ignorés, zéro échec**. Couverture identique : **95,78 % lignes / 91,75
  % branches / 93,59 % fonctions**.
- Mutations : magasin **59/59**, puis la garde d'échéance ajoutée **1/1** ; paquet **52/52**,
  hiérarchie **28/28**, instantané **13/13**, hors ligne **70/70** : **223/223**, zéro survivant.
  Commande :
  `node tools/rejouer-les-campagnes.mjs --campagnes=magasin,paquet-applicatif,hierarchie-de-cles,instantane,hors-ligne`.
  Garde supplémentaire : `VAULT_MUTATION_TRANCHE=15/60 node tools/muter-gardes-magasin.mjs`.
- Chromium OPFS réel :
  `npx playwright test --config playwright.config.mjs --project=chromium --workers=1 tests/browser/paquet-a-la-demande.spec.mjs`
  : **1/1**. Firefox/WebKit explicitement ignorés selon la convention OPFS du dépôt.
- Vrai v86 : `node --test tests/vm/paquet-a-la-demande.test.mjs` : **1/1 sans skip**. Lectures et
  écriture **ATA PIO** à cheval sur le préfixe et le paquet, capture drainée, delta restauré dans
  les deux sens RAM ↔ différé, puis nouvelle lecture. Une capture avec E/S pendante est refusée.

La couverture unitaire des fichiers touchés est détaillée ci-dessous. Les orchestrateurs de boot et
capture ont aussi la preuve du banc Rails et du vrai IDE ; leurs lignes non unitaires ne sont pas
présentées comme couvertes par `test:coverage`.

| Fichier (`src/vm/`)                 |   Lignes | Branches | Fonctions |
| ----------------------------------- | -------: | -------: | --------: |
| `acquisition-des-artefacts.mjs`     |  91.79 % |  84.13 % |   84.00 % |
| `acquisition-du-disque-systeme.mjs` | 100.00 % |  98.08 % |  100.00 % |
| `boot-de-reference.mjs`             |  44.03 % |  37.50 % |   20.00 % |
| `instantane-du-boot.mjs`            |  51.62 % | 100.00 % |   30.00 % |
| `instantane/delta-paquet.mjs`       | 100.00 % |  97.30 % |  100.00 % |
| `instantane/operations-disque.mjs`  | 100.00 % | 100.00 % |  100.00 % |
| `instantane/tampon-compose.mjs`     | 100.00 % | 100.00 % |  100.00 % |
| `lecture-verifiee.mjs`              | 100.00 % |  97.30 % |  100.00 % |
| `magasin-d-artefacts.mjs`           | 100.00 % |  95.89 % |  100.00 % |
| `magasin-opfs.mjs`                  |  97.28 % |  91.09 % |   91.67 % |
| `reference-guest-session.mjs`       |  91.61 % |  74.55 % |   67.44 % |
