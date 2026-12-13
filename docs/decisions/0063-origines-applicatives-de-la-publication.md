# ADR 0063 — Origines du cadre et de la CSP issues de la publication

- Statut — accepté avec [#401](https://github.com/pinfada/railsbox-vault/issues/401).
- Date — 2026-12-05.
- Précise l'[ADR 0028](0028-coquille-de-produit-et-frontiere.md) pour les arbres publiés.

## Contexte

La publication Cloudflare #9 autorisait le projet Pages applicatif dans la CSP. La coquille ajoutait
`app.` à son propre hôte pour ouvrir le cadre. Les deux projets ont des noms indépendants. Le guest
a démarré et la CSP a bloqué le cadre adressé au mauvais hôte.

## Décision

La publication exige deux origines HTTP(S) canoniques et distinctes. Les mêmes valeurs déterminent
la CSP des deux arbres et le couple écrit dans `coquille/reserve-publiee.mjs`, dont la réserve et
l'inventaire épinglent les octets. La coquille emploie ce couple sur l'origine de coquille déclarée
pour adresser le cadre et vérifier son annonce avant l'octroi du port. Une origine de coquille
différente ou un couple invalide interdit l'ouverture du cadre.

Le couple provient des paramètres de construction. Le chemin applicatif reste une entrée séparée,
vérifiée avant de joindre l'origine. Une page sans couple déclaré applique la convention `app.` ou
son exception de bouclage, comme le dépôt vivant. Le test sur l'arbre publié utilise deux ports non
consécutifs et attend l'octroi du port au document applicatif dans Chromium et Firefox.
