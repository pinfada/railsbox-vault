# Publier une application Rails dans un coffre (sans terminal ni Docker)

Ce guide explique comment rendre une application Rails ouvrable depuis un lien
`https://railsbox-vault-coquille.pages.dev/#ouvrir=github.com/<compte>/<depot>` **uniquement depuis
votre navigateur sur GitHub**, sans rien installer sur votre poste.

---

## Prérequis

- Votre application est hébergée dans un **dépôt GitHub public** (Rails + `Gemfile` / `Gemfile.lock`
  - `config/database.yml` SQLite ou PostgreSQL).
- Aucun secret réel ne figure dans le dépôt (`config/master.key`, `.env`, mots de passe en clair) :
  le paquet produit est public. Les fichiers modèles `.env.example` / `.env.<env>.example` sont
  automatiquement exclus.

---

## Publier en 3 gestes dans GitHub (zéro terminal, zéro Docker)

### 1. Ajouter le workflow `.github/workflows/ouvrir-dans-un-coffre.yml`

Dans votre dépôt GitHub, cliquez sur **Add file → Create new file**, saisissez le chemin exact
`.github/workflows/ouvrir-dans-un-coffre.yml` (ce nom fait partie de l'identité vérifiée par la
coquille, ADR 0059), puis collez :

```yaml
name: Ouvrir dans un coffre

on:
  push:
    tags: ["v[0-9]*.[0-9]*.[0-9]*"]

permissions: {}

concurrency:
  group: ouvrir-dans-un-coffre-${{ github.ref }}
  cancel-in-progress: false

jobs:
  fabrication:
    permissions:
      contents: read
    uses: pinfada/railsbox-vault/.github/workflows/distribuer-application.yml@main
    with:
      source: .
      id: mon-application # minuscules, chiffres et tirets (2 à 64 caractères)

  publication:
    needs: [fabrication]
    runs-on: ubuntu-24.04
    timeout-minutes: 20
    concurrency: pages-distribution
    permissions:
      contents: read
      id-token: write
      attestations: write
      pages: write
    environment:
      name: github-pages
      url: ${{ steps.pages.outputs.page_url }}
    steps:
      - uses: actions/download-artifact@9000827ccba6bdab643e8b6fd33ac0654aef8333 # v8.0.2
        with:
          name: distribution-mon-application # même identifiant que `id` ci-dessus
          path: site-distribution

      - name: Attester le descripteur
        id: attestation
        uses: actions/attest-build-provenance@96278af6caaf10aea03fd8d33a09a777ca52d62f # v3.2.0
        with:
          subject-path: site-distribution/artifacts/application.json

      - name: Joindre le bundle de signature
        env:
          BUNDLE: ${{ steps.attestation.outputs.bundle-path }}
        run: cp -- "$BUNDLE" site-distribution/artifacts/application.json.sigstore.json

      - uses: actions/upload-pages-artifact@7b1f4a764d45c48632c6b24a0339c27f5614fb0b # v4.0.0
        with:
          path: site-distribution

      - id: pages
        uses: actions/deploy-pages@d6db90164ac5ed86f2b6aed7e0febac5b3c0c03e # v4.0.5
```

Remplacez `mon-application` par un identifiant court de votre application (deux endroits : `id:` et
`distribution-…`), puis validez le fichier sur votre branche par défaut (`main`, ou `master` selon
votre dépôt).

> **Notes de sécurité** : vous pouvez remplacer `@main` par un commit SHA précis de
> `pinfada/railsbox-vault` si vous souhaitez épingler la version du workflow de fabrication. L'étape
> facultative `node tools/publier-distribution-signee.mjs verifier` présente dans le dépôt de
> référence est omise ici pour éviter un second checkout ; la coquille vérifie de toute façon la
> signature Sigstore avant toute création de coffre.

### 2. Activer GitHub Pages

Dans votre dépôt GitHub : **Settings → Pages → Build and deployment → Source** → choisissez **GitHub
Actions**.

### 3. Publier une version étiquetée `v1.0.0`

Dans votre dépôt GitHub : **Releases → Draft a new release → Choose a tag → `v1.0.0` → Create new
tag → Publish release**.

GitHub Actions construit le paquet, fabrique l'instantané de démarrage, signe le descripteur sans
clé (Sigstore OIDC) et publie sur GitHub Pages. À la fin du workflow (environ 10 à 15 minutes), le
lien affiché dans le résumé fonctionne aussitôt :

```text
https://railsbox-vault-coquille.pages.dev/#ouvrir=github.com/<compte>/<depot>
```

---

## Si le workflow signale un blocage dans votre source

La fabrication vérifie votre application **en une seule passe** avant de lancer Docker et indique
exactement quoi ajuster :

- **Mots de passe de démonstration dans `db/seeds/`** : s'ils sont assumés publics (données d'essai
  sans portée réelle), déclarez-les dans `vault-app.json` à la racine du dépôt :
  ```json
  {
    "secretsAssumesPublics": [{ "fichier": "db/seeds.rb", "cle": "password" }]
  }
  ```
- **Variables d'environnement exigées au démarrage** (ex. une clé de chiffrement métier) : déclarez
  les variables dans `vault-app.json` (ADR 0060) afin que chaque coffre génère et chiffre sa propre
  clé localement :
  ```json
  {
    "parametres": [{ "nom": "MA_CLE_LOCALE", "mode": "genere" }]
  }
  ```

---

## Et pour un dépôt GitHub privé ?

**Pas encore possible par un lien `#ouvrir=github.com/…`.** Trois verrous l'empêchent aujourd'hui :

1. **GitHub Pages** est public sur un compte GitHub gratuit (et le relais de la coquille ne transmet
   aucun cookie ni jeton GitHub).
2. **La signature sans clé (ADR 0059)** s'appuie sur le journal de transparence public Sigstore /
   Rekor.
3. **Le paquet distribué est téléchargé tel quel** : si le dépôt contient du code ou des données qui
   ne doivent jamais être publics, il ne doit pas être publié sur GitHub Pages.

La piste prévue pour les dépôts privés (sans serveur ni compte dans la coquille) est l'import local
d'une archive fabriquée par GitHub Actions privée, en attente de validation d'architecture.
