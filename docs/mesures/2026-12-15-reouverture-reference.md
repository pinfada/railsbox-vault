# #347 — Réouverture de la référence sans fragment

Base : `origin/main`, `d02db97a47f1885a54a8809f1266e2609776984a`. Branche :
`feat/347-reouverture-sans-fragment-reference`.

## Correction et contrat

Un coffre créé avec `#ouvrir=github.com/pinfada/railsbox-vault` doit retrouver son relais à la
réouverture sur `/`. L'exception de `fragmentEtTagEffectifs` pour le dépôt de référence empêchait
cette reconstruction ; elle est supprimée.

L'état reste lu et authentifié depuis `epinglage.scelle` sous la DEK avant de choisir le relais. Le
descripteur reste soumis à Sigstore, au sujet exact, à l'identité épinglée et au plancher. Aucun
changement de format, de règle d'épinglage ou d'ADR. Les coffres sans épinglage gardent la lecture
locale, avec ou sans clé disponible.

ADR 0059 §§ 2, 3 et 6 examinés : identité strictement épinglée, aucun ré-épinglage depuis un lien,
fragment effacé après lecture. La mention des dépôts tiers dans la note de tranche 4 décrit
l'implémentation antérieure ; elle n'impose pas de retour à `/artifacts/` pour la référence. Aucun
contrat contradictoire trouvé. Aucun test existant n'a été réécrit pour accepter la correction : les
cas de `coquille-distribution-du-demarrage` injectent un lecteur pour tester l'ordre, les refus et
la persistance, avec un dépôt tiers.

## Preuve avant / après

Les fixtures sont les **vrais octets signés v1.1.0**, conservés sans reformatage ; leur
[provenance et leurs SHA-256](../../tests/fixtures/sigstore/reference-1.1.0.md) sont documentés. Le
scénario navigateur n'injecte ni vérificateur ni verdict cryptographique.

```sh
node --test --test-name-pattern='référence épinglée rouverte' tests/unit/coquille-creation-epinglage.test.mjs
npx playwright test tests/browser/distribution-signee-reference.spec.mjs --project chromium --workers=1 --retries=0
```

Avant correction, l'unitaire échoue : le lecteur reçoit `fragment: undefined` au lieu de
`#ouvrir=github.com/pinfada/railsbox-vault`.

Avant correction, Chromium crée le coffre, ferme sa page, ouvre une nouvelle page sur `/`,
déverrouille, puis échoue sur `dephasage.servie` : `null` au lieu de
`{ id: "railsbox-vault-reference", version: "1.1.0" }`. `/artifacts/**` est forcé à 404. La trace
réseau confirme une requête `GET /artifacts/application.json` répondue 404. Le scénario final a été
rejoué en remettant temporairement le seul fichier produit de la base, puis en restaurant la
correction dans un `finally`.

Après correction, le scénario passe en 4,0 s ; les trois specs de distribution signée passent
ensemble (11/11, Chromium, un worker, aucune reprise, 18,4 s). La nouvelle page lit exactement :

- `/distributions/github.com/pinfada/railsbox-vault/latest.json` ;
- `/distributions/github.com/pinfada/railsbox-vault/application.json` ;
- `/distributions/github.com/pinfada/railsbox-vault/application.json.sigstore.json`.

Une donnée témoin est écrite et acquittée dans un volume OPFS chiffré sous la DEK réelle, puis relue
et authentifiée par le nouveau Worker après déverrouillage. Les empreintes de l'enveloppe et de
l'épinglage restent identiques. La DEK ne sort jamais vers la page. Le secteur témoin interne du
coffre est normalement réécrit à chaque déverrouillage avec un nonce neuf : l'identité du fichier
chiffré complet n'est donc pas un invariant.

Portée : création, fermeture, déverrouillage, vérification de la distribution proposée et
persistance des données du coffre. Ce test n'installe pas Rails et ne démarre pas v86.

Le test unitaire refuse également un certificat d'un autre dépôt, un `idDepot` différent, un bundle
absent et une signature DSSE altérée, sans changer l'épinglage. Les deux cas qui font varier
l'identité injectent seulement le certificat après vérification réelle ; le nominal et le bundle
altéré utilisent le vérificateur de produit.

## Vérifications finales

Exécution locale, Node `v24.22.1`, Chromium Playwright, sans reprise :

- **399/399 tests unitaires** dans 27 fichiers connexes, avec `--test-concurrency=2` :
  création/épinglage, préparation et distribution au démarrage, identité, Sigstore, descripteur,
  repli hors connexion, Worker de déverrouillage, relais, publication et tailles.
- **11/11 tests Chromium** des trois specs `distribution-signee*.spec.mjs`, un worker.
- `node tools/muter-gardes-distribution-signee.mjs` : **218/218 mutants tués**, dont T153. La
  campagne locale est exécutée à la demande explicite du brief, malgré la préférence générale
  d'`AGENTS.md` pour les campagnes de mutation en CI.
- `npm run lint` : code 0, aucun défaut ; deux avertissements préexistants (`eslint-disable`
  inutilisé, `coquille-revocation-executeurs.test.mjs:148,219`).
- `npm run format:check` : code 0.
- Limites des fichiers et des fonctions : vertes, incluses dans les 399 tests.
- Relecture indépendante du commit `543e805` par Claude Sonnet : approuvée, aucun défaut bloquant.
  La relecture n'a pas relancé les tests.

Le mutant T153 réintroduit l'exception de la référence et restaure son import pour éviter une fausse
mise à mort par `ReferenceError`. Aucun mutant non applicable ni survivant.

La suite complète du dépôt reste confiée à la CI de la PR ; le périmètre local est celui du lot,
conformément à `AGENTS.md`. Aucune fusion n'est autorisée par ce lot.

Commande unitaire finale :

```sh
node --test --test-concurrency=2 \
  tests/unit/coquille-creation-epinglage.test.mjs \
  tests/unit/coquille-crypto-sigstore.test.mjs \
  tests/unit/coquille-demarrage-hors-connexion.test.mjs \
  tests/unit/coquille-descripteur-redirections.test.mjs \
  tests/unit/coquille-descripteur-scelle.test.mjs \
  tests/unit/coquille-distribution-du-demarrage.test.mjs \
  tests/unit/coquille-distribution-lecture-et-rangement.test.mjs \
  tests/unit/coquille-distribution-signee.test.mjs \
  tests/unit/coquille-egalite-profonde-sigstore.test.mjs \
  tests/unit/coquille-epinglage-editeur.test.mjs \
  tests/unit/coquille-hors-connexion.test.mjs \
  tests/unit/coquille-identite-editeur.test.mjs \
  tests/unit/coquille-lien-distribution.test.mjs \
  tests/unit/coquille-preparation-du-demarrage.test.mjs \
  tests/unit/coquille-racine-sigstore.test.mjs \
  tests/unit/coquille-relais-distribution.test.mjs \
  tests/unit/coquille-verificateur-sigstore.test.mjs \
  tests/unit/coquille-worker-deverrouillage.test.mjs \
  tests/unit/coquille-worker-sonde-opfs.test.mjs \
  tests/unit/publication-distribution-signee.test.mjs \
  tests/unit/publication-epinglage.test.mjs \
  tests/unit/publication-sigstore.test.mjs \
  tests/unit/taille-des-fichiers.test.mjs \
  tests/unit/taille-des-fonctions.test.mjs \
  tests/unit/vendor-sigstore-sans-buffer-global.test.mjs \
  tests/unit/vendor-sigstore.test.mjs \
  tests/unit/workflows-distribution-signee.test.mjs
```
