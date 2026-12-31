# Distribution de référence v1.1.0 — fixture de régression #347

Octets téléchargés le 2026-12-15, conservés sans reformatage :

- `reference-1.1.0.application.json` : https://pinfada.github.io/railsbox-vault/artifacts/application.json
- `reference-1.1.0.sigstore.json` : https://pinfada.github.io/railsbox-vault/artifacts/application.json.sigstore.json

SHA-256 :

- Descripteur : `aaccce3aaee568d13547210c5cfe8fea9b4047cb58c7a593359c2d03bcbb9836`
- Bundle : `32a1f47c4e0a4910e60af6711cd5262ae324b6a029e7919b8c7f1bc0e89fb3a6`

La racine embarquée `vendor/sigstore/trusted_root.json` vérifie ce bundle hors réseau.
Le certificat atteste `pinfada/railsbox-vault`, dépôt n° `1343699083`, workflow
`.github/workflows/publication.yml`, référence `refs/tags/v1.1.0`.
La signature lie les octets exacts du descripteur au sujet DSSE.

Les tests servent ces deux fichiers sous le relais de même origine ; ils ne modifient
ni le vérificateur ni la racine. Le scénario navigateur crée et déverrouille le coffre,
valide la distribution proposée, relit une donnée témoin chiffrée sous la DEK du coffre
et compare les empreintes de l’enveloppe et de l’épinglage OPFS. Il ne
prétend pas installer l'image Rails ni démarrer v86.
