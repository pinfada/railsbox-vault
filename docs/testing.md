# Stratégie de test

## Boucle de validation

Les deux contrôles protégés, **Qualité et tests** et **Campagnes de mutation**, continuent de
s’exécuter sur chaque PR et sur `main`. Les niveaux ci-dessous rendent le premier résultat plus tôt.
Un passage ciblé ne permet jamais de déduire qu'un autre scénario a réussi.

Sur une PR de texte seul, le plan autorise le formatage, la vérification des destinations locales
des liens Markdown et les épreuves ciblées. Les deux contrôles protégés exigent le succès du plan et
de ce travail, et attendent que les travaux lourds soient ignorés. Sur la voie complète, ils exigent
le succès de chaque travail prévu et vérifient les attestations de chaque tranche navigateur et de
chaque lot de mutation. Un travail attendu qui est ignoré, annulé, en échec ou absent rend le
contrôle rouge. Le récapitulatif indique le résultat attendu à côté du résultat obtenu.

La liste des chemins admissibles se trouve dans `tools/strategie/textes-ci.mjs` et décide de la voie
de **Vérifications**. Les documents lus par une épreuve, utilisés par une fabrication ou liés depuis
la coquille publiée gardent la suite complète de ce workflow. Un nouvel ADR la garde aussi, car une
épreuve compare les fichiers de `docs/decisions/` à l’index du README. La modification ou l’ajout
d’un Markdown de `docs/` ou de la racine ne suffit pas à lancer le parcours court ou les lots de
**Reprise MVP**. Un diff vide, un chemin inconnu ou une suppression conserve les règles de
qualification habituelles. Sur `main` et lors d'un lancement manuel, **Vérifications** joue la suite
complète. Les nocturnes et lancements manuels de **Reprise MVP** jouent les huit lots.

| Niveau | Quand                                                                       | Commande ou job                                              | Objectif de retour |
| ------ | --------------------------------------------------------------------------- | ------------------------------------------------------------ | ------------------ |
| T0     | Pendant l’écriture                                                          | `npm run test:watch` ou `npm run test:t0`                    | 30 s               |
| T1     | Avant publication                                                           | `npm run test:t1` rejoue T0 et les scénarios ciblés Chromium | 3 min              |
| T2     | Ouverture, réouverture et mise à jour de la PR                              | Tests ciblés sur Linux, premier échec remonté immédiatement  | 10 min             |
| T3     | Risque élevé avant fusion, impact inconnu, demande explicite et chaque nuit | Sept lots de Reprise MVP                                     | 30 à 50 min        |

Ces durées sont des cibles à mesurer. Elles ne remplacent aucun délai de sûreté. Le parcours court,
séparé du budget T1, démarre deux fois une vraie VM. Le premier démarrage et la fabrication d'une
image absente du cache peuvent à eux seuls dépasser le budget de retour.

### Si l’installation de Playwright échoue sur GitHub (#449)

Sur les exécutants Ubuntu, les quatre workflows qui installent des navigateurs passent par
`tools/installer-playwright.sh`. Le script conserve les moteurs de chaque job et installe aussi
leurs dépendances système. Chaque tentative partage 150 s entre les deux phases. Le délai
d’`install-deps` s’exécute sous `sudo` pour pouvoir arrêter APT. Celui d’`install` et les
navigateurs restent sous le compte des tests. GNU timeout envoie TERM au groupe de processus puis,
si nécessaire, KILL après 10 s. Après un échec système, le script laisse 3 s au nettoyage puis tente
de terminer la configuration des paquets interrompus avec `dpkg --configure -a` (15 s et 5 s de
grâce). Quand seuls les navigateurs échouent, la seconde tentative réutilise les dépendances
installées. Deux échecs produisent une annotation d’erreur portant le nom de la phase et le dernier
code de sortie. L’étape entière est bornée à 6 min, sans changement du plafond du job.

Lire les lignes `Get:` et `Fetched` d’APT avant celles de téléchargement des moteurs. Sur
[la PR #438](https://github.com/pinfada/railsbox-vault/actions/runs/50117270822/job/154529727400),
les paquets système ont pris 14 min 51 s. Les tests ont commencé puis ont atteint la limite du job.
Sur
[la PR #448](https://github.com/pinfada/railsbox-vault/actions/runs/52090229395/job/161067045651),
APT téléchargeait encore les paquets à l’annulation. Un échec d’installation ne qualifie aucun
scénario. Après correction de l’incident, relancer les jobs concernés sur le même commit.

### Choisir et reproduire

Après `npm ci`, installer les moteurs concernés avec
`npx playwright install chromium firefox webkit`. Lancer `npm run test:plan` depuis la racine. Le
plan compare l’arbre de travail au point de divergence avec `origin/main`. Il inclut l’index, les
fichiers non suivis non ignorés et les deux noms d’un renommage. Pour une autre base, employer
`npm run test:plan -- --base=HEAD~2`. Pour isoler une piste en local, passer des chemins relatifs
explicites, par exemple `npm run test:t1 -- tests/browser/coquille-deverrouillage.spec.mjs`. Les
chemins explicites remplacent le diff pour cette commande uniquement. La CI recalcule le diff avec
la base de la PR. Le détail est dans `reports/strategie/plan.json`.

`npm run test:watch` rejoue T0 à la sauvegarde et regroupe les modifications arrivées pendant une
exécution. Arrêter avec Ctrl+C. `npm run test:t2` reproduit le volet navigateur sur les moteurs
définis par chaque projet. Sur Linux sans écran, employer
`xvfb-run --auto-servernum npm run test:t2`. Pour l'apparence, T1 cible le fichier modifié ou
l'écran d'entrée et le parcours clair. T2 étend la vérification aux étapes du parcours et aux autres
moteurs prévus. La suite intégrale continue dans `check:parcours`. Les suites d'apparence et de
concurrence gardent leurs propres configurations. Ne pas lancer deux campagnes navigateur identiques
dans le même répertoire.

| Surface modifiée                         | Première vérification                 | Complément                                       |
| ---------------------------------------- | ------------------------------------- | ------------------------------------------------ |
| Déverrouillage, passkey                  | Dérivation, inventaire et réouverture | Refus attendus selon le moteur                   |
| Réserve et Service Worker                | Lecture, retrait et refus             | Réserve complète dans les contrôles protégés     |
| Verrouillage et relais                   | Cycle de vie du cadre                 | Fermeture sur Chromium complet                   |
| CSS et parcours                          | Parcours et apparence                 | Contrôles d’accessibilité de la suite habituelle |
| OPFS, volume, archive, runtime, paquet   | Tests de domaine et navigation        | MVP court puis qualification                     |
| Chemin inconnu, diff vide ou suppression | Contrôles de stratégie et du cadre    | Qualification complète immédiate                 |

Les règles cumulatives sont dans `tools/strategie/plan.mjs`. Un fichier de test unitaire ou
navigateur modifié est sélectionné directement. Les correspondances de noms ne sont pas un graphe de
dépendances. Ajouter une règle et une preuve unitaire pour chaque nouveau domaine. Les workflows
d’image et d’intégration VM conservent leurs propres déclencheurs.

### Premier cycle et qualification

Pour `npm run test:court`, préparer `npm run vm:fetch` et `npm run image:build` ou reprendre
l'image, son descripteur et le manifeste correspondant d'un même run. Le projet `mvp-court` échoue
si des préalables manquent. Il écrit une note et une pièce, attend le POST puis l’acquittement,
verrouille immédiatement, retire les instantanés et compare le libellé et l’empreinte au redémarrage
à froid. Les contrôles du disque restent actifs. Rapports dans `reports/e2e/mvp-court.json` et
`reports/e2e/chronologie-mvp-court.json`. Le projet Chromium de T3 conserve neuf cycles avec trois
essais à chacun des délais de 0, 5 et 30 secondes.

Les jobs court et complet peuvent démarrer en parallèle après préparation de l'image. Le job image
emploie l’empreinte Git de la recette de publication, la plateforme, l’architecture et la version
Node, sans restauration par préfixe. Un cache obtenu doit présenter exactement les mêmes fichiers et
empreintes, y compris le manifeste, et passer les validations du publieur. Une incohérence arrête le
job. Supprimer l’entrée CI concernée ou changer sa version après diagnostic. Chaque nuit reconstruit
l’image et crée l’entrée de cache de la branche principale si la clé est absente. Une clé existante
reste immuable. Le déclenchement manuel peut réutiliser une image vérifiée. Le cache de test n’est
pas utilisé pour publier.

### Lire un échec et son historique

Dans Actions, ouvrir le job en cours dès la première annotation. Les lancements ciblés s'arrêtent au
premier échec. Les lots de qualification poursuivent la collecte des preuves. Les contrôles de clic
distinguent le chargement, la composition du cadre et la réponse applicative. En durabilité, la
requête est exigée. Dans la mise à jour, l'interception du descripteur peut masquer le POST suivi de
sa redirection. On attend alors la navigation du cadre Rails vers la note puis on compare son URL à
l'identifiant rendu. Ne jamais rejouer une écriture pour obtenir un succès.

`npm run test:bilan` produit `reports/strategie/bilan.html`, `bilan.md` et `bilan.json`. Ouvrir le
HTML hors ligne et importer les fichiers `bilan.json` des autres machines pour les comparer. Dans
Actions, consulter le résumé et l’artefact `bilan-*` du job, conservé 30 jours. L’historique
glissant garde 30 passages par identifiant Playwright et environnement, dans le périmètre de cache
de la branche et du lot. Le cache peut être évincé. La médiane et le p95 utilisent le rang
supérieur. Les tests ignorés sont exclus. Une alternance rouge/vert au même SHA dans le même
environnement est signalée. Une copie de travail modifiée n’est pas considérée comme une révision
comparable. Comparer les lignes local et GitHub à machine, moteur et version de Node connus. Le
temps d’attente d’un runner et la fabrication de l’image ne sont pas inclus dans les temps de
scénario.

En CI, « Tests ciblés T0 et T2 » répartit les fichiers navigateur entre une à trois parts : une part
jusqu’à quatre fichiers, puis une part supplémentaire par tranche de quatre. T0 et l’apparence ne
tournent que sur la première part. Les artefacts `bilan-cible-<part>` et `traces-cible-<part>`
identifient chaque exécutant ; `bilan-cible` réunit leurs historiques pour le cache suivant.

Les fichiers navigateur ciblés dont le dernier résultat connu est rouge passent en premier. Les
autres scénarios sélectionnés restent au programme si ce premier groupe réussit. Consigner la cause
établie ou l’hypothèse, le ticket et la dernière correction dans `tools/strategie/incidents.json`.
Ce registre contextualise le scénario, sans attribuer automatiquement deux échecs à la même cause.

## Suites disponibles

La couverture native est exécutée dans un job CI séparé sur Node 22 et 24. `npm test` conserve les
tests unitaires sans instrumentation, puis les tests navigateur : leurs mesures de durée ne doivent
pas dépendre du coût de collecte de couverture. Le rapport est archivé même en cas d'échec ; les
planchers 90 % lignes, 85 % branches et 85 % fonctions font échouer ce job.

**Périmètre de cette mesure : les fichiers `src/**/*.mjs` chargés par les tests Node.** Un fichier
jamais chargé n'entre pas dans le dénominateur ; `public/`, Rails et les tests navigateur ne sont
pas mesurés. Le relevé local initial (Node 24 : 94,01 %, 89,54 %, 92,37 %) n'est donc ni une
couverture globale du produit, ni une couverture différentielle des modifications. Les seuils sont
des planchers agrégés ; ils ne remplacent pas les scénarios adverses et les mutations.

Le workflow `security.yml` exécute les audits npm et Ruby dans deux jobs indépendants, sur chaque PR
et sur `main` via un appel depuis `ci.yml`, à la demande et chaque semaine. Un constat npm élevé ou
critique échoue ; `bundler-audit` échoue sur tout avis non ignoré. Une panne du registre ou de la
base d'avis fait également échouer le contrôle. Le job final `Qualité et tests`, déjà requis sur
`main`, attend les tests du produit, la matrice de couverture et les deux audits. Il s'exécute même
après un échec et refuse tout résultat autre que `success`, y compris `skipped`, `cancelled` ou
absent. Les suites restent parallèles. Ce raccordement ne change pas les règles GitHub ; il est
constaté sur deux PR réelles. Chemin POSITIF : PR #224, run 35199493648 (tête `5447e7f8`), tous les
jobs `success`, dont `Qualité et tests`. Chemin NÉGATIF, constaté le 17/09/2026 par une PR jetable
fermée sans fusion (PR #229, run 35228193355) : `Couverture unitaire (Node 22)` et `(Node 24)` en
`failure`, `Vérifications du produit`, les deux audits et `Campagnes de mutation` restés `success`,
et `Qualité et tests` en `failure` — jamais `skipped` ni `cancelled`.

`publication.yml` appelle aussi les audits avant sa construction, en leur transmettant la révision
demandée. Les déclenchements PR et push ne sont pas dupliqués dans `security.yml`. Les tests
`workflows-controles-requis.test.mjs` exécutent le code du gate avec des résultats positifs et
négatifs ; ils ne remplacent pas une exécution réelle de GitHub Actions.

Le SBOM npm lit uniquement `package-lock.json`, avec les dépendances de développement, optionnelles
et peer incluses, même sous `NODE_ENV=production`. Il est généré aussi après un échec d'audit npm.
Il décrit le verrou, pas les paquets réellement présents dans une image VM. Son UUID et sa date
varient à chaque génération : le fichier n'est pas reproductible à l'octet près. La signature, la
provenance attestée et le SBOM complet de la distribution restent à réaliser.

| Commande                          | Portée                                                                                                                           |                                                                                                                                                                                                                                               Coût attendu |
| --------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------: |
| `npm run test:unit`               | contrats, logique pure et configuration du lint sous Node                                                                        |                                                                                                                                                                                                                                                   secondes |
| `npm run test:coverage`           | même suite avec couverture native de `src/` et planchers 90 % lignes, 85 % branches, 85 % fonctions                              |                                                                                                                                                                                                                                              environ 1 min |
| `npm run security:audit:npm`      | avis de sécurité du verrou npm ; échec à partir de la sévérité élevée                                                            |                                                                                                                                                                                                                                                   secondes |
| `npm run security:sbom:npm`       | inventaire CycloneDX de l'outillage npm sous `reports/supply-chain/`                                                             |                                                                                                                                                                                                                                                   secondes |
| `npm run test:browser`            | page, Worker dédié, backend OPFS réel et frontières d'origine (spike ET coquille de produit)                                     |                                                                                                                                                                                                                                              environ 2 min |
| `npm run test:spike:origin`       | les deux suites de frontière d'origine seules                                                                                    |                                                                                                                                                                                                                                              environ 1 min |
| `npm run test:spike:apps`         | frontière entre deux applications (#46), trois moteurs, seule                                                                    |                                                                                                                                                                                                                                               environ 35 s |
| `npm run test:coquille`           | frontière de la coquille de PRODUIT (#161), application malveillante, trois moteurs, seule                                       |                                                                                                                                                                                                                                         environ 2 min 30 s |
| `npm run test:service-applicatif` | le CHEMIN SERVI (#192) : frontière du relais HTTP, trois moteurs, sans machine virtuelle                                         |                                                                                                                                                                                                                                               environ 80 s |
| `npm run test:browser:moteurs`    | la suite navigateur sur plusieurs moteurs                                                                                        |                                                                                                                                                                                                                                              environ 2 min |
| `npm run test:compat`             | sonde de capacités sous Chromium, Firefox et WebKit                                                                              |                                                                                                                                                                                                                            environ 20 s après installation |
| `npm run test:fins-d-onglet`      | ce que les moteurs livrent aux fins d'onglet (#170), 3 moteurs + un projet fenêtré (bfcache)                                     |                                                                                                                                                                                                                                               environ 55 s |
| `npm run test:vm`                 | guest Linux réel sur les backends mémoire et OPFS (Chromium), matrice de coupures, et démarrage du runtime sur les trois moteurs |                                                                                                                                                                                                                             environ 18 min, **périodique** |
| `npm run test:isolation`          | coût de l'isolation multi-origine sur le runtime v86, trois moteurs                                                              |                                                                                                                                                                                                                            environ 8 min, **à la demande** |
| `npm run test:csp`                | démarrage de v86 sous deux CSP, quatre configurations, trois moteurs                                                             |                                                                                                                                                                                                                           environ 25 min, **à la demande** |
| `npm run app:test`                | suite Minitest de l'application Rails de référence, en Docker                                                                    |                                                                                                                                                                                                               environ 1 min après la première construction |
| `npm run test:vm:reference`       | boot à froid réel de l'image de référence sous v86 (disque système COMPOSÉ : rootfs + paquet, ADR 0041)                          |                                                                                                                                                                                                                 plus de 10 min, Docker et artefacts requis |
| `npm run test:e2e`                | reprise, coupure pendant une mutation, export vérifiable, restauration inter-origine et migration                                |                                                                                                                                                                            environ 40 min (le parcours de #192 en prend 3 à 4), Docker et artefacts requis |
| `npm run test:rythme`             | coût de la boucle d'ordonnancement, dix boots entrelacés de l'image de référence                                                 |                                                                                                                                                                                                                           environ 18 min, **à la demande** |
| `npm test`                        | suites unitaire et navigateur                                                                                                    |                                                                                                                                                                                                                                                   secondes |
| `npm run check`                   | lint, format et toutes les suites actuelles                                                                                      | environ 7 min hors installation (#147 : la campagne de mutation en prend 50 s ; #161 : la frontière de la coquille, trois moteurs, en prend 2 min 30 s ; #170 : les fins d'onglet en prennent 55 s ; #192 : le chemin servi, trois moteurs, en prend 80 s) |
| `npm run check:mutations`         | TOUTES les campagnes de mutation, en séquence ; `-- --lot=N` un lot de la CI (#328), table à l'appui (#196)                      |                                                                                                                                                          de 5 min 24 s à 8 min 17 s mesurés (charge du poste) — job CI séparé, jamais dans `npm run check` |

La suite `test:e2e` porte depuis #7 le scénario de sortie du MVP (voir plus bas), auquel se sont
ajoutés l'export vérifiable (#11), la restauration inter-origine (#12) et la migration de format
avec sa reprise après interruption (#13). Depuis #12, sa configuration démarre **deux** serveurs sur
deux origines distinctes : un import ne prouve rien tant qu'il peut relire le stockage qu'il vient
d'écrire.

### Les campagnes de mutation, réunies (#196) — treize depuis #236 T2

La treizième, `tools/muter-gardes-dephasage.mjs` (#236 T2, ADR 0042), tient quinze gardes :
l'identité de l'application, la précédence SemVer (retour arrière refusé même à schéma égal), le
schéma sous une version supérieure, la divergence à version égale, « Plus tard » limité à la version
exacte, la reprise d'une migration interrompue, la forme du précédent, l'intention inscrite sous le
seul geste, le manifeste qui ne suit que le schéma du paquet booté, la garde « volume neuf »
(constat 8 de la revue de #237), la borne de décompression, la taille transférée,
`DecompressionStream` exigé, et la forme de `schema`/`migration` au manifeste. 15/15 tués le
19/09/2026 ; **20/20** après la revue de sécurité de la PR #249 (reprise par version, espace
`vault.*` réservé, autorisation de migrer, schéma déduit gardé, forme de quatorze chiffres) ;
**21/21** après la recette QA (« Démarrer » sous la reprise seule ne dit jamais « non servie »). Les
gardes du SCRIPT du guest sont tenues par `tests/vm/schema-du-volume.test.mjs` : dix-sept cas sous
le vrai `dash` de `i386/debian:bookworm-slim` (marqueurs invalides — non numérique, espaces, signe,
zéros de tête, quinze et vingt chiffres —, `vault.*` en double, migration non autorisée, et les deux
coupures qu'aucune autre épreuve ne place), en un conteneur, en ≈ 1 s. Les onze campagnes dont parle
la suite de cette section sont les onze d'avant #236 ; la douzième est celle du paquet applicatif
(T1).

La campagne `paquet-applicatif` gagne **dix mutants** avec #342 (27/11/2026) : les gardes de la
source, jouées avant le premier `docker build` (liens symboliques, Ruby demandé, secrets par
contenu). **19/19 tués** sous Linux (Node 24, WSL). Sous Windows sans privilège de lien symbolique,
l'épreuve saute les cas de liens, et la campagne y compte deux survivants (17/19) : les deux mutants
des liens. Le job requis « Campagnes de mutation » tourne sous Linux et les tue.
`tools/moteur-de-mutation.mjs` recopie désormais `apps/reference` dans l'atelier, car
`fabriquer-paquet.mjs` lit l'identité de la référence au chargement.

### Les Workers partagés refusés dans le cadre (#616, ADR 0068)

- **`tests/browser/coquille-workers-partages.spec.mjs`** (projets `service-applicatif-*`) : le vrai
  courtier et le vrai Service Worker, sous une coquille simulée. Un Worker partagé est refusé, le
  Worker dédié né du même script démarre, et un navigateur tenu par l'ancien Service Worker n'ouvre
  l'application que sous le nouveau. Une application ouverte dans un autre onglet garde son service
  pendant la mise à jour, et une inscription qui n'aboutit pas se dit au bout de 60 secondes. Sous
  Chromium, le refus est lu dans le Service Worker lui-même : le navigateur perd parfois l'événement
  `error` dû à la page.
- **`tests/unit/coquille-controleur-du-cadre.test.mjs`** : sous quel contrôleur le courtier attend,
  ouvre ou refuse. Sept mutants de la campagne `coquille` tiennent ces gardes.

### Le vidage avant la naissance d'un coffre (#603, ADR 0069)

- **`tests/browser/coquille-stockage-applicatif.spec.mjs`** (projets `stockage-applicatif-*`) : le
  parcours d'une personne, avec le coffre réel et le **cloisonnement du stockage d'un navigateur
  livré**, que Playwright coupe (#615). Seule la machine virtuelle est remplacée. Sous WebKit, seule
  la page de vidage est jouée, dans un profil sur disque : aucun coffre ne s'y ouvre.
- **Suites Node** : `coquille-vidage-avant-naissance` (la création),
  `coquille-portabilite-du-worker` (la restauration), `coquille-page-de-vidage` (ce qui fait
  répondre « non vide »).
- **Campagne `stockage-applicatif`** (`tools/muter-gardes-stockage-applicatif.mjs`) : 34 gardes,
  dont l'en-tête servi sans `"cookies"` et l'en-tête qui porterait de nouveau `"storage"`.
- **Un site hostile** : un lien, un cadre et une image vers la réponse qui efface. Le stockage du
  cadre survit sur les trois moteurs ; le coffre est comparé octet par octet sous Chromium et
  Firefox.
- **Sans coffre, aucun cadre.** Une épreuve de la frontière qui n'ouvre rien pose d'abord un coffre
  verrouillé (`tests/support/coffre-pose.mjs`).

### Le hors ligne du magasin d'artefacts (#247, lot D1g ; ADR 0044 § 6, ADR 0046)

Deux campagnes tiennent le magasin, rejouées par `tools/rejouer-les-campagnes.mjs` et donc par le
job requis « Campagnes de mutation » :

- **`magasin`** (`tools/muter-gardes-magasin.mjs`) : le cache. **32 gardes, 32 tuées** — rien servi
  avant vérification, la racine du descripteur, le budget, la rétention, l'échéance de 20 s, les
  restes de la revue de #292 (jeton de `retenir`, jeton avant chaque tranche, après la dernière et
  avant `renommer`, `.partiel` retiré à l'abandon) et, depuis la revue de #298, le jeton testé APRÈS
  CHAQUE ATTENTE : `tests/unit/vm-magasin-annulation-a-chaque-attente.test.mjs` suspend la k-ième
  attente de chaque opération, annule le jeton pendant qu'elle est suspendue, et exige qu'aucun
  geste modificateur ne parte ensuite, À UNE EXCEPTION autorisée explicitement : la suppression du
  partiel de l'opération abandonnée (nom partagé, risque de disponibilité, ADR 0046 § 8) — un mutant
  par contrôle ;
- **`hors-ligne`** (`tools/muter-gardes-hors-ligne.mjs`) : la DÉCISION de démarrer sans l'origine.
  **70 gardes, 70 tuées** (depuis D1h-b, #299 : les deux mutants de `lireDuCacheHttp` sont retirés
  avec elle) — « injoignable » = un `TypeError` (ni `Error`, ni 5xx, ni portail captif), le sceau et
  tout ce qu'il couvre (magie, date, longueur, charge), la forme du contenu sous un sceau juste, la
  clé (non extractible, domaine, identifiant, version dans l'info HKDF) effacée après usage, l'ordre
  des refus avant tout boot, le rangement après acquisition complète seulement, la réserve «
  complète » (`reserveTientTout`), les épingles des cinq petits artefacts, le refus de télécharger
  hors connexion, les redirections classées « réponse de l'origine », les empreintes du boot
  obligatoires, le remplacement du fichier rangé sans reste, et les bornes dans le temps ;
- **`reserve`** (`tools/muter-gardes-reserve.mjs`, #299, ADR 0048 annexe A) : la RÉSERVE du Service
  Worker de la coquille. Les 34 gardes de l'annexe, et trois mutants de texte (T1 à T3, #347 : un
  état venu du Worker en attente n'invite pas à l'adopter), retirées **sur le source du produit** —
  le script `tools/reserve/sw-coquille.js` exécuté dans un `vm`, le portail
  `src/coquille/reserve-*.mjs` avec un `navigator.serviceWorker` factice, le générateur
  `tools/publier-reserve.mjs` —, chacune tuée par une épreuve NOMMÉE ; **zéro survivant, aucun
  mutant déclaré équivalent**. La garde « client `window` » est inatteignable depuis un Worker dédié
  sous Chromium : son épreuve navigateur (`tests/browser/reserve-messages.spec.mjs`) est ignorée
  sous ce moteur par `test.skip` déclaré PAR PROJET, et son mutant est tué par l'épreuve unitaire.

**Les niveaux de preuve du lot.** Unitaire (Node, magasin en mémoire) pour le format, le sceau, la
classification « injoignable », l'anti-retour par la vraie décision de déphasage et le rangement ;
**intégration navigateur sur les trois moteurs** (`npm run test:browser`, projets
`frontiere-descripteur-*`) pour WebCrypto et l'OPFS réels ; **bout en bout**
(`tests/e2e/hors-ligne.spec.mjs`, lot 5 de `reprise.yml`) sur l'**ARBRE PUBLIÉ**, servi sous les
en-têtes de production par `tools/publier-servir.mjs`, **sans harnais** (#299, ADR 0048) : première
visite, installation du Service Worker, boot Rails, puis origine ARRÊTÉE (jamais `setOffline`),
nouvelle navigation, déverrouillage et boot depuis la réserve ; contre-épreuves — descripteur
altéré, HTTP 500, portail captif — et refus du portail (entrée altérée, supprimée, SW absent, API
absente, SW muet, version périmée, retrait), chacun avec son code typé et **zéro requête de boot**.
Les contre-épreuves « fabriqué » et « d'un autre coffre » sont prouvées en unitaire et en
intégration navigateur, pas en bout en bout ; le retour arrière, en unitaire.

La campagne `coquille` gagne **cinquante-neuf mutants** avec #231 (18/11/2026, après la revue
complète de la PR #305), tous tués, **526/526** pour la campagne entière (elle porte aussi la table
de la révocation, #310). Huit portent sur la SONDE du stockage (`src/vm/sonde-du-stockage.mjs` : la
borne et le réessai, le délai, le classement `indetermine` jamais `absente`, le code précis d'une
panne), deux sur la traduction en `VAULT_STORAGE_INDETERMINE` (`opfs-sync-access.mjs`), dix-neuf sur
la MACHINE de capacité (`src/coquille/capacite-du-stockage.mjs` : chaque ligne de la table des
transitions, l'état publié, les refus par état — `UNSUPPORTED` seulement pour une absence établie —,
`peutOuvrir`, `reessayable`) et sur le BRANCHEMENT de `public/runtime-worker.mjs`, que
`tests/unit/coquille-worker-sonde-opfs.test.mjs` charge TEL QUEL — un résolveur de modules ramène
les importations `/src/…` à `src/`, `navigator.storage` est un double dont `getDirectory()` suit un
script et dont la racine compte ses accès : l'attente de la sonde par le canal et par la poignée
d'état, l'ordre « attendre puis lire », la relance par un geste ET par une demande d'inventaire,
l'inventaire INCONNU, le refus typé, le retour à `verrouille` avec un geste qui ATTEINT l'OPFS —,
quatre sur la racine des témoins du spike et la fouille du banc
(`public/spike/origin/racine-opfs.mjs`), sept sur la comparaison des témoins
(`tests/support/temoins-opfs.mjs`), deux sur le parcours (`coffreObserve` et `ecranCourant`
reconnaissent l'inventaire inconnu), deux sur l'interface de déverrouillage (un inventaire refusé ou
inconnu ne juge aucune phrase ; un inventaire inconnu n'est pas un coffre à créer, donc aucune
politique de création, `coquille-interface-inventaire-refuse.test.mjs` monte la vraie
`monterLInterface`). **Non muté, et dit :** le branchement DOM du spike (`app-inter.mjs`), du banc
et le reste de l'interface de déverrouillage (« Réessayer », les gardes de `ouvrirPar` et de la
passkey), éprouvable par le seul navigateur — `apps-frontiere.spec.mjs`,
`deverrouillage-frontiere.spec.mjs` et `coquille-stockage-indetermine.spec.mjs` (Chromium et Firefox
: coffre existant, rejet posé dans le Worker, au démarrage ou après une sonde réussie, reprise sans
rechargement ; WebKit éphémère : la seule conduite de l'écran, la reprise d'un coffre n'y étant pas
mesurée).

Les deux campagnes qui tenaient déjà `conduiteApresLaMort` et `conduiteApresLeVerrouillage`
(`cycle-de-vie`, `verrouillage`) suivent l'état `indetermine` : leur mutant « un moteur INDISPONIBLE
reste indisponible » vise la nouvelle expression, et un mutant par campagne retire la préservation
de `indetermine`. **434/434 mutants tués sur les quatorze campagnes** (`npm run check:mutations`,
18/11/2026) — une première version de ce lot n'avait rejoué que `coquille` en local, et la CI a
trouvé le survivant de `cycle-de-vie` : le texte muté avait changé.

Les outils `tools/muter-gardes-*.mjs` portent chacun leur TABLE de gardes et partagent le même
moteur (`tools/moteur-de-mutation.mjs`) : recopie du dépôt dans un atelier temporaire, épreuve
rejouée avant ET après le retrait d'une garde, restauration. Avant #196, rien ne les jouait TOUTES
ENSEMBLE : six d'entre elles sont rejouées à chaque `npm run test:unit` par une épreuve compagnon
(`tests/unit/*-mutation.test.mjs` — archive-récupération, enveloppe v2, hiérarchie de clés,
instantané, récupération, révocation d'urgence), mais les cinq autres (coquille, cycle de vie, fins
d'onglet, la borne de persistance, verrouillage) n'avaient AUCUN pipeline qui les rejoue. C'est
précisément cette absence qui a laissé `muter-gardes-cycle-de-vie.mjs` et
`muter-gardes-verrouillage.mjs` dériver en rouge (code de sortie 1) sans que rien ne le signale — la
revue de sécurité de la PR #188 (HIGH-3) les a trouvées par relecture, pas par un gate.

`node tools/rejouer-les-campagnes.mjs` (→ `npm run check:mutations`) rejoue les ONZE en SÉQUENCE —
jamais en parallèle : chaque atelier temporaire recopie `src`, `tests`, `tools`, `public` et
`package.json`, et onze copies simultanées multiplieraient un coût disque/mémoire non mesuré pour un
gain non mesuré. Le premier code de sortie non nul ARRÊTE la séquence ; les campagnes suivantes ne
sont pas jouées. La table publiée (campagne, mutants, tués, survivants, durée) va sur la sortie
standard, dans le résumé du job GitHub (`$GITHUB_STEP_SUMMARY`) quand il existe, et dans
`reports/mutations.json` (non versionné, comme `reports/compat/`).

**Où c'est branché, et pourquoi pas dans `npm run check`.** Mesuré le 12 septembre 2026 sur un poste
de développement : la séquence complète tient entre **5 min 24 s et 8 min 17 s** selon la charge du
poste — la variance vient presque entièrement de `muter-gardes-persistance.mjs` et
`muter-gardes-recuperation.mjs`, dont les épreuves couvrent des délais réels. C'est au-dessus du
seuil de cinq minutes posé pour brancher directement dans `check` : le job **« Campagnes de mutation
»** est donc un job SÉPARÉ dans `ci.yml`, sur les mêmes déclencheurs que « Qualité et tests »
(`pull_request`, `push` sur `main`), sans image de référence ni VM — chaque campagne ne joue que
`node --test` sur des fonctions pures de `src/`. Quinze minutes de plafond, mesuré contre les 8 min
17 s les plus lentes observées. **Ce check doit être ajouté aux « required status checks » de la
protection de branche.**

### La scission des campagnes de mutation et du job de produit (#328)

Le 26 novembre 2026, après la fusion de #323, deux jobs du contrôle requis ont été annulés à leur
plafond sur `main` (run 45778067983, `5948086`) : « Campagnes de mutation » à 15 min (deux fois),
puis « Vérifications du produit » à 36 min, vert à la relance en 35 min. La réponse est de
**scinder**, pas de relever un plafond : aucun `timeout-minutes` n'a bougé, aucune épreuve n'est
retirée.

**Mutations.** Mesure de départ (PR #323, run 45771991219, 859 s) : `coquille` 492 s (526 mutants),
`reserve` 105 s, `magasin` 83 s, `hors-ligne` 49 s, `recuperation` 23 s, `cycle-de-vie` 20 s,
`archive-recuperation` 19 s, `hierarchie-de-cles` 13 s, `dephasage` 10 s, `enveloppe-v2` 9 s,
`verrouillage` 9 s, `paquet-applicatif` 8 s, `fins-d-onglet` 7 s, `revocation-urgence` 5 s,
`instantane` 3 s, `persistance` 1 s. `coquille` seule dépasse la moitié du plafond (450 s) : la
scission par campagne entière ne suffit pas, la table de `coquille` est donc coupée en quatre
**tranches** (`VAULT_MUTATION_TRANCHE=i/n` lue par `tools/moteur-de-mutation.mjs` : les mutants
d'indice ≡ i−1 modulo n). `LOTS` (`tools/rejouer-les-campagnes.mjs`) répartit en quatre lots ≈ 190 à
235 s ; `npm run check:mutations -- --lot=N` joue un lot, `-- --campagnes=a,b@1/4` une liste, et
`npm run check:mutations` sans argument joue TOUT.
`tests/unit/campagnes-de-mutation-repartition.test.mjs` garde que chaque campagne et chaque tranche
figure exactement une fois, qu'aucun script `muter-gardes-*.mjs` n'est oublié, et que les tranches
partitionnent la table.

**Répartition actuelle (#656).** La CI de #658 a mesuré 346 s au lot 3 et 449 s au lot 6, pour une
cible de 450 s par lot. Avec les cinq mutants supplémentaires de #656, la campagne d’hébergement
répartit ses 52 mutants en cinq tranches. Le lot 3 reçoit 1/5 et 2/5, soit 22 mutants. Le lot 6
reçoit 3/5, 4/5 et 5/5, soit 30 mutants. Chaque lot joue trois mutants qui font appel aux épreuves
Rails. Ruby, les gemmes et `VAULT_EXIGER_RAILS` restent requis aux lots 3 et 6. Les durées de cette
nouvelle répartition restent à mesurer en CI.

**Un seul statut requis.** La matrice `mutations-lot` (« Mutations (lot N) », `fail-fast: false`)
est suivie du job « Campagnes de mutation » (`needs: [mutations-lot]`, `if: always()`), qui n'est
vert que si le résultat agrégé de la matrice est `success` : un lot en échec, annulé, sauté ou
absent le fait échouer, comme « Qualité et tests ». Les tables des lots sont fusionnées en un seul
artefact `campagnes-de-mutation` (`reports/mutations-lot-N.json`).
`tests/unit/workflows-scission-des-jobs.test.mjs` garde la matrice égale à `LOTS`, l'exigence du job
final et les plafonds.

**Produit.** Mesure du run 45778067983 : installation des moteurs de navigateur **12 min 13 s** (3
min 36 s sur la PR #323), vérifications **22 min 24 s** dans les deux cas : la variance est dans
l'installation. Le job est scindé en `check-navigateur` (`npm run check:navigateur` : lint, format,
unitaires, suite navigateur) et `check-parcours` (`npm run check:parcours` : apparence, compat, fins
d'onglet, `publier:check`). `npm run check` reste la suite complète (les deux, en séquence) ; le
cliquet vérifie que l'union des deux moitiés est exactement l'ancienne liste de commandes. « Qualité
et tests » exige chacun des deux jobs. Le premier essai (un seul job navigateur) a mesuré **22 min
45 s** (installation 4 min 47 s, suite 17 min 49 s), au-dessus de la moitié du plafond : la suite
navigateur est donc coupée en deux tranches Playwright (`npm run test:browser -- --shard=i/2`, et
non derrière l'alias `check:navigateur`, où npm absorbe `--shard` : le run 45802424036 a rejoué 541
épreuves dans chaque tranche avant que ce défaut soit vu), et lint, format et unitaires rejoignent
le job des parcours.

**Durées mesurées (run CI 45805649681, PR #328, tous verts) :**

| Job                                       | Durée                             | Plafond | Moitié du plafond |
| ----------------------------------------- | --------------------------------- | ------- | ----------------- |
| Mutations (lot 1)                         | 3 min 50 s                        | 15 min  | 7 min 30 s        |
| Mutations (lot 2)                         | 4 min 05 s                        | 15 min  | 7 min 30 s        |
| Mutations (lot 3)                         | 4 min 54 s                        | 15 min  | 7 min 30 s        |
| Mutations (lot 4)                         | 4 min 03 s                        | 15 min  | 7 min 30 s        |
| Campagnes de mutation (agrégat)           | 6 s                               | 15 min  | —                 |
| Vérifications du produit (navigateur 1/2) | 9 min 58 s                        | 25 min  | 12 min 30 s       |
| Vérifications du produit (navigateur 2/2) | 11 min 07 s                       | 25 min  | 12 min 30 s       |
| Vérifications du produit (parcours)       | 7 min 52 s                        | 20 min  | 10 min            |
| Qualité et tests (agrégat)                | 6 s ; 11 min 10 s de bout en bout | 2 min   | —                 |

Les plafonds du produit BAISSENT (36 → 25 et 20). **Écart dit en chiffres :** ces durées ont
l'installation des moteurs à 30–40 s ; le jour de l'annulation elle a pris 12 min 13 s. Dans ce cas
un job navigateur approcherait 22 min, sous son plafond de 25 min mais PAS sous la moitié. La
scission enlève la somme des deux moitiés d'un seul job ; elle ne supprime pas la variance de
l'installation (non traitée ici).

**Attestations (relecture 2 de #329).** Le résultat agrégé d'une matrice ne prouve pas que chaque
entrée a été jouée. Chaque lot de mutation dépose donc une attestation
(`tools/attestations-ci.mjs attester mutations` : son numéro, les entrées jouées, ses comptes ;
envoi en `if-no-files-found: error`), et chaque tranche navigateur la sienne (`attester navigateur`,
tirée des `stats` du rapport Playwright). Les jobs agrégés (« Campagnes de mutation », « Qualité et
tests ») téléchargent tout et lancent `verifier` : il EXIGE exactement les lots de `LOTS` et les
tranches 1 à 2, chacun UNE fois, non vide (au moins un mutant, une épreuve réussie), sans survivant
ni épreuve en échec, sinon code 1. `tests/unit/attestations-ci.test.mjs` fait échouer l'agrégation
pour un lot manquant, en double, inattendu, vide, avec un survivant ou des entrées différentes. Une
sélection vide (`--campagnes=,,`), une tranche valide mais vide et une table vide sont refusées
(code non nul), au lieu de rendre 0/0.

**Campagne `outillage-ci` (relecture 3 de #329).** Dix-septième campagne, dans le lot 4
(`tools/muter-gardes-outillage-ci.mjs`) : **27/27 mutants tués**, un par garde du vérificateur
d'attestations (lot et tranche absents, en double, hors bornes, vides, survivants, `ok` global ET de
chaque campagne, comptes de chaque campagne et leur somme, CLI), du refus des tranches et tables
vides (`moteur-de-mutation.mjs`) et du refus des sélections et campagnes vides
(`rejouer-les-campagnes.mjs`). Neuf mutants ont d'abord survécu : les épreuves ont été resserrées ou
ajoutées, jamais les mutants retirés.

**Limites.** Les durées par lot dépendent de l'exécutant (#243). Une attestation prouve le comptage
déposé par le lot, pas son exactitude : un lot qui écrirait une attestation fausse la passerait ;
les artefacts d'un run ne se mélangent pas à ceux d'un autre.

**Réarmer une campagne qui a dérivé.** Un mutant SURVIVANT (« le texte muté ne fait plus rougir
l'épreuve ») reçoit l'épreuve qui le tue — jamais un retrait pour faire passer le score. Un mutant
STALE (le texte à retirer ne décrit plus le code : occurrences ≠ 1) est réécrit pour décrire le code
ACTUEL ; le moteur le compte « NON APPLICABLE », jamais « tué », précisément pour qu'il ne se cache
pas derrière un score vert. Les deux ADR 0030 et 0031 portent chacune, depuis la PR #188, une
révision datée qui nomme ce qui a dérivé plutôt que de corriger en silence — le modèle à suivre.

**Ajouter une douzième campagne.** Écrire `tools/muter-gardes-<nom>.mjs` sur le modèle des onze
(table `MUTATIONS`, `campagneDeMutation` du moteur partagé, sortie `--json`, code de sortie 0/1),
ajouter une ligne à `CAMPAGNES` dans `tools/rejouer-les-campagnes.mjs`, et documenter le compte ici
et dans l'ADR de la tranche.

### Le modèle d'état de la révocation (#310, ADR 0049)

Sept modules purs de `src/coquille/` (`*-de-la-revocation.mjs`), éprouvés sous Node, sans navigateur
:

| Épreuve                                              | Ce qu'elle prouve                                                                                                                                                                                                                                       |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `tests/unit/coquille-revocation-table.test.mjs`      | la table de l'ADR 0049, LUE mot à mot (24 lignes × 16 colonnes = 384 cellules, 26 « — »), puis chaque cellule rejouée sur `transiter` ; chaque message nomme sa cellule (`[P × oui]`)                                                                   |
| `tests/unit/coquille-revocation-invariants.test.mjs` | les invariants, sur le graphe quotienté, avec des prédicats écrits dans l'épreuve — jamais déduits de l'ADR (D6) : fermetures, provenance, T9 (18 arêtes), occurrence, empreinte (bijection sur le produit des entrées), les 32 cellules phase × indice |
| `tests/unit/coquille-revocation-magasin.test.mjs`    | l'ordre état → effets, le pré-vol fermé (8 sources × 4 façons d'échouer), les échecs par classe d'effet, les lectures abandonnées dans les deux ordres, `noter` et la remise à zéro                                                                     |
| `tests/unit/coquille-revocation-fermeture.test.mjs`  | la fermeture et la réentrance : zéro envoi et zéro lancement quand un exécuteur appelle `terminer`, `appliquer`, `modifier`… (propagé ou avalé), huit sources                                                                                           |
| `tests/unit/coquille-revocation-executeurs.test.mjs` | les exécuteurs copiés à la création : accesseur, propriété héritée, valeur non fonction refusés ; propriété remplacée ou ajoutée après coup ignorée ; `Proxy` jamais lu par `get` ; aucun récepteur (`this`) pour aucun exécuteur                       |
| `tests/unit/coquille-revocation-reponse.test.mjs`    | le contrat du succès de la révocation et la normalisation de l'inventaire (N1′-N12), toutes deux totales                                                                                                                                                |
| `tests/unit/coquille-revocation-purete.test.mjs`     | aucun DOM, aucune horloge, aucun état de module, aucun import de `public/`                                                                                                                                                                              |

Leurs mutants sont dans `tools/mutants-de-la-revocation.mjs`, table SÉPARÉE concaténée à la campagne
`coquille` (`tools/muter-gardes-coquille.mjs` fait déjà plus de 1 300 lignes) : aucune nouvelle
campagne, aucun nouveau seuil. Le moteur recopie désormais aussi `docs/decisions/` dans l'atelier,
parce que l'épreuve de la table lit l'ADR. Un mutant **équivalent** au comportement actuel n'est pas
compté ; la liste en est écrite dans l'en-tête de la table et dans l'ADR. Ce que C1 ne mesure PAS
(DOM, CSS, focus, lecteurs d'écran, trois moteurs, ordre des écritures de `parcours.json` entre deux
documents) est un critère bloquant de C2.

### L'interface de la révocation (#265, ADR 0049, C2)

C2 branche la page sur le modèle de C1 sans le modifier. Les modules de décision et de câblage
vivent dans `src/coquille/` pour la raison de ce répertoire : la campagne de mutation ne rejoue que
Node. Un DOM factice (`tests/unit/support-dom-factice.mjs`) fait tourner les VRAIS modules ; chaque
comportement dont une épreuve dépend est rejoué sur le DOM réel des trois moteurs.

| Épreuve                                                                                             | Ce qu'elle prouve                                                                                                                                                                                                                           |
| --------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `tests/unit/coquille-rendeur-de-la-vue.test.mjs`                                                    | le rendeur unique : X-a à X-g, R-a à R-h, X-g′ ; promesses et horloge contrôlées ; l'énumération des entrelacements (jamais deux autorisations, une tentative par occurrence)                                                               |
| `tests/unit/coquille-affichage-de-la-revocation.test.mjs`                                           | le masquage VÉRIFIÉ (cinq défaillances combinées, repli, dernier recours), la publication d'un seul geste, l'estampille en dernier, le focus (même nœud, confirmation, geste ouvrant, repère)                                               |
| `tests/unit/coquille-construction-de-la-vue.test.mjs`                                               | la vue faite de la seule projection : l'ordre du DOM, `aria-disabled` dérivé de `projeter().gestes`, les textes à leur étiquette, la région, la fin, l'indice                                                                               |
| `tests/unit/coquille-cablage-de-la-revocation.test.mjs`                                             | le câblage : miroirs écrits par `publier` seulement, conteneur masqué quand « Oui » part, masquage impossible = zéro message, double clic, doute, abonnés hors transition, les constats 9 à 14 de #308                                      |
| `tests/unit/coquille-ecran-de-la-revocation.test.mjs`                                               | le coffre, les moyens, le compte des codes et le constat lus par les deux portes ; les 13 écrans imposés ; la fin                                                                                                                           |
| `tests/unit/coquille-textes-de-la-revocation.test.mjs`                                              | un texte par clé du catalogue, chacun à son étiquette ; aucune phrase interdite hors des clés `revoque`, balayée sur tout `src/coquille/`                                                                                                   |
| `tests/unit/coquille-interface-et-revocation.test.mjs`                                              | l'interface lit les portes (« ancienne source présente »), dit l'ouverture au magasin, écrit l'enveloppe par `modifier`                                                                                                                     |
| `tests/unit/coquille-balayage-de-la-revocation.test.mjs`                                            | les balayages statiques de C2-1′, C2-3, C2-4, C2-7, C2-11 : un seul écrivain des miroirs, aucun lecteur de miroir, aucune écriture d'enveloppe hors `modifier`                                                                              |
| `tests/unit/coquille-cycle-sur-la-revocation.test.mjs`, `coquille-acquit-de-la-revocation.test.mjs` | la liaison du verrouillage sur la table (décision obligatoire, `true` franc, table réelle en V et en SM) ; l'acquit (relevé, lien d'archive fermé, publication avant la ligne) ; la sauvegarde refusée quand la récupérabilité est inconnue |
| `tests/unit/coquille-progression-deux-documents.test.mjs`                                           | C2-17 : `parcours.json` n'est jamais une preuve — 2 880 combinaisons de champs, aucune n'ouvre un écran de travail sans le constat                                                                                                          |
| `tests/browser/coquille-affichage-dom.spec.mjs`                                                     | la règle CSS « masqué sans estampille », le masquage vérifié sur le DOM réel, l'atomicité (un lot de mutations), le rendeur face à des suspensions contrôlées, le calibrage du délai ; trois moteurs                                        |
| `tests/browser/coquille-revocation-page.spec.mjs`                                                   | la coquille réelle : ordre DOM = visuel = tabulation, deux temps, conteneur masqué au départ du message, un seul message, doute, oubli par ajout de code, indice après rechargement, deux documents ; trois moteurs                         |

Leurs mutants sont dans `tools/mutants-du-cablage-de-la-revocation.mjs`, concaténés à la campagne
`coquille` (115 mutants ; la campagne `coquille` entière : 581/581 tués). Les mutants équivalents au
comportement actuel ne sont pas comptés ; ils sont listés, avec leur raison, dans l'en-tête de la
table et dans l'ADR 0049 (note de C2).

WebKit n'offre pas l'OPFS synchrone dans un Worker : `coquille-revocation-page.spec.mjs` l'exige par
`test.skip(condition, raison)` après avoir mesuré `indisponible`, au lieu de contourner la limite.

### La frontière de la coquille de PRODUIT (#161)

Depuis #161, la frontière d'origine est éprouvée **deux fois**, et les deux épreuves ne portent pas
sur la même coquille — c'est pourquoi `SECURITY.md` distingue deux statuts pour `SEC-ORIGIN-001`.

| Fichier                                     | Coquille éprouvée  | Ce qu'il établit                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| ------------------------------------------- | ------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `tests/browser/origin-topology.spec.mjs`    | celle du SPIKE #35 | les QUATRE topologies de l'ADR 0002, avec le témoin positif en T1a. Elle reste vivante et inchangée                                                                                                                                                                                                                                                                                                                                                                    |
| `tests/browser/coquille-frontiere.spec.mjs` | celle du PRODUIT   | dix gestes interdits refusés par un code typé, neuf tentatives contre l'encodage et le canal privilégié, quatre autour du JETON DU HARNAIS — public, lu par la fixture, inutilisable de nulle part depuis #162 —, quatre requêtes concurrentes appariées, mille messages hostiles sans enflure du relevé, fouille du trafic du port, second port et iframe usurpatrice refusés, dix tentatives de topologie, aucun cookie, CSP et durcissement sur les documents neufs |

`tests/browser/coquille-deverrouillage.spec.mjs` (`npm run test:coquille:deverrouillage`, trois
moteurs, ~1 min 15 les trois ensemble) mesure le CHEMIN DE PRODUIT du déverrouillage (#162,
[ADR 0029](decisions/0029-deverrouillage-dans-la-coquille.md)) : les trois moyens depuis la
coquille, l'attente annoncée avant d'être subie, le code rendu une fois avec la version d'enveloppe
et refusé au second geste, la saisie de l'ancre avec son aveu, le code mal recopié refusé AVANT tout
envoi, le jeton de harnais devenu inerte, et la sonde de non-persistance de #22 ÉTENDUE — six
stockages, OPFS en texte et en hexadécimal, les deux sens du port privilégié et du port restreint.
Elle diffère de `deverrouillage-frontiere.spec.mjs` sur un point qui décide de tout : celle-là
mesure les BANCS, et un banc n'est pas un chemin qu'un utilisateur emprunte.

**Aucun `test.skip` sur un moteur qui ne peut pas atteindre un volume.** La convention est celle de
la suite de #22, tenue ici aussi : un scénario qui touche un volume EXIGE alors l'état
`indisponible` ET le refus typé (`VAULT_STORAGE_UNSUPPORTED`) du geste qui suit — jamais un succès,
jamais un plantage, jamais un silence. La limite est écrite, pas maquillée. Le délai de l'épreuve de
passkey DÉRIVE de la borne que la coquille nomme (`DELAI_PASSKEY_MS`) plutôt que de la deviner :
c'est ce qui avait rendu cette épreuve « flaky » en intégration continue — elle attendait exactement
aussi longtemps que ce qu'elle mesurait.

**La sonde y est instrumentée par l'ÉPREUVE, pas par le produit.** Le banc de #22 tient lui-même un
journal de ce qui franchit son port ; la coquille de produit ne le peut pas — ce serait un endroit
de plus où le code de récupération survit, et il aurait fallu l'exclure de la sonde pour que la
sonde passe. L'enregistreur est posé par `page.addInitScript` sur `MessagePort.prototype`, avant
tout script de la page : il voit strictement plus que le journal du banc.

La fixture `public/coquille-epreuve/hostile.html` est servie par les DEUX origines, et c'est ce qui
rend le témoin comparable : encadrée par la coquille depuis l'origine applicative, elle échoue
partout ; servie par l'origine de confiance, elle obtient le volume, son enveloppe, le DOM, la
fenêtre auxiliaire, la portée d'un Service Worker et l'interception de la ressource témoin. Deux
sondes n'ont PAS de témoin positif contre la coquille de produit — le verrou nommé et la diffusion
inter-onglets, que la coquille n'emploie pas encore —, et leur témoin reste celui du spike en T1a.

La campagne de mutation (`node tools/muter-gardes-coquille.mjs`, **64/64 tués, code 0** le 13
septembre 2026 — la rédaction précédente écrivait « 46/47, un mutant non applicable » quand le 47e
était un SURVIVANT et le code de sortie 1, revue d'intégration de la PR #203, constat 4) porte sur
`src/coquille/`, c'est-à-dire sur des fonctions PURES, et sur trois modules de `public/` et
`src/vm/` que leur épreuve charge tels quels sous Node (le relais du Worker, le courtier, le
versement). C'est délibéré : une garde écrite dans `public/main.mjs` ne serait éprouvable que par un
navigateur, donc jamais par un enfant borné — et une garde qu'aucune mutation ne peut atteindre est
une garde qu'on croit sur parole.

### Le CHEMIN SERVI, et ses deux moitiés (#192)

**Cette suite passe par la fixture de récupération Firefox**, comme les autres familles du gate :
elle importe `test` de `tests/support/test.mjs`, et non de `@playwright/test`. Le motif est celui de
#178, écrit plus bas dans ce document — la frontière fautive est le suivi de navigation de
Playwright, pas la page —, et une suite qui l'oublierait paierait les cent vingt secondes du délai
d'épreuve sur une navigation qui ne rend jamais la main.

**Ce que #192 ajoute à la charge du gate**, et il faut le dire : un projet de plus sur les TROIS
moteurs, soit environ quatre-vingts secondes. Mesuré le 12 septembre 2026 sur la machine de
développement, avant que la fixture de récupération ne soit disponible : cinq épreuves Firefox
expirées sur `page.goto` dans le check entier, et **quarante-six sur quarante-six vertes** quand les
mêmes projets Firefox s'exécutent SEULS (2 min 30 s) — la signature exacte de la frontière que #178
attribue.

Servir une page Rails dans le cadre se prouve en plusieurs endroits, et chacun est nécessaire :

| Suite                                                                                                                                                     | Moteurs                            | Ce qu'elle mesure                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| --------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `tests/browser/coquille-service-applicatif.spec.mjs`                                                                                                      | Chromium, Firefox, WebKit          | la FRONTIÈRE : l'épreuve rouge, les six façons d'écrire mal une requête relayée, le canal de relais refusé depuis le port restreint, les dix refus de #24 inchangés dans le même relevé, le relevé borné, le cadre retiré au verrouillage                                                                                                                                                                                                               |
| `tests/e2e/parcours-page-rails.spec.mjs`                                                                                                                  | Chromium                           | le SERVICE : une page Rails réelle rendue, son script exécuté, sa feuille appliquée, son image décodée ; un clic, un formulaire, une 303 suivie ; aucun cookie visible nulle part ; la mutation relue après un boot à froid                                                                                                                                                                                                                             |
| `tests/unit/coquille-relais-http.test.mjs`                                                                                                                | Node                               | les DÉCISIONS : méthodes, chemins, en-têtes des deux côtés, bocal à cookies, réécriture de `Location`, plafonds                                                                                                                                                                                                                                                                                                                                         |
| `tests/vm/mesure-pont-serie-http.spec.mjs`                                                                                                                | Chromium (Firefox déclaré)         | le COÛT : le pont série sur une page réelle, publié sans seuil dans `docs/quality-attributes.md`. **Jouée en local seulement** : `vm.yml` ne construit pas l'image de référence, et la recette l'ignore (revue #203, constat 11) ; le relevé brut est versionné dans `docs/mesures/`                                                                                                                                                                    |
| `tests/browser/coquille-deux-coffres.spec.mjs`                                                                                                            | Chromium, Firefox (WebKit déclaré) | le ROUTAGE : deux coffres ouverts, le relais de A ne porte jamais une requête de B ; un onglet hors coffre et un leurre sur le chemin du courtier ne captent rien                                                                                                                                                                                                                                                                                       |
| `tests/unit/coquille-routage-du-cadre.test.mjs`, `coquille-courtier-du-cadre.test.mjs`, `coquille-relais-du-worker.test.mjs`, `vm-ceder-la-main.test.mjs` | Node                               | le routage pur, l'attente du courtier (aucune requête pendant un boot), le relais du Worker chargé tel quel (corps forgés, plafond, rafale), et les boucles d'installation qui cèdent la main                                                                                                                                                                                                                                                           |
| `tests/browser/coquille-sorties-du-cadre.spec.mjs` (#341, ADR 0052)                                                                                       | Chromium, Firefox, WebKit          | les SORTIES : une application hostile, rendue par le relais avec une CSP permissive, tente chaque voie vers une origine tierce instrumentée ; l'origine tierce ne reçoit RIEN. Le témoin positif (même page, même sandbox, sans politique) reçoit chaque voie ; le contre-témoin vérifie que `fetch`, image et formulaire vers l'origine applicative sont relayés. Le VRAI courtier et le VRAI Service Worker, une coquille simulée à la place de la VM |
| `tests/unit/coquille-politique-du-cadre.test.mjs` (#341)                                                                                                  | Node                               | le SENS des deux politiques (cadre et courtier) : chaque voie, replis de CSP niveau 3 compris, ne vise que l'origine ; la CSP du guest n'est ni rendue ni conservée ; le `<meta>` du courtier égal à sa constante. Épreuve nommée des dix mutants de la campagne `coquille`                                                                                                                                                                             |

**Pourquoi trois moteurs sans machine virtuelle, et un seul avec.** Le refus du relais est calculé
sur le TYPE reçu, avant que le moindre état soit consulté (ADR 0028) : un moteur sans OPFS rend
exactement les mêmes codes qu'un moteur qui en a, et mesurer cette frontière-là sur Chromium seul
publierait une garantie de frontière sur un tiers du terrain qu'elle couvre. Le SERVICE, lui, exige
un guest qui boote — et **Rails n'a jamais répondu dans le guest sous Firefox**, deux fois, sous
deux budgets (300 s puis 900 s). Firefox paie six fois le prix de Chromium sur v86 (#74, reconfirmé
le 12 septembre 2026 : invite du guest à 3 852 ms sous Chromium, 22 982 ms sous Firefox, soit 5,97×)
; un boot Rails qui répond à `/vault/health` en 106 s sous Chromium en demande donc environ 633 s —
dix minutes — sous Firefox, et le premier budget essayé, cinq minutes, était structurellement trop
court. Ce qui reste INEXPLIQUÉ est le silence du pont observé au second essai, à quinze minutes («
aucune réponse à GET /vault/health en 5000 ms »). L'épreuve de mesure s'ignore en NOMMANT ce fait
plutôt que de passer au vert par vacuité, et `compatibility.md` porte la même phrase. WebKit n'ouvre
aucun volume sous Playwright, et la question ne s'y pose pas.

**L'épreuve rouge de la tranche se relit à l'envers des autres** : ce qu'elle exige n'est pas un
refus quelconque, c'est le refus JUSTE. Avant #192, une requête relayée bien formée recevait
`VAULT_COQUILLE_TYPE_INCONNU` — « je ne sais pas de quoi tu parles » ; après, elle reçoit
`VAULT_COQUILLE_APPLICATION_NON_DEMARREE`. La différence entre ces deux codes EST la tranche.

Le premier scénario de niveau **résilience** existe depuis #15 : il vit dans `test:vm`
(`tests/vm/resilience-arrets.spec.mjs`), parce qu'il exige exactement le même harnais — la coquille
servie, le Worker runtime, un volume OPFS réel sous Chromium. Aucune commande `test:resilience`
séparée n'est créée pour l'instant : elle démarrerait le même serveur pour exécuter un fichier de
plus, et un script qui n'ajoute pas de preuve n'ajoute que du temps.

### Sauvegarder, restaurer, révoquer depuis la coquille (#207, ADR 0039)

Trois gestes du canal privilégié, et l'identité unique du coffre qui les rend possibles. Chacun se
prouve à un niveau, et aucun niveau ne remplace l'autre :

| Suite                                                | Moteurs                                   | Ce qu'elle mesure                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| ---------------------------------------------------- | ----------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `tests/unit/coquille-identite-du-coffre.test.mjs`    | Node                                      | l'ÉPREUVE ROUGE de la tranche (commit 541d6ba) : le disque de Rails, installé par `installerSiNecessaire`, s'archive avec la page de récupération du coffre, se restaure dans un autre magasin et s'ouvre par le code. Rouge sur le code d'avant (`VAULT_ARCHIVE_RECUPERATION_REFUSEE`), vert après                                                                                                                                                                                                                                                                                                                           |
| `tests/unit/coquille-portabilite.test.mjs`           | Node                                      | les DÉCISIONS pures : états de l'emplacement (vide, coffre, antérieur, disque d'un autre coffre, restauration coupée, coffre servi sans manifeste — et une installation coupée qui n'en est pas une), relevé publié avant l'état dit, refus pendant un geste long, en-tête d'archive, cible du coffre, bilan de révocation, dérogation d'archive du contrat                                                                                                                                                                                                                                                                   |
| `tests/unit/coquille-portabilite-du-worker.test.mjs` | Node                                      | le module du Worker TEL QU'IL EST SERVI, sur un magasin en mémoire : sauvegarde au point de contrôle, restauration relue par le code, archive altérée et tronquée refusées sans rien écrire, emplacement occupé, restauration coupée réparée, révocation qui garde l'emplacement ouvrant ; après la revue de la PR #208 : réparation coupée à chacun de ses douze rangs puis reprise, aucune copie de sauvegarde survivante (succès, échec, résidu retiré par la révocation), archive d'un autre coffre refusée avant tout octet, coffre restauré servi puis privé de manifeste jamais réparé, objet déguisé en `File` refusé |
| `tests/unit/coquille-types-documentes.test.mjs`      | Node                                      | le CLIQUET des types : chaque type de la coquille est nommé au § 10.5                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `tests/browser/coquille-portabilite.spec.mjs`        | Chromium, Firefox, WebKit (limite exigée) | la coquille RÉELLE sans VM : sauvegarder → télécharger → restaurer sur une AUTRE origine (`127.0.0.1` → `localhost`) → ouvrir par le code ; archive altérée et tronquée refusées ; après révocation la phrase est refusée et le code ouvre ; un coffre produit par la coquille d'AVANT (`tests/fixtures/coffre-anterieur/`, `tools/produire-coffre-anterieur.mjs`) refusé dès l'inventaire, sans dérivation                                                                                                                                                                                                                   |
| `tests/browser/coquille-frontiere.spec.mjs`          | Chromium, Firefox, WebKit                 | les trois gestes posés sur le port restreint par la fixture hostile (49 sondes) et refusés sous `VAULT_COQUILLE_PORT_PRIVILEGIE_REFUSE`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `tests/e2e/portabilite-coquille.spec.mjs`            | Chromium                                  | le SERVICE : coquille A ouvre, Rails écrit une note, A sauvegarde ; coquille B (autre origine, autre Service Worker de cadre) restaure, s'ouvre par le code, redémarre Rails sans réinstaller et RELIT la note. Lot 1 de `reprise.yml`                                                                                                                                                                                                                                                                                                                                                                                        |
| `tests/e2e/durabilite-du-commit.spec.mjs`            | Chromium                                  | la DURABILITÉ DU COMMIT (#209) : une note et sa pièce acquittées, « Verrouiller » à 0, 5 et 30 s (trois fois chacun), instantané retiré, boot à froid — la note et l'empreinte de la pièce sont RELUES, et le disque rouvert accepte l'écriture suivante, relue au boot suivant ; à chaque boot, l'état du disque relevé par l'init (`errors=remount-ro`, 0 erreur au superbloc, 0 alerte `EXT4-fs`) est exigé. Lot 3 de `reprise.yml`                                                                                                                                                                                        |
| `tools/muter-gardes-coquille.mjs`                    | Node                                      | vingt-quatre mutants neufs sur les gardes de la tranche — onze à l'ouverture, treize après la revue de la PR #208 (ordre de la réparation, copies de sauvegarde, identité de l'archive et du disque, traces de service, nature de l'archive) —, tous tués : 88/88 pour la campagne                                                                                                                                                                                                                                                                                                                                            |

**Sans machine virtuelle, le disque est installé mais Rails ne boote pas.** L'épreuve navigateur
sert un descripteur et un disque de huit mébioctets par une route : la coquille les INSTALLE —
volume, datation, manifeste —, puis le boot échoue faute de noyau. C'est exactement un coffre avec
une application installée, et c'est ce que la sauvegarde exige. Que Rails relise une mutation est
l'objet du scénario de bout en bout, et de lui seul.

**Persistance d'une écriture acquittée (#209)** : une écriture que Rails a acquittée — ligne SQLite
et pièce jointe ActiveStorage de l'application de référence — est durable dès l'acquittement : le
commit (`synchronous = extra`) et le téléversement (`DurableDisk`) ne rendent la main qu'après des
barrières validées dans l'OPFS, sur un disque applicatif ext4 journalisé, cohérent à chaque barrière
(ADR 0004, note du 13/09/2026). Mesuré le 13/09/2026 (coquille réelle, Chromium, local) : une note
et sa pièce, « Verrouiller » après _d_ secondes, puis un boot à froid — relues 9 fois sur 9 à _d_ =
0, 5 et 30 s, et le disque rouvert accepte chaque fois l'écriture suivante ; la sauvegarde part dès
l'acquittement, sans attente. Non couverts : les écritures d'une application tierce hors de SQLite
et d'ActiveStorage (#210), une coupure entre le commit et le téléversement (une ligne sans fichier,
le 303 n'étant pas parti), Firefox et WebKit, non mesurés.

**La fixture du coffre antérieur n'est pas fabriquée** : `tools/produire-coffre-anterieur.mjs`
extrait le commit `bb59de7`, sert SA coquille, y crée un coffre par une phrase dans Chromium, le
verrouille, et relève les fichiers OPFS qu'elle a laissés. La provenance est écrite dans le JSON.

### Le parcours guidé, joué par les libellés (#193, ADR 0040)

Le parcours ordonne les gestes existants en neuf étapes, un écran à la fois. Il se prouve à quatre
niveaux, et la revue d'intégration de la PR #213 (quinze constats) a ajouté le deuxième et le
cinquième :

| Suite                                                | Moteurs                                                                     | Ce qu'elle mesure                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| ---------------------------------------------------- | --------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `tests/unit/coquille-parcours.test.mjs`              | Node                                                                        | les ÉCRANS et la PROGRESSION : quel écran pour quel état publié, quelle progression et quel moteur ; `etapeAdmise` qui ramène une étape demandée au-delà de l'étape atteinte, jamais en arrière ; aucun écran de 4 à 9 sans `feuilleEprouvee`, le constat du Worker (#239) — un `parcours.json` falsifié ne choisit que le premier formulaire ; une ouverture de ROUTINE mène à l'étape 4, l'exercice de l'étape 5 à 6, celui de l'étape 8 à 9 ; « Continuer » mène à la prochaine étape non jouée ; « Revenir à mon application » depuis les étapes 5 à 9 et « Parcours terminé » ; l'accueil d'après la visite ; le format 1 de `parcours.json` relu sans preuve ; un code rendu et non éprouvé mène à « Vérifier votre code », et « je n'ai plus cette feuille » ramène à l'annonce, où un SECOND code se crée (#214) ; le COMPTE des feuilles ; la progression écrite ne porte que ses champs ; le masquage de tout code en clair ; les gestes en cours ; les refus du relais annoncés seulement après un démarrage abouti ; Firefox |
| `tests/unit/coquille-ouverture-par-le-code.test.mjs` | Node                                                                        | OUVRIR PAR UN CODE quand le coffre en porte PLUSIEURS (#214), sur les modules réels et le magasin en mémoire : deux codes ouvrent **dans les deux ordres** ; sept codes, le septième ouvre, et la place sur huit est prise ; un code étranger bien formé est refusé après avoir essayé CHAQUE emplacement ; le coût d'une ouverture ne dépend pas du RANG de la feuille (appels à `SubtleCrypto.decrypt` comptés) ; une ancre trop haute refuse par `VAULT_ENVELOPPE_REJEU`, non par clé refusée ; revue de la PR #219 : le coût d'un `REJEU` ne dépend pas du rang (sept codes, rangs 1 et 7), un type 4 aux paramètres illisibles ne masque pas le code valable posé après lui, un code mal recopié coûte une lecture et zéro déchiffrement. Ce qu'elle ne mesure pas : l'OPFS, le port privilégié, le temps d'HORLOGE d'un refus. Les ouvreurs génériques et leur refus des emplacements ambigus ont été retirés (#313)                                                                                                               |
| `tests/unit/coquille-parcours-conduites.test.mjs`    | Node                                                                        | le CLIQUET DES CONDUITES, PAR CONSTRUCTION : chaque code des sept familles exportées (coquille, stockage, enveloppe, dérivation, archive, import, et la politique de phrase depuis #240) est sur le chemin avec sa conduite et son classement, ou écarté par un motif « inatteignable depuis le parcours parce que … » ; les refus sans code traduits ; tout texte montré (écrans, messages, conduites) sans vocabulaire interne, et le filtre mord sur « secteur » et « génération »                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `tests/unit/coquille-parcours-relecture.test.mjs`    | Node                                                                        | la PAGE DE RELECTURE est à jour (`node tools/relecture-parcours.mjs` ne change rien) et reproduit chaque texte servi, y compris ceux écrits sous le champ de la phrase (règle des 12 caractères, #242) ; la limite de Firefox est écrite de la même phrase dans l'ADR 0040, le README, `docs/compatibility.md` et ce document                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `tests/unit/coquille-preuve-de-la-feuille.test.mjs`  | Node                                                                        | la PREUVE DE LA FEUILLE (#239) : l'enregistrement du secteur 1 (marque, format 1, huit identifiants au plus) ; un secteur vierge, une marque étrangère, un format à venir, un compte hors borne se lisent « aucune feuille » ; sur un VRAI volume `coquille` scellé, un secteur jamais écrit rend 512 zéros authentifiés, et l'inscription survit à la fermeture ; sur une vraie enveloppe, le neuvième emplacement est refusé par `VAULT_ENVELOPPE_PLEINE` sans rien écrire ; dans la source du Worker, la preuve est constatée APRÈS l'ouverture du volume et AVANT sa barrière, et seul un code l'inscrit                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `tests/browser/coquille-parcours.spec.mjs`           | Chromium, Firefox (WebKit : `test.skip`, écran inaccessible vérifié à part) | l'ORDRE ATTAQUÉ sur la coquille réelle, sans machine virtuelle : un rechargement après l'affichage du code ne produit aucun second `creer-recuperation` (compte = 1) et le code rendu rouvre le coffre ; `?etape=4`, `6`, `9` ramènent à l'étape 3 ; aucun lien vers la vue complète ; la feuille s'éprouve en verrouillant puis en rouvrant par le code, sans code en clair dans `document.body.innerHTML` ni dans `parcours.json` ; ensuite la phrase rouvre, l'étape 5 se joue par la phrase, « Revenir à mon application » et une ouverture de routine mènent à l'étape 4 ; un coffre d'avant #239 demande son code une fois, puis plus ; un `parcours.json` falsifié n'ouvre aucun écran de travail ; une enveloppe pleine dit sa sortie et la révocation fait de la place ; une phrase trop courte reçoit sa conduite (#240) ; « J'ai oublié ma phrase » ramène à l'étape 4 sans rien marquer de la visite ; Firefox dit sa limite à l'étape 4. 27 épreuves, 1,5 min en local sur les trois moteurs (19/09/2026)                   |
| `tests/e2e/parcours-utilisateur.spec.mjs`            | Chromium                                                                    | le PARCOURS UTILISATEUR : les neuf étapes sur la coquille réelle et Rails réel (A crée, éprouve sa feuille en verrouillant puis en rouvrant par le code, travaille, verrouille, rouvre par la PHRASE, sauvegarde, revient à l'application qui redémarre et relit la note ; B restaure, récupère par le code, révoque, revient à l'application qui démarre à froid et relit la même note), en ne touchant la page QUE par ce qu'une personne voit ; les trois échecs les plus probables ; aucune alerte et le bouton « Démarrer » fermé pendant le boot ; Entrée qui valide ; aucun code en clair. Délai du scénario : 15 min. Lot 3 de `reprise.yml`                                                                                                                                                                                                                                                                                                                                                                                     |
| `tools/muter-gardes-coquille.mjs`                    | Node                                                                        | vingt-trois mutants sur les gardes du parcours — les quatre de la première livraison, quatorze de la revue (progression, étape admise, confirmation exigée, vérification du code, masquage, gestes en cours, relais, Firefox, cliquet par construction, refus sans code), trois de #214 (le `find` qui CHOISISSAIT un emplacement de type 4, le court-circuit après un succès, le compte des feuilles replié sur un booléen), et deux de la revue de la PR #219 (un refus levé dans la boucle d'ouverture par code, la dérivation sortie du `try`) —, tous tués : 111/111 pour la campagne, 302/302 pour les onze (16/09/2026)                                                                                                                                                                                                                                                                                                                                                                                                           |

**Par les libellés, jamais par un identifiant — et jamais par un sélecteur CSS.** L'E2E utilisateur
n'emploie que `getByRole('heading' | 'button' | 'alert' | 'listitem')`, `getByLabel`, `getByText`
et, pour les deux cadres de l'application, `getByTitle(…).contentFrame()` : le titre d'un cadre est
son nom accessible (revue #213, constat 13 ; le `frameLocator('iframe[title=…]')` de la première
livraison est retiré). Un bouton qui perd son nom, un champ qui perd son libellé, un écran qui perd
son titre le font rougir — c'est l'accessibilité de base mesurée par exécution. Le seul
`page.evaluate` lit `document.body.innerHTML` pour y chercher un code en clair : c'est une mesure,
pas un geste.

Sous Firefox, l'étape 4 du parcours guidé n'aboutit pas dans cette version : la machine virtuelle y
tourne environ six fois plus lentement que sous Chromium, et Rails n'y a jamais répondu (ADR 0038) ;
le parcours le dit avant toute attente et propose Chrome ou Edge.

**Firefox, joué une fois en local (14/09/2026), et ce qu'il a coûté.** Le même scénario, sur un
contexte Firefox non persistant (le harnais E2E est Chromium nommément, ADR 0012) : étapes 1 à 3
vertes, échec « code mal recopié » compris ; à l'étape 4, le démarrage de Rails est refusé sous
`VAULT_COQUILLE_GESTE_ROMPU` après 600 s, et l'écran affiche la conduite écrite pour une personne.
630 s au total, un rouge. C'est la limite déjà écrite par l'ADR 0038 (« Rails n'a jamais répondu à
`/vault/health` dans le guest sous ce moteur ») : le parcours n'y est pas en cause, et il n'est pas
prouvé sous Firefox au-delà de l'étape 3.

**La vue complète est un paramètre de HARNAIS, pas un chemin du produit.** Les épreuves de frontière
existantes jouent les gestes dans des ordres que le parcours n'offre pas ; elles chargent la
coquille avec `?vue=complete`, qui montre tous les blocs. Aucun lien de la page n'y mène (revue
#213, constat 2), le parcours n'y ferme aucun bouton et n'y écrit pas sa progression. C'est la seule
modification de ces épreuves : quinze adresses dans onze fichiers (la revue en comptait quatorze ;
`coquille-cycle-de-vie.spec.mjs` en porte cinq), aucune assertion, aucun sélecteur.

### La mise en forme du parcours, mesurée par exécution (#194)

P3 ne change aucun geste ni aucun texte : une feuille locale (`public/coquille/parcours.css`,
`public/cadre/document-applicatif.css`, harmonisation de `apps/reference/public/vault.css` dans
l'image de référence) et un repli des conseils de l'étape 4 quand Rails est prêt. La direction
retenue et les mesures sont dans `docs/direction-visuelle.md`. Elle se prouve à deux niveaux, en
plus des suites du parcours guidé ci-dessus, qui restent vertes sans modification :

| Suite                                      | Moteurs                   | Ce qu'elle mesure                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| ------------------------------------------ | ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `tests/apparence/parcours.spec.mjs`        | Chromium, Firefox, WebKit | l'ACCESSIBILITÉ et le RENDU des premiers écrans, par exécution : axe (règles A et AA jusqu'à WCAG 2.2), en clair et en sombre, sur Créer, Choisir et Restaurer une sauvegarde aux largeurs 320, 768, 1024 et 1440, sur la feuille aux quatre largeurs, sur l'annonce du code, la confirmation, le refus de recopie et l'étape 4 avant démarrage à une largeur ; un écran de plus par moteur à 320 (Firefox : l'étape 4 et sa limite ; WebKit : le refus du moteur) ; aucun groupe sans nom dans la région de l'étape ; les contrastes recalculés depuis les styles calculés (texte ≥ 4,5:1, bordure de champ ≥ 3:1) ; aucun débordement horizontal ; la feuille de récupération à l'impression, puis son absence après confirmation ; le focus clavier visible (contour ≥ 3 px) ; WebKit qui refuse le stockage le dit                                                                                                                                       |
| `tests/apparence/parcours-etapes.spec.mjs` | Chromium                  | les ÉTAPES 4 PRÊTE À 9 : l'étape 4 prête en **état simulé** (la ligne d'état du cycle posée par l'épreuve, sans machine virtuelle) aux quatre largeurs, puis Verrouiller, Rouvrir, Sauvegarder et son refus (un coffre jamais démarré n'a rien à sauvegarder), Restaurer sur un autre appareil, Récupérer, Révoquer, Parcours terminé JOUÉS sur la coquille réelle, à 320 et 1024, en clair et en sombre ; « Vérifier votre code » après un rechargement ; `forced-colors: active` (bordures et contour de focus, création, choix, étape 4 prête simulée) ; mouvement non réduit (barre indéterminée du démarrage, état simulé) ; messages de conduite à 16 px, contour de « J'ai oublié ma phrase » ≥ 3:1. Les deux fichiers : 38 scénarios, `npm run test:apparence` (dans `npm run check`), 100 s en local (15/09/2026 ; 77 s avant la revue) ; captures et rapports axe dans `reports/apparence/`, versés par la CI dans l'artefact `apparence-parcours` |
| `tests/e2e/parcours-clavier.spec.mjs`      | Chromium                  | les NEUF ÉTAPES AU CLAVIER sur la coquille réelle et Rails réel : Tabulation, Entrée et saisie seulement (le fichier de sauvegarde est remis au champ par Playwright, le dialogue du système n'étant pas dans le DOM), y compris une note écrite dans Rails, le verrouillage, la restauration sur l'autre origine, la récupération par le code et la révocation ; l'aide de l'étape 4 repliée quand Rails est prêt et rouvrable au clavier sans perdre la session ; le cadre à moins de 380 px du haut ; le focus rendu au titre. Délai : 15 min. 3,5 min en local (15/09/2026 ; 5,0 min le 14/09). Lot 3 de `reprise.yml`                                                                                                                                                                                                                                                                                                                                   |

Chaque contexte que ces deux fichiers créent — la page du scénario, l'appareil vierge de la
restauration — est surveillé du premier au dernier geste : aucune requête hors des deux origines
servies (écouteur `request` du contexte), et aucune violation de CSP dans aucun de ses documents,
cadres compris (écouteur `securitypolicyviolation` posé par `addInitScript`, remonté par une liaison
qui survit aux rechargements). Une requête refusée par la CSP n'arrive pas au réseau : c'est le
second écouteur qui la voit. Seule exception, nommée : la feuille `<style>` que WebKit insère pour
prendre une capture, comptée à part pendant la capture et seulement elle. Témoins négatifs joués en
local le 15/09/2026 : une feuille injectée et une requête vers une troisième origine font échouer le
scénario.

Ce que ces suites ne prouvent pas : la lecture par un lecteur d'écran réel (NVDA, VoiceOver) — les
résultats `incomplete` d'axe sont conservés dans les rapports pour un examen humain, et l'absence de
violation automatique n'est pas une certification ; l'étape 4 prête autrement que par simulation
(c'est l'E2E clavier qui la prouve, sans capture) ; « Sauvegarde prête », la restauration réelle
d'une archive et l'écran qui la suit, qui exigent un premier démarrage ; les étapes 5 à 9 sous
Firefox et WebKit ; les écrans de refus d'inventaire. Le témoin de fond clair de
`tests/e2e/parcours-page-rails.spec.mjs` ne vaut qu'en thème clair : sous
`prefers-color-scheme: dark`, `vault.css` remplace le fond de la page Rails.

### Backend de blocs OPFS

Le backend de production de `VAULT-PERSIST-001` est prouvé sur **trois** niveaux, et chacun affirme
ce que les autres ne peuvent pas.

| Niveau         | Fichier                                     | Support                     | Rattachement      |
| -------------- | ------------------------------------------- | --------------------------- | ----------------- |
| unitaire       | `tests/unit/vm-opfs-backend.test.mjs`       | double déterministe         | `npm run check`   |
| unitaire       | `tests/unit/vm-sync-access-double.test.mjs` | le double lui-même          | `npm run check`   |
| unitaire       | `tests/unit/vm-opfs-scenarios.test.mjs`     | double déterministe         | `npm run check`   |
| unitaire       | `tests/unit/vm-block-fixture.test.mjs`      | aucun (règle de la fixture) | `npm run check`   |
| unitaire       | `tests/unit/vm-durability-barrier.test.mjs` | chaîne complète + double    | `npm run check`   |
| navigateur     | `tests/browser/opfs-block-backend.spec.mjs` | **vrai OPFS**, Worker dédié | `npm run check`   |
| intégration VM | `tests/vm/opfs-persistence.spec.mjs`        | vrai OPFS + guest Linux     | `npm run test:vm` |
| intégration VM | `tests/vm/opfs-barrier.spec.mjs`            | vrai OPFS + guest Linux     | `npm run test:vm` |
| intégration VM | `tests/vm/boot-trois-moteurs.spec.mjs`      | guest Linux, trois moteurs  | `npm run test:vm` |

**Le niveau unitaire mesure ce que le vrai support refuse de produire.** Aucun navigateur ne rend un
quota, un handle perdu ou une écriture partielle sur demande. Le double
`src/vm/sync-access-double.mjs` le fait, de façon déterministe. Il est lui-même testé, parce qu'un
instrument non calibré invaliderait tout ce qu'il mesure.

**Le niveau navigateur mesure le vrai OPFS.** Il exécute la MÊME sonde de persistance que le niveau
unitaire — `src/vm/opfs-scenarios.mjs` — dans un Worker Chromium : écrire quatre régions dont une
non alignée sur le secteur et une jusqu'au dernier octet du volume, franchir la barrière, **fermer
le handle**, rouvrir sans redéclarer de géométrie, tout relire. Les deux niveaux doivent produire la
même empreinte SHA-256 de volume, `PROBE_VOLUME_DIGEST`. Un écart entre eux serait un résultat.

Cette empreinte n'est pas un binaire versionné : l'image attendue est **reconstruite depuis sa
règle** par `buildProbeImage()`, et `tests/unit/vm-opfs-scenarios.test.mjs` vérifie que la constante
publiée en est bien l'empreinte. La fixture principale suit la convention de la pièce jointe
d'invariant d'`apps/reference/` : bloc `i` de 32 octets valant `SHA-256(label + i)`.

La suite navigateur est rattachée à `npm run check` : **3,4 s mesurées** sous Chromium, aucun
artefact tiers, aucun réseau. Une régression du backend de persistance doit bloquer une PR.

Elle n'accorde aucune indulgence à un moteur sans OPFS synchrone, et elle ne l'ignore pas non plus.
Chaque épreuve commence par mesurer la capacité du Worker — en **ouvrant réellement** un handle, car
une API présente peut refuser à l'exécution — puis :

- **sous Chromium**, la capacité est EXIGÉE. C'est le moteur du contrôle obligatoire : l'y voir
  disparaître doit bloquer une PR, pas faire basculer la suite en mesure négative ;
- **sur un moteur qui la porte**, toutes les assertions s'appliquent. Mesuré le 2026-08-23 :
  Chromium 151 et Firefox 153 exécutent la sonde complète et rendent la même empreinte de volume ;
- **sur un moteur qui ne la porte pas**, la suite exige un refus **typé**
  `VAULT_STORAGE_UNSUPPORTED`. Un plantage non typé, ou pire un succès, la fait échouer. Mesuré :
  WebKit 26.5 de Playwright n'expose `navigator.storage` ni en page ni en Worker, ce que
  [`docs/compatibility.md`](compatibility.md) classe déjà « refusé (OPFS absent) ».

```sh
npm run test:browser:moteurs -- chromium,firefox,webkit   # 15 épreuves, les trois moteurs verts
```

### Budget de stockage : quota, persistance, espace insuffisant

La couche budget de `VAULT-PERSIST-001` (#9) — `src/vm/storage-budget.mjs` et son rendu accessible
`src/vm/storage-budget-messages.mjs` — est prouvée sur **deux** niveaux. Elle ne touche ni OPFS ni
le handle exclusif : elle estime, demande la persistance quand elle existe, et transforme refus,
espace faible, quota dépassé et estimation indisponible en **diagnostics stables**.

| Niveau     | Fichier                                 | Support                            | Rattachement    |
| ---------- | --------------------------------------- | ---------------------------------- | --------------- |
| unitaire   | `tests/unit/vm-storage-budget.test.mjs` | doubles déterministes              | `npm run check` |
| navigateur | `tests/browser/storage-budget.spec.mjs` | **vrai** `navigator.storage`, page | `npm run check` |

**Le niveau unitaire couvre tous les scénarios d'acceptation** avec des doubles déterministes
d'`estimate`/`persist`/`persisted` et des `StorageError` typées de #6 : estimation connue et
inconnue (état `unknown`, jamais zéro capacité), refus de persistance (jamais durable),
avertissement d'espace faible **avant** mutation, quota dépassé pendant write/flush (volume
préservé, ancienne donnée lisible) et absence de fuite de contenu dans le message. Un test de
contrat exige qu'aucune action de récupération publiée ne propose d'effacer, de purger ou de
réinitialiser des données.

**Le niveau navigateur mesure les branches réellement atteignables** sur le vrai
`navigator.storage`, dans la page : estimation réelle, demande de persistance réelle (l'invariant «
un refus n'est jamais durable » tient quel que soit le verdict du moteur sans geste utilisateur),
réservation réelle, et le rendu d'un diagnostic dans un vrai DOM — une erreur en `role="alert"`, un
avertissement en `role="status"`. Les branches d'absence d'API et la vraie saturation du disque
restent prouvées par les doubles : les provoquer réellement dégraderait le moteur ou remplirait le
disque sans rien prouver de plus.

**Depuis #168, ce niveau est joué sur les TROIS moteurs et sur les TROIS verdicts** (famille de
projets `persistance-*` de `playwright.config.mjs`), et non plus sur Chromium seul. Le motif est
qu'il n'existe pas de capacité dont le verdict diffère davantage d'un moteur à l'autre : Chromium
refuse en une milliseconde, WebKit n'expose pas l'API, et Firefox **ne répond pas** — la mesure du 9
septembre 2026 est dans [`docs/compatibility.md`](compatibility.md). Cinq projets, aucun `skip` :

| Projet                                | Verdict attendu       | Ce qu'il mesure                                       |
| ------------------------------------- | --------------------- | ----------------------------------------------------- |
| `persistance-chromium`                | `denied`              | un refus tranché                                      |
| `persistance-firefox`                 | `pending`             | l'invite non tranchée, **bornée** — jamais un blocage |
| `persistance-webkit`                  | `unsupported`         | l'absence d'API, jamais requalifiée en refus          |
| `persistance-firefox-invite-accordee` | `granted` / `already` | l'octroi réel, sous préférence d'essai de l'invite    |
| `persistance-firefox-invite-refusee`  | `denied`              | le refus réel, sous la même préférence                |

Les trois projets NUS jouent les huit épreuves des deux fichiers ; les deux projets d'INVITE ne
jouent que les **deux** dont le résultat dépend de la réponse à l'invite, marquées
`@verdict-de-persistance`. Le motif est double : c'est le même moteur que le projet nu, donc
l'estimation, la réservation, la classification de quota et les verdicts synthétiques du rendu n'y
mesureraient rien de neuf ; et chaque épreuve de plus est une navigation Firefox de plus dans une
suite dont les navigations Firefox flottent (§ suivant). Vingt-huit épreuves, donc, et non quarante.

Le verdict attendu est INSCRIT par projet dans `tests/browser/persistance-attendue.mjs`, et un
projet absent de la table lève : sans oracle, « le verdict est l'un des cinq » resterait vrai le
jour où un moteur changerait d'avis — un vert par vacuité. Mesuré le 9 septembre 2026 : **28
épreuves vertes en 13,3 s**, sans réseau ni artefact, et **dix passages consécutifs sans une seule
perte** ; Firefox y passe quatre secondes dans sa borne, et pas deux minutes dans un blocage comme
avant #168.

**La campagne de mutation de la borne** (`node tools/muter-gardes-persistance.mjs`, **4/4**) retire
les quatre gardes une à une du texte réel et rejoue l'épreuve qui devrait les couvrir : la borne
elle-même (`persist()` attendu nu — l'épreuve n'a alors plus d'issue et le mutant meurt au délai du
banc d'essai), la branche qui rend `pending` (rangée avec les refus), le délai passé à la borne
(remis à zéro, ce qui requalifierait en attente une décision rendue en cinq millisecondes), et la
branche `pending → ATTENTE_RESOLUTION` de la conduite. Une suite verte ne prouve pas qu'une garde
tient : elle prouve qu'on ne l'a pas encore retirée.

**Une seule valeur, et une épreuve qui l'exige.** `PERSIST_DECISION_TIMEOUT_MS` se définit dans
`src/vm/storage-budget.mjs`, où la demande est faite, et nulle part ailleurs. La couche de conduite
la réexporte — un lecteur doit pouvoir répondre à « au bout de combien de temps une invite
devient-elle indéterminée ? » sans changer de fichier — et `src/compat/page-probe.mjs`, qui portait
sa PROPRE constante de quatre secondes pour la même invite, l'emprunte désormais. Trois épreuves
unitaires le tiennent : aucune autre définition dans les quatre modules concernés, la conduite nomme
bien la borne de son verdict, et la sonde l'importe au lieu de la recopier. Deux réponses à une même
question finissent toujours par différer.

**Pourquoi quatre secondes.** Quand un moteur décide, il décide en millisecondes : Chromium refuse
en 0–1 ms, Firefox sous préférence d'essai accorde en 6–8 ms ou refuse en 0–2 ms. Quand Firefox n'a
pas de réponse à donner, il n'est pas lent — il ne répond **jamais** : la promesse était encore
pendante au-delà de quinze secondes d'observation, sur dix essais, avec ou sans geste utilisateur
préalable. Quatre secondes sont donc mille fois la décision la plus lente jamais mesurée, et une
fraction de l'attente sans fin qu'elles remplacent. Elles ne coupent aucune décision réelle ; elles
nomment l'absence de décision.

Cette conduite suit celle des épreuves COOP/COEP de la frontière d'origine : mesurer partout,
asserter là où la capacité existe, et ne jamais rendre vert un relevé qui n'a rien mesuré.

**Le niveau intégration VM mesure ce que le guest en obtient.** `tests/vm/opfs-persistence.spec.mjs`
démarre un vrai guest Linux i386 sur un disque IDE adossé au backend OPFS et vérifie les **deux**
directions du support :

- l'hôte dépose une marque dans le fichier OPFS **avant** le boot, et le guest la relit sur
  `/dev/sda` par un `dd bs=1` — donc à l'octet, sur un offset non aligné du point de vue du guest ;
- le guest écrit sa propre marque avec `conv=fsync`, l'hôte ferme le handle exclusif, rouvre le
  volume et la retrouve.

Une seule direction ne prouverait qu'une moitié : qu'un guest voie le support n'implique pas que ses
écritures y atterrissent. La barrière est comptée **sur l'étape du guest** et non sur le total du
journal, qui inclurait le flush émis par l'hôte avant le boot.

Ce que la barrière du guest garantisse la durabilité **avant** son acquittement — qu'aucune écriture
ne soit annoncée durable avant que le flush OPFS ait rendu la main — est prouvé par #14 :
`tests/unit/vm-durability-barrier.test.mjs` (chaîne complète moins l'émulateur, ordre/latence/fautes
déterministes) et `tests/vm/opfs-barrier.spec.mjs` (guest réel, vrai OPFS). Ce que ces niveaux
n'affirment pas : la reprise d'une application Rails après fermeture complète (#7) ni la politique
de quota côté produit (#9). L'accès concurrent multi-onglets (#8) est désormais couvert (voir « Bail
d'écriture » ci-dessous). Le quota n'est ici qu'un état détecté et nommé.

### Conduite sur refus de persistance

La couche de conduite de `VAULT-PERSIST-001` (#42) — `src/vm/persistence-conduct.mjs` et son rendu
accessible `src/vm/persistence-conduct-messages.mjs` — se pose au-dessus du diagnostic de budget de
#9 (qu'elle importe sans le modifier) et décide de la conduite produit : quand demander la
persistance, ce que la coquille affiche, et quelle promesse de durabilité elle fait. Elle est
prouvée sur **deux** niveaux.

| Niveau     | Fichier                                      | Support                            | Rattachement    |
| ---------- | -------------------------------------------- | ---------------------------------- | --------------- |
| unitaire   | `tests/unit/vm-persistence-conduct.test.mjs` | logique pure                       | `npm run check` |
| navigateur | `tests/browser/persistence-conduct.spec.mjs` | **vrai** DOM + `navigator.storage` | `npm run check` |

Depuis #168, le niveau navigateur est joué par la famille `persistance-*` décrite ci-dessus : trois
moteurs, trois verdicts, et l'état `ATTENTE_RESOLUTION` obtenu pour de vrai sous Firefox plutôt que
par un verdict synthétique. C'est la troisième valeur de la promesse de durabilité qui cesse d'être
une case de table sans producteur.

**Le niveau unitaire couvre chaque conduite** avec des verdicts déterministes et des verdicts réels
produits par les doubles de #9 : la règle « demander derrière un geste, jamais au chargement », les
cinq états de coquille (consentement requis, durable garanti, attente pendante, poursuite volatile
qualifiée, arrêt), la promesse de durabilité à trois valeurs, la réutilisation réelle du diagnostic
de refus de #9, le refus typé d'un verdict inconnu et l'absence de toute action de suppression.
L'**invariant central** — une durabilité `GARANTIE` n'existe que derrière une persistance réellement
accordée — est éprouvé sur **toutes** les combinaisons de verdict × geste × choix, l'attente
pendante comprise (traitée comme non accordée, donc jamais durable).

**Le niveau navigateur mesure le rendu réel** : l'état de coquille, la promesse de durabilité et le
message accessible (rôle ARIA `status`) sont posés dans un vrai DOM et relus, et l'invariant est
vérifié sur le verdict **réel** rendu par le vrai `navigator.storage` sans geste. Les branches de
logique restent prouvées par le niveau unitaire ; les rejouer dans le navigateur n'apprendrait rien
de plus que le rendu déjà vérifié. La décision complète est
l'[ADR 0006](decisions/0006-conduite-refus-persistance.md).

### Bail d'écriture (multi-onglets)

Le bail d'écriture de `VAULT-PERSIST-002` (#8) est prouvé sur **deux** niveaux : la machine à états
pure sous Node, et le transport réel sur Web Locks et OPFS dans le navigateur.

| Niveau     | Fichier                              | Support                        | Rattachement    |
| ---------- | ------------------------------------ | ------------------------------ | --------------- |
| unitaire   | `tests/unit/vm-write-lease.test.mjs` | horloge et événements injectés | `npm run check` |
| navigateur | `tests/browser/write-lease.spec.mjs` | **vrai Web Locks + vrai OPFS** | `npm run check` |

**Le niveau unitaire mesure la logique.** Il éprouve la machine à états (`src/vm/write-lease.mjs`)
et son arbitre modèle (`src/vm/write-lease-arbiter.mjs`) sur une horloge injectée : transitions
autorisées et interdites, invariant « au plus un écrivain », délai de relais mesuré au tic près,
récupération après crash sans événement de fermeture, refus à l'échéance, absence de contention
entre volumes. Le vrai Web Locks ne laisse contrôler ni le temps ni l'instant d'une mort de contexte
: l'arbitre modèle le fait, déterministiquement.

**Le niveau navigateur mesure le transport réel.** Plusieurs pages du même contexte — donc de la
même origine et de la même partition — se disputent le bail par le vrai Web Locks et le vrai handle
OPFS exclusif, chacune dans son Worker dédié. Aucune VM n'est bootée : la preuve n'exerce que le
bail. Les neuf épreuves couvrent chaque scénario d'acceptation :

- deux onglets simultanés : un seul atteint `detenu`, l'autre reste `attente` ;
- fermeture propre : le second n'atteint `detenu` qu'après avoir **ouvert** le handle exclusif, ce
  qui n'est possible qu'après la fermeture effective du premier ;
- **terminaison brutale** du Worker détenteur (`worker.terminate()`, ni release ni fermeture propre)
  : le waiter récupère le bail ;
- onglet suspendu (détenteur qui ne relâche pas) : le waiter reste `attente`, jamais un second
  écrivain, jusqu'au réveil et à la fermeture propre ;
- volume différent : les deux détiennent en même temps, sans attente ;
- l'UI affiche un état explicite — `attente`, `ecriture`, `lecture-seule`, `conflit`, `erreur` — lu
  dans le DOM, jamais un booléen.

Le délai de relais-ou-refus est **mesuré** par l'horloge monotone du Worker demandeur (injectée dans
le transport via `now`) et joint au rapport Playwright (`bail-relais-delai`, `bail-crash-delai`,
`bail-refus-delai`). Relevé du 2026-08-24 sous Chromium : relais après fermeture propre **15 ms**,
récupération après crash **9 ms**, refus à l'échéance **801 ms** (budget de 800 ms) — tous très en
deçà des 5 s. La suite est rattachée à `npm run check` : **7,1 s mesurées** sous Chromium, aucun
artefact, aucun réseau. Comme la suite OPFS, elle exige la capacité sous Chromium et, sur un moteur
sans OPFS synchrone dans le Worker, se contente d'un refus typé sans asserter le reste.

### Manifeste de volume

Le manifeste versionné de `VAULT-PORT-001`/`VAULT-COMPAT-001` (#10) — `src/vm/volume-manifest.mjs`
et sa famille d'erreurs typées `src/vm/manifest-errors.mjs` — est un **contrat de format** pur. Il
est donc prouvé à un **seul** niveau, unitaire sous Node : ni OPFS, ni navigateur, ni VM ne sont
requis pour éprouver une structure, une sérialisation et une règle de compatibilité.

| Niveau   | Fichier                                  | Support | Rattachement    |
| -------- | ---------------------------------------- | ------- | --------------- |
| unitaire | `tests/unit/vm-volume-manifest.test.mjs` | aucun   | `npm run check` |

Les vingt épreuves couvrent chaque critère d'acceptation : création et gel d'un manifeste v1, refus
des entrées invalides à la création, **sérialisation déterministe** (aller-retour stable octet à
octet et indépendance à l'ordre d'insertion des clés), **parse strict** d'entrées malformées vers
une erreur typée (jamais un objet à moitié valide), tolérance des champs futurs, compatibilité
acceptée, puis les **refus** exigés : format futur (lecture et écriture), format trop ancien,
écriture d'un format antérieur (dont #13 donne désormais la sortie), **downgrade** de runtime,
application étrangère, et **écriture refusée sans identité connue** (`assertVolumeWritable`,
`SEC-UPDATE-001`). La décision complète est l'[ADR 0007](decisions/0007-manifeste-de-volume.md), que
l'[ADR 0011](decisions/0011-migration-de-format-et-reprise.md) complète pour le format **v2** et sa
règle de downgrade déclarée (§ « Migration de format et reprise »).

Ce niveau suffit parce que le module ne dépend d'aucune capacité que seul un vrai support pourrait
produire : contrairement au backend OPFS (#6), il n'a ni quota, ni handle, ni horloge à éprouver. Le
calcul de l'empreinte du **contenu** du volume, qui exige de lire un vrai volume, arrive avec
l'export (#11), décrit ci-dessous.

### Format chiffré : le niveau « spécification testable » (#17)

Ce niveau est **nouveau avec #17**, et il mérite d'être nommé plutôt que rangé dans « unitaire ».
Une épreuve unitaire prouve qu'un module fait ce qu'il annonce. Ici, le module lui-même **est** ce
qui est annoncé : `src/vm/format-chiffre/` n'est appelé par aucun chemin du produit, et sa raison
d'être est de servir de **critère** à #18 et #19. Le rapport est celui de l'oracle de #15 au magasin
de #16 — un juge écrit avant, et séparément.

| Niveau                 | Fichier                                          | Support | Rattachement    |
| ---------------------- | ------------------------------------------------ | ------- | --------------- |
| spécification testable | `tests/unit/vm-format-chiffre-identite.test.mjs` | aucun   | `npm run check` |
| spécification testable | `tests/unit/vm-format-chiffre-modele.test.mjs`   | aucun   | `npm run check` |
| spécification testable | `tests/unit/vm-format-chiffre-vecteurs.test.mjs` | aucun   | `npm run check` |

Trente-huit épreuves, en cinq familles :

1. **Non-réutilisation de nonce, sur le CHEMIN DE REPRISE RÉEL**
   (`vm-format-chiffre-reprise.test.mjs`). C'est l'épreuve qui a réfuté la première version de l'ADR
   0015 : elle monte le vrai `GenerationStore` de l'ADR 0014 sur le double calibré, scelle au dépôt
   comme #18 le fera, et vérifie qu'aucun nonce n'est réémis à travers deux scénarios de reprise —
   une **fermeture propre** avec un dépôt non validé, et des racines vierges au-dessus d'une charge.
   Avec le nonce dérivé, les deux rendaient une collision (`010000000000020000000000`,
   `010000000000010000000000`) ; l'épreuve mesure aussi le dommage, `C1 ⊕ C2 == P1 ⊕ P2`, plutôt que
   de l'invoquer.
2. **Bornes.** Champs d'identité refusés plutôt que rebouclés en silence ; budget de **2^31**
   scellements par clé refusé **avant** de produire un nonce, du côté du bloc comme du côté de la
   racine ; racine sans compteur refusée ; séquence de racine qui ne croît pas strictement refusée,
   message et contexte assertés ; et toute attente OUBLIÉE refusée — `undefined` n'est pas `null`,
   parce qu'un oubli vaudrait « aucun contrôle », c'est-à-dire une défaillance ouverte.
3. **Cinq propriétés, cinq témoins positifs, cinq refus.** Modification (un octet retourné dans le
   chiffré, l'étiquette ou le nonce), déplacement (autre adresse, autre volume, autre format, autre
   génération), rejeu (racine ET bloc antérieurs), troncature (entrée retirée ET entrée
   surnuméraire), mélange (entrée authentique d'une autre génération ET simple réordonnancement).
   Chaque refus est doublé d'un **témoin positif** : sans lui, un modèle qui refuserait tout
   passerait pour sûr.
4. **Point de contrôle.** Un enregistrement multi-secteurs est rescellé secteur par secteur, avec un
   nonce NEUF par secteur et le rang épinglé du volume ; un enregistrement non aligné est refusé
   plutôt que complété.
5. **Vecteurs figés.** `tests/vectors/format-chiffre-v1.json` porte cinq blocs et deux racines,
   produits par `node tools/figer-vecteurs-scellement.mjs` avec une clé de TEST publique et sans
   entropie. Le modèle doit les reproduire **octet pour octet** — leurs nonces y sont des DONNÉES
   figées, puisqu'ils sont tirés — et les rouvrir depuis leurs seuls octets publiés. Le contenu de
   chaque vecteur est en outre reconstruit depuis sa **règle** publiée, pour qu'un vecteur ne puisse
   pas être « juste » par recopie de lui-même, et deux épreuves vérifient qu'aucun nonce n'apparaît
   deux fois et que les compteurs de scellements comptent bien les racines.

**Les vecteurs sont un contrat, pas une commodité.** Les régénérer après avoir modifié le modèle ne
corrige rien : c'est un changement de format persistant, qui exige une version et un ADR. Que
l'épreuve sache rougir a été vérifié par **mutation** — deux mutations du modèle, l'étiquette de
domaine du bloc puis celle de la liste d'entrées, font tomber deux épreuves sur sept, chacune sur
une moitié différente du fichier.

Aucun test VM ni Bout en bout n'est ajouté, et c'est délibéré : rien ne change dans le produit. Les
invariants `SEC-BLOCK-001` et `SEC-GEN-001` restent **non exercés** jusqu'à #18 et #19, ce que
`SECURITY.md` dit désormais explicitement.

Commandes :

```bash
npm run check                                        # les 28 épreuves y sont rattachées
node --test "tests/unit/vm-format-chiffre-*.test.mjs" # les trois fichiers seuls
node tools/figer-vecteurs-scellement.mjs             # regénère les vecteurs (= change le format)
node tools/mesurer-scellement.mjs --navigateur       # le banc de coût, Node + Worker Chromium
```

Le banc de mesure n'est **pas** rattaché à `npm run check` : c'est une mesure, pas une épreuve, et
son verdict dépend de la machine. Son relevé est publié dans
[`quality-attributes.md`](quality-attributes.md) et dans
l'[ADR 0015](decisions/0015-proprietes-cryptographiques-du-format.md).

### Format v3 : le niveau « le produit le tient » (#18)

#17 avait livré un juge sans justiciable. #18 lui en donne un : le format v3 chiffre les secteurs du
volume, les enregistrements du journal et les racines, par le chemin de production. La décision de
disposition est l'[ADR 0016](decisions/0016-format-de-volume-v3-dispositions.md).

| Niveau     | Fichier                                        | Ce qu'il éprouve                                    | Rattachement      |
| ---------- | ---------------------------------------------- | --------------------------------------------------- | ----------------- |
| unitaire   | `tests/unit/vm-volume-chiffre-format.test.mjs` | disposition, offsets, sceau de 34 o, en-tête v3     | `npm run check`   |
| unitaire   | `tests/unit/vm-volume-chiffre.test.mjs`        | **vecteurs reproduits** et **sept refus**           | `npm run check`   |
| unitaire   | `tests/unit/vm-generation-chiffre.test.mjs`    | racine v3, journal scellé, correction de l'ADR 0015 | `npm run check`   |
| unitaire   | `tests/unit/vm-manifest-v3.test.mjs`           | identifiant de volume, algorithme épinglé, refus v2 | `npm run check`   |
| résilience | `tests/vm/resilience-arrets.spec.mjs`          | matrice de #15 **rejouée sur v3**, OPFS réel        | `npm run test:vm` |
| résilience | `tests/vm/durability-barrier.spec.mjs`         | `SEC-DURABLE-001` sur des octets **chiffrés**       | `npm run test:vm` |
| résilience | `tests/vm/recuperation-generation.spec.mjs`    | durée d'une récupération **avec déchiffrement**     | `npm run test:vm` |

## L'identité d'un ENREGISTREMENT, et le format de journal 4 (#143)

Le constat HIGH [#143](https://github.com/pinfada/railsbox-vault/issues/143), venu de la pré-revue
adverse de #20, a montré qu'un enregistrement du journal et un secteur du volume à la même adresse,
même génération, rang 0 — le cas NOMINAL — portaient des données associées identiques octet pour
octet. Les décisions sont les amendements du 5 septembre 2026 à
l'[ADR 0016](decisions/0016-format-de-volume-v3-dispositions.md) et à
l'[ADR 0019](decisions/0019-fraicheur-du-volume.md).

| Niveau   | Fichier                                   | Ce qu'il éprouve                                              | Rattachement    |
| -------- | ----------------------------------------- | ------------------------------------------------------------- | --------------- |
| unitaire | `tests/unit/vm-identite-magasin.test.mjs` | l'épissage d'un enregistrement dans la région et la charge    | `npm run check` |
| unitaire | `tests/unit/vm-journal-format-4.test.mjs` | le format 4, et le rejeu transitoire d'un journal de format 3 | `npm run check` |

**L'épreuve d'épissage part des OCTETS DU PRODUIT, pas d'une maquette.** La région
d'authentification et la charge sont écrites par `VolumeChiffre`, le journal par `GenerationStore`,
et les deux partagent un scellement — exactement la topologie que l'ouvreur assemble. Ce qui est
épissé est le premier enregistrement d'une charge qui en porte deux à la même adresse : le point de
contrôle range le second, si bien que le volume et le journal détiennent, pour la même adresse et la
MÊME génération, deux clairs différents.

**Les trois états sont joués un par un**, et chacun est atteint par le chemin normal puis VÉRIFIÉ
dans le rapport d'ouverture : `non-fournie` (magasin sans source de région), `sans-racine` (journal
retiré, comme après une restauration d'archive), `migree` (racine sans empreinte). Les résumer par
un seul cas aurait laissé croire que la garde tient là où elle n'avait pas été exercée.

**Le témoin positif est dans le même fichier** : sans épissage, le secteur rangé par le point de
contrôle se relit. Sans lui, un lecteur qui refuserait tout passerait pour corrigé.

**La compatibilité est éprouvée comme une PERTE POSSIBLE, pas comme une case à cocher.** Le journal
de format 3 est fabriqué par deux gestes du produit — un magasin sans fraîcheur écrit la charge et
la racine de #18, `scellerFraicheur` y pose l'empreinte de #19 — puis rejoué : le témoin négatif
montre d'abord que le volume ne porte RIEN de cette génération, et il est pris sans ouvrir de
magasin, puisqu'en ouvrir un rejouerait justement ce qu'il doit trouver absent.

**Le champ de format est éprouvé dans les DEUX sens, et une revue a montré pourquoi il le fallait.**
L'énoncé de la spécification était symétrique — « le retourner fait ouvrir les enregistrements sous
l'autre étiquette » — et sa preuve ne l'était pas : seul 3 → 4 était joué, c'est-à-dire le sens
qu'un volume de production ne rencontre jamais. Le sens 4 → 3 est désormais joué sur un journal que
le produit vient d'écrire, et le cas de la racine VIDE l'est aussi — il montre que le retournement y
est sans effet sur la sûreté mais pas sur ce que le rapport ANNONCE, ce qui est la réserve que le §
6.8 porte maintenant sur `journalFormatAnnonce`.

**La matrice de #15 mesure de nouveau le chemin de scellement du PRODUIT.** Le couplage entre le
format du journal et la source de fraîcheur avait un effet que personne n'avait vu : la machine
jetable de `src/vm/crash-machine.mjs` déclarait n'avoir aucune fraîcheur, donc écrivait le journal
de #18, donc scellait ses enregistrements sous l'ancienne étiquette. `vm-crash-matrice.test.mjs`,
`vm-crash-mutation.test.mjs` et `vm-crash-armement.test.mjs` — vingt-trois épreuves — cessaient
ainsi de mesurer ce qu'elles prétendaient mesurer. La machine fournit désormais une source de
fraîcheur ; le taux « ancien ou nouveau » reste à 100 % et la répartition reste celle de la VM, ce
qui était la condition pour que le relevé de #15, #16 et #19 reste comparable point pour point.

**Ce qui tient la borne, et qui n'est pas une phrase.** Le format qu'une session écrit suit sa
source de fraîcheur ; une session sans source écrit le journal de #18, enregistrements compris.
`tests/unit/harnais-portes.test.mjs` › « aucun OUVREUR SANS FRAÎCHEUR n'est un module de src/ »
tient la liste des franchissements et refuse tout module du chemin de production ; les deux entrées
restantes sont des bancs de mesure, avec leur motif écrit. Le balayage est lui-même mordu dans les
deux sens, pour qu'il ne prenne pas la prose des modules de format pour un appel.

## La FRAÎCHEUR du volume, et ce qu'elle ne promet pas (#19)

#18 avait armé le format ; #19 arme les CONTRÔLES. Jusqu'à cette tranche, `sequenceMinimale` et
`generationMinimale` valaient `null` sur tout le chemin de production : les refus de rejeu
existaient et personne ne les demandait. La décision est
l'[ADR 0019](decisions/0019-fraicheur-du-volume.md).

| Niveau     | Fichier                                       | Ce qu'il éprouve                                              | Rattachement      |
| ---------- | --------------------------------------------- | ------------------------------------------------------------- | ----------------- |
| unitaire   | `tests/unit/vm-generation-sequence.test.mjs`  | planchers présentés : rejeu de racine, rejeu d'enregistrement | `npm run check`   |
| unitaire   | `tests/unit/vm-generation-fraicheur.test.mjs` | retour arrière d'un secteur, et du support **sous le témoin** | `npm run check`   |
| résilience | `tests/vm/resilience-fraicheur.spec.mjs`      | coupure pendant l'empreinte, coupure entre racine et témoin   | `npm run test:vm` |
| résilience | `tests/vm/fraicheur-region-cout.spec.mjs`     | coût de l'empreinte à 512 Mio, sur OPFS réel, avec dispersion | `npm run test:vm` |

**La matrice de #15 n'a pas bougé d'un point**, et c'est une décision : le plan de fautes des
voisins de fraîcheur — région d'authentification et témoin — est SÉPARÉ de celui qui vise les gestes
du guest. Les mêler aurait décalé chaque occurrence de `resilience-arrets.spec.mjs`, et les relevés
de #15, #16 et #19 auraient cessé d'être comparables point pour point.

**Chaque épreuve négative porte son témoin positif dans le MÊME test.** Sans lui, un refus qui
tomberait pour n'importe quelle raison — une racine illisible, un journal vide, une clé absente —
passerait pour la preuve de la garde. Et chaque garde a été neutralisée une à une pour vérifier que
son épreuve rougit ; le relevé de mutation est dans la pull request de #19.

**Ce que ces épreuves NE prouvent pas**, et que `vm-generation-fraicheur.test.mjs` va jusqu'à
montrer : le retour arrière COMPLET du support — volume, journal et témoin ensemble — n'est pas
détecté. Sa dernière assertion rouvre un volume ainsi reculé et constate que rien ne s'y oppose. Une
limite qu'aucune épreuve n'exécute finit par être oubliée ; celle-ci est renvoyée nommément à
#21/#23.

**Ce que la suite des vecteurs vaut ici, et qui n'est pas ce que valait celle de #17.**
`vm-format-chiffre-vecteurs.test.mjs` confronte le MODÈLE aux octets figés ; `vm-volume-chiffre`
confronte le **chemin de production** aux mêmes octets — le scellement du produit, son compteur de
scellements et sa traduction des refus. Les deux sont nécessaires : le premier fige la
spécification, le second interdit à la couche de production d'ajouter, de retirer ou de réordonner
quoi que ce soit. Le nonce leur est fourni par la porte d'injection que l'ADR 0015 prévoit
explicitement pour #18 ; aucun chemin du produit ne l'emprunte.

**Les sept refus sont éprouvés sur le chemin de production, pas sur le modèle** : un octet du
chiffré modifié, un secteur valide déplacé à une autre adresse, relu sous un autre volume, sous un
autre format, sous une autre génération, un secteur laissé EN CLAIR — il n'y a pas de secteur vierge
en v3 —, et une racine altérée. Un huitième refus les précède : un volume v3 sans clé
(`VAULT_STORAGE_CLE_REQUISE`). Un **témoin positif** ouvre la série, sans quoi une couche qui
refuserait tout passerait pour sûre.

**Les pannes sont injectées à chaque geste du scellement** — écrire la charge, écrire le sceau, lire
l'une, lire l'autre — et la propriété mesurée est la même à chaque fois : le secteur est REFUSÉ à la
relecture, jamais rendu à moitié.

**La clé des bancs vient du harnais, sous jeton**, comme l'injecteur d'arrêts de #15
(`public/vm/cle-du-banc.mjs`). Ce module ne vit que dans `public/vm/`, et c'est ce qui rend vraie la
phrase « aucun chemin du produit ne transmet le jeton ».

**Deux portes du format sont MESURÉES, et non affirmées** — `tests/unit/harnais-portes.test.mjs`. La
clé de TEST (`CLE_DE_TEST`) et la source de nonces (`tirerNonce`) suffisent chacune, à un seul
appelant près, à défaire ce que le chiffrement promet : la première chiffrerait le volume sous un
secret public, la seconde rendrait le clair récupérable par un ou-exclusif. Toutes deux portent une
garde à l'exécution, mais une garde dit « pas par accident », elle ne dit pas « personne » : c'est
l'épreuve d'architecture qui le dit, en relevant les fichiers hors `tests/` qui les mentionnent et
en les confrontant à deux listes motivées. La revue de #102 a trouvé ici la phrase « aucun module de
`src/` ne l'importe » alors que deux fichiers le faisaient — `src/vm/crash-machine.mjs`, qui reçoit
désormais la clé de l'épreuve qui le fait tourner, et `tools/mesurer-creation-v3.mjs`, qui passe
maintenant par `cleDeVolumeDuHarnais` sous variable d'environnement. Une affirmation que rien ne
relit finit par devenir fausse.

**Une troisième porte les rejoint depuis #181** —
`tests/unit/archive-appelants-de-l-export.test.mjs`. Une archive de volume v3 porte un ENGAGEMENT
scellé sous la clé du volume ; `writeArchive` l'exige donc, et refuse bruyamment quand la clé
manque. Ce refus est à l'exécution, et il n'a rien dit d'un appelant qui n'existe que dans un
navigateur : `verserLArchive`, dans le Worker de référence, que la suite unitaire ne charge jamais.
Il a fallu une course E2E de trois minutes, et un boot de machine virtuelle, pour apprendre ce qu'un
balayage de source apprend en une seconde. L'épreuve relève désormais, dans `src/`, `public/` et
`tools/`, tout appel à `writeArchive` ou `exportVolumeToBytes` qui ne NOMME pas `cle` — accolades
équilibrées, déclarations écartées —, et une seconde épreuve vérifie qu'elle MORD. `tests/` reste
hors périmètre : plusieurs épreuves appellent sans clé exprès, pour prouver le refus, et l'interdire
interdirait de prouver ce qu'on garde.

```bash
npm run check                                   # les quatre suites unitaires y sont rattachées
node --test tests/unit/vm-volume-chiffre.test.mjs
npm run test:vm                                 # la matrice de #15 rejouée sur v3
```

### L'instantané de reprise : le niveau « une accélération qui se prouve » (#65)

L'[ADR 0024](decisions/0024-instantane-de-reprise.md) pose un sixième voisin, `<volume>.instantane`,
qui porte l'état v86 chiffré sous la DEK et lié à une génération validée. **Ce que ces épreuves
tiennent est d'abord un ensemble de REFUS** : un instantané n'est utilisé que s'il décrit exactement
l'état présent, et il est écarté ET RETIRÉ sinon.

Neuf fichiers unitaires, et chacun a un rôle qui ne recouvre pas les autres :

| Fichier                                | Ce qu'il tient                                                           |
| -------------------------------------- | ------------------------------------------------------------------------ |
| `vm-instantane-modele.test.mjs`        | la spécification : chaque axe de la liaison fait échouer l'étiquette     |
| `vm-instantane-fichier.test.mjs`       | la disposition : la table d'offsets de l'ADR est celle du code           |
| `vm-instantane-vecteurs.test.mjs`      | le format PERSISTANT, figé octet pour octet                              |
| `vm-instantane-conduite.test.mjs`      | la conduite : écarter, retirer, publier le motif — avec témoins positifs |
| `vm-instantane-voisin.test.mjs`        | le suffixe réservé, la borne de nommage, le retrait avec le volume       |
| `vm-instantane-solde.test.mjs`         | le solde du journal d'un guest arrêté, qui décide si l'on peut capturer  |
| `vm-guest-session-instantane.test.mjs` | capturer et restaurer côté session à shell, dans l'ordre imposé          |
| `vm-adaptateur-quiescence.test.mjs`    | la quiescence, et l'amendement de l'ADR 0003 sur deux gestes             |
| `vm-instantane-mutation.test.mjs`      | la campagne de mutation : chaque garde retirée fait rougir sa preuve     |

**Chaque garde est éprouvée avec son TÉMOIN POSITIF.** Sans témoin, une garde qui refuserait TOUT
passerait pour une garde qui refuse ce qu'il faut : l'épreuve de conduite rouvre donc, à chaque
fois, le même instantané sous l'état qui l'a produit et vérifie qu'il rend l'état v86.

**Les vecteurs sont produits par un tiers.** `tools/figer-vecteurs-instantane.mjs` pose les octets
de l'en-tête ET des données associées lui-même, depuis la table de l'ADR, sans appeler
`encoderEnTete` ni `encoderLiaison`. Producteur et vérificateur ne partagent pas leur encodeur ; ils
partagent WebCrypto, et cette limite est écrite dans le fichier de vecteurs plutôt que passée sous
silence.

**La campagne de mutation ne simule rien.** `tools/muter-gardes-instantane.mjs` RETIRE réellement
chaque garde du texte source, relance l'épreuve qui devrait la couvrir, et constate. La mutation par
mandataire de #16 ne convenait pas ici : les gardes de #65 sont des conditions à l'intérieur de
fonctions pures, qu'aucun `Proxy` n'atteint. Deux points méritent d'être connus avant d'y toucher :

- **elle travaille sur une COPIE temporaire du dépôt**, jamais dans `src/`. Les fichiers d'épreuve
  de `npm run test:unit` s'exécutent en parallèle, chacun dans son processus : une garde retirée
  dans le dépôt serait vue par les épreuves voisines qui importent le même module au même instant ;
- **elle retire `NODE_TEST_CONTEXT` de l'environnement de l'enfant.** Un `node --test` qui en hérite
  se croit sous-processus d'un lanceur et sort avec le code 0 quoi qu'il arrive.

Les deux défauts ont été trouvés par exécution : la campagne rendait « 11/11 tués » lancée seule et
« 11 survivants » sous `test:unit`.

**Le contrôle de taille de `lireInstantane`.** Le premier mutant a montré que le contrôle d'égalité
de taille faisait doublon avec la lecture de la marque de complétude. Ce contrôle a été retiré.
Depuis #494, une taille observée trop petite fait retirer le fichier tronqué, tandis qu'une lecture
courte malgré une taille suffisante laisse le fichier en place. Un mutant vérifie que cette
distinction est nécessaire.

**Au-dessus de l'unitaire, deux niveaux, et ils ne mesurent pas la même chose.**

| Niveau       | Fichier                                               | Ce qu'il éprouve                                                         | Rattachement       |
| ------------ | ----------------------------------------------------- | ------------------------------------------------------------------------ | ------------------ |
| intégration  | `tests/vm/instantane-ecriture-apres-reprise.spec.mjs` | une session REPRISE écrit, et son écriture survit à un boot à froid      | `npm run test:vm`  |
| bout en bout | `tests/e2e/instantane-reprise.spec.mjs`               | Rails repris en une fraction du boot, instantané périmé écarté et retiré | `npm run test:e2e` |

La suite d'intégration existe parce que le scénario de bout en bout ne PEUT pas faire écrire une
session reprise : l'application de référence n'a que deux routes, toutes deux en lecture (ADR 0004),
et le pont série ne relaie que du HTTP. Elle emprunte donc le guest de la matrice #2, qui rend un
SHELL sur le port série, et enchaîne trois exécutions sur OPFS réel — capture après une écriture
validée, reprise qui relit puis ÉCRIT, boot à froid qui écarte l'instantané périmé et retrouve les
DEUX marques. Elle ne dit rien de Rails ni des durées de l'image applicative, et c'est écrit en tête
du fichier.

```bash
npm run check                                    # les neuf fichiers unitaires y sont rattachés
node tools/muter-gardes-instantane.mjs           # la campagne, seule, avec son tableau
node tools/figer-vecteurs-instantane.mjs         # RE-FIGE les vecteurs : un changement de format
npm run mesurer:boot -- --reprise                # le relevé Node, p95 et verdict du gate
```

**Le relevé qui compte pour le gate vient d'un exécutant GitHub**, pas de la machine de
développement : `.github/workflows/mesure-reprise.yml` (manuel, « Mesure de la reprise ») construit
l'image, puis joue un échauffement et dix essais sur `ubuntu-latest` — 4 vCPU, 16 Go, la géométrie
de l'environnement de référence de `docs/quality-attributes.md`. Il publie `mesures-reprise.json`
avec le modèle de CPU de l'exécutant ; ouvrir le gate reste un geste de documentation, pris à la
lecture de ce relevé.

**Un fichier temporaire de 250 Mio pendant la mesure.** `npm run mesurer:boot -- --reprise` écrit
son instantané dans `reports/vm/releve.instantane` — de la RAM invitée, chiffrée sous la clé du
harnais. Il est RETIRÉ dans un `finally`, y compris quand la mesure échoue, et `reports/` est ignoré
par git ; l'espace disque, lui, doit être là. Le mentionner ici évite qu'un relevé interrompu à la
main laisse un quart de gibioctet sans que personne sache d'où il vient.

### Enveloppe de clé : le niveau « la clé devient récupérable » (#21)

#18 avait mis le volume sous une clé que personne ne savait ranger. #21 la range :
l'[ADR 0020](decisions/0020-enveloppe-de-cle.md) pose un quatrième voisin `<volume>.cles` qui porte
la clé de volume ENVELOPPÉE sous une ou plusieurs clés de déverrouillage.

| Niveau       | Fichier                                               | Ce qu'il éprouve                                                | Rattachement       |
| ------------ | ----------------------------------------------------- | --------------------------------------------------------------- | ------------------ |
| unitaire     | `tests/unit/vm-enveloppe-modele.test.mjs`             | données associées injectives, ordre des vérifications           | `npm run check`    |
| unitaire     | `tests/unit/vm-enveloppe-vecteurs.test.mjs`           | **vecteurs figés reproduits** par le chemin de production       | `npm run check`    |
| unitaire     | `tests/unit/vm-enveloppe-operations.test.mjs`         | cinq opérations, onze refus, identité à l'octet du volume       | `npm run check`    |
| unitaire     | `tests/unit/vm-enveloppe-coupures.test.mjs`           | coupure à **chaque rang**, sous **quatre** sinistres            | `npm run check`    |
| unitaire     | `tests/unit/vm-enveloppe-ouverture.test.mjs`          | préparation de l'enveloppe, archive sans clé                    | `npm run check`    |
| unitaire     | `tests/unit/vm-enveloppe-revocation-urgence.test.mjs` | la sixième opération, et **zéro octet résiduel** sur les 16 384 | `npm run check`    |
| unitaire     | `tests/unit/vm-revocation-urgence-mutation.test.mjs`  | la campagne de mutation de #148 : huit gardes, huit tuées       | `npm run check`    |
| navigateur   | `tests/browser/enveloppe-frontiere.spec.mjs`          | OPFS réel, trois moteurs, aucune clé au port                    | `npm run check`    |
| bout en bout | `tests/e2e/enveloppe-rotation-boot-froid.spec.mjs`    | Rails ouvert par KEK, rotation, boot à froid                    | `npm run test:e2e` |

**Ce que les vecteurs valent ici.** L'outil qui les fige (`tools/figer-vecteurs-enveloppe.mjs`)
**pose les octets lui-même**, champ par champ, au lieu d'appeler `encoderPage`. C'est ce qui en fait
un second avis sur la DISPOSITION : sans cela, producteur et vérificateur partageraient le même
encodeur, et un offset faux le serait des deux côtés en même temps. Ils partagent en revanche le
modèle de référence pour le SCELLEMENT, et cette limite est écrite dans l'ADR plutôt que passée sous
silence.

**Chaque refus porte son témoin positif dans le même corps.** Le fichier falsifié est refusé ET le
fichier intact s'ouvre, sur les mêmes octets, à deux lignes de distance. Les octets sont manipulés à
la main là où il le faut — retirer un emplacement en rectifiant la longueur déclarée et la somme de
contrôle, mais pas le compte AUTHENTIFIÉ —, parce que passer par l'encodeur du produit ne produirait
que des fichiers cohérents, c'est-à-dire ne mesurerait rien.

**La matrice de coupures est exhaustive et elle MORD.** Pour chacune des CINQ mutations — la
révocation d'urgence de #148 comprise —, pour chaque geste porté au support, sous quatre sinistres —
avant l'effet, après l'effet, et deux points de déchirure —, l'état obtenu est CLASSÉ : ancien ou
nouveau, jamais « pas une erreur ». Deux exigences la rendent honnête : chaque coupure programmée
doit avoir LIEU, et une mutation de garde vérifie qu'écrire sur la page qui fait autorité serait vu.
Le second point de déchirure existe parce que le premier ne mordait pas : à mi-page, la liste d'une
enveloppe ordinaire est déjà écrite en entier, et la déchirure devenait un synonyme de « coupure
après ».

**Treize gardes ont été RÉELLEMENT mutées**, et le relevé est dans l'ADR 0020. Treize tuées, dont
deux qui ont d'abord survécu : l'une a corrigé le raisonnement de l'ADR sans toucher au code — la
propriété que la boucle sans court-circuit servait n'était pas celle qu'on lui prêtait —, l'autre a
révélé une mutation mal conçue plutôt qu'une garde absente. Une mutation qui survit doit d'abord
être soupçonnée elle-même.

**#148 ajoute huit gardes à muter, toutes tuées — mais pas du premier passage**
(`tools/muter-gardes-revocation-urgence.mjs`, relevé dans
l'[ADR 0026](decisions/0026-revocation-d-urgence-et-page-libre.md)). L'une d'elles a demandé une
épreuve qu'aucune assertion d'état ne pouvait porter : « la seconde barrière est franchie » ne
change pas un octet du fichier, parce que le double de support modélise la VISIBILITÉ des écritures
et non leur durabilité. Ce qui la tue est le COMPTE DES GESTES relevé par la matrice — une
révocation en porte exactement quatre.

**Une garde était comptée tuée sans être mesurée, et c'est la revue de la PR #158 qui l'a démonté.**
Le remplacement de la mutation n° 5 ouvrait une accolade sans la fermer : le fichier muté ne se
LISAIT plus, et le moteur — qui compte tout code de sortie non nul pour une mise à mort — le
déclarait mort quelle que soit l'épreuve rejouée. « 8/8 » valait 7/8. C'est la leçon de la mutation
n° 8 de l'ADR 0020 dans l'autre sens : là-bas, une mutation qui SURVIT devait être soupçonnée
elle-même ; ici, une mutation qui TUE trop vite. `tools/moteur-de-mutation.mjs` porte donc une
TROISIÈME garde à côté des deux qu'il avait — « l'épreuve passait-elle AVANT ? », « l'enfant a-t-il
rendu un verdict ? » : `node --check` sur chaque fichier muté, et un mutant qui ne se lit plus est
NON APPLICABLE, jamais tué. Une épreuve du moteur le prouve sur un mutant volontairement cassé, et
les deux campagnes antérieures ont été rejouées sous le moteur corrigé sans perdre un mutant
(récupération 16/16, instantané 13/13). Le moteur est partagé plutôt que recopié une troisième fois.

**Le coût de l'effacement de la page libre est MESURÉ sur l'OPFS réel**, dans le Worker du banc, et
publié plutôt que gardé : Chromium 2,4-2,5 ms au p50, Firefox 32-33 ms, sur 30 tours et deux
exécutions. Aucun seuil n'est imposé — un plafond relevé sur la machine d'un contributeur ferait
rougir la CI d'un autre sans rien dire du produit.

**La porte d'aléas de l'enveloppe rejoint les portes mesurées** de `harnais-portes.test.mjs`, avec
son propre sinistre : deux clés de volume enveloppées sous la même clé de déverrouillage, le même
identifiant d'emplacement et le même nonce livrent leur ou-exclusif. Les modules qui DÉFINISSENT une
porte y sont inscrits avec leur motif ; la liste des APPELANTS reste vide, et c'est la propriété.

```bash
npm run check                                          # les suites unitaires y sont rattachées
node --test "tests/unit/vm-enveloppe-*.test.mjs"
node tools/mesurer-enveloppe.mjs                       # le coût d'ouverture, pire cas compris
node tools/muter-gardes-revocation-urgence.mjs         # la campagne de #148, seule, avec son tableau
```

### Dérivation des clés de déverrouillage

#22 fournit les deux DÉRIVATEURS qui produisent une KEK à partir d'un geste
([ADR 0021](decisions/0021-derivation-des-cles-de-deverrouillage.md)). C'est la première tranche où
un SECRET D'UTILISATEUR entre dans le produit, et la preuve est organisée autour de cette différence
: ce qui est éprouvé n'est pas seulement « la bonne clé sort », c'est **où le secret existe, ce
qu'il en reste, et ce que le produit fait quand la plate-forme ne peut pas**.

| Niveau     | Fichier                                              | Ce qu'il établit                                                                                                                                                                                                                                                                                                                                                                                                                                          | Rattachement    |
| ---------- | ---------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------- |
| unitaire   | `tests/unit/vm-derivation-modele.test.mjs`           | info HKDF par **modèle de référence** + vecteurs figés, KEK non extractible                                                                                                                                                                                                                                                                                                                                                                               | `npm run check` |
| unitaire   | `tests/unit/vm-derivation-phrase.test.mjs`           | vecteurs RFC 9106 par l'artefact VENDU, empreinte, plancher, NFC                                                                                                                                                                                                                                                                                                                                                                                          | `npm run check` |
| unitaire   | `tests/unit/vm-derivation-webauthn-prf.test.mjs`     | les quatre conduites, `signCount` non lu, absence de repli                                                                                                                                                                                                                                                                                                                                                                                                | `npm run check` |
| unitaire   | `tests/unit/vm-derivation-branchement.test.mjs`      | catalogue, identifiant d'emplacement déjà pris, clé de déverrouillage invalide                                                                                                                                                                                                                                                                                                                                                                            | `npm run check` |
| unitaire   | `tests/unit/vm-derivation-recuperation.test.mjs`     | le code de récupération : forme, somme de contrôle, `SEC-RECOVERY-001`                                                                                                                                                                                                                                                                                                                                                                                    | `npm run check` |
| unitaire   | `tests/unit/coquille-ouverture-par-le-code.test.mjs` | N feuilles ouvrent le coffre, sans que le coût désigne laquelle (#214)                                                                                                                                                                                                                                                                                                                                                                                    | `npm run check` |
| unitaire   | `tests/unit/vm-enveloppe-type-inconnu.test.mjs`      | un type de clé inconnu se lit, s'inventorie et se révoque ; il ne s'écrit pas                                                                                                                                                                                                                                                                                                                                                                             | `npm run check` |
| unitaire   | `tests/unit/vm-recuperation-mutation.test.mjs`       | les seize gardes du moyen de récupération, retirées une à une                                                                                                                                                                                                                                                                                                                                                                                             | `npm run check` |
| navigateur | `tests/browser/deverrouillage-frontiere.spec.mjs`    | trois moteurs, authentificateur virtuel, sonde de non-persistance                                                                                                                                                                                                                                                                                                                                                                                         | `npm run check` |
| navigateur | `tests/browser/deverrouillage-frontiere.spec.mjs`    | un SECOND code ouvre le volume sur l'OPFS réel, et le premier aussi (#214) ; durées d'ouverture entière publiées — Chromium 8 ms par le second et 6 ms par le premier, Firefox 57 ms et 48 ms (16/09/2026), WebKit sans OPFS synchrone rend son refus typé. Aucun budget ne leur est opposé : un échantillon par exécution ne mesure pas une distribution, et ce qui prouve l'indépendance au rang est le nombre d'appels AEAD, compté au niveau unitaire | `npm run check` |

**Le modèle de référence vit sous `tests/`, et c'est un écart assumé** avec celui de l'ADR 0020. Ce
qu'il transcrit n'est pas un format sur disque mais deux appels de WebCrypto ; le seul service qu'il
rend est d'être une SECONDE transcription, écrite à la main, entier par entier, sans appeler un seul
encodeur du produit. L'accord entre les deux se prouve **sans jamais extraire la clé de production**
: on scelle sous l'une, on ouvre sous l'autre. C'est le seul moyen de comparer deux clés dont l'une
n'a pas d'octets.

**Ce que l'authentificateur virtuel permet, et ce qu'il ne permet pas.** Sous Chromium, le protocole
CDP (`WebAuthn.addVirtualAuthenticator` avec `hasPrf`) rejoue les trois conduites pour de vrai :
extension disponible ; extension IGNORÉE, obtenue en TRANSPLANTANT la créance enregistrée dans un
authentificateur sans PRF — l'emplacement reste donc parfaitement légitime, ce qui est exactement le
cas (b) de l'ADR 0021 ; et annulation, obtenue en coupant la simulation de présence, puis répétée,
puis suivie d'une réussite — ce qui mesure l'absence de compteur d'échec. Sur Firefox et WebKit,
aucun authentificateur virtuel PRF n'est pilotable : le chemin est exercé JUSQU'À L'APPEL et le
refus typé est vérifié, les deux autres conduites sont IGNORÉES avec leur motif écrit dans le
relevé. `docs/compatibility.md` publie la matrice, et n'y promet rien qui ne soit mesuré.

**La sonde de non-persistance est construite comme celle de #21, avec un témoin de plus.** Elle
fouille `localStorage`, `sessionStorage`, les cookies, IndexedDB, Cache Storage, l'OPFS entier — en
texte ET en hexadécimal — et les DEUX sens du port. Avant de chercher, elle **dépose un appât** dans
chacun de ces stockages et exige de le retrouver : une fouille qui ne trouve jamais rien pourrait
n'être qu'une fouille cassée. Le sens page → Worker est exclu de l'assertion, et pour une raison
écrite plutôt que tue : la phrase y transite délibérément, parce qu'Argon2id calibré gèlerait
l'interface s'il tournait sur le fil de la page. C'est une frontière INTERNE à l'origine de
confiance, pas celle de `SEC-ORIGIN-001`.

**La campagne de mutation a produit cinq survivantes**, toutes converties en épreuves manquantes. La
plus instructive est la n° 6 : le plancher de coût n'était éprouvé qu'à l'ÉCRITURE des paramètres,
si bien que retirer sa vérification à la LECTURE ne cassait rien — alors que c'est le côté qui
compte, puisque ces octets viennent d'un fichier qu'un adversaire peut avoir affaibli. La n° 2 a
survécu pour une raison qui n'appelait pas de code : un artefact d'une autre taille a de toute façon
une autre empreinte, et le contrôle de taille n'achète pas de la sécurité mais un DIAGNOSTIC — c'est
ce diagnostic, contexte compris, qui est désormais mesuré. Le tableau complet est dans l'ADR 0021.

### Le moyen de récupération (#147)

#147 ajoute un quatrième type de clé, `recuperation`
([ADR 0025](decisions/0025-moyen-de-recuperation.md)) : un code GÉNÉRÉ par le produit, cent
vingt-huit bits tirés, vingt-huit symboles base 32 de Crockford, rendu **une seule fois**. Ce qui
est éprouvé n'est pas seulement « le code ouvre » — c'est aussi ce que le produit REFUSE et ce qu'il
ne conserve pas.

`tests/unit/vm-derivation-recuperation.test.mjs` (trente et une épreuves, **≈ 0,3 s**) porte les
trois que `SEC-RECOVERY-001` exige — succès, révocation, perte définitive —, la somme de contrôle
mesurée **exhaustivement** (toutes les substitutions des vingt-huit rangs, toutes les transpositions
adjacentes), les formes de saisie humaine sous NFC, et deux inspections de source : le module de la
somme de contrôle n'importe rien d'autre que ses refus, et le module du code n'est importé que par
trois fichiers nommés.

`tests/unit/vm-recuperation-mutation.test.mjs` (**≈ 50 s** : quarante processus `node --test`) fait
tourner `tools/muter-gardes-recuperation.mjs` : seize gardes retirées une à une du texte source,
seize mutantes tuées. La NFC a survécu au premier passage — l'alphabet base 32 ne porte aucun
caractère composable —, et c'est le vecteur du signe KELVIN (U+212A) qui la rend mesurable.

**Révision datée du 12 septembre 2026 (#196).** Ce paragraphe annonçait quatorze gardes : la table
avait grandi à seize sans que ce compte soit repris. `node tools/muter-gardes-recuperation.mjs` rend
**16/16**, code de sortie 0 — l'ADR 0025 portait déjà le compte à jour.

Le bout en bout vit dans la frontière de déverrouillage : le cycle complet sur l'OPFS réel — créer
sous une phrase, ajouter le code, révoquer la phrase, rouvrir par le code saisi sous une forme
humaine, recréer une phrase, rouvrir sous elle — et la sonde étendue au code, à sa forme sans
tirets, à ses seize octets et à leur SHA-256. Le canal de RENDU y est affirmé positivement avant
toute absence : le code passe du Worker de confiance à la page de la même origine, une fois.

```bash
npm run check                                          # les six suites unitaires + la frontière
node --test "tests/unit/vm-derivation-*.test.mjs"
node --test tests/unit/vm-recuperation-mutation.test.mjs # la campagne de mutation, ≈ 50 s
node tools/muter-gardes-recuperation.mjs               # la même, avec le verdict garde par garde
npm run test:deverrouillage                            # la frontière seule, sur les trois moteurs
VAULT_MESURER_DERIVATION=20 npm run test:deverrouillage # + la mesure du coût, hors `check`
node tools/figer-vecteurs-derivation.mjs               # refige tests/vectors/derivation-v1.json
npx prettier --write tests/vectors/derivation-v1.json  # `format:check` couvre tests/vectors/
```

La MESURE est délibérément hors de `npm run check` : vingt dérivations à 64 Mio coûtent des secondes
sur chaque moteur, et un contrôle obligatoire qui les paierait à chaque poussée finirait par être
contourné. C'est la règle déjà retenue pour le banc de rythme (#16). Elle mesure **deux** coûts
depuis #147 — la phrase et le code —, et porte une assertion qui MORD : le p95 du code multiplié par
dix doit rester sous le p50 de la phrase, faute de quoi la décision 1 de l'ADR 0025 ne tient plus.
Le relevé des deux exécutions est publié dans l'ADR 0025 ; l'ordre de grandeur est **0 à 2 ms pour
le code contre 310 à 2 098 ms pour la phrase**, selon le moteur.

### Export vérifiable

L'export portable de `VAULT-PORT-001` (#11) — `src/vm/volume-export.mjs`, son hachage incrémental
`src/vm/sha256-stream.mjs` et sa famille d'erreurs `src/vm/archive-errors.mjs` — est prouvé sur
**deux** niveaux. La décision complète est
l'[ADR 0008](decisions/0008-format-d-archive-d-export.md).

| Niveau       | Fichier                                       | Support                       | Rattachement      |
| ------------ | --------------------------------------------- | ----------------------------- | ----------------- |
| unitaire     | `tests/unit/vm-sha256-stream.test.mjs`        | `crypto.subtle` (calibration) | `npm run check`   |
| unitaire     | `tests/unit/vm-volume-export.test.mjs`        | doubles déterministes         | `npm run check`   |
| Bout en bout | `tests/e2e/export-volume-verifiable.spec.mjs` | **vrai OPFS** + image #5      | job `Reprise MVP` |

**Le niveau unitaire calibre l'instrument puis éprouve le codec.** `sha256-stream` existe parce que
WebCrypto n'offre aucun hachage incrémental et que `node:crypto` est absent du Worker (ADR 0002) :
empreinter un volume à surmémoire bornée exige un hachage incrémental portable. Un instrument se
calibre — la suite le confronte à `crypto.subtle.digest` sur toutes les tailles frontières du
padding et tous les découpages en morceaux, jusqu'à une entrée multi-mégaoctets découpée
irrégulièrement ; un écart, à n'importe quelle frontière de bloc, échouerait. La suite du codec
éprouve l'aller-retour vérifiable, l'empreinte inscrite dans le manifeste (#10), l'archive ≤ 2× la
taille logique, le **streaming borné** (aucune lecture ne dépasse le bloc), la garantie de cohérence
exigée, et les **refus typés** : contenu altéré (`VAULT_ARCHIVE_DIGEST_MISMATCH`), troncature
(`VAULT_ARCHIVE_TRUNCATED`), marqueur/en-tête méconnaissable (`VAULT_ARCHIVE_MALFORMED`), et
incompatibilité de manifeste (`ManifestError` de #10 propagée, jamais reconditionnée).

> **Ce scénario a été SUSPENDU par la tranche (a) de #18, et il est rétabli TEL QUEL par #101.**
> L'export lisait par la voie autorisée, qui déchiffre : il aurait produit l'archive EN CLAIR d'un
> volume chiffré. Il passe désormais par l'accès BRUT de `src/vm/opfs-volume-brut.mjs`, et ce qu'il
> compare a changé de nature — le FICHIER, chiffré, dont la longueur est DÉRIVÉE du format par
> `tailleDeFichier` au lieu d'être relevée de ce que l'export a rendu.
>
> L'export **RÉCUPÈRE avant de copier** (`src/vm/export-du-fichier.mjs`), et c'est le scénario de
> restauration qui l'a exigé : une génération validée qui attend dans le journal voisin doit être
> rejouée dans le volume, faute de quoi l'archive omet une écriture acquittée sans que rien ne le
> dise. `tests/unit/vm-export-du-fichier.test.mjs` fige l'ORDRE de ces deux gestes — dont le fait
> qu'une récupération refusée n'ouvre pas le fichier.

**Le niveau Bout en bout mesure le vrai support.** `tests/e2e/export-volume-verifiable.spec.mjs`
écrit le disque applicatif de l'image #5 (qui porte l'invariant durable créé par
`bin/vault-fixture`) dans un volume OPFS, l'**exporte en flux** vers une archive OPFS distincte — le
volume est lu via le handle exclusif de #6, point cohérent déclaré —, puis la **vérifie** :
l'empreinte recalculée depuis l'archive égale celle calculée à l'export et celle du manifeste, ce
qui prouve que la copie est byte-exacte et que l'invariant écrit par Rails est capturé fidèlement.
Elle éprouve enfin les refus typés sur une archive **altérée** puis **tronquée**. La plus grande
lecture émise est mesurée et publiée (`reports/e2e/export-verifiable.json`) : elle ne dépasse jamais
le bloc de streaming (4 Mio), preuve déterministe que l'export ne demande jamais tout le volume d'un
coup.

Elle **n'est pas rattachée à `npm run check`** : comme la reprise (#7), elle exige les artefacts de
l'image #5 (`npm run image:build`, Docker). Elle tourne dans le job CI **non bloquant**
`Reprise MVP` (`.github/workflows/reprise.yml`), qui couvre déjà `tests/e2e/**`. Elle n'exige
toutefois **pas** les artefacts v86 ni de boot de guest : l'export s'exerce sur le disque OPFS sans
démarrer la VM.

### Restauration inter-origine

La restauration de `VAULT-PORT-001` (#12) — `src/vm/volume-import.mjs`, sa cible OPFS
`src/vm/opfs-import-target.mjs`, l'ouvreur en écriture `src/vm/opfs-volume-open.mjs` et sa famille
d'erreurs `src/vm/import-errors.mjs` — est prouvée sur **deux** niveaux. La décision complète est
l'[ADR 0009](decisions/0009-restauration-inter-origine.md).

| Niveau       | Fichier                                         | Support                             | Rattachement      |
| ------------ | ----------------------------------------------- | ----------------------------------- | ----------------- |
| unitaire     | `tests/unit/vm-volume-import.test.mjs`          | doubles déterministes               | `npm run check`   |
| unitaire     | `tests/unit/vm-opfs-volume-open.test.mjs`       | doubles déterministes               | `npm run check`   |
| Bout en bout | `tests/e2e/restauration-inter-origine.spec.mjs` | **deux origines** + OPFS + image #5 | job `Reprise MVP` |

> **Rétabli par #101**, et il vérifie maintenant DEUX empreintes là où il n'en vérifiait qu'une : le
> FICHIER de l'origine B est byte-exact avec celui de A — c'est ce qu'une archive porte, et cela ne
> demande aucune clé —, ET son CLAIR l'est aussi. Sans la seconde, une archive de zéros restaurée en
> zéros passerait pour une restauration ; sans la première, la comparaison porterait sur des octets
> que l'archive ne contient pas.

**Le niveau unitaire éprouve l'ORDRE des gestes, qui est le contrat.** Une cible en mémoire compte
chaque geste de l'orchestration — ouvertures, fermetures, révocations, inscriptions —, ce qui permet
d'affirmer non pas « la restauration a échoué » mais « la cible n'a même pas été ouverte ». Les
épreuves couvrent : la restauration octet pour octet suivie de l'inscription du manifeste ;
l'absence **totale** de mutation sur archive altérée puis tronquée (les refus de #11 remontent tels
quels) ; le refus d'une cible non vide sans consentement, qui laisse le volume occupant **et son
manifeste** intacts ; l'écrasement consenti ; la relecture divergente qui laisse le volume **non
identifié** (manifeste jamais inscrit) ; le streaming borné en lecture, en écriture et en relecture
; l'espace insuffisant refusé avant toute mutation, avec le `BudgetDiagnostic` de #9 ; la
réservation **nette** sur un écrasement de même géométrie, qui ne doit rien réclamer ; l'estimation
indisponible qui ne bloque pas (l'inconnu n'est pas zéro) ; la géométrie de cible refusée ; la
compatibilité de manifeste contrôlée **par défaut**, sans attente à fournir ; le suffixe `.manifest`
réservé et la longueur de nom bornée, pour qu'un volume créable soit toujours restaurable ; un
voisin illisible **refusé sans être supprimé** ; la `ManifestError` d'identité de #10 propagée sans
reétiquetage ; et l'idempotence de deux restaurations successives.

**Et surtout la DÉFAILLANCE EN COURS de restauration**, qui est le cœur du contrat : une panne est
injectée à chacun des quatre points de rupture — ouverture de la cible, écriture du troisième bloc
(par le `FaultPlan` du dépôt, le même instrument déterministe que le backend de blocs), barrière de
durabilité, inscription du manifeste. À chaque fois la suite exige que le handle exclusif ait été
rendu, que le manifeste reste **absent** et qu'aucun commit n'ait eu lieu. Un cas est traité à part
: une panne à l'**ouverture** doit laisser le manifeste existant intact, puisque aucun octet n'a pu
être écrit — révoquer là rendrait inutilisable un volume parfaitement sain. La reprise d'une
restauration interrompue suit : refusée sans consentement (le refus porte `identified: false`),
reprise avec.

### L'archive emporte la capacité d'ouvrir (#149, ADR 0027)

La tranche 3 de #23 — `src/vm/enveloppe-de-recuperation.mjs`, `src/vm/archive-recuperation.mjs`, la
version 2 de `src/vm/volume-export.mjs` et le huitième geste de `src/vm/volume-import.mjs` — est
prouvée sur **six** niveaux, et aucun ne remplace les autres.

| Niveau            | Fichier                                                 | Ce qu'il établit                                                                                                    |
| ----------------- | ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| unitaire — format | `tests/unit/vm-archive-recuperation.test.mjs`           | la disposition v2 (12 + H + N + R), la page embarquée de type 4 SEUL, les refus avant écriture, la v1 encore lue    |
| unitaire — cycle  | `tests/unit/vm-restauration-recuperation.test.mjs`      | export → restauration → **ouverture PAR LE CODE** → lecture du clair ; l'ordre sous coupure ; le consentement nommé |
| unitaire — ancre  | `tests/unit/vm-enveloppe-ancre-version.test.mjs`        | une page antérieure refusée sous la feuille, **et l'aveu à la ligne suivante** ; transmission par le Worker du banc |
| vecteurs          | `tests/unit/vm-archive-vecteurs.test.mjs`               | le chemin de production reproduit `tests/vectors/archive-v3.json` OCTET POUR OCTET, ENGAGEMENT compris              |
| mutation          | `tests/unit/vm-archive-mutation.test.mjs` (**≈ 25 s**)  | gardes retirées une à une, notamment transmission de la feuille par le Worker servi                                 |
| Bout en bout      | `tests/e2e/archive-recuperation-inter-origine.spec.mjs` | **deux origines réelles**, volume chiffré, boot Rails sur le volume restauré ouvert par le code                     |

### L'archive est AUTHENTIFIÉE, et aucun volume légitime n'est sans racine (#181, ADR 0034)

La correction du CRITICAL de la revue externe du 10 septembre 2026 ajoute un septième niveau à la
table ci-dessus, et c'est le seul qui rejoue l'attaque du relecteur :

| Niveau                | Fichier                                               | Ce qu'il établit                                                                                                                                              |
| --------------------- | ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| unitaire — le mélange | `tests/unit/vm-archive-melange-etats.test.mjs`        | les six étapes du relecteur, à l'identique ; le mélange A/C REFUSÉ avant tout clair ; le voisin retiré REFUSÉ ; le témoin positif ; la CONSOMMATION du voisin |
| unitaire — la racine  | `tests/unit/vm-generation-store.test.mjs`             | la CRÉATION écrit sa racine initiale et ne touche pas au volume ; un volume sans racine que rien n'autorise est REFUSÉ                                        |
| navigateur            | `tests/browser/archive-engagement-frontiere.spec.mjs` | le cycle export → mélange → restauration → refus sur l'**OPFS RÉEL** des trois moteurs                                                                        |

**L'ADVERSAIRE n'a PAS la clé, et l'épreuve le respecte.** L'étape 5 du relecteur est prise au mot :
l'archive légitime de l'état C est reprise telle quelle, sa section de contenu est remplacée par le
fichier mélangé, et les empreintes SHA-256 **publiques** sont recalculées — celle de l'en-tête et
celle du manifeste. L'ENGAGEMENT n'est pas touché, et il ne peut pas l'être : le refabriquer
exigerait la clé du volume. C'est exactement ce qui rend le mélange détectable, et une épreuve qui
rescellerait l'engagement ne mesurerait rien.

**Ce que l'épreuve de l'ADR 0020 est devenue.** La décision 6 était tenue par deux épreuves — « le
marqueur `VLTKEY01` n'est pas dans l'archive » et « aucun module d'export/import ne connaît `.cles`
». Elles n'ont pas disparu, elles ont changé de nature : le marqueur est présent **exactement une
fois**, à l'offset déclaré, la page décodée ne porte **que** des emplacements de type 4, et la
construction vit dans **un seul module nommé** pendant que les modules d'archive restent aveugles.
Une décision qu'aucune épreuve ne relit se défait toute seule ; celle-ci est relue là où elle se
déferait.

**Ce que les vecteurs valent ici.** `tools/figer-vecteurs-archive.mjs` pose lui-même le préambule,
l'en-tête et les offsets, et transcrit la table de page de l'ADR 0020 — il n'appelle ni
`writeArchive` ni `encoderPage`. `tools/verifier-vecteurs.mjs` les relit **sans importer une ligne
du produit**, depuis le seul texte des ADR : marqueur, arithmétique des sections, deux empreintes,
somme de contrôle de la page, et le fait que tous ses emplacements sont de type 4.

**Le bout en bout est le seul niveau qui prouve la phrase de la tranche.** Il joue le cycle de la
Definition of Ready : volume chiffré avec moyen de récupération sur l'origine A, mutation Rails,
export qui emporte l'enveloppe, transfert par le système de fichiers de l'hôte, refus sous une
feuille plus récente, restauration sur B, ouverture par le code, phrase recréée, boot Rails et
invariant retrouvé. Deux sondes l'accompagnent : le code n'apparaît dans l'archive téléchargée sous
aucune de ses trois formes, et il ne s'est déposé dans aucun fichier de l'origine B. Il vit dans le
job **non bloquant** `Reprise MVP` (`.github/workflows/reprise.yml`), et il exige l'image #5 et les
artefacts v86 — sans eux il se déclare `skipped` avec la commande à lancer.

```bash
node --test tests/unit/vm-archive-recuperation.test.mjs
node --test tests/unit/vm-restauration-recuperation.test.mjs
node --test tests/unit/vm-enveloppe-ancre-version.test.mjs
node tools/muter-gardes-archive-recuperation.mjs       # la campagne, avec le verdict garde par garde
node tools/verifier-vecteurs.mjs                       # les vecteurs, sans importer le produit
node tools/figer-vecteurs-archive.mjs                  # RE-FIGE : un changement de format persistant
npx prettier --write tests/vectors/archive-v3.json     # `format:check` couvre tests/vectors/
node --test tests/unit/vm-archive-melange-etats.test.mjs   # le mélange A/C, et le voisin retiré
npm run test:e2e                                       # le bout en bout, image #5 + v86 requis
```

`tests/unit/vm-opfs-volume-open.test.mjs` éprouve l'autre moitié de `SEC-UPDATE-001` : un volume
sans manifeste voisin, appartenant à une autre application, ou dont le voisin est illisible ou
démesuré, n'est **jamais** ouvert en écriture. Le double compte les ouvertures réellement tentées,
ce qui distingue « refusé » de « refusé après coup ».

**Le niveau Bout en bout mesure le changement d'origine RÉEL.** `playwright.e2e.config.mjs` sert
deux origines distinctes au sens du navigateur — `http://127.0.0.1:4177` (A, export) et
`http://localhost:4178` (B, restauration) —, le même procédé que le spike d'origine de l'ADR 0002,
sans DNS ni certificat. Le scénario enchaîne :

- **mutation Rails sur A** — le disque applicatif de l'image #5 est écrit dans un volume OPFS de A,
  Rails y boote, écrit, et ses barrières `fsync` sont acquittées jusqu'à OPFS (#14) ;
- **export** — l'archive vérifiable de #11 est écrite dans l'OPFS de A, et son empreinte est
  confrontée à une empreinte indépendante du volume relu depuis le support ;
- **transfert** — l'archive est **téléchargée** vers le système de fichiers de l'hôte, puis remise à
  B par un `<input type="file">`. C'est le test — et, en production, l'utilisateur — qui la
  transporte : aucun canal inter-origines n'est ouvert, aucune directive de CSP n'est assouplie ;
- **preuve d'isolation, avant l'import** — l'OPFS de B ne connaît ni le volume de A, ni son archive.
  Sans cette vérification préalable, un « import » réussi ne prouverait rien : il pourrait relire un
  stockage déjà présent ;
- **import sur B** — vérification complète avant mutation, restauration en flux, relecture du
  volume, puis inscription du manifeste. La plus grande lecture d'archive et la plus grande écriture
  de volume sont mesurées : elles ne dépassent jamais le bloc de streaming ;
- **boot à froid hors ligne sur B** — le runtime est acquis en ligne, `context.setOffline(true)`
  coupe le réseau (une requête de contrôle échoue alors), puis Rails boote **à froid** sur le volume
  restauré, sans instantané mémoire ; le disque applicatif n'est jamais retéléchargé et toute
  requête de la page reste sur l'origine B ;
- **vérification Rails** — `/vault/invariant` est conforme, et l'identifiant d'enregistrement comme
  l'empreinte SHA-256 de la pièce jointe ActiveStorage sont ceux du contrat
  `apps/reference/vault-invariant.json`. La donnée écrite par Rails sur A est retrouvée, à l'octet
  près, sur une origine qui ne l'avait jamais vue ;
- **quatre témoins négatifs** — une archive dont **un bit** de contenu a été retourné pendant le
  transfert est refusée par `VAULT_ARCHIVE_DIGEST_MISMATCH` et **rien n'est écrit** (la cible
  n'existe toujours pas après le refus) ; une seconde restauration dans le volume déjà restauré est
  refusée par `VAULT_IMPORT_TARGET_NOT_EMPTY`, et le volume valide garde son manifeste et son
  empreinte ; le **manifeste voisin du volume restauré est retiré** — l'état exact que laisserait
  une restauration interrompue — et le boot suivant est alors refusé par
  `VAULT_MANIFEST_UNIDENTIFIED`, avant même que v86 ne démarre ; enfin, demander à la coquille le
  **fichier d'un volume** au lieu d'une archive est refusé par `VAULT_ARCHIVE_MALFORMED`, le Worker
  exigeant le marqueur `RBVAULT1` dans les huit premiers octets (`SEC-ORIGIN-001`).

Les deux derniers témoins comptent autant que le scénario nominal : sans eux, « un volume partiel ne
peut pas passer pour valide » et « l'archive, jamais le volume » ne seraient que des phrases.

Les mesures — origines, empreintes, tailles de bloc, budget, durées — sont écrites dans
`reports/e2e/restauration-inter-origine.json` et jointes au rapport Playwright.

Ce que la suite **n'affirme pas**, délibérément : la portabilité entre deux **appareils** ou deux
systèmes d'exploitation (deux origines servies par le harnais prouvent le cloisonnement OPFS, qui
est la propriété en jeu, pas un transport réseau) ; la **migration** d'un format antérieur, qui a
désormais sa propre suite (#13, § « Migration de format et reprise ») ; l'**authenticité** de
l'archive (jalon 4 : l'intégrité est prouvée, la signature non) ; et l'atomicité d'une génération
sous écriture concurrente (#16).

Elle **n'est pas rattachée à `npm run check`** : elle exige les artefacts de l'image #5
(`npm run image:build`, Docker) **et** ceux de v86 (`npm run vm:fetch`), puisqu'elle boote un guest.
Elle tourne dans le job CI **non bloquant** `Reprise MVP` (`.github/workflows/reprise.yml`), qui
couvre déjà `tests/e2e/**`.

### Migration de format et reprise

La migration de `VAULT-COMPAT-001` (#13) — `src/vm/volume-migration.mjs`, sa cible OPFS
`src/vm/opfs-migration-target.mjs` et sa famille d'erreurs `src/vm/migration-errors.mjs` — est
prouvée sur **deux** niveaux. La décision complète est
l'[ADR 0011](decisions/0011-migration-de-format-et-reprise.md).

| Niveau       | Fichier                                            | Support                   | Rattachement      |
| ------------ | -------------------------------------------------- | ------------------------- | ----------------- |
| unitaire     | `tests/unit/vm-volume-migration.test.mjs`          | doubles déterministes     | `npm run check`   |
| unitaire     | `tests/unit/vm-volume-manifest.test.mjs`           | aucun                     | `npm run check`   |
| unitaire     | `tests/unit/vm-migration-v3.test.mjs`              | accès brut en mémoire     | `npm run check`   |
| unitaire     | `tests/unit/vm-migration-v4.test.mjs`              | accès brut en mémoire     | `npm run check`   |
| unitaire     | `tests/unit/vm-migration-racine-initiale.test.mjs` | double calibré de #6      | `npm run check`   |
| Bout en bout | `tests/e2e/migration-volume-versionne.spec.mjs`    | **OPFS** + image #5 + v86 | job `Reprise MVP` |

> **Rétabli par #101**, et ce qu'il affirme a changé de nature. Les migrations v1 → v2 réécrivaient
> un manifeste, et le scénario pouvait dire « aucun octet du volume n'a bougé ». La migration v2 →
> v3 réécrit TOUT : le fichier grandit de sa région d'authentification et chaque secteur est scellé.
> Ce qui doit être conservé n'est donc plus le fichier, c'est le CLAIR — le scénario exige que le
> fichier ait changé, que sa taille soit celle que le format impose, et que le clair relu après
> migration soit celui d'avant, à l'octet. C'est une preuve plus forte, pas plus faible.

> **Étendu par #182 à la migration v3 → v4**, et ce qu'elle exige des épreuves est d'une autre
> nature. En v2 → v3, l'un des deux états d'un secteur — le clair — se rescellait à l'infini : une
> coupure laissait un état que la reprise savait rattraper par construction. En v3 → v4, les deux
> états sont des chiffrés sous deux clés différentes, et le sceau et la charge doivent changer
> ENSEMBLE. La preuve est donc **exhaustive sur les coupures** : `vm-migration-v4.test.mjs` coupe à
> CHACUNE des écritures du volume et à CHACUNE des inscriptions du journal, une par une, et exige à
> chaque fois que la reprise aboutisse et que le volume converti rende, secteur par secteur, le
> clair que le v3 portait. Sur le volume d'épreuve de seize secteurs, cela fait neuf coupures
> d'écriture et neuf coupures de journal, chacune suivie d'une relecture complète.
>
> Une épreuve de plus, et elle n'était pas prévue : **une coupure PENDANT le pas v3 → v4 ne doit pas
> faire REFAIRE le pas v2 → v3**. Le journal ne porte qu'un avancement, celui du pas en vol, et la
> reprise redonnait « rien de commencé » au pas précédent — qui redéplaçait la charge d'un volume
> déjà converti par-dessus sa propre région. `vm-volume-migration.test.mjs` la tient.

**LE TROU QUE CES TROIS NIVEAUX AVAIENT, et il vaut d'être écrit** (revue de format de la PR #186,
constat 1). Ils partaient TOUS d'un v1 ou d'un v2 — jamais d'un v3 RÉEL, avec son voisin `.gen` :
`vm-migration-racine-initiale.test.mjs` pose un fichier v2 brut sans voisin,
`vm-volume-migration.test.mjs` travaille sur des doubles, `vm-migration-v4.test.mjs` appelle
`convertirEnV4` sans jamais traverser `migrateVolume`, et l'E2E traverse `v1 → v2 → v3 → v4` en UNE
session, si bien que son palier v3 y est intermédiaire et n'a jamais de voisin. Le seul chemin qu'un
utilisateur emprunte — un v3 en service, migré vers v4 — était le seul qui ne fût pas couvert, et il
était cassé : la migration appliquait à son journal le lecteur du format 1.

La leçon est plus large que le correctif : **une chaîne éprouvée de bout en bout ne prouve rien de
chacun de ses paliers pris comme point de DÉPART.** `tests/unit/vm-migration-source-v3.test.mjs`
comble le trou, et son v3 n'est pas fabriqué à la main — il est produit par le seul geste du dépôt
qui en écrive un, la migration v2 → v3. Huit épreuves : un v3 avec sa racine de naissance, un v3
portant une écriture ACQUITTÉE non encore appliquée, une coupure pendant la lecture du journal, les
trois cas de #181 appliqués à la source (racine, engagement vérifié, refus), et — depuis T2b —
l'EXPORT d'un v3 par ce runtime, puis le cycle entier export → restauration → migration.

**LA BOUCLE DE LA SAUVEGARDE, ouverte par le correctif précédent et FERMÉE par T2b.** Le palier v3
devait être posé dans le scénario de bout en bout — arrêter la chaîne à v3, l'ouvrir, y écrire, la
refermer, puis migrer vers v4. La tentative avait été RÉFUTÉE par exécution : arrêter la chaîne à v3
change le volume, donc la sauvegarde vérifiée prise du v1 ne le décrit plus
(`VAULT_MIGRATION_BACKUP_MISMATCH`), et ce runtime ne savait pas en refaire une — `ouvrirPourExport`
ouvrait le volume par `openOpfsVolume` dès le format 3, et l'ouverture refuse un en-tête v3 en
renvoyant à la migration. **Un v3 n'était migrable qu'à condition de détenir déjà une archive faite
par le runtime précédent.**

La tranche T2b ouvre ce chemin : l'export d'un v3 emprunte le SEUL lecteur de v3 du dépôt, celui de
la migration. Deux épreuves de `vm-migration-source-v3.test.mjs` remplacent celle qui mesurait
l'écart, et la seconde fait le CYCLE ENTIER : un v3 en service, une écriture ACQUITTÉE restée dans
son journal, un export par CE runtime, l'état qu'une restauration laisse — le fichier et son
engagement, aucun voisin de génération —, puis la migration ; et la charge acquittée se retrouve
dans le clair v4.

**LE PALIER v3 EST REVENU DANS L'E2E**, et il a servi dès sa première exécution. L'image de
référence a été construite (`npm run image:build`, Docker), et
`tests/e2e/migration-volume-versionne.spec.mjs` porte un second scénario : un v1 est préparé depuis
le disque applicatif, sauvegardé, puis la chaîne s'ARRÊTE à v3 (`toVersion`) — le volume porte alors
un manifeste v3 inscrit, un en-tête `VLTVOL03`, une région scellée et un journal de naissance, c'est
un v3 en service et non un état de passage. Le boot y est refusé
(`VAULT_MANIFEST_MIGRATION_REQUIRED`), ce qui est la raison d'être du livrable ; le runtime **v4**
en fait alors une archive VÉRIFIÉE — le geste qui n'existait pas —, et c'est CETTE archive qui sert
de preuve à la migration v3 → v4. Le boot à froid hors ligne retrouve l'invariant Rails, et le clair
est celui d'avant, à l'octet.

**Ce que ce palier a TROUVÉ, et qu'aucune épreuve unitaire ne pouvait trouver** : l'export d'un v3
échouait en NAVIGATEUR sur `openHandle is not a function`. Le solde d'un v3 ouvre le journal de
génération et le témoin, `ouvrirGeneration` n'a aucun défaut d'OPFS — il reçoit toujours celui de
son appelant —, et l'appelant de production n'en passe aucun. Toute la suite unitaire passait,
puisqu'un double en injecte toujours un : **le livrable 0 de la tranche ne fonctionnait pas hors des
bancs.** Le défaut est corrigé, gardé par une épreuve unitaire et par un mutant.

**Ce que le palier ne fait PAS, et il faut le dire ici comme ailleurs** : il n'ÉCRIT pas dans le
volume pendant qu'il est en v3, parce que ce runtime n'a aucun chemin d'ÉCRITURE v3 — un v3 n'est
jamais produit que par migration, et `openOpfsVolume` refuse son en-tête. Le rejeu d'une charge
ACQUITTÉE restée dans le journal d'un v3 reste donc mesuré en unitaire, sur un v3 également réel. La
leçon de la revue de la PR #186 vaut toujours, et ce palier en est l'illustration : **une chaîne
éprouvée de bout en bout ne prouve rien de chacun de ses paliers pris comme point de départ.**

**Durées mesurées en local** (Chromium, volume applicatif de 512 Mio) : **126,1 s** pour v1 → v3,
**6,5 s** pour l'export du v3 par le runtime v4 (archive de 572 524 088 octets), **133,1 s** pour v3
→ v4, **89,7 s** pour le boot à froid hors ligne ; **7,0 min** pour le scénario entier, image de
référence construite en 1 min 32 s.

**LES SUITES DE LA TRANCHE T2b** (#182, ADR 0036), et ce que chacune mesure :

| Suite                                       | Ce qu'elle mesure                                                                                                                                                       |
| ------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `vm-enveloppe-migration-page.test.mjs`      | la migration d'une page v1 en v2 à CHAQUE rang de CHAQUE sinistre : quatre clés, toutes ouvrantes, état classé                                                          |
| `vm-enveloppe-v2-vecteurs.test.mjs`         | le chemin de production reproduit les octets figés des DEUX pages v2, `enveloppe` et `recuperation`                                                                     |
| `vm-budget-par-domaine.test.mjs`            | le compte d'`encrypt` PAR CLÉ sur une session complète — cycle de coquille et migration de page compris : zéro sous la clé de volume, et l'export d'un v3 mesuré à part |
| `vm-cliquet-anti-dek.test.mjs`              | aucun chemin de production du format v4 ne construit de clé AES-GCM depuis une clé de volume                                                                            |
| `vm-cloture-par-racine.test.mjs` › CHEMIN 3 | une réouverture hors transaction publie TOUT ce qu'elle a scellé — une ÉGALITÉ, pas un écart                                                                            |
| `vm-enveloppe-page-v2.test.mjs`             | ce que la page v2 COÛTE, relu sur les octets : 4 812 / 8 192, 3 380 libres, au pire tarif                                                                               |
| `vm-enveloppe-v2-mutation.test.mjs`         | dix-neuf gardes de la tranche retirées une à une, dix-neuf mutants tués                                                                                                 |

Le **budget par domaine** mérite un mot de plus, parce que c'est la forme de preuve que la revue
externe réclamait. Il ne lit pas le source et n'interroge aucun appelant : il intercepte `deriveKey`
et `importKey` pour ÉTIQUETER chaque `CryptoKey` par sa provenance, puis compte les invocations de
`encrypt` par clé. Une clé de provenance inconnue qui chiffrerait ferait rougir la suite — sans quoi
la mesure serait creuse.

**Les CAMPAGNES DE MUTATION de #182** — `node tools/muter-gardes-enveloppe-v2.mjs` : **dix-neuf
gardes, dix-neuf mutants tués**, sur neuf endroits, dont le CLIQUET lui-même, muté par ses QUATRE
motifs séparément ; table dans l'ADR 0036. La campagne a TROUVÉ deux défauts qu'aucune épreuve verte
ne montrait : un second tirage de sel qui n'était jamais atteint, et une mutation qui portait sur un
texte présent deux fois. Cinq mutants viennent des deux revues de la PR #187 : les quatre motifs du
cliquet et la réservation du témoin dans le compte que la racine v3 publie. **Révision datée du 12
septembre 2026 (#196)** : un dix-neuvième est venu de la revue de sécurité de la PR #188 (HIGH-4) —
le refus de `muter` sur une page libre appartenant à un AUTRE volume (`refuserLaRetrogradation`,
`pageLibreEtrangere`) — sans que ce paragraphe soit repris ; ADR 0036 corrigée de même.
`node tools/muter-gardes-hierarchie-de-cles.mjs` : **vingt-huit gardes, vingt-huit mutants tués**,
sur onze modules ; table dans l'ADR 0035. Huit de ces mutants viennent des deux revues de la PR #186
: la borne du lecteur de journal v1, l'ouverture de la source chiffrée, le motif de son
autorisation, la réservation du témoin dans le compteur publié, le report du compte versé, le
recoupement du domaine avec l'info, les bornes des champs d'une racine, et la sonde d'un secteur
avant l'en-tête v4. La campagne de #181 (`muter-gardes-archive-recuperation.mjs`) avait tué 30
mutants avec #220 ; le mutant #220 a été retiré avec l’ouvreur générique (#313).

**Les DURÉES de la migration v3 → v4, mesurées.** `tools/mesurer-migration-v4.mjs`, sous Node et sur
support en mémoire : **98,8 s pour 512 Mio**, soit **1,89 fois** le scellement initial du même
volume mesuré dans le même run (52,4 s), et 94,2 µs par secteur. L'écriture anticipée du journal
coûte **6,64 %** des octets réécrits, et le journal est inscrit 4 097 fois.

**Et sur OPFS RÉEL** : le scénario de bout en bout joue la chaîne ENTIÈRE sur un vrai volume de 512
Mio dans Chromium — **59,6 s** pour la tentative interrompue, **144,7 s** pour la reprise jusqu'au
manifeste v4 inscrit et relu. Les deux relevés ne mesurent pas la même chose, et
[`docs/quality-attributes.md`](quality-attributes.md) dit laquelle.

**Le niveau unitaire éprouve l'ORDRE des gestes, qui est le contrat.** Une cible en mémoire compte
chaque geste — inspections, ouvertures, fermetures, inscriptions de journal, révocations, commits —,
ce qui permet d'affirmer non pas « la migration a échoué » mais « la cible n'a même pas été ouverte
». Les épreuves couvrent : la chaîne d'un format au **suivant** et le refus d'un saut
(`VAULT_MIGRATION_NO_PATH`) comme d'une descente (`VAULT_MIGRATION_DOWNGRADE_REFUSED`) ; le refus
sans preuve **avant toute ouverture** (`VAULT_MIGRATION_BACKUP_REQUIRED`) ; la sauvegarde
**vérifiée** et non annoncée — archive relue par #11, empreinte confrontée à celle du volume relu
depuis le support, application et taille comparées — avec son refus
(`VAULT_MIGRATION_BACKUP_MISMATCH`) ; une **lecture courte** pendant cette vérification qui ne rend
jamais un verdict conforme ; le journal qui porte son marqueur, sa chaîne et la preuve retenue ; le
journal **illisible refusé sans être supprimé** ; la reprise qui repart du manifeste **source** du
journal **sans redemander la sauvegarde** ; le journal resté derrière un manifeste déjà migré,
simplement retiré (idempotence) — mais **seulement s'il vise bien ce format** ; le manifeste
**relu** divergent qui laisse le volume non identifié ; et les refus de #10 propagés **tels quels**
(volume sans manifeste, application étrangère, format futur).

**Et le fait qu'un journal ne fasse PAS AUTORITÉ**, qui est la seconde moitié du contrat de reprise.
Un journal peut être le reliquat périmé d'un volume détruit puis recréé sous le même nom. Trois
épreuves l'imposent, toutes **avant la moindre ouverture** : un journal qui **contredit le manifeste
présent** est refusé — sans ce contrôle, un journal forgé supplanterait un manifeste sain **et**
tiendrait lieu de preuve de sauvegarde, faisant inscrire une géométrie et une identité inventées ;
un manifeste de départ dont la **géométrie ne décrit pas le support** est refusé
(`VAULT_MIGRATION_GEOMETRY_MISMATCH`) ; un journal **visant un autre format** que celui porté n'est
pas retiré en silence. Chaque fois, la suite exige que la cible n'ait **pas été ouverte**, que le
manifeste reste intact et que le journal ne soit **pas** supprimé. Deux épreuves complémentaires
couvrent l'hygiène : la **création** d'un volume (`vm-opfs-volume-open.test.mjs`) et la
**restauration** depuis une archive (`vm-opfs-import-target.test.mjs`) retirent le journal voisin
périmé, sans quoi un volume neuf resterait non migrable à cause d'un indice qui ne décrit plus rien.

**Et surtout la DÉFAILLANCE EN COURS de migration**, qui est le cœur du contrat : une panne est
injectée à chacun des **cinq** points de rupture — ouverture de la cible, inscription du journal de
reprise, révocation du manifeste, barrière de durabilité, inscription du manifeste cible. À chaque
fois la suite exige que le volume ne soit **jamais présenté comme valide à moitié** et que le handle
exclusif ait été rendu.

Ces cinq pannes coupent **avant** l'effet du geste : rien n'a été modifié sur le support. Un onglet
fermé laisse l'état inverse — le geste a porté, puis la migration s'arrête —, et c'est ce que le
niveau Bout en bout injecte avec `interrompreApres`. Le double unitaire porte donc le **même mode**,
et **trois ruptures supplémentaires** couvrent les états que le premier n'atteint jamais : journal
inscrit alors que le manifeste source est intact ; manifeste cible inscrit mais **jamais relu**, la
reprise devant le constater et aboutir sans redemander de preuve ; et fermeture ratée — seule, ou
par-dessus une erreur antérieure, auquel cas c'est **l'erreur d'origine** qui remonte, la fermeture
lui étant jointe en `cause`. Soit **huit ruptures** couvertes en unitaire.

Côté format, `tests/unit/vm-volume-manifest.test.mjs` éprouve **v2** : `runtime.minWriter` exigé à
partir du format 2, refusé avant, refusé s'il dépasse la version qui écrit (un volume ne s'interdit
pas à son propre auteur), le downgrade jugé par comparaison au `minWriter` **déclaré**, et la règle
v1 conservée pour un manifeste v1 — jamais complétée par une valeur inventée.

**Le niveau Bout en bout enchaîne le résultat entier**, sur un vrai volume OPFS et une vraie
application Rails :

- **volume au format antérieur** — le disque applicatif de l'image #5 est écrit dans un volume OPFS
  portant un manifeste **v1**, et le boot est refusé par `VAULT_MANIFEST_MIGRATION_REQUIRED` :
  lisible, mais pas inscriptible ;
- **migration sans preuve refusée** — `VAULT_MIGRATION_BACKUP_REQUIRED` ; le manifeste v1 est intact
  et **aucun journal n'a été inscrit**, ce qui prouve que la cible n'a pas été ouverte ;
- **sauvegarde** — l'archive vérifiable de #11 est exportée, et son empreinte confrontée à une
  empreinte indépendante du volume relu depuis le support ;
- **migration INTERROMPUE** juste après la révocation du manifeste — l'état exact que laisse un
  onglet fermé. Le volume n'est plus identifié, le journal de reprise subsiste, et le boot suivant
  est refusé par `VAULT_MANIFEST_UNIDENTIFIED` **avant même que v86 ne démarre** ;
- **reprise** — sans fournir de nouveau l'archive : le journal porte la preuve retenue. Le rapport
  affirme `resumed: true`, `fromVersion: 1`, `toVersion: 2`, preuve `sauvegarde-verifiee` ; le
  manifeste est réinscrit et le **journal retiré en dernier geste** ;
- **aucun octet du volume touché** — l'empreinte après migration est identique à celle mesurée
  avant. C'est ce qui distingue « la migration a réussi » de « la migration n'a rien cassé ». **Ce
  témoin-là a changé de nature depuis #101 et de nouveau depuis #182** : la chaîne compte désormais
  DEUX pas destructifs, et le fichier migré ne ressemble plus à celui de départ — ni par sa taille
  (v2 → v3 ajoute la région), ni par ses octets (v3 → v4 rescelle chaque secteur sous une autre
  clé). Ce qui est conservé est le CLAIR, et c'est lui que le boot à froid ci-dessous relit ;
- **boot à froid hors ligne** sur le volume migré — `context.setOffline(true)` coupe le réseau (une
  requête de contrôle échoue alors), Rails boote sans instantané mémoire, le disque applicatif n'est
  jamais retéléchargé, et `/vault/invariant` retrouve l'identifiant d'enregistrement et l'empreinte
  SHA-256 de la pièce jointe ActiveStorage du contrat `apps/reference/vault-invariant.json` ;
- **refus par une « ancienne version »** — un runtime qui ne connaît que le format 1 refuse le
  volume migré par `VAULT_MANIFEST_FORMAT_TOO_NEW`. Ce témoin n'exerce que l'ouverture **en
  écriture** (`openVolumeForWrite`) : le refus en lecture, qui existe aussi, est prouvé en unitaire
  seulement.

Les mesures — formats avant/après, empreintes, taille et empreinte de la sauvegarde, preuve retenue,
durées, et les quatre refus avec leur code — sont écrites dans
`reports/e2e/migration-volume-versionne.json` et jointes au rapport Playwright.

Ce que la suite **n'affirme pas**, délibérément :

- **le comportement d'une version publiée antérieurement.** Le runtime « ancien » du dernier témoin
  n'est pas un binaire installé : c'est le runtime courant à qui l'on **déclare** une plage de
  formats plus étroite (`supportedFormat: { current: 1, minReadable: 1 }`). Le test prouve que la
  **règle de compatibilité refuse** ; il ne prouve pas ce que ferait une release antérieure,
  qu'aucune publication n'a encore produite. Les **vecteurs de test conservés par version publiée**
  exigés par `docs/release-policy.md` restent à faire ;
- **une migration qui écrirait dans le volume.** L'étape 1 → 2 ne touche que le manifeste. L'ordre
  des gestes est conçu pour qu'une étape future qui écrirait n'ait pas à réinventer sa sûreté, mais
  cette sûreté-là n'est pas encore exercée par une étape réelle ;
- **une chaîne de plus d'un pas.** `planMigration` compose des chaînes plus longues et ses refus
  sont couverts en unitaire, mais aucune migration 1 → 3 n'a tourné sur un vrai volume : le deuxième
  pas n'existe pas ;
- **l'atomicité d'une génération** (#16) : entre la révocation et l'inscription, l'état est **sûr**
  — non identifié, donc non inscriptible — mais pas révocable en un geste ;
- **l'authenticité** du manifeste et du journal (jalon 4) : ni l'un ni l'autre n'est signé ou
  chiffré.

Elle **n'est pas rattachée à `npm run check`** : elle exige les artefacts de l'image #5
(`npm run image:build`, Docker) **et** ceux de v86 (`npm run vm:fetch`), puisqu'elle boote un guest.
Elle tourne dans le job CI **non bloquant** `Reprise MVP` (`.github/workflows/reprise.yml`), qui
couvre déjà `tests/e2e/**`.

### Coût de l'isolation multi-origine

`tests/isolation/cout-isolation.spec.mjs` est le harnais de mesure du spike #41
([ADR 0010](decisions/0010-isolation-multi-origine.md)). Il n'est ni une preuve de comportement ni
une garde de régression de performance : il **mesure**, et n'affirme que ce qui rendrait la mesure
fausse.

Il démarre **deux serveurs simultanés** servant le même contenu — l'un nu, l'autre avec
`--cross-origin-isolated` — puis exécute la même campagne sur les deux, essais **entrelacés** et
ordre inversé un tour sur deux. La raison de l'entrelacement est documentée dans le spike : la
première version mesurait en blocs successifs et rendait un écart qui n'a pas survécu au changement
de protocole.

Ce que la suite affirme :

- le **témoin d'isolation** — la condition nue n'est pas isolée, l'isolée l'est, en page comme dans
  le Worker. Sans lui, deux colonnes identiques ne prouveraient rien ;
- l'**égalité du travail** — écritures et barrières identiques entre les deux conditions, lectures à
  10 % près (la lecture anticipée du noyau invité varie, le spike #4 l'a mesuré) ;
- le fait central de l'ADR 0010 : le runtime v86 épinglé **boote, écrit et franchit sa barrière sans
  isolation**. Si cela cesse d'être vrai, la suite rougit et l'ADR doit être rouvert.

Ce que la suite n'affirme **pas** : un seuil de performance. Un écart mesuré est publié dans
`reports/isolation/cout-isolation-<moteur>.json`, jamais jugé par le harnais.

Un moteur qui ne peut pas porter le runtime rend une **raison typée** plutôt qu'un silence — c'est
ainsi que Firefox et WebKit sont consignés. Le Worker émet un pouls toutes les 250 ms pendant la
mesure, ce qui distingue « le guest ne démarre pas » de « le thread du Worker ne rend plus la main
».

Le protocole fautif que le spike documente est conservé et rejouable — un témoin négatif qu'on ne
peut plus reproduire n'est qu'une anecdote :

```sh
VAULT_MOTEURS=chromium VAULT_ISOLATION_ENTRELACEMENT=non npm run test:isolation
```

Il écrit `reports/isolation/cout-isolation-blocs-<moteur>.json`, distinct du rapport retenu, et le
champ `protocole` nomme le mode employé dans les deux.

Elle est **hors de `npm run check`**, pour les mêmes raisons que `test:vm` : artefacts tiers
téléchargés et vrais guests Linux. `npm run isolation:inventaire` l'accompagne et n'a besoin d'aucun
navigateur : il recense les dépendances à l'isolation dans le code et **dans les artefacts v86
épinglés**, section `memory` du binaire WebAssembly comprise.

### Intégration VM

`tests/vm/durability-barrier.spec.mjs` est la preuve de niveau **intégration VM** du spike #4 : un
guest Linux i386 réel démarre dans un Worker dédié, écrit sur un disque IDE dont le tampon est le
backend de blocs de Vault, puis franchit une barrière de durabilité. La suite affirme deux choses
complémentaires :

- **témoin négatif** — sans le pont de durabilité, le guest classe le disque en `write through` et
  n'émet aucune barrière ; le backend n'en voit aucune ;
- **résultat** — avec le pont, l'ordre écriture → `flush` → acquittement est vérifiable dans le
  journal du backend, barrière par barrière.

Sans le témoin négatif, un test qui ne mesurerait que le cas corrigé ne prouverait pas que la
correction sert à quelque chose.

#### Résilience : arrêts, écritures partielles et rejeu

`tests/vm/resilience-arrets.spec.mjs` est la preuve de niveau **résilience** de #15, et depuis #16
c'est aussi la mesure de la garantie. L'instrument n'a pas changé de nature : il rend observable,
reproductible et classé ce qu'une coupure laisse sur un volume OPFS réel. Ce qui a changé, c'est le
résultat — le taux de coupures laissant une génération VALIDÉE y valait 12,5 %, il vaut 100 % sur
trois graines.

**Le rouge de #16 est dans ce fichier.** Les lignes qui ÉPINGLAIENT les états non atomiques —
`tauxAtomique < 1`, `classes.dechire === 1`, `verdict === corrompu` — sont désormais leurs
contraires. C'est la trace, dans le dépôt, du fait que la garantie a été prouvée par un test qui
échouait sans elle.

**Ce que #16 a changé dans le JUGE, et pas dans la charge.** Le scénario est celui de #15 —
vingt-quatre blocs distincts, une barrière tous les huit —, et la matrice de coupures est identique
point pour point. C'est l'oracle qui a été étendu : il reçoit la SUITE DES GÉNÉRATIONS attendues,
dérivée du scénario, et n'accepte un volume que si les blocs publiés en forment EXACTEMENT une. Sans
cela, 100 % était hors d'atteinte de tout mécanisme — un oracle à deux états classe `melange` toute
génération intermédiaire validée, et la borne valait 50 % / 37,5 % / 37,5 %.

**Un détour instructif, conservé dans les tests.** Cette tranche a d'abord appauvri la CHARGE — huit
blocs réécrits trois fois — pour que toute génération validée soit l'un des deux états que l'oracle
savait juger. `tests/unit/vm-crash-mutation.test.mjs` montre pourquoi c'était faux : à contenu
identique d'une passe à l'autre, un magasin qui acquitte les générations 2 et 3 puis les perd laisse
le même volume qu'un magasin correct. La matrice restait à 100 % et la suite entière restait verte.
**Une preuve qu'aucun mutant ne fait rougir ne prouve rien**, et ce fichier est là pour que la
propriété reste vérifiée : le magasin sain rend 100 %, les mutants tombent.

**Commande.** `npm run test:vm`, projet `chromium` uniquement — la suite ouvre un volume OPFS, que
WebKit Playwright n'expose pas. Le banc est servi à `/vm/resilience.html` et s'exécute aussi à la
main.

**Ce qui coupe.** `src/vm/crash-plan.mjs` tire d'une **graine** entière une séquence déterministe de
points de coupure. Trois genres, disjoints :

| Genre                    | Ce qu'il fait                                                | Faute de `fault-plan.mjs` |
| ------------------------ | ------------------------------------------------------------ | ------------------------- |
| `arret-brutal`           | l'opération visée et toutes les suivantes n'ont pas lieu     | `lost-handle`             |
| `ecriture-dechiree`      | une partie des octets d'un bloc seulement atteint le support | `partial-write`           |
| `coupure-avant-barriere` | les écritures ont eu lieu, la barrière jamais                | `lost-handle` sur `flush` |

Un arrêt brutal ne vise jamais une barrière : ce cas porte un nom à lui, parce que la barrière est
le seul point qui sépare une écriture **acquittée** d'une écriture **durable**. Aucune nouvelle
sorte de faute n'est inventée — le plan de `src/vm/fault-plan.mjs` est réutilisé tel quel, si bien
que c'est le même code de backend qui exécute la panne.

`arret-brutal` nomme l'arrêt du **chemin d'E/S**, combiné à la mort réelle du Worker. Ce n'est ni
une mort de processus, ni une coupure d'alimentation : le processus du navigateur survit, et aucun
cache volatil n'est perdu au passage. C'est précisément pourquoi ce protocole ne peut pas répondre à
la question « une écriture non barriérée survit-elle ? », et pourquoi #16 devra couper plus bas.

Une opération que le scénario n'émet pas n'est **jamais planifiée** — une lecture dans un scénario
qui n'en fait aucune, une barrière n° 4 dans un scénario qui en émet trois —, et une faute qui
serait malgré tout restée non tirée est SIGNALÉE : `FaultPlan#unfired` la remonte, le compte rendu
la publie, et la suite exige que la liste soit vide à chaque point.

Le générateur pseudo-aléatoire est écrit dans le module (mulberry32, 32 bits d'état) ; `Math.random`
n'apparaît nulle part. Une graine au-delà de 2³²−1 est refusée plutôt que tronquée : deux graines
distinctes rejoueraient sinon la même séquence. Même graine ⇒ même séquence, et l'épreuve
`npm run test:vm` le vérifie sur le vrai support en rejouant la matrice deux fois.

**Ce qui arrête.** La page appelle `Worker.terminate()` pendant que le Worker runtime tient encore
le handle exclusif du volume, sans `close()` — qui matérialiserait les écritures en attente — et
sans barrière. C'est une mort réelle de Worker, pas une simulation ; ce n'est pas une mort de
processus (voir ci-dessus). Le Worker qui coupe publie son journal de blocs **avant** de mourir ; un
autre rouvre le volume et le classe. Sous Node, `src/vm/crash-machine.mjs` reproduit la même
sémantique sur le double calibré : `abandon()` reprend l'exclusivité sans jamais fermer.

**Ce qui classe.** `src/vm/crash-oracle.mjs` classe chaque bloc suivi en `ancien`, `nouveau`,
`dechire` ou `corrompu`, et en tire un verdict de volume : `ancien`, `nouveau`, `melange` ou
`corrompu`. L'oracle est le JUGE de #16 : un défaut qui SURESTIME le taux atomique y est plus grave
qu'un faux négatif, et quatre règles l'en empêchent :

- **précondition** : les deux états attendus d'un bloc doivent différer **en chaque octet**, et
  l'oracle le vérifie à chaque appel. Un seul octet commun suffirait à rendre un bloc partiellement
  écrit indistinguable d'un bloc intact — donc à le compter atomique. Avec ancien `[7,7,9,9]` et
  nouveau `[7,7,1,1]`, un support n'ayant écrit que deux octets rend `[7,7,9,9]`, identique à
  l'ancien état ;
- un bloc que l'oracle ne rattache ni à l'ancien état ni au nouveau est `corrompu` **avec
  diagnostic** — l'octet fautif et les deux valeurs attendues — et jamais ignoré ;
- un bloc dont le journal dit que l'écriture a été acquittée **puis franchie par une barrière**, et
  qui rend pourtant l'ancien état, est `corrompu` lui aussi : c'est `SEC-DURABLE-001` lu à l'envers.
  « Franchie » se lit sur l'EXISTENCE d'une écriture antérieure à un acquittement, pas sur la
  dernière écriture du bloc : une génération qui écrit, barre, puis réécrit sans barrière — le
  régime de #16 — laisse bel et bien une version durable, et la perdre reste une violation ;
- **le journal est obligatoire.** `classerVolume` le refuse absent : sans lui la règle ci-dessus est
  inerte et le taux atomique monte sans raison. Un appelant qui ne veut classer que des octets pose
  `sansJournal: true`, le rapport le republie, et « acquitté » et « durable » valent alors `null` —
  inconnus, jamais faux. Le nombre d'entrées consultées voyage jusque dans le compte rendu.

Un bloc déchiré n'est ni l'ancien état ni le nouveau : au niveau du volume il rejoint `corrompu`. Le
compte par classe conserve la distinction.

Que la règle `SEC-DURABLE-001` sache mordre n'est pas déduit de son silence : elle ne se déclenche
sur aucun point de la matrice, et un **témoin négatif** — aux deux niveaux — rejoue un rapport réel
avec un journal trafiqué prétendant qu'un bloc resté à l'ancien état avait été écrit puis barriéré.
Le verdict doit alors passer à `corrompu`. La suite exige en outre qu'au moins un bloc soit durable
dès qu'une barrière a été acquittée.

**Rejeu.** Chaque ligne du compte rendu porte sa graine et son point complet (genre, opération,
rang, octets). Rejouer un point seul se fait depuis le banc :

```js
globalThis.bancResilience.executerPoint({
  graine: 2026,
  index: 0,
  kind: "ecriture-dechiree",
  operation: "write",
  occurrence: 5,
  bytes: 192,
});
```

et la matrice entière par `bancResilience.executerMatrice({ graine: 2026, points: 8 })`.

**L'injecteur ne s'arme pas hors harnais.** `src/vm/crash-harness.mjs` refuse l'armement, sur le
modèle du drapeau `--worker-src-blob` de `tools/serve.mjs` : sous Node, le processus doit porter
`VAULT_HARNAIS_RESILIENCE=mesure-arrets` ; dans un Worker de navigateur, faute d'environnement de
processus, l'appel doit présenter le jeton du harnais, que seul `public/vm/resilience-banc.mjs`
transmet — et seulement au Worker qui coupe. Le refus est figé par
`tests/unit/vm-crash-harnais.test.mjs`, dans son propre processus ; et
`tests/unit/vm-crash-armement.test.mjs` inspecte les sources servies pour que « aucun chemin du
produit n'arme l'injecteur » reste un fait vérifié plutôt qu'une convention de relecture.

**Limites.** Pas de guest v86 dans la boucle : le scénario écrit depuis le Worker runtime sur le
volume OPFS, sans émulateur — la chaîne guest → pont ATA → backend reste prouvée par
`opfs-barrier.spec.mjs` et `opfs-persistence.spec.mjs`, et l'y adjoindre coûterait un boot de guest
par point de coupure. Le vrai Rails coupé en pleine mutation est le scénario Bout en bout
ci-dessous. OPFS impose Chromium. Et surtout : **la coupure reste un `Worker.terminate()`.** Ni le
processus du navigateur ni la machine ne meurent, aucun cache d'écriture volatil n'est perdu. #16
rend une perte de cache volatil incapable de produire un MÉLANGE — les octets non validés sont dans
le journal voisin, et une charge incomplète est écartée à l'ouverture — mais cette propriété-là
n'est PAS mesurée ici, et le protocole qui couperait plus bas reste à écrire.

#### Résilience : ce que la RÉOUVERTURE après coupure mesure, et ce qu'elle tolère (#129)

Entre la mort du Worker qui tenait le volume et la réouverture par le suivant, il y a une fenêtre
que personne ne contrôle : le moteur reprend l'exclusivité des fichiers **à son rythme**.
`rouvrirApresCoupure`, dans `public/vm/resilience-scenarios.mjs`, la traverse selon trois règles qui
sont le contrat du harnais :

- **un refus `VAULT_STORAGE_BUSY` est TOLÉRÉ**, et lui seul — toute autre erreur remonte telle
  quelle. Un banc qui réessaierait sur n'importe quoi finirait par masquer une panne réelle ;
- **l'attente est BORNÉE** : soixante essais espacés de 50 ms, soit trois secondes. Ce n'est pas un
  budget, c'est un garde-fou — il empêche une réouverture impossible de bloquer la suite ;
- **le coût est PUBLIÉ** : `essais` et `attenteMs` voyagent dans le compte rendu, jusque dans les
  relevés joints. Une réussite tardive qui ne se dirait pas serait un succès muet.

**Ce que la suite exige — et ce qu'elle n'exige plus.** Elle exigeait `reouverture.essais === 1`.
C'était vrai par chance, et ça a cessé de l'être : `tests/unit/vm-reouverture-handles.test.mjs`
mesure qu'une session de volume v3 tient **TROIS** handles exclusifs, saisis dans cet ordre et
gardés jusqu'à la fermeture — le volume, son journal de génération `<volume>.gen` (#16), son témoin
de séquence `<volume>.temoin` (#19). Un seul des trois encore tenu suffit à rendre `busy` : la
réouverture n'aboutit donc que lorsque le **plus lent des trois** a été rendu, là où un volume à un
handle ne dépendait que d'un délai. Le run nocturne rougissait deux nuits sur trois avec
`Received: 2` — sur un harnais qui faisait exactement ce pour quoi il est écrit.

L'enveloppe de clé `<volume>.cles` (#21), elle, n'en fait **pas** partie : `supportEnveloppeOpfs`
ouvre et referme son handle à chaque geste, et le banc de résilience ne passe pas par elle.

**Le budget.** `tests/vm/budget-reouverture.mjs` porte `ESSAIS_MAX_REOUVERTURE = 3` — un essai perdu
par handle — et le partage entre `resilience-arrets.spec.mjs` (deux tests, vingt-quatre points sur
trois graines) et `resilience-fraicheur.spec.mjs` (deux plans de panne). Son motif est dans
`docs/quality-attributes.md` : c'est un engagement sur le moteur, pas l'observation d'une nuit. Au
delà, le remède est d'espacer les essais ou de réduire le nombre de voisins tenus, **pas de relever
le plafond**.

Dans la matrice publiée, ce budget d'ordonnancement est vérifié **après** `tauxAtomique`, les
classes et les comptes de verdicts globaux. Un moteur qui dépasserait le budget fait toujours
échouer l'épreuve, mais ne peut plus interrompre son évaluation avant les propriétés de durabilité
qu'elle existe pour mesurer (#130). Le compte rendu complet et le relevé de réouverture sont en
outre joints avant toute assertion.

**Ce qui est mesuré où.** Le nombre de handles et leur ordre d'acquisition sont une propriété de
l'ouvreur, et se mesurent sous Node sur le double calibré — celui-ci rend l'exclusivité sur-le-champ
dans `abandon()`, et ne peut donc rien dire du délai. Le DÉLAI, lui, ne s'observe que sur le vrai
support : c'est le relevé `vm-resilience-reouverture.json` de la suite VM qui le publie, point par
point, avec l'attente réellement subie — `(essais - 1) × attenteMs`.

#### Résilience : combien de temps une récupération prend, et ce qu'elle tient en mémoire

`tests/vm/recuperation-generation.spec.mjs` est la preuve de niveau **résilience** de #91. Elle
existe parce que `docs/quality-attributes.md` demandait depuis toujours que la dernière génération
valide soit retrouvée en ≤ 60 s, et que **rien ne le chronométrait** : aucune épreuve ne mesurait
une récupération, et aucune ne la faisait porter sur une charge réaliste.

Le banc est servi à `/vm/recuperation.html` et s'exécute aussi à la main. Son Worker remplit un
journal de génération sur un volume OPFS réel jusqu'au plafond de charge, valide, **ferme**, rouvre,
et chronomètre `GenerationStore.ouvrir` — deux passes de relecture du journal, la recopie dans le
volume, la barrière, le vidage. C'est le chemin qu'un boot à froid emprunte après une coupure.

**Depuis #196, le banc ouvre EN V4, avec une fraîcheur RÉELLE.** Il déclarait `fraicheur: null` — un
profil délibérément SANS la garde de l'ADR 0019, pour ne mesurer que le journal — jusqu'à ce que
#186 fasse passer `FORMAT_VOLUME_COURANT` à 4 : `formatEcritSousFraicheur` refuse depuis lors
d'écrire une racine sans fraîcheur pour ce format, et le banc rougissait sur `main` sans qu'aucune
CI de PR ne le relève, faute d'être `pull_request` (voir plus bas). Ce profil « sans fraîcheur »
n'existe plus : le chemin du produit (`opfs-volume-ouverture.mjs`) n'a jamais ouvert ainsi, et le
mesurer ne disait plus rien de lui. Le banc ouvre désormais sa propre région d'authentification et
son propre témoin, sur le même contrat que `opfs-generation-voisins.mjs` — ce que cela AJOUTE à la
durée mesurée (le hachage de la région, l'écriture du témoin après chaque racine) est un coût RÉEL
du chemin de production que la mesure précédente ne portait pas. Le relevé republié dans
`docs/quality-attributes.md` compare les deux.

**Ce qu'il ne mesure pas, et qu'il ne faut pas lui faire dire.** La session de préparation FERME
proprement son handle au lieu d'être tuée : ce banc ne prouve aucune sémantique de coupure, c'est
`resilience-arrets.spec.mjs` qui le fait sur le même support. Ici seule la DURÉE compte, et le
journal laissé derrière est octet pour octet le même. Le temps de boot de la VM, lui, est
explicitement hors budget.

**Pourquoi plusieurs granularités.** Un rejeu coûte d'autant plus cher que la charge est découpée
fin : un enregistrement par écriture du guest, au moins une écriture du volume par enregistrement,
et un appel OPFS synchrone se paie en centaines de microsecondes. Le banc mesure donc la MÊME charge
en enregistrements de 64 Kio, de 4 Kio et de 512 octets — ce dernier étant le pire cas, un secteur,
ce qu'une écriture ATA peut valoir. Un profil unique laisserait croire que la durée suit les octets.

**Le témoin hors budget.** Une quatrième série rejoue l'ANCIEN plafond de 64 Mio à la granularité la
plus fine. C'est le relevé qui a fait bouger le plafond, et le garder mesuré est ce qui distingue
une décision d'une opinion. Il n'est volontairement pas confronté au budget : l'y confronter ferait
de cette suite un rouge permanent, et l'en dispenser sans le publier ferait disparaître la raison du
changement.

**Commande.** `npm run test:vm`, projet `chromium` uniquement — la suite ouvre un volume OPFS, que
WebKit Playwright n'expose pas. Le relevé est écrit dans `reports/vm/recuperation-generation.json`
et attaché au rapport Playwright. Compter une vingtaine de minutes : la préparation seule écrit
plusieurs centaines de Mio sur OPFS.

#### Bout en bout : une coupure pendant une mutation Rails

`tests/e2e/coupure-generation-boot-froid.spec.mjs` est la preuve **Bout en bout** de #16. Une vraie
application Rails boote sur un disque OPFS de 512 Mio et le mute ; la page est FERMÉE dès que le
Worker annonce que le guest a écrit au moins huit blocs ET acquitté une barrière, ce qui tue le
Worker avec son handle exclusif — sans `close()`, sans barrière. Ces compteurs sont cumulés : ils ne
garantissent PAS qu'une écriture non validée suit la dernière barrière (#222).

Le boot à froid suivant doit tenir trois choses, et le test les sépare :

1. **le volume s'ouvre** — ni manifeste perdu, ni génération jugée corrompue ;
2. **la récupération DIT ce qu'elle a fait** : dans ce scénario une génération validée doit être
   `rejouee`, avec un nombre d'enregistrements strictement positif. Avant cette récupération,
   `inspect-generation` lit seulement les racines et la taille du journal survivant, sans créer,
   écrire, flusher ni rejouer. Le test compare EXACTEMENT la génération, les enregistrements rejoués
   et les octets écartés à ce constat. Zéro octet écarté n'est accepté que si le journal observé
   n'avait aucune queue non validée ;
3. **l'invariant Rails est conforme**, que l'état retenu soit celui d'avant ou celui d'après.

Le point 2 vaut d'être souligné : sans lui, un boot qui repart de l'état d'avant serait
indistinguable d'un boot qui repart de l'état d'après, et « ancien ou nouveau » redeviendrait une
phrase. La phase `live-couper` du Worker n'injecte AUCUNE faute : elle annonce, et c'est la page qui
coupe. L'injecteur de #15 reste hors du chemin de production.

Le constat structurel n'est pas une authentification : le boot suivant vérifie les sceaux. Les
épreuves de `vm-generation-store.test.mjs` imposent les deux cas (queue nulle et non nulle),
confrontent le constat au vrai récupérateur, et refusent un journal absent ou tronqué.
`journal-apres-coupure.json` et `generation-mesuree.json` publient la mesure brute (#222).

**Commande.** `npm run test:e2e`, job `Reprise MVP`. Préalables : `npm run image:build` et
`npm run vm:fetch`.

#### Le démarrage du runtime, sur les trois moteurs

Depuis #74, `tests/vm/boot-trois-moteurs.spec.mjs` exécute le **Worker runtime du produit** —
contrôle préalable et boucle d'ordonnancement compris — sur **Chromium, Firefox et WebKit**, sous la
CSP servie. Il exige quatre faits sur chaque moteur : la boucle en place est celle de Vault, v86 l'a
réellement empruntée (le nombre de tâches reçues est positif), le compteur de tours a dépassé le
tour unique d'un émulateur abandonné, et le guest a écrit puis franchi sa barrière.

`playwright.vm.config.mjs` donne Firefox et WebKit à ce seul fichier. Ce n'est pas de la frilosité :
les autres épreuves de `test:vm` ouvrent un volume OPFS, que WebKit Playwright n'expose pas — elles
y échoueraient pour une raison déjà mesurée et étrangère à l'ordonnancement. Le scénario du témoin,
lui, tient sur un volume en mémoire.

Coût de l'extension : **+35 s environ** (1,6 min contre 1,1 min sur Chromium seul), essentiellement
les 22 s que Firefox met à atteindre l'invite du guest. Le témoin tourne dans son PROPRE job CI
(`temoin`, « Témoin de démarrage Firefox et WebKit », #243), qui installe Firefox et WebKit ; le job
de la barrière (« Barrière de durabilité du guest ») n'installe que Chromium et joue
`npm run test:vm -- --project=chromium`. Les deux jobs partageaient le même
`playwright install --with-deps chromium firefox webkit`, dont environ 190 paquets système sont ceux
de WebKit : sur un miroir `apt` lent (17 → 19/11/2026, 125 Mo à 67-146 ko/s), cette étape a duré 15
à 33 min et huit jobs de la barrière ont été annulés à leur plafond de 45 min, `test:vm` et
protocole verts pour quatre d'entre eux. La scission ne change ni les épreuves ni leurs seuils ;
elle sépare la preuve de durabilité (Chromium) du fait de compatibilité (le guest démarre sur les
trois moteurs).

**Le chargement du Worker est constaté, pas supposé (#243).** Le banc de `public/vm/` n'annonce «
Worker runtime prêt. » qu'après une réponse du Worker à une sonde
(`public/vm/chargement-du-worker.mjs`). Avant, il l'annonçait dès `new Worker(...)`. Les traces des
nocturnes des 17, 22 et 26/12/2026 montrent la même chose sur la première épreuve de la suite : 0,3
à 0,5 s après son lancement, Chromium annule des requêtes du graphe de modules du Worker
(`net::ERR_NETWORK_CHANGED`) ; le Worker ne charge pas et son événement `error` ne porte aucun
message. Reçu avant la demande du scénario, cet événement était perdu et l'épreuve attendait 300 s ;
reçu après, il était publié comme une « mort du Worker ». Un chargement manqué sans message, ou un
Worker muet après 20 s, est maintenant rejoué, trois tentatives au plus. Chaque rejeu est écrit par
`console.warn` dans la page, donc dans la trace de toute épreuve du banc ; seul le relevé
`boot-trois-moteurs-<moteur>.json` le porte en clair (`chargementDuWorker`, tentatives et motifs),
et seulement quand le scénario a rendu son rapport. L'épreuve n'exige pas une tentative unique — ce
serait remettre dans la suite un fait du moteur étranger au boot du guest. Mesuré sur Chromium le
27/12/2026 : une requête annulée, un 404, une erreur de syntaxe et un export absent donnent tous un
`error` sans message ; les trois derniers sont donc rejoués pour rien, manquent trois fois, et
l'échec final les cite parmi ses causes. Seule une exception à l'évaluation porte un message : elle
n'est pas rejouée. Non mesuré sur Firefox ni WebKit. `tests/vm/chargement-du-worker.spec.mjs`
provoque ces cas avec `page.route`, sans artefact v86 ; `tests/unit/chargement-du-worker.test.mjs`
couvre le module sous Node. Les attentes de « Worker runtime prêt. » ont un délai explicite de 60 s
: le chargement n'est plus absorbé par le délai de l'épreuve. Limite : seul le banc de `/vm/` est
branché sur ce module ; les autres bancs de `public/vm/` créent encore leur Worker sans constater
son chargement.

Un moteur qui ne démarrerait plus fait désormais **rougir la suite**. C'est le changement de nature
apporté par #74 : jusque-là, un moteur qui ne faisait pas battre le runtime était un fait consigné
dans un ADR ; c'est maintenant une épreuve.

Elle **n'est pas rattachée à `npm run check`**, et la raison n'est pas sa durée : les trois épreuves
de barrière tiennent en une vingtaine de secondes, la mesure de premier boot en ajoute une trentaine
et le témoin des trois moteurs une trentaine de plus. La raison est sa dépendance.

`test:vm` exige 9,9 Mio d'artefacts tiers — émulateur, BIOS, image de guest — que `npm run vm:fetch`
télécharge depuis `registry.npmjs.org`, `raw.githubusercontent.com` et `i.copy.sh`. Rattacher la
suite au contrôle obligatoire rendrait toute PR dépendante de la disponibilité de trois hôtes
extérieurs, dont un qui ne publie pas d'empreinte de son côté. Un contrôle bloquant qui rougit parce
qu'un CDN tiers est indisponible n'apprend rien sur la PR.

Elle tourne donc dans un job CI dédié et **non bloquant** (`.github/workflows/vm.yml`), déclenché
manuellement et chaque nuit.

**Depuis #196, elle joue aussi sur toute PR qui touche `src/vm/**`, `public/vm/**`, `tests/vm/**`,
`vendor/v86/**` ou `playwright.vm.config.mjs`** (`on: pull_request: paths:`), en plus du nocturne et
du déclenchement manuel. La raison est la régression que #186 a introduite dans un BANC de cette
suite sans qu'aucune CI de PR ne la relève : le nocturne l'a trouvée un jour après la fusion, et la
règle de ce paragraphe existait déjà pour `main` — elle manquait pour les PR qui touchent exactement
ce que la suite éprouve. Le job reste **NON obligatoire** : rien ne change à sa dépendance aux trois
hôtes tiers ci-dessus, et une PR peut fusionner sans attendre son verdict. Il devient seulement
VISIBLE sur la PR qui le déclenche, au lieu de n'apparaître que sur le nocturne du lendemain.

Depuis #6 elle porte aussi `tests/vm/opfs-persistence.spec.mjs`, donc une preuve de persistance
réelle du produit. Depuis #14 elle porte enfin `tests/vm/opfs-barrier.spec.mjs`, qui démontre sur le
vrai OPFS l'ordre causal write → flush(OPFS réel) → acquittement, le cas du flush retardé (le guest
reste occupé jusqu'à la résolution) et le cas du flush en échec (la commande est abandonnée, rien
n'est acquitté). La condition restante pour rendre `test:vm` bloquante n'est pas la nature de ces
preuves mais leur dépendance : tant que les artefacts viennent de trois hôtes tiers, un contrôle
obligatoire rougirait pour des raisons étrangères à la PR. Le cœur de la barrière durable est donc
aussi prouvé **sans artefact** par `tests/unit/vm-durability-barrier.test.mjs`, rattaché à
`npm run check` : une régression de l'ordre ou de la latence de barrière bloque une PR. La preuve de
niveau navigateur du backend OPFS, elle, **est** également bloquante — elle n'a besoin d'aucun
artefact.

```sh
npm run vm:fetch     # récupère et vérifie les artefacts v86 (empreintes SHA-256)
npm run test:vm
npm run vm:protocol  # protocole de mesure complet sous Node, écrit reports/vm/protocole.json
```

`npm run vm:check` vérifie les empreintes sans réseau et échoue si un artefact manque ou diffère. Il
porte en outre la garde de l'ADR 0010 : un `v86.wasm` déclarant ou important une mémoire WebAssembly
partagée le fait échouer avec le code 2 — voir
[`docs/development.md`](development.md#monter-v86-de-version). Les mesures de référence du spike
sont figées dans [`docs/spikes/0004-backend-de-blocs-v86.md`](spikes/0004-backend-de-blocs-v86.md).

### Application Rails de référence

`npm run app:test` exécute la suite Minitest d'`apps/reference/` dans une image Docker épinglée par
digest (`ruby:3.3.12-slim-bookworm`). Elle couvre le contrat d'invariant, le modèle porteur de
l'UUID, la commande `bin/vault-fixture` — exécutée comme un **processus**, avec ses vrais codes de
sortie —, les deux routes JSON, l'absence de secret et les pragmas de durabilité SQLite.

Deux précautions la rendent opposable :

- **les pragmas sont interrogés sur la connexion réelle**, pas relus dans `database.yml`. Une ligne
  de configuration non appliquée est indiscernable d'une ligne absente ;
- **la commande de fixture est lancée sans `bundle exec`** et sans hériter du `RUBYOPT` du processus
  de test, parce que c'est ainsi que la construction du disque l'appelle. La première construction a
  précisément échoué sur cette différence.

Ce que la suite **n'affirme pas** : le comportement sous i386. Son image est amd64, choisie pour que
la boucle de développement reste en minutes. La preuve i386 est le rôle de `test:vm:reference`, et
d'elle seule.

Elle n'est pas rattachée à `npm run check` : elle exige Docker, que `docs/development.md` ne pose
pas en prérequis du contrôle obligatoire. Elle est exécutée à chaque exécution du contrôle
`Image de référence`, déclenché par toute modification d'`apps/**` ou de la chaîne de construction.

### Boot réel de la VM : `test:vm:reference`

`npm run test:vm:reference` boote **réellement** l'image de référence sous v86, dans Node, sans
instantané, et interroge Rails par le port série. Elle vérifie que la route de santé annonce les
versions du manifeste et que `/vault/invariant` rend le verdict `conforming` avec le digest de pièce
jointe attendu.

Trois règles la gouvernent :

- **elle ne réussit jamais sans avoir booté.** Si le manifeste ou les artefacts sont absents, elle
  se déclare `skipped` avec la raison exacte et la commande à lancer ; elle ne rend jamais un succès
  qui n'a rien mesuré ;
- **un artefact présent mais différent du manifeste est un échec**, pas une indisponibilité : le
  manifeste est la référence versionnée, et booter autre chose que ce qu'il décrit ne prouverait
  rien ;
- **la mesure est publiée**, dans `reports/vm/reference-boot.json` (dossier ignoré par git, archivé
  en artefact de CI).

Elle **n'est pas** rattachée à `npm run check`, et ce n'est pas un compromis de confort : un boot à
froid dépasse les dix minutes, la suite exige Docker et environ un gigaoctet d'artefacts construits,
et `docs/quality-attributes.md` lui accorde explicitement un budget de 15 minutes au p95. La
rattacher ferait passer `npm run check` de deux minutes à plus d'un quart d'heure sur chaque PR, y
compris celles qui ne touchent ni l'application ni l'image.

Sa périodicité est donc la suivante : elle s'exécute à chaque modification de `apps/`, de
`tools/build-reference-image/`, de `tools/vm/` ou de `tests/vm/`, par le contrôle GitHub
`Image de référence`, qui construit l'image puis la boote. Ce contrôle n'est pas obligatoire pour la
protection de branche — sa durée le rendrait bloquant pour des PR qui ne le concernent pas — mais un
échec y est traité comme un échec de `npm run check`.

#### Le banc d'attribution du boot : `tools/mesurer-attribution-boot.mjs`

`test:vm:reference` répond « l'image boote-t-elle et rend-elle l'invariant ». Elle ne répond pas «
d'où vient le temps », et l'[ADR 0005](decisions/0005-qualification-de-la-reprise.md) exige
précisément qu'un gain soit attribuable à une étape « et non à du bruit ». C'est le rôle du banc
ajouté par #66. **Ce n'est pas une épreuve** : il ne réussit ni n'échoue, il mesure, et il n'est
rattaché à aucune commande `npm`.

```sh
# un relevé : cinq boots à froid sur l'image d'artifacts/reference-image/
node tools/mesurer-attribution-boot.mjs --essais=5 --etiquette=avant

# comparer DEUX images, essais entrelacés ; chaque dossier porte son manifest.json
node tools/mesurer-attribution-boot.mjs --essais=5 --etiquette=bootsnap \
  --bras=avant=artifacts/reference-image-avant \
  --bras=apres=artifacts/reference-image

# rejuger un relevé déjà mesuré, sans rien remesurer
node tools/mesurer-attribution-boot.mjs --rejuger=reports/perf/attribution-bootsnap.json
```

Quatre points en gouvernent la lecture :

- **chaque jalon est observé, jamais estimé** — un octet reçu sur le port série, une ligne de
  `guest-init.sh`, une ligne de `puma.log` relayée par le pont, une réponse 200 de `/vault/health`.
  Un jalon jamais atteint reste `null` ;
- **un essai = un processus Node neuf**, pour que la mémoire d'un essai ne pèse pas sur le suivant ;
- **deux verdicts sont publiés côte à côte**, et aucun ne remplace l'autre : le **marginal** (règle
  de #86, |Δp50| contre l'étendue intra-série) borne ce que la campagne entière permet d'affirmer,
  l'**apparié** exploite le fait que l'essai n de chaque bras est joué coup sur coup et n'affirme un
  gain que si toutes les paires vont dans le même sens ;
- **la campagne doit tourner seule.** Une construction Docker concurrente fausse les essais qu'elle
  recouvre ; deux essais du premier relevé de #66 ont dû être jetés pour cette raison.

Les relevés sont écrits dans `reports/perf/` (dossier ignoré par git) et publiés dans
[`quality-attributes.md`](quality-attributes.md).

### Reprise d'une mutation Rails : `test:e2e`

`npm run test:e2e` est le test du **niveau le plus élevé** du dépôt et le scénario de **sortie du
MVP** (#7, `VAULT-PERSIST-001`). Une vraie application Rails boote dans Chromium sur un disque
adossé à OPFS, on ferme la page, son Worker et ses handles, **on coupe le réseau**, et un **boot à
froid** depuis le même volume OPFS la retrouve. Il assemble les acquis sans les réinventer : image
de référence #5, backend OPFS #6, barrière durable #14, console série #54.

Le point technique dur de #7 est d'adosser le disque applicatif de v86 à OPFS **en écriture**. Il
est traité côté données : la phase `prepare` écrit le disque `reference-app.ext4` de l'image #5 dans
un volume OPFS neuf, en flux, sans jamais tenir 512 Mio en mémoire. Ce volume est ensuite servi à
v86 comme `hdb` (`/dev/sdb`) par l'adaptateur de tampon (#4). Le rootfs, lui, reste un tampon en
lecture servi comme `hda`. Les écritures de Rails — SQLite en `synchronous = extra` (#209),
ActiveStorage — atteignent donc réellement OPFS, et leurs barrières `fsync` sont propagées jusqu'au
flush OPFS par le pont de durabilité (#14). Le guest n'a pas de réseau émulé : la vérification passe
par le pont série `@VLT1`.

Le scénario, tel que `tests/e2e/reprise-mutation-boot-froid.spec.mjs` l'affirme :

- **boot à chaud** — Rails répond à `/vault/health`, `/vault/invariant` est conforme, et le journal
  du backend montre des écritures **et** au moins une barrière `flush` acquittée : des octets de
  Rails ont bien atteint OPFS avec une barrière durable, pas seulement un tampon ;
- **fermeture complète** — chaque phase s'exécute dans une **page neuve** ; la fermer ferme son
  Worker et rend le handle OPFS exclusif ;
- **boot à froid hors ligne** — le runtime (wasm, noyau, initrd, rootfs) est acquis pendant que la
  page est en ligne, puis `context.setOffline(true)` **coupe le réseau** — une requête sortante de
  contrôle échoue alors —, et le boot à froid + la vérification s'exécutent **réseau coupé**, depuis
  le runtime en mémoire et le disque applicatif dans OPFS. Le disque applicatif n'est **jamais**
  retéléchargé et toute requête de la page reste sur la coquille locale : la donnée retrouvée ne
  traverse pas le réseau ;
- **aucun instantané mémoire** — il n'existe aucun chemin de snapshot dans le Worker (`get_state` /
  `set_state` de l'adaptateur sont refusés, #4), et chaque reprise est un boot complet mesuré en
  dizaines de secondes, non une restauration instantanée ;
- **persistance byte-exacte** — la pièce jointe ActiveStorage de l'invariant (4096 octets, digest
  SHA-256 connu) est rendue durable et retrouvée à l'identique après chaque boot à froid. La preuve
  porte sur l'état **rendu durable** : la barrière de #14 ne garantit que ce qui a franchi un flush,
  et l'invariant est flushé dès la phase `prepare`. Les écritures de boot non flushées de Rails ne
  sont, elles, pas garanties de survivre — c'est exactement la distinction de `SEC-DURABLE-001` ;
- **≥ 3 reprises**, et un **témoin négatif** : un volume OPFS vide ne rend jamais l'invariant, ce
  qui prouve que la reprise dépend du contenu d'OPFS et non du réseau ou de l'artefact resservi.

Les mesures — temps de reprise p50/p95, mémoire du tas JS, tailles transférées et du volume — sont
écrites dans `reports/e2e/reprise-boot-froid.json` (dossier ignoré par git, archivé en artefact de
CI) et jointes au rapport Playwright. Depuis #60, le rapport porte aussi une **décomposition** du
temps de reprise (`repriseTimeline`, un objet par reprise) : jalons `performance.now()` côté hôte et
repères lus dans le flux série brut du guest (montage de `/dev/sdb`, lancement de Puma, pont série
actif). Chaque durée horodate un événement réellement observé ; un jalon jamais atteint reste
`null`, jamais estimé. Elle sert l'[ADR 0005](decisions/0005-qualification-de-la-reprise.md), qui
montre que le boot de Puma/Rails domine (~79 %) et que le montage OPFS est négligeable (~65 ms). La
cible de `docs/quality-attributes.md` est une reprise p95 ≤ 60 s ; un dépassement n'échoue pas la
suite (il a exigé l'ADR 0005), mais l'absence totale de mesure, elle, serait un échec.

Ce que la suite **n'affirme pas**, délibérément : une mutation **initiée par l'utilisateur au cours
de la session** via HTTP. L'application #5 n'expose que deux routes en lecture (`/vault/health`,
`/vault/invariant`) et aucune route d'écriture ; la « mutation » prouvée est donc l'état persistant
**écrit par Rails** (l'invariant, produit par `bin/vault-fixture create` à la construction, plus les
écritures de boot de Puma, SQLite et ActiveStorage) retrouvé après fermeture complète et boot à
froid. Prouver une écriture utilisateur intra-session — une route de mutation, ou une commande
passée au guest par le pont série — est le sujet d'une issue de suivi.

Elle **n'est pas rattachée à `npm run check`**, pour les mêmes raisons que `test:vm:reference` : un
boot à froid dépasse les dix minutes, la suite exige Docker et environ un gigaoctet d'artefacts
construits (`npm run image:build`) plus les artefacts v86 (`npm run vm:fetch`). Elle tourne dans un
job CI dédié et **non bloquant** (`.github/workflows/reprise.yml`), sur le déclencheur décrit
ci-dessous. Un échec y est traité comme un échec de `npm run check`.

```sh
npm run image:build   # image de référence (#5), Docker requis
npm run vm:fetch       # artefacts v86 vérifiés par empreinte
npm run test:e2e       # scénario complet sous Chromium
```

#### Le déclencheur, et quand la recette complète est EXIGÉE avant fusion (#200)

Jusqu'au 12 septembre 2026, `reprise.yml` se déclenchait sur `pull_request` **par défaut**, donc à
chaque `synchronize` — chaque push touchant `src/vm/`, `public/vm/`, `tests/e2e/`,
`playwright.e2e.config.mjs` ou `tools/serve.mjs`. Le diagnostic du mainteneur (#200) : sur une seule
PR récente, quatre exécutions annulées par `cancel-in-progress` ont consommé près d'une heure avant
le passage complet — une recette de cinquante minutes payée plusieurs fois pour des états
intermédiaires que personne ne fusionne.

**Déclenchement actuel.** À chaque ouverture, réouverture et mise à jour de PR, le job de sélection
lit le diff. Un brouillon à risque connu joue le parcours court et les tests ciblés. Le passage en
revue ou un nouveau commit sur une PR prête à risque lance les huit lots. Une suppression ou un
impact inconnu impose ces lots dès le brouillon. Quand un de ces événements de PR arrive, la
présence du libellé `recette` impose la qualification complète, même sur une PR de texte. Les ajouts
et retraits de libellés ne déclenchent aucune exécution. GitHub Actions permet de choisir les types
d'événements, sans filtre sur le nom du libellé. Les contrôles déjà verts ne valent pas
qualification complète. « Re-run jobs » rejoue l’ancien événement et ne tient donc pas compte d’un
libellé ajouté depuis. Pour forcer la qualification immédiatement, déclencher **Reprise MVP** avec
`gh workflow run reprise.yml --ref <branche>`. Le lancement manuel joue la tête de la branche de la
PR. L’exécution de PR joue la fusion proposée avec sa branche de base.

La nuit et sur déclenchement manuel, la qualification est toujours complète. Les exécutions
obsolètes sont annulées pour la même référence. Voir
[la boucle de validation](#boucle-de-validation).

**Quand elle est EXIGÉE avant fusion** (recommandation du mainteneur, #200, reprise telle quelle) :
`Reprise MVP` reste un contrôle **non bloquant** de la protection de branche — elle ne l'a jamais
été, `npm run check` ne l'appelle pas. Mais le superviseur **attend un passage vert par le nouveau
déclencheur** avant de fusionner une PR qui touche réellement :

- le **runtime** (`src/vm/**`, `public/vm/**`, `public/runtime-worker.mjs`, `public/main.mjs`) ;
- **OPFS** ou le format de volume (le backend de blocs, l'enveloppe, la migration) ;
- les **migrations** de format de volume ;
- les scénarios **E2E** eux-mêmes (`tests/e2e/**`, `playwright.e2e.config.mjs`, `tools/serve.mjs`).

Le plan étend cette obligation aux changements non classés et aux suppressions.

**Un ou deux ouvriers, puis deux LOTS** : ce que la mesure a tranché, en détail (durée, mémoire,
disque, par scénario), vit dans [`quality-attributes.md`](quality-attributes.md), § « Reprise MVP :
un ou deux ouvriers, puis deux lots ». En résumé : deux ouvriers dans UN job restent au-dessus de la
fenêtre visée (41,5 min pour 35-40 min) parce qu'ils se partagent les 4 vCPU d'un seul exécutant, et
chaque scénario en pâtit individuellement. `reprise.yml` répartit donc les scénarios en deux LOTS —
deux jobs, deux exécutants, un ouvrier chacun — plutôt que deux ouvriers dans un seul job :
`migration-volume-versionne.spec.mjs` reste ENTIER dans son lot (voir la fixture
`contexte-persistant.mjs`) et la répartition suit la durée mesurée d'un ouvrier, pas un décompte de
fichiers. L'image de référence est construite une seule fois (job `image`, partagée par artefact
avec les deux lots) et le rapport Playwright de chaque lot (`blob`) est fusionné en un seul rapport
HTML par le job `fusion`, avec les mesures des deux lots, dans le même artefact `mesures-reprise`
qu'avant la scission. Résultat mesuré : 33 min 52 pour le pipeline complet, 10 passed, 0 skipped. Le
paramètre `workers` du déclenchement manuel sert à REJOUER la mesure DANS un lot (par défaut 1, la
valeur retenue) ; il ne change ni le nombre de lots ni leur répartition.

**Un TROISIÈME lot, dédié à la durabilité du commit (#209, revue de la PR #211, constat 1).**
`durabilite-du-commit.spec.mjs` a d'abord rejoint le lot 2 ; la recette du commit e3f63ef
(run 34775718482) a mesuré ce lot à **58 min 23 s pour une borne de 60**, dont 24,2 min pour ce seul
scénario — dix boots de Rails, que la dispersion des exécutants (71 à 118 s par boot selon les
recettes récentes) aurait suffi à faire dépasser. Il a donc son lot, le 3, et sa répétition ×3 par
délai est CONSERVÉE en CI : la preuve du gate de persistance s'y joue entière, chaque nuit. Durées
CI mesurées ou déduites de ce run, un ouvrier par lot : **lot 1 36 min**, **lot 2 ≈ 34 min** (58 min
23 s moins les 24,2 min du scénario), **lot 3 ≈ 26 min** (24,2 min de scénario et la préparation
d'un job). Aucune borne n'est relevée ; le coût est de ≈ 26 min-exécutant de plus par recette, à
durée murale inchangée. Le job `fusion` réunit les trois artefacts `mesures-reprise-lot-*` sans rien
supposer de leur nombre : rapport `blob` et journaux d'espace disque sont nommés par lot.

**Un QUATRIÈME lot, la mise à jour du paquet (#236 T2, ADR 0042).** `mise-a-jour-du-paquet.spec.mjs`
joue, sur la coquille réelle et sous Chromium : un coffre créé sous 1.0.0, une note et une pièce
jointe ; l'origine qui publie 1.1.0 (deux migrations) en gardant 1.0.0 servable ; le bloc « Mettre à
jour l'application » proposé AVANT tout boot ; « Plus tard », qui ouvre le code 1.0.0 (la colonne
n'existe pas) ; la sauvegarde d'abord, puis la mise à jour — migrations jouées, manifeste suivi,
note et pièce relues, colonne présente ; la réouverture après coup, sans rien à rejouer ; les trois
refus avant boot (retour arrière, autre application, origine sans application) ; enfin la sauvegarde
d'AVANT restaurée sur une origine qui sert 1.0.0, où elle s'ouvre. Les descripteurs sont servis par
`context.route`, qui atteint le `fetch` du Worker de confiance (mesuré sous Chromium) : aucun
fichier partagé avec les autres lots n'est touché. Sept ouvertures, quatre boots de Rails dont un
qui migre (Rails chargé deux fois) : il a son lot.

**Un HUITIÈME lot, la version refusée (#563, ADR 0059 § 3).** `version-refusee.spec.mjs` installe
l'application par le relais des distributions dans un coffre épinglé, y écrit une note, puis fait
servir une version non signée. L'application installée démarre à froid, Rails relit la note, le
bandeau dit le refus, et aucun fichier n'est demandé au relais hors le pointeur, le descripteur et
son bundle. Le verdict cryptographique de la version installée est simulé : la CI ne peut pas signer
son image au nom de l'éditeur. Les vrais bundles et les autres refus sont joués sans machine
virtuelle par `tests/browser/distribution-refusee-version-installee.spec.mjs`.

**La coupure ENTRE deux migrations** n'est pas jouée ici mais sur l'image réelle, sous Node, par
`tests/vm/migration-coupee.test.mjs` (`npm run test:vm:reference`) : la graine 1.0.0 bootée sous le
paquet 1.1.0, la machine ARRÊTÉE dans le rappel même qui reçoit la ligne « migrated » de la première
migration ; puis le paquet 1.0.0 sur ce disque — le guest REFUSE de lancer Rails (« REFUS anterieur
… intention=N ») — ; puis 1.1.0, qui REPREND et termine (schéma N, invariant intact). Mesuré le
19/09/2026 : coupure après 1 migration commise sur 2, reprise en 38,5 s, épreuve entière en 3
min 31. Le disque composé est un fichier PAR PAQUET (`reference-hda-composee-<empreinte>.img`) :
deux épreuves qui bootent deux paquets en parallèle recomposaient le même fichier sous le boot de
l'autre.

#### Reprise PAR INSTANTANÉ : `tests/e2e/instantane-reprise.spec.mjs` (#65)

Le second scénario de bout en bout de la reprise. Là où le précédent prouve qu'un **boot à froid**
retrouve les données, celui-ci prouve qu'une **reprise par instantané** rend la même application,
beaucoup plus vite, **et qu'elle s'efface d'elle-même dès qu'elle ne décrit plus l'état présent**.

Six étapes, chacune dans une page NEUVE — fermer la page ferme son Worker et rend le handle OPFS :

1. `prepare` — volume neuf, disque applicatif de #5 écrit dans OPFS en flux ;
2. `live-capturer` — Rails boote, l'invariant est vérifié, puis l'instantané est CAPTURÉ selon le
   protocole de l'ADR 0024 : suspendre, attendre le repos, solder le journal, vérifier qu'il est
   vide, lire la liaison, quiescer, sceller, écrire, rendre le service ;
3. `inspect-volume` + `digest-volume` — le voisin est là, à la taille annoncée, et le clair du
   volume est empreint ;
4. `resume-instantane` — l'instantané est ouvert, restauré, et Rails répond ;
5. `live` — un boot COMPLET écrit et franchit une barrière : l'instantané devient périmé ;
6. `resume-instantane` de nouveau — l'instantané est ÉCARTÉ, RETIRÉ, et le boot à froid s'exécute.

**Trois propriétés sont ASSERTÉES, pas seulement publiées :**

- **l'invariant applicatif est identique** — le verdict ENTIER de `/vault/invariant`, comparé en
  profondeur, pas son seul statut — entre le boot qui capture, la reprise, et le boot à froid ;
- **le clair du volume est identique avant et après la reprise**, et le fichier lui-même n'a pas
  bougé. L'égalité vaut parce qu'elle est **encadrée** : le scénario constate d'abord que la session
  reprise n'a ACQUITTÉ aucune barrière et n'a VALIDÉ aucune génération. Restaurer un état mémoire ne
  touche pas le volume ;
- **un instantané périmé est écarté ET retiré**, avec son motif nommé.

**Ce que le scénario ne compare PAS, et pourquoi.** Le clair du volume entre deux BOOTS COMPLETS. Un
boot Rails réel écrit ses journaux, ses fichiers temporaires et son journal SQLite à chaque
démarrage : deux boots partant du même volume en laissent deux états différents, sans que
l'instantané y soit pour rien. Une assertion qui les comparerait ne mesurerait pas l'instantané —
elle mesurerait le déterminisme de Rails.

**Pourquoi l'étape 5 est un BOOT et non une requête.** L'application de référence a exactement deux
routes, `health` et `invariant`, toutes deux en lecture (ADR 0004). La seule mutation Rails que
cette fixture sache produire est celle qu'un démarrage écrit. Et une session reprise, elle, ne
redémarre pas Rails : elle ne mute presque rien — ce qui est une PROPRIÉTÉ de la reprise, et non un
manque.

##### L'assertion « zéro écriture » a été RETIRÉE, et voici les chiffres (#152)

Jusqu'au 11 septembre 2026, l'encadrement ci-dessus était `counts.write === 0` : « une session
reprise n'écrit rien dans le volume ». **Elle mesurait la mauvaise grandeur**, et trois runs l'ont
montré sur du code qui ne touchait pas ce scénario — 34283481251 tentative 1 (9/09, `25cb8c3`) et
34395610743 tentative 1 (10/09, `e5f8ea0`) ont relevé `counts.write = 21`, exactement 21 les deux
fois.

Ce que le relevé de ces sessions dit : `counts = { mark: 3, ata: 21, write: 21, close: 1 }` —
**aucun `flush`, aucun `flush-ack`** —, et
`generation = { deposeeMaxOctets: 132122, valideeMaxOctets: 0 }`. Le guest a demandé 21 écritures au
pont ; **aucune barrière n'a été acquittée, donc rien n'a été validé.** `counts.write` compte des
APPELS du guest, pas des mutations de l'état validé : un noyau Linux repris en produit à sa guise
(minuterie du journal ext4, cache de pages rejoué, horloge rattrapée depuis le CMOS de l'hôte —
limite 4 de l'ADR 0024).

**L'épreuve porte donc désormais sur ce que l'ADR 0024 promet vraiment** : aucune barrière
acquittée, aucune génération validée, le FICHIER et le CLAIR du volume identiques à l'octet avant et
après. `counts.write` reste **publié comme mesure sans seuil** dans
`reports/e2e/instantane-reprise.json` (`reprise.ecrituresDuGuest`), à côté de `operationsAta`,
`barrieresAcquittees`, `octetsDeposes`, `octetsValides` et de la taille du journal de génération.

**Le journal de génération est mesuré mais PAS confronté**, et c'est délibéré : sa taille après la
session ne dit pas ce que la session a validé, parce que `close()` le tronque à sa zone
d'enregistrements — 8 192 octets avant comme après une session ayant DÉPOSÉ 143 924 octets (mesuré).
Une assertion dessus éprouverait la troncature de la fermeture, pas l'invariant. Ce que l'ADR promet
est ailleurs — l'état VALIDÉ —, et le volume lui-même est le seul endroit où il vit.

**Distribution mesurée en local le 11 septembre 2026** (Windows 11, Chromium, image de référence
construite sur place), cinq reprises consécutives par `--repeat-each 5` :

| Passage | `ecrituresDuGuest` | `barrieresAcquittees` | `octetsValides` | Santé  |
| ------- | ------------------ | --------------------- | --------------- | ------ |
| 1       | 0                  | 0                     | 0               | 239 ms |
| 2       | 0                  | 0                     | 0               | 266 ms |
| 3       | 0                  | 0                     | 0               | 308 ms |
| 4       | 0                  | 0                     | 0               | 454 ms |
| 5       | 0                  | 0                     | 0               | 249 ms |

**Les 21 de la CI ne se sont pas reproduits sur cet hôte**, et c'est dit tel quel plutôt que
contourné : la distribution locale est dégénérée. Ce qui a été prouvé localement l'a été par deux
MUTANTS posés dans `src/vm/boot-de-reference.mjs`, joués chacun sur le scénario complet :

| Mutant | Ce qu'il fait faire à la session reprise                  | Relevé                                                                                                                   | Verdict                                                                            |
| ------ | --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------- |
| **A**  | relit un secteur, le réécrit, **franchit une barrière**   | `ecrituresDuGuest = 21`, `barrieresAcquittees = 1`, `octetsValides = 99 866`                                             | **ROUGE** — « une session reprise n'ACQUITTE aucune barrière » (attendu 0, reçu 1) |
| **B**  | relit et réécrit 21 secteurs, **sans jamais de barrière** | `ecrituresDuGuest = 42`, `operationsAta = 21`, `octetsDeposes = 143 924`, `barrieresAcquittees = 0`, `octetsValides = 0` | **VERT** — FICHIER et CLAIR identiques à l'octet                                   |

Le mutant B est le témoin que l'assertion retirée réclamait : **quarante-deux appels d'écriture et
143 924 octets déposés laissent l'épreuve verte**, parce que rien n'a été validé et que l'état
validé n'a pas bougé d'un octet. Le mutant A est celui qui montre qu'elle sait encore rougir.

**Ce qui reste un défaut, s'il arrive** : `octetsValides > 0`, `barrieresAcquittees > 0` ou une
empreinte qui bouge sous une session reprise. Ce ne serait plus un intermittent d'épreuve mais un
défaut des décisions 3 et 4 de l'ADR 0024, et la note datée de cet ADR le dit.

Le relevé est publié dans `reports/e2e/instantane-reprise.json` et repris dans
[`quality-attributes.md`](quality-attributes.md).

**Sous Windows, ce scénario exige un chemin de sortie COURT.** Le profil de navigateur persistant
vit sous `test-results/`, et Chromium y crée une arborescence profonde : depuis un dépôt cloné dans
un répertoire déjà long, `MAX_PATH` est franchi et OPFS rend `InvalidStateError` sur le premier
`removeEntry`. Le symptôme désigne le stockage ; la cause est le chemin. Le remède est
`npm run test:e2e -- --output=<chemin court>`.

#### DATER un échec de bout en bout : ce que l'artefact contient (#165)

Le
[run 34723827195 de la PR #203](https://github.com/pinfada/railsbox-vault/actions/runs/34723827195)
illustre aussi un silence du banc après un boot réussi : `phaseLive` retirait `fermer` du rapport,
mais conservait la nouvelle fonction `requeteHttp`. Le `postMessage` levait `DataCloneError` ; le
gestionnaire de rejet placé comme second argument de ce même `.then` ne recevait pas cette erreur.
La page attendait donc jusqu'au délai du scénario (25 ou 30 min), puis les lots étaient annulés à 60
min. L'absence de rapports blob à la fin des lots faisait aussi échouer leur fusion. Le parcours
`parcours-page-rails` avait pourtant réussi en 3,2 min dans ce run.

`phaseLive` retire désormais les deux capacités avant de rendre son rapport et l'aiguillage du
Worker utilise un `.catch` après l'envoi : une erreur de clonage est rendue à la requête en attente.
`node --test tests/unit/vm-reference-worker-rapport.test.mjs` exécute les vrais modules du Worker
avec un boot double et un envoi soumis à `structuredClone`. Ses deux épreuves échouent sur
`DataCloneError` avec le code de `a22b4f3`, puis passent avec le correctif ; elles vérifient aussi
que la session est fermée avant la remise du rapport.

Rejeu local du 13 septembre 2026 sur le code de la PR et l'image récupérée de ce run : les 1 778
épreuves unitaires et le lint passent. Sous `VAULT_E2E_EXIGER=1`, les scénarios
`archive-recuperation-inter-origine` (5,2 min) et `enveloppe-rotation-boot-froid` (4,4 min) passent
tous deux, en 9,6 min au total. Ce rejeu ciblé ne remplace pas la recette CI complète des deux lots.

Un scénario de bout en bout dure des minutes, tourne sur un exécutant qu'on ne reverra pas, et
échoue parfois sans que le code ait bougé. **La seule chose qui permette alors d'instruire est ce
qu'il a laissé dans son artefact**, et jusqu'au 11 septembre 2026 il n'y laissait presque rien :

- chaque scénario écrit son `reports/e2e/<nom>.json` à sa **dernière ligne**. Une assertion rouge
  saute cette ligne, si bien que l'artefact d'un run rouge contient le relevé des huit scénarios
  VERTS et **pas celui du neuvième** — vérifié sur les artefacts des runs 34054146291, 34283481251
  et 34395610743, tentatives 1 ;
- un délai de boot joignait à son erreur les **4 000 derniers caractères** de la série du guest. Or
  le mode d'échec de #165 se joue au DÉBUT, entre l'amorce du noyau et le montage du rootfs : les
  deux occurrences ont rendu 4 152 caractères identiques à la numérotation des requêtes près, et la
  fin ne distinguait même pas deux scénarios différents.

Deux fichiers montent désormais dans l'artefact `mesures-reprise`, écrits par
[`tests/e2e/chronologie.mjs`](../tests/e2e/chronologie.mjs) au travers d'une fixture `auto` de
`contexte-persistant.mjs` — donc pour **les neuf scénarios**, sans qu'aucun ait à le demander :

| Fichier                                   | Ce qu'il porte                                                                                                                |
| ----------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `reports/e2e/chronologie-<scénario>.json` | l'ouverture, chaque étape NOMMÉE avec son instant absolu et ses millisecondes depuis le début, l'issue, et le message d'échec |
| `reports/e2e/serie-guest-<scénario>.txt`  | la série série du guest **entière** quand un boot a expiré — amorce du noyau comprise                                         |

**La propriété qui les rend utiles est qu'ils sont déposés à CHAQUE étape**, et non en fin de
scénario : un scénario interrompu en laisse un qui s'arrête exactement là où il s'est arrêté. Les
deux fichiers sont aussi joints au rapport Playwright.

Deux suffixes évitent qu'un relevé en écrase un autre, et ils sont **absents du cas ordinaire** :
`-t2`, `-t3`… pour la deuxième épreuve et les suivantes d'un même fichier (c'est le cas de
`migration-volume-versionne.spec.mjs`, qui porte la chaîne entière ET le palier v3), et `-r2`,
`-r3`… pour les passages d'un `--repeat-each`. Le rang dans le fichier est stable parce que
`fullyParallel: false` fait jouer TOUTES les épreuves d'un même fichier, dans l'ordre, par le MÊME
ouvrier — que la recette en emploie un ou deux (#200) ne change que le nombre de FICHIERS joués en
même temps, jamais l'ordre à l'intérieur d'un fichier. Le relevé porte de toute façon le `titre` de
son épreuve.

**Comment lire une occurrence**, dans cet ordre :

1. `chronologie-<scénario>.json` — `etapes` donne l'étape atteinte et celle qui manque : c'est la
   DATATION, et elle se lit sans dézipper une trace ;
2. `serie-guest-<scénario>.txt` — si le guest n'a jamais répondu, la tête de la série dit où le boot
   s'est arrêté. Une invite `(initramfs)` sans rien avant elle signifie que le **rootfs** — servi
   depuis `artifacts/reference-image/`, jamais depuis le volume — n'a pas été monté. Précédée de
   `Gave up waiting for root file system device` et `/dev/sda1 does not exist`, c'est le délai
   d'attente de l'initramfs qui a expiré : initramfs-tools 0.142 (bookworm) attend
   `max(30, rootdelay)` secondes de l'horloge du guest, qui suit l'horloge murale de l'hôte sous
   v86, si bien qu'un Worker ralenti les consomme sans énumérer `sda` (#165, troisième occurrence
   sur `archive-recuperation-inter-origine`). **`rootdelay=` n'est pas le remède** : le `init` de la
   même version fait d'abord `sleep "$ROOTDELAY"` sans condition, si bien que `rootdelay=120`
   ajoutait 120 s à CHAQUE boot et a fait tomber `tests/vm/migration-coupee.test.mjs` 2 fois sur 2
   (PR #263, 3 octobre 2026). Allonger l'attente sans dormir demande un script `local-top` dans
   l'initrd, donc une refabrication de l'image . **Cause établie le 27/12/2026** : ce n'est pas un
   délai. Le noyau nomme `sda` et `sdb` dans l'ordre où la détection asynchrone de chaque disque se
   termine ; sur une machine ralentie, le disque système reçoit `sdb` et le disque de données, qui
   n'a pas de table de partitions, reçoit `sda`. `/dev/sda1` n'existera donc JAMAIS, quelle que soit
   l'attente — c'est pourquoi les 120 s de l'essai du 16/12 n'ont rien changé. Relevé noyau bavard
   (`ignore_loglevel`) du rejeu local de `portabilite-coquille` : `sd 0:0:0:0: [sdb] 1118208` puis
   `sdb: sdb1 sdb2`, puis `ALERT! /dev/sda1 does not exist`. Depuis, les disques sont désignés par
   leur RÔLE (ADR 0041, note du 27/12/2026) : cette signature ne doit plus se produire, et si elle
   revient, la série porte `[initramfs] racine : aucun disque maitre avec une partition 1` ;
3. `espace-pendant-e2e.jsonl` — mémoire disponible et espace disque de l'exécutant, échantillonnés
   toutes les cinq secondes, à recouper avec les horodatages de la chronologie ;
4. `<scénario>.json` — le relevé complet, quand le scénario est allé jusqu'au bout.

Les étapes nommées sont poussées par le scénario qui les connaît
(`chronologie.etape("reprise", {…})`) et portent ce que l'étape a mesuré : un compte, une empreinte,
un motif de refus. Aucun octet du volume et aucune clé n'y entrent — ces fichiers montent dans
l'artefact public d'un run.

**LIMITE datée, non résolue : le boot bloqué de `portabilite-coquille` (#209, revue de la PR #211,
constat 6).** Le 13 septembre 2026 à 20 h 14 (heure locale, UTC+2), en local et non en CI (run
d'agent `run_20260913_00209_ef4f`, Chromium, image ext4 de la branche), le premier essai de
`portabilite-coquille.spec.mjs` a rougi AVANT toute écriture : le premier boot de la coquille A est
resté `cycle:demarrage-en-cours` pendant les 600 s de son attente, puis le délai du test (2 400 s) a
expiré. Le journal de l'attente compte **133 interrogations du localisateur en 600 s**, soit une
toutes les ≈ 4,5 s au lieu d'au moins une par seconde : le processus de la page ne répondait plus,
et d'autres navigateurs et une VM tournaient alors sur la machine. Rejoué : 2 verts sur 2 le même
soir, puis 3 sur 3 par la revue ; l'image a booté seize fois de plus sans blocage. Il est classé
dans la **même famille que #165** (un boot sans issue, rien de capturé sur le chemin de la
coquille), sans être supposé résolu. Ce qui distinguerait un défaut de l'image d'une saturation de
la machine, à la prochaine occurrence : la chronologie — que ce scénario écrit désormais étape par
étape, avant de jouer chacune — dit si le blocage suit `a-demarrage-demande` (boot) ou une étape
postérieure ; un défaut du disque applicatif se lirait sur un boot SUIVANT dans l'état du disque que
la page d'accueil publie (compteur d'erreurs du superbloc, rejeu du journal, alertes `EXT4-fs` —
`durabilite-du-commit.spec.mjs` l'exige nul à chaque boot), alors qu'une saturation laisse un disque
sain et un rythme d'interrogation effondré. Ce premier boot, lui, montait un disque fraîchement
installé (état `clean`, journal vide) : ni rejeu de journal ni `e2fsck` n'y ont lieu.

**`parcours-utilisateur.spec.mjs`, 14/09/2026 : un figement local, non reproduit, et une limite
datée.** La revue d'intégration de la PR #213 (constat 14) a vu ce scénario rougir une fois en
local, à la tête `e18470e` : la page figée à l'étape 4 sur « Démarrage en cours depuis 50
seconde(s)… 9 signe(s) de vie reçu(s) », puis le délai du test (2 400 s) dépassé, 44,1 min au total.
Trois démarrages du même chemin, lancés par ses propres scripts sur la même machine et la même
image, avaient abouti en 161 et 180 s. Le délai du scénario est maintenant de **900 s**, pour qu'un
blocage échoue vite et laisse sa chronologie et la série du guest. Le scénario corrigé a ensuite été
rejoué **trois fois en local, Chromium, le 14/09/2026 : 3 verts sur 3**, en 192, 180 et 177 s (étape
4, démarrage compris : 158, 146 et 144 s). Le figement n'est pas revenu. Il reste classé dans la
**même famille que #165** (un boot sans issue, aucune trace capturée côté coquille), sans être tenu
pour résolu. Les artefacts de la revue n'ont pas été conservés : il n'y a donc pas de chronologie à
comparer. Le premier jeu corrigé avait rougi en 3 min sur une assertion du scénario lui-même (le
message de révocation sans retrait, constat 15), pas sur un figement.

**WebKit en CI, 15/09/2026 : deux rouges sur trois tentatives de la même tête, sur deux épreuves
différentes (#217).** La tête `0e7514f` de la PR #216 — un commit de test Ruby au-dessus d'une tête
verte — a rougi d'abord sur `tests/apparence/parcours.spec.mjs` (WebKit, `dark-1024`) : la
navigation du second contexte, celui de l'« appareil vierge », n'a jamais reçu `load` en 120 s,
quand le premier contexte avait chargé en 3 s (trace versée dans l'artefact `apparence-parcours`) ;
puis sur `coquille-deverrouillage.spec.mjs` (WebKit, « l'attente est annoncée AVANT ») : la mesure
`annonceApresLeGesteMs` était nulle alors que l'annonce avait été peinte — l'état `indisponible` de
ce moteur revient avant le rappel de peinture qui pose la mesure, et l'épreuve lit le rapport au
premier changement d'état. La troisième tentative a été verte en 20 min 56 s. Aucune reprise
automatique n'a été ajoutée (`retries: 0`, reprises comptées) ; la tête précédente, identique pour
ces épreuves, était verte, et `main` compte douze runs verts sur treize depuis le 12/09. Les deux
causes sont à instruire sous #217 : la première appartient à la famille des navigations bloquées
(#178, récupérées sous Firefox seulement), la seconde est une course de mesure, pas un défaut de
l'annonce.

**Suite du 18/11/2026 : une cause traitée, deux mesurées et non expliquées (#217).** Sous Playwright
1.64.0 (la PR de #231), `coquille-deverrouillage.spec.mjs` attend désormais la mesure
`annonceApresLeGesteMs` (`expect.poll` borné par `DELAI`) au lieu de la lire au premier changement
d'état : la course de mesure, quatre occurrences en CI du 15 au 17/09, est écartée par construction,
sans retirer l'exigence (la mesure doit exister). Quarante exécutions locales WebKit de cette
épreuve : 40 vertes, une seule machine, sans charge, ce qui ne prouve rien sur un exécutant partagé
— la preuve est la lecture du code (`surMesure("annonce")` suit `await peindre()`). Depuis la
troisième revue de la PR #305, cette branche (état `indisponible` sous WebKit) n'est plus atteinte
sous WebKit ≥ 26.6 : l'inventaire y est INCONNU (ADR 0047), le geste est refusé avant toute
dérivation et aucune attente n'est annoncée ; la mesure de l'annonce se joue sous Chromium et
Firefox.

Les deux autres signatures **ne sont pas expliquées** et ne sont pas traitées ici : la navigation
sans `load` du second contexte (`tests/apparence/parcours.spec.mjs`, 15/09, une occurrence en CI) —
0 échec sur 90 exécutions WebKit locales (cinq passes des dix-huit épreuves), le 18/11/2026 — ; et
`coquille-frontiere.spec.mjs` « témoin positif » (`html[data-hostile]` resté `demarrage` après 60 s,
18/11/2026 01:50 UTC, run 44216457749, verte à la relance). Cette dernière a été **reproduite en
local, sous une autre forme** : sur 440 exécutions WebKit de l'épreuve le 18/11/2026 (40 + 120 + 40
sous saturation des quatre cœurs + 300 ; Playwright 1.65.0, x86_64, quatre cœurs), **3 échecs**,
soit ≈ 0,7 %. Un seul a gardé sa trace (`--trace retain-on-failure`, 300 exécutions, 05:58–06:30
UTC) : le `page.goto("/index.html?vue=complete")` de `ouvrirLaCoquille` n'a jamais reçu `load` en 60
s, et la trace réseau montre la requête du document **sans réponse** (statut −1) — le même signe que
la navigation sans `load` du second contexte d'apparence (famille de #178), avant que la coquille ne
démarre. Ce n'est donc PAS la signature du 18/11 01:50 (`data-hostile` resté `demarrage`, page
chargée), et l'attribution à la même cause reste une hypothèse. Non établi : si le document n'a pas
été servi (serveur de l'épreuve) ou pas reçu (réseau du moteur). Aucun `retries` n'est ajouté,
aucune épreuve n'est assouplie ; la mesure est celle d'une machine sans autre charge que la sienne.

#### Le support des scénarios : un profil de navigateur PERSISTANT

Les quatre scénarios de `tests/e2e/` tirent leur contexte de
[`tests/e2e/contexte-persistant.mjs`](../tests/e2e/contexte-persistant.mjs) et non de la fixture
`context` par défaut de Playwright. La raison n'est pas cosmétique.

`browser.newContext()` crée un profil **hors enregistrement** — un profil « navigation privée » —,
et Chromium n'adosse alors **pas OPFS à un disque**. Mesuré sur ce dépôt le 26/08/2026, sonde
d'échantillonnage pendant le scénario d'export :

| Contexte                                     | Écrit dans OPFS | Variation du disque pendant le scénario |
| -------------------------------------------- | --------------- | --------------------------------------- |
| `browser.newContext()` (hors enregistrement) | > 1 Gio         | **< 1 Mio**                             |
| `chromium.launchPersistentContext()`         | > 1 Gio         | **≈ 1,0 Gio**, rendue à la fin          |

Deux conséquences, toutes deux corrigées par le passage au profil persistant.

D'abord, **la preuve portait sur un support qui n'est pas celui du produit**. `VAULT-PERSIST-001`
promet une reprise depuis un volume OPFS, et un utilisateur exécute Vault dans un profil ORDINAIRE,
dont l'OPFS est sur disque. Ce que les scénarios établissaient reste vrai — la donnée survit à la
fermeture de la page, du Worker et des handles — mais elle le faisait contre un support qui n'écrit
rien sur disque, ce qui est une promesse plus étroite que celle affichée.

Ensuite, **le support qui refusait n'était pas celui que l'on mesurait**, et c'est la cause de
l'issue #73 : `FILE_ERROR_NO_SPACE` était rendu pendant que `navigator.storage.estimate()` —
calculé, lui, sur le disque — annonçait **exactement 3 Gio** disponibles, trois refus de suite et
quel que soit l'usage courant. La valeur publiée par `estimate()` est arrondie (une valeur exacte
renseignerait une empreinte de machine) : elle ne décrit pas le support, et ne peut servir de seuil.
Que la ressource épuisée soit la mémoire est l'inférence qui reste — déduite du support et du code
d'erreur, non mesurée directement ; l'ADR 0012 le dit sous « Limites ».

Le même contraste se relit **sur l'exécutant CI**, où l'échantillonnage continu mesure le disque du
runner pendant le job complet : le run `32903478142` (profil hors enregistrement) déplace **0,03
Gio** pendant les scénarios, le run `32907545747` (profil persistant) en déplace **3,03 Gio**. Les
scénarios écrivent enfin ce qu'ils prétendent écrire, là où ils prétendent l'écrire.

Le profil vit dans le répertoire de sortie du test, donc **un par test** : l'isolation entre
scénarios est celle d'avant, et le cloisonnement d'OPFS par origine (ADR 0002) reste celui du
navigateur. Aucune assertion n'a été modifiée pour ce changement.

La décision complète, ses mesures et ses limites — notamment ce qui n'est **pas** affirmé de
Chromium — sont dans l'[ADR 0012](decisions/0012-support-des-scenarios-de-bout-en-bout.md).

#### Empreinte de stockage et diagnostic publié

La suite est de loin la plus gourmande du dépôt, et l'espace qu'elle consomme n'est pas celui du
dépôt : c'est celui du **profil de navigateur**. Chaque scénario écrit dans OPFS un volume
applicatif de 512 Mio ; l'export lui adjoint une archive de la même taille, la migration une
sauvegarde, et la restauration écrit autant sur une **seconde origine**. Il faut compter environ **1
Gio par scénario** en pic, auquel s'ajoutent, sur le disque de l'exécutant, les 927 Mio d'artefacts
de l'image de référence et les couches Docker de sa construction (≈ 2,9 Go mesurés en CI).

Trois mesures partent avec les artefacts du job, et servent à trancher plutôt qu'à supposer :

| Fichier                                | Contenu                                                                                                                                                   |
| -------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `reports/e2e/espace-disque.jsonl`      | une ligne par étape nommée de la recette : espace de chaque point de montage, mémoire de l'hôte, taille des répertoires d'artefacts, occupation de Docker |
| `reports/e2e/espace-pendant-e2e.jsonl` | le même relevé **toutes les cinq secondes pendant** les scénarios — une mesure avant et une après ne disent rien d'une ressource qui s'épuise au milieu   |
| `reports/e2e/export-verifiable.json`   | champ `stockage` : `navigator.storage.estimate()` avant et après l'écriture de l'archive                                                                  |

À quoi s'ajoute le contexte d'un refus : celui d'une `StorageError` — demandé, rendu, errno, offset,
quota, usage — traverse `postMessage` puis `page.evaluate` jusqu'au journal de CI.

Aucune de ces mesures ne conditionne un verdict : elles ne décident rien et ne font jamais échouer
la recette. Elles existent pour qu'un échec de support arrive **nommé et daté**, au lieu d'arriver
sous la forme d'une phrase à interpréter.

### Configuration du lint

`tests/unit/eslint-config.test.mjs` traite `eslint.config.mjs` comme un contrat testable. Il charge
la configuration réelle du dépôt via l'API `ESLint` et lint des sources témoins présentées sous des
chemins **virtuels** — aucun fichier n'est déposé dans l'arborescence — pour vérifier qu'un global
Node est refusé sous `public/` et `src/`, qu'un global DOM est refusé sous `tools/`, `tests/unit/`
et dans un module Worker, et que chaque contexte conserve les siens. La répartition attendue est
décrite dans [`docs/development.md`](development.md).

Cette suite est rattachée à `npm run test:unit`, donc à `npm run check` : son coût est de quelques
centaines de millisecondes et une régression de configuration doit bloquer une PR. `npm run lint`
seul ne le ferait pas, puisqu'un jeu de globals trop large ne produit aucun avertissement.

### Frontière d'origine

`tests/browser/origin-topology.spec.mjs` et `tests/browser/origin-isolation.spec.mjs` sont la preuve
de sécurité de `SEC-ORIGIN-001` (ADR 0002). Elles sont rattachées à `npm run check` plutôt que
périodiques : elles durent moins d'une minute, ne demandent aucune image VM, et une régression de
frontière doit bloquer une PR, pas être découverte à la recette suivante.

Elles exigent **deux serveurs**, donc deux origines réelles ; `playwright.config.mjs` les démarre
tous les deux. Trois précautions les rendent opposables :

- un **témoin positif** en même origine, qui exige que les mêmes tentatives aboutissent ;
- l'**arbitrage depuis la coquille** pour tout ce qui concerne la persistance et l'interception, car
  une sonde applicative ne sait pas dans quelle partition elle a écrit ;
- un troisième résultat `indisponible`, distinct de `bloque`, pour une capacité absente du moteur.

Leurs mesures sont **jointes** au rapport Playwright (`releve-…`, `navigation-…`, `isolation-…`,
`coep-…`), jamais imprimées sur la sortie standard : un relevé brut recopié à chaque `npm run check`
polluerait le journal de toutes les PR. Pour les consulter :

```sh
npx playwright test tests/browser/origin-topology.spec.mjs --reporter=html
npx playwright show-report
```

La CI n'archive le rapport qu'en cas d'échec, ce qui suffit à diagnostiquer une régression : les
mesures de référence du spike sont figées dans `docs/spikes/0035-topologie-origine-de-confiance.md`.

### Frontière entre deux applications

`tests/browser/apps-frontiere.spec.mjs` est la preuve de
l'[ADR 0018](decisions/0018-isolation-entre-applications.md) (#46). Elle mesure ce que deux «
applications » voient l'une de l'autre — OPFS, IndexedDB, `localStorage`, cookies, Web Locks,
`BroadcastChannel`, `Cache Storage`, portée et inscription de Service Worker — dans **trois**
topologies, et elle exige un **quatrième** et un **cinquième** serveur que `playwright.config.mjs`
démarre : une seconde origine applicative sur un autre hôte (`127.0.0.2:4175`) et une troisième sur
le même hôte à un autre port (`localhost:4176`).

Elle est exécutée sur les **trois moteurs** à chaque `npm run check`, par les projets
`frontiere-applications-<moteur>`, pour le motif qui vaut déjà pour la frontière de CSP — une
politique de sécurité ne s'applique pas de la même façon partout — et pour un motif de plus : le
partitionnement du stockage diffère d'un moteur à l'autre, le WebKit mesuré n'exposant pas l'OPFS.

Sa précaution centrale est un **témoin négatif** : sur une même origine avec des préfixes de chemin,
les lectures croisées doivent **aboutir**. Une table d'attentes déclare le résultat de chaque sonde,
et un écart dans les **deux** sens fait échouer la mesure. Sans elle, une sonde cassée passerait
pour une frontière. L'application A est laissée **ouverte** pendant que B sonde : un verrou Web
Locks se relâche avec le contexte qui le tient, et la fermer fabriquerait deux refus gratuits.

Coût mesuré : **32,8 s** de temps mural, trois moteurs compris. C'est plus que le seuil habituel
d'une épreuve de `check`, et c'est assumé : une frontière de sécurité que la suite par défaut ne
vérifie pas est une frontière que personne ne vérifie. `npm run test:spike:apps` l'exécute seule.
Ses relevés sont **joints** au rapport Playwright (`sondes-…`, `depots-…`, `admission-coquille-…`,
`csp-seconde-origine-applicative-…`) ; les mesures de référence sont figées dans
`docs/spikes/0046-isolation-entre-applications.md`.

### Plusieurs moteurs

```sh
npx playwright install firefox webkit
npm run test:browser:moteurs -- chromium,firefox,webkit
```

Le script pose `VAULT_MOTEURS` sans dépendre de la syntaxe du shell. Les épreuves COOP/COEP mesurent
sur tout moteur mais n'assertent que sous Chromium : les écarts constatés sont consignés dans
`docs/spikes/0035-topologie-origine-de-confiance.md`, et la matrice de support reste l'objet de
l'issue #2. La commande reste manuelle : `npm run check` exécute la frontière d'ORIGINE sous
Chromium seulement. La couverture multi-moteurs de la CI passe par `test:compat` et, depuis #52, par
les projets `frontiere-csp-<moteur>` décrits ci-dessous, qui exécutent la frontière de CSP et le
diagnostic du runtime sur les trois moteurs à chaque `npm run check`.

### Frontière de CSP et diagnostic du runtime

`tests/browser/csp-frontiere.spec.mjs` et `tests/browser/runtime-diagnostic.spec.mjs` sont la preuve
de la CSP de la coquille (ADR 0013, #52). Elles sont rattachées à `npm run check` — environ 19 s
mesurées pour les vingt et une épreuves — et exécutées sur **chromium, firefox et webkit** par des
projets dédiés de `playwright.config.mjs`, indépendamment de `VAULT_MOTEURS` : une politique de
sécurité ne s'applique pas de la même façon d'un moteur à l'autre, et l'asserter sur un seul
publierait une garantie que les deux autres ne tiennent peut-être pas.

Depuis #74, `tests/browser/ordonnancement-famine.spec.mjs` les rejoint, et pour la même raison :
elle mesure un comportement d'**ordonnancement** qui diffère d'un moteur à l'autre. Une boucle
serrée de messages de canal — ce que fait la boucle de Vault pendant un boot — affame les minuteries
du Worker sous WebKit (0 intervalle sur 20, `setTimeout` jamais tiré) et pas sous Chromium ni
Firefox (19 sur 20). Les messages venus de la page passent partout. L'épreuve exige que le port ET
une échéance cadencée par la boucle traversent sur les trois moteurs, et fige le comportement des
minuteries moteur par moteur : un moteur qui changerait, dans un sens comme dans l'autre, doit faire
rougir — c'est une hypothèse dont dépend la cadence du chien de garde du runtime.

Elles n'ont besoin d'aucun artefact v86 : le contrôle préalable du Worker runtime précède le
chargement des artefacts, les sondes de CSP n'instancient qu'un module WebAssembly vide, et la sonde
de famine ne démarre aucun émulateur.

Ce qu'elles établissent, dans les deux sens :

- **admis** — `WebAssembly.instantiate` réussit sous la politique servie, et un Worker de l'origine
  vit. Ce sont les témoins positifs : sans eux, un relevé « tout refusé » ne prouverait qu'un banc
  cassé ;
- **refusé** — un Worker `blob:`, un script `blob:`, un script `data:` et un script inline ne
  s'exécutent pas ; et sur une page portant en plus
  `<meta http-equiv="Content-Security-Policy" content="script-src 'self'">`, l'instanciation
  WebAssembly est refusée, ce qui rend `'wasm-unsafe-eval'` falsifiable sans toucher au serveur ;
- **diagnostiqué** — un Worker runtime chargé sans `?use-scheduling-api` rend un
  `VAULT_RUNTIME_WORKER_REFUSED` en quelques secondes, avec la raison exacte du repli, au lieu du
  silence que #52 décrivait.

Un point de méthode qui a coûté une mesure fausse : sous `worker-src 'self'`, Chromium ne lève
**aucune** exception à la construction d'un Worker `blob:` refusé — il rend un objet inerte. Les
sondes mesurent donc le SIGNE DE VIE (un message reçu dans un délai borné) et le journal des
événements `securitypolicyviolation`, jamais l'absence d'erreur.

### En-têtes de durcissement de la coquille

`tests/browser/entetes-durcissement.spec.mjs` est la preuve de niveau navigateur de
l'[ADR 0022](decisions/0022-entetes-de-durcissement.md) (#104). Elle relève trois choses :

- les en-têtes **réellement servis** par les deux origines — la coquille porte `Referrer-Policy` et
  `Permissions-Policy`, l'origine applicative ne les porte pas, et aucune des deux ne porte HSTS ;
- l'**effet** de `Referrer-Policy: no-referrer` sur la seule requête inter-origine que la CSP de la
  coquille laisse sortir : le cadre du territoire applicatif ne porte plus l'origine de la coquille.
  Avant #104, il portait `Referer: http://127.0.0.1:4173/` ;
- son **témoin négatif** : la même manipulation émise depuis un document servi par le rôle `app`,
  qui ne reçoit pas de `Referrer-Policy`, où le `Referer` doit SURVIVRE. Sans lui, une absence ne
  prouverait rien — elle pourrait venir d'une sonde cassée ou d'un moteur qui n'en émet jamais dans
  ces conditions.

Elle est rattachée aux projets **par défaut** de `playwright.config.mjs`, et non à des projets
dédiés à trois moteurs comme les trois frontières précédentes. Ce rattachement n'est pas une
décision de principe, mais la conséquence d'un relevé partiel. #104 n'a pu exécuter que Chromium, et
rattacher l'épreuve à trois moteurs aurait publié une garantie sur deux d'entre eux sans l'avoir
mesurée une seule fois. `VAULT_MOTEURS` l'exécute sur les trois ; l'étendre par défaut demande
d'abord un relevé, en particulier sur le témoin négatif, dont le comportement dépend de la politique
de référent par défaut de chaque moteur. **Travail découvert.**

L'effet de `Permissions-Policy` n'est PAS mesuré : ce qui est éprouvé est qu'elle est servie, sur la
bonne origine et avec la bonne valeur. Le motif est dans l'ADR — caméra et micro échouent de toute
façon sous un navigateur sans tête, si bien qu'une sonde verrait « refusé » avec ou sans l'en-tête
et ne prouverait rien.

### Politique de cache de la publication

C'est la preuve la moins spectaculaire de cette page, et elle illustre bien la règle du **niveau le
plus bas capable de prouver le résultat**. La décision de
l'[ADR 0023](decisions/0023-politique-de-cache-par-nature-d-artefact.md) (#103) est une règle pure —
quelle valeur pour quel chemin — et deux niveaux suffisent à la tenir.

**Unitaire.** `tests/unit/politique-de-cache.test.mjs` tient la décision là où elle est prise :
trois natures d'artefact, trois politiques **distinctes**, la nature décidée par le chemin et le
rôle et non par l'origine, et un chemin délibérément inconnu (`/inconnu/futur.bin`) qui retombe sur
`no-cache` — la table est une liste de cas particuliers autour d'un DÉFAUT, et c'est ce défaut qui
décidera du sort de ce qui sera ajouté au dépôt demain. L'épreuve qui compte le plus est celle qui
garde l'ADR 0022. Pour un rôle donné, deux chemins de nature différente ne diffèrent **que** par
`Cache-Control` — la CSP, COOP, `Referrer-Policy` et `Permissions-Policy` traversent intactes.

`tests/unit/publication-arborescences.test.mjs` tient la traduction en fichier `_headers` :
plusieurs blocs, chacun **complet**, la règle la plus précise qui l'emporte à la relecture par
l'analyseur qui la sert, et **deux cliquets** là où il n'y en avait qu'un. Le premier — l'uniformité
hors la dimension déclarée — refuse encore `compat.html`, dont seule la CSP et le durcissement
divergent ; le second — la fidélité du fichier produit — refuse un `_headers` amputé de son bloc
épinglé, et son texte lui est **injecté** pour que ce refus soit montrable.

Une épreuve mérite d'être lue pour ce qu'elle a coûté : « la comparaison du cliquet bouge si l'on
altère N'IMPORTE LEQUEL des en-têtes gardés ». La campagne de mutation de #103 a relevé que sortir
la **seule** CSP de la comparaison survivait à toute la suite, parce que le seul chemin dissident
que le dépôt sache produire diverge sur trois en-têtes à la fois. L'épreuve altère donc chaque
en-tête seul.

**Chaîne de publication.** `npm run publier:check` en est la preuve haute :
`tools/publier-temoin.mjs` relève la politique **réellement reçue** sur les **deux** origines et les
**trois** natures, par un `fetch` émis depuis la page — donc par la pile réseau du moteur, et non
par le client HTTP du harnais. La nature « épinglage v86 » est relevée sur la COPIE du manifeste
adressée par son empreinte (`vendor/v86/artefacts/MANIFEST-<empreinte>.json`, #123) : elle dérive
d'un fichier versionné, donc elle est publiée même quand `npm run vm:fetch` n'a pas tourné, et son
adresse est **dérivée du manifeste servi** plutôt qu'écrite dans le témoin — si bien que ce relevé
mesure aussi la dérivation. Sans lui, la seule nature dont la règle dépend du chemin ne serait
jamais mesurée sur du HTTP réel. Le verdict refuse en outre un relevé qui ne porterait pas au moins
deux politiques **distinctes**, faute de quoi un témoin vert pourrait n'avoir jamais mesuré ce que
la décision a de propre.

**L'adressage par empreinte a sa propre paire d'épreuves**, depuis #123.
`tests/unit/v86-adresses.test.mjs` tient la forme d'adresse et ses DEUX moitiés — deux contenus
différents ne partagent jamais une adresse, et un contenu inchangé GARDE la sienne à travers une
montée de version. La seconde moitié n'est pas décorative : une adresse dérivée de l'empreinte du
manifeste entier satisferait la première tout en faisant re-télécharger 9,9 Mio pour un octet
changé. Le même fichier refuse, par inspection de source et commentaires dépouillés, tout chemin
d'artefact écrit en dur — sur le modèle de `harnais-portes.test.mjs` —, et exige que chaque chargeur
de v86 importe la dérivation.

`tests/unit/v86-reepinglage.test.mjs` déroule un ré-épinglage complet sur des arbres réels, avec la
vérification d'épinglage et l'inventaire de la PUBLICATION plutôt qu'une réimplémentation :
l'ancienne adresse cesse d'être servie, la nouvelle l'est, l'empreinte de racine de l'ADR 0017
change et le retour arrière la retrouve au bit près. Ses épreuves négatives comptent autant : un
ré-épinglage inachevé, un fichier dont le nom ne correspond pas à ses octets, une collision
d'adresse, un intrus dans un arbre incomplet — et un clone vierge, qui doit rester une INCOMPLÉTUDE
et non une rupture d'épinglage.

**Ce qui n'est PAS mesuré**, et qui est écrit dans l'ADR : aucun effet de cache dans un navigateur —
qu'un moteur garde effectivement un artefact v86 un an, et ne redemande jamais une adresse retirée,
demanderait deux visites séparées et un témoin négatif, un banc que ni #103 ni #123 n'ont construit
(**#125**). Et aucun hébergement réel : un hébergeur qui réécrit `Cache-Control`, comme GitHub Pages
le fait, rendrait la décision inopérante sans qu'aucun cliquet puisse le voir (**#124**).

**Robustesse de la chaîne.** `tests/unit/publication-robustesse.test.mjs` porte, en section L5, le
revers de cette politique : la classe `epinglage-v86` est accordée par **emplacement**, si bien que
tout fichier présent sous `vendor/v86/artefacts/` — répertoire ignoré par git, peuplé par
`npm run vm:fetch` — partirait chez l'hébergeur avec vingt-quatre heures de cache partagé.
`verifierEpinglageV86` confronte donc le manifeste et le disque dans les **deux** sens, et un
fichier non déclaré est un écart d'épinglage (code 5), pas un artefact publié.

### Frontière de l'enveloppe de clé

`tests/browser/enveloppe-frontiere.spec.mjs` est la preuve de niveau navigateur de
l'[ADR 0020](decisions/0020-enveloppe-de-cle.md) (#21). Elle est exécutée sur les **trois moteurs**
par les projets `frontiere-enveloppe-<moteur>`, indépendamment de `VAULT_MOTEURS`, pour le motif des
deux frontières précédentes et pour un motif de plus qui lui est propre : elle mesure ce qui
franchit un `postMessage`, et la sérialisation structurée n'est pas identique d'un moteur à l'autre.

Elle fait tourner l'enveloppe sur l'**OPFS réel**, dans un Worker dédié : créer, ouvrir par clé de
déverrouillage, **relire un secteur connu du volume** sous la clé développée — sans quoi « la clé
s'ouvre » ne dirait pas qu'elle ouvre le bon volume —, remplacer la clé, rouvrir par la neuve,
refuser l'ancienne. Trois assertions de frontière l'accompagnent :

- la **page** n'obtient aucun handle sur `<volume>.cles` : elle reçoit `VAULT_STORAGE_UNSUPPORTED`,
  exactement comme sur le volume depuis #6. Le témoin qui empêche cette épreuve d'être vraie pour de
  mauvaises raisons est dans le même corps : sur un moteur qui porte OPFS, la page VOIT bien l'API ;
- un volume sans enveloppe rend `VAULT_ENVELOPPE_ABSENTE`, jamais `VAULT_ENVELOPPE_CLE_REFUSEE` ;
- **aucune clé ne franchit le port.** Tout ce que le Worker a rendu depuis le chargement de la page
  est conservé et FOUILLÉ, en hexadécimal et en tableau d'octets, à la recherche des clés de TEST.
  La fouille porte son propre témoin — le relevé contient bien quelque chose de reconnaissable —,
  sans quoi une recherche cassée passerait pour une garantie.

Sur un moteur qui ne porte pas OPFS synchrone dans un Worker, la suite n'est pas ignorée : elle
exige un refus typé `VAULT_STORAGE_UNSUPPORTED`. Coût mesuré : environ 17 s, trois moteurs compris.

Le versant APPLICATIF de la même frontière vit dans le spike #35 : une vingtième sonde
(`lecture-enveloppe-coquille`) tente de lire un appât `vault-volume.cles` déposé dans l'OPFS de la
coquille. Le témoin positif exige qu'elle **aboutisse** en même origine ; la topologie retenue exige
qu'elle échoue, comme toute sonde visant la coquille.

### Frontière du déverrouillage

`tests/browser/deverrouillage-frontiere.spec.mjs` est la preuve de niveau navigateur de
l'[ADR 0021](decisions/0021-derivation-des-cles-de-deverrouillage.md) (#22), exécutée sur les trois
moteurs par les projets `frontiere-deverrouillage-<moteur>` pour le motif des trois frontières
précédentes, et pour deux qui lui sont propres : le rendement d'Argon2id compilé en WebAssembly
n'est pas le même partout — Firefox paie six fois le prix de Chromium, mesuré —, et l'extension
WebAuthn `prf` n'est pilotable que sous un seul moteur.

Elle établit quatre choses que Node ne peut pas montrer :

- **l'artefact Argon2 SERVI calcule juste.** Les vecteurs rejouables de la RFC 9106 sont refaits
  dans le Worker par le binaire que le serveur a livré depuis `/vendor/`, sous la CSP inchangée de
  l'ADR 0013 — `'wasm-unsafe-eval'`, qui existait déjà pour v86, et `connect-src 'self'`. Cette
  épreuve-là est exigée des **trois** moteurs : elle ne demande aucun stockage ;
- **une phrase ouvre un volume réel**, relit un secteur connu, et une phrase fausse rend le refus de
  l'ENVELOPPE (`VAULT_ENVELOPPE_CLE_REFUSEE`), jamais un refus du dérivateur ;
- **les trois conduites WebAuthn** sous authentificateur virtuel Chromium, dont l'extension ignorée
  obtenue par transplantation de créance et l'annulation obtenue en coupant la présence simulée ;
- **la sonde de non-persistance**, décrite plus haut, avec son appât.

**Depuis #147, elle en établit deux de plus, sur le moyen de récupération**
([ADR 0025](decisions/0025-moyen-de-recuperation.md)) :

- **le cycle complet de `SEC-RECOVERY-001`** — créer sous une phrase, ajouter le code, révoquer la
  phrase pour qu'il ne reste plus rien d'autre, rouvrir le volume par le code saisi sous une forme
  HUMAINE (minuscules, espaces, `o` pour `0`), recréer un emplacement `phrase` sous une phrase
  neuve, rouvrir sous celle-là. Trois refus y sont mesurés et ne se confondent pas : un second rendu
  du code, un code ÉTRANGER bien formé (le refus de l'enveloppe, indiscernable d'une clé révoquée)
  et un code MAL RECOPIÉ ;
- **la sonde étendue au code.** Elle AFFIRME d'abord le canal de RENDU — le code passe du Worker de
  confiance à la page de la même origine, une fois — puis cherche partout ailleurs quatre formes :
  la chaîne rendue, la même sans tirets, l'hexadécimal des seize octets, l'hexadécimal de leur
  SHA-256. Affirmer le canal avant de mesurer les absences est ce qui empêche l'épreuve d'être verte
  parce que rien n'a été fabriqué.

Le Worker de confiance du banc pose désormais un **catalogue** de dérivateurs (`phrase`,
`recuperation`) plutôt qu'un dérivateur nu ; `webauthn-prf` n'y est pas, parce que
`navigator.credentials` n'existe pas dans un Worker.

Deux détails de la suite valent d'être connus avant de la lire. Le premier : le Worker n'expose PAS
`navigator.credentials`, et une épreuve le MESURE — c'est le fait de plate-forme qui force la
dérivation par passkey à vivre dans le document. Le second : WebAuthn refuse une adresse IP comme
`rpId`, si bien que les épreuves PRF joignent le même serveur par le nom `localhost` au lieu de
`127.0.0.1`. Les deux sont écrits dans la suite, à l'endroit où ils s'appliquent.

Sur WebKit, qui ne porte pas OPFS synchrone dans un Worker, les scénarios de volume EXIGENT
`VAULT_STORAGE_UNSUPPORTED` — jamais un saut silencieux. Coût mesuré, hors mesure de performance :
environ 55 s pour les trois moteurs depuis #147 (30 s avant), la moitié de l'écart tenant aux cinq
dérivations Argon2id que le cycle de récupération paie sur Firefox.

### Démarrage de v86 sous deux CSP : `test:csp`

`tests/csp/ordonnancement-v86.spec.mjs` est le harnais de MESURE qui a tranché l'ADR 0013. Il lève
deux serveurs servant le même contenu, dont la CSP ne diffère que par `worker-src`, et croise les
deux politiques avec quatre configurations du contexte du Worker. Le Worker de mesure
(`public/csp/ordonnancement-worker.mjs`) ne vérifie **aucun** prérequis, délibérément : il démarre
v86 quoi qu'il arrive, pour observer la panne au lieu de la postuler.

Depuis #74, ce Worker n'écrit plus sa propre cale d'ordonnancement : il appelle
`src/vm/scheduling-loop.mjs`, le module livré dans les Workers runtime. Le harnais mesure donc le
code du produit et non une réplique — sans quoi ses relevés pourraient rester verts pendant que la
boucle livrée diverge. Ses deux modes (poser la boucle toujours, ou seulement si le moteur n'expose
pas l'API) restent ce qui distingue les deux dernières lignes de son tableau.

Le fait publié est le compteur de tours de v86 (`session.ticks()`). Figé, la boucle n'a jamais battu
; positif, elle bat et un non-démarrage a une autre cause. Rien d'autre ne sépare ces deux
diagnostics.

Le harnais **n'est pas rattaché à `npm run check`** : il exige les artefacts de `npm run vm:fetch`
et démarre de vrais guests Linux, dont plusieurs atteignent volontairement leur délai de garde.
Compter environ 25 minutes pour les trois moteurs. Il écrit `reports/csp/<moteur>.json`, et il
n'asserte que deux choses — que chaque relevé existe, et qu'au moins le moteur de référence fasse
battre l'émulateur dans la configuration retenue. Un moteur qui ne démarre pas est un fait de
compatibilité, consigné dans l'ADR, pas une régression du dépôt.

### Coût de la boucle d'ordonnancement : `test:rythme`

`tests/rythme/boucle-ordonnancement.spec.mjs` répond à une question que ni `test:vm` ni `test:e2e`
ne posent : remplacer la boucle d'ordonnancement de v86 par celle de Vault (#74) coûte-t-il du temps
de boot à l'image de référence ? Un essai par bras ne peut pas y répondre — sur la machine de
développement, un boot de Rails i386 varie de plus de 15 % d'un essai à l'autre.

Le protocole est celui du spike #41 : le volume applicatif est préparé **une fois** et réutilisé par
les dix boots ; les essais sont **entrelacés** (native, Vault, native, Vault…) pour qu'une dérive de
la machine frappe les deux bras également ; chaque boot part d'une page neuve, donc d'un Worker neuf
et de handles OPFS rendus.

Le bras « native » n'introduit **aucun drapeau dans le code du produit**. Il passe par
`public/vm/reference-worker-boucle-native.mjs`, un Worker de mesure qui importe le Worker runtime en
entier — phases comprises — et retire la boucle posée à l'évaluation du module, avant l'import de
`libv86.mjs`. Il n'est atteignable que par `reference.html?boucle=native`, que seul ce harnais
demande, et son compte rendu porte `boucleOrdonnancement: null` : la bascule ne peut pas passer
inaperçue. La spécification exige d'ailleurs, essai par essai, que chaque bras ait tourné sur la
boucle annoncée — sans quoi une bascule inopérante rendrait dix essais identiques et un verdict
trompeur.

Le verdict est **calculé** et publié dans `reports/rythme/boucle-ordonnancement.json` : l'écart de
p50 entre les deux bras est comparé à l'étendue observée à l'intérieur d'une série. Il ne fait pas
échouer la suite — un écart est un fait à nommer et à décider, pas une régression de code à bloquer.

## Suite de compatibilité

`npm run test:compat` exécute la sonde `src/compat/` dans une page servie par `tools/serve.mjs` puis
dans un Worker dédié de type module, sur les trois moteurs Playwright. Elle utilise une
configuration distincte, `playwright.compat.config.mjs`, pour trois raisons :

- elle vise trois moteurs alors que `test:browser` reste volontairement sur Chromium ;
- elle a besoin d'un serveur servi avec `--cross-origin-isolated`, condition nécessaire pour mesurer
  `SharedArrayBuffer` et `Atomics.wait` ; le harnais de base ne doit pas changer de conditions ;
- elle écrit ses artefacts ailleurs (`test-results/compat`) pour ne pas écraser ceux du harnais.

Son serveur écoute sur le port 4180 et n'est **jamais** réutilisé : un rapport de compatibilité doit
provenir de la page du dépôt, servie avec les en-têtes d'isolation attendus. Si le port est déjà
occupé, la suite échoue immédiatement au lieu de mesurer un serveur étranger.

Ce que la suite affirme :

- le rapport respecte le schéma de `src/compat/capability-contract.mjs`, validé par une fonction
  pure elle-même couverte par `tests/unit/compat-contract.test.mjs` ;
- chaque capacité déclarée reçoit un verdict et un détail non vide ;
- le verdict Vault du rapport est cohérent avec les verdicts de capacités.

Ce que la suite n'affirme pas : **la présence d'une capacité**. Une capacité absente, refusée ou en
erreur ne fait jamais échouer la suite ; elle est enregistrée telle quelle. Seuls un rapport
malformé, une sonde qui plante ou une erreur de page non capturée provoquent un échec.

Chaque exécution écrit `reports/compat/<moteur>.json` (dossier ignoré par git) et attache le même
contenu au rapport Playwright. La CI archive `reports/compat/` en artefact à chaque exécution.

La suite est rattachée à `npm run check` : son coût mesuré est d'environ 20 s. Depuis l'ajout de la
frontière d'origine, l'ensemble de `npm run check` tient en un peu plus d'une minute en local, sous
la limite de 2 min (86 s mesurées en CI le 2026-08-23). Elle exige que les trois moteurs soient
installés (voir `docs/development.md`).

### La sonde AES-GCM-SIV (#185)

`tests/compat/gcm-siv-probe.spec.mjs` s'exécute sous la même configuration et pour une seule raison
: la décision 7 de l'[ADR 0033](decisions/0033-hierarchie-de-cles-derivees-par-domaine.md) demandait
de **constater** l'absence d'AES-GCM-SIV dans WebCrypto plutôt que de la supposer. Elle la demande
de trois façons — nom d'algorithme nu, objet d'algorithme, chiffrement complet —, dans la page et
dans un Worker, et écrit le refus tel qu'il vient dans `reports/compat/gcm-siv-<moteur>.json`.

Elle diffère de la sonde de capacités sur un point, et c'est délibéré : **elle affirme une
absence**. Un moteur qui se mettrait à exposer SIV la ferait échouer, avec le message « le verdict
du spike #185 est à rouvrir ». C'est le signal que la note datée de l'ADR 0033 nomme comme condition
de réouverture, câblé plutôt que confié à une veille. Elle affirme aussi une présence, celle
d'AES-CTR sur un bloc isolé : c'est la primitive dont dépend la seule voie sans dépendance, et le
spike la mesure pour la même raison. Elle n'emploie aucun module de `src/` et ne change pas le
rapport de la matrice.

## Le cycle de vie assemblé (#163, ADR 0030) et le VERROUILLAGE (#169, ADR 0031)

Trois niveaux, et ils ne mesurent pas la même chose.

**Unitaire** — `tests/unit/coquille-cycle-de-vie.test.mjs`,
`tests/unit/coquille-application.test.mjs` et `tests/unit/coquille-verrouillage.test.mjs`. Les
gardes du cycle sont des fonctions PURES de `src/coquille/` — ou, pour la surveillance d'inactivité,
des fonctions à HORLOGE INJECTÉE —, et c'est la condition pour qu'une campagne de mutation les
atteigne : l'ordre des huit étapes, la conduite à la mort du Worker, la sonde de capacités, le
constat d'exclusivité, la lecture du descripteur d'application, et la conduite du verrouillage avec
son délai et ses bornes. Coût : moins d'une seconde, rattaché à `npm run check`.

L'injection de l'horloge n'est pas un ornement : **éprouver un délai de dix minutes sans elle
coûterait dix minutes**. Ce que l'épreuve pilote est le TEMPS, pas la vitesse de la machine qui la
joue, et c'est ce qui rend mesurables les quatre propriétés du déclencheur — jamais armé sur un
coffre non ouvert, les barrières ne comptent pas, les messages du cadre ne comptent pas, un document
caché ne remet pas à zéro.

**Intégration navigateur** — `tests/browser/coquille-cycle-de-vie.spec.mjs` et
`tests/browser/entetes-durcissement.spec.mjs`, sur les **trois moteurs** (`npm run test:cycle`). Ce
qu'ils mesurent et que l'unitaire ne peut pas mesurer : que le relevé publie les étapes datées dans
l'ordre du dossier, qu'un démarrage demandé avant l'ouverture du backend est refusé, qu'un Worker
qui **jette** livre un événement, qu'un Worker **muet** est constaté par la borne de trente
secondes, que le `terminate()` du VERROUILLAGE est la troisième cause, que la coquille se RECHARGE
et revient `verrouille` sans que rien ait été dérivé, et que `Cross-Origin-Opener-Policy` coupe
réellement une relation d'ouverture inter-fenêtres. Coût : environ **40 s par moteur**, dont trente
secondes pour la seule borne du Worker muet — elle ne peut pas être raccourcie sans mesurer autre
chose que ce qu'elle mesure.

**Elles SONT rattachées à `npm run check`**, et cette page disait le contraire : les projets
`cycle-de-vie-<moteur>` figurent dans `playwright.config.mjs`, et `npm run test:browser` —
`playwright test` sans `--project` — les exécute tous. `npm run test:cycle` ne fait que les jouer
SEULS, plus vite, pendant qu'on y travaille. La correction est de #169, qui ajoute du temps réel à
ce gate et n'avait pas le droit de le faire en croyant l'ajouter ailleurs.

**Deux épreuves de plus paient du temps RÉEL, sur DEUX moteurs** (#169) : un coffre laissé se
verrouille tout seul après **une minute** — le délai minimal que la fonction bornée accepte — et un
coffre tenu éveillé par une frappe toutes les six secondes ne se verrouille pas pendant une minute
et demie. Coût : environ **2 minutes 30 par moteur**, sur Chromium et Firefox.

Le motif a changé avec le nombre de moteurs (constat 1 de la revue de sécurité de la PR #174). La
première rédaction n'en jouait qu'un, en écrivant qu'« une minuterie ne dépend pas du moteur »,
pendant que `SECURITY.md` affirmait que le délai était mesuré sur trois : les deux ne pouvaient pas
être vrais ensemble, et c'est le motif qui était faux. Ce qui est mesuré ici est la LIVRAISON
d'événements de document et l'ÉTIREMENT des minuteries — deux comportements de moteur, et la revue
relève des écarts réels de livraison du focus entre les trois. **WebKit reste hors de portée** parce
que rien ne s'y ouvre, donc rien ne s'y arme : c'est la limite du moteur, pas une économie de temps,
et la suite le DÉCLARE. Règle qui en sort, pour cette tranche et les suivantes : **une propriété ne
peut être dite « mesurée sur trois moteurs » que si l'épreuve tourne sur trois moteurs.**

**Ce que cela coûte à la RECETTE, et ce qui en a été fait.** Ces attentes portent le job
`Qualité et tests` de `ci.yml` au-delà de vingt minutes — la dernière recette verte de `main` tenait
en 15 min 08 s —, et une recette annulée sur son plafond ne dit rien de ce qu'elle mesurait. Le
plafond est donc relevé, avec son compte écrit dans le fichier : trente secondes pour le Worker
muet, quarante pour le Worker lent (#163), une minute pour le verrouillage par inactivité et une
minute et demie pour son témoin négatif (#169). Quatre minutes pendant lesquelles rien ne calcule,
et qu'aucune parallélisation ne raccourcit : une borne de temps se paie en temps.

**Le chiffre, corrigé le 9 septembre 2026 (#170).** Cette page annonçait « trente minutes » pendant
que `ci.yml` en portait **vingt-cinq** : la page disait une intention, le fichier tenait la règle,
et c'est le fichier qui décide. Le plafond était alors de **vingt-huit minutes**, et il est écrit
ici tel qu'il était là-bas. Le motif du relèvement est lui aussi une mesure : le dernier run de la
branche de #170 avant que la suite des fins d'onglet entre dans le gate a tenu en **20 min 42 s** —
l'exécutant partagé décide de bien plus que les attentes annoncées —, et cette suite ajoute environ
55 s.

**Le chiffre, relevé de 28 à 36 minutes le 25 novembre 2026 (#299, D1h-b).** Même règle, même motif
: le fichier décide, `ci.yml` porte **trente-six minutes** (`Vérifications du produit`) et elles
sont écrites ici telles qu'elles sont là-bas. La mesure : les projets `reserve-*` (une origine
contrôlable, un navigateur neuf par épreuve, trois moteurs) ajoutent **≈ 3 min** à la suite
navigateur (9 min 06 s pour `--repeat-each=3`, en local). Les runs de la PR ont tenu 23 min 17 s, 25
min 32 s, 27 min 07 s, puis le quatrième a été TUÉ au plafond de 28 min : la suite navigateur avait
rendu (537 passés en 21 min 18 s) et le plafond a coupé `test:apparence`. Le run suivant, au plafond
relevé, a tenu 24 min 29 s. Trente-six minutes laissent huit minutes de marge sur un exécutant qui
varie de quatre, et le plafond mord encore.

**Deux, et pas trois.** Une troisième épreuve vérifiait que la valeur PAR DÉFAUT de dix minutes
n'était pas atteinte plus tôt. Elle a été retirée avant la fusion, et le dire vaut mieux que la
laisser tomber en silence : ce qu'elle affirmait de la CONSTANTE, l'unitaire l'affirme sans attendre
; ce qu'elle affirmait du BRANCHEMENT, le témoin négatif l'affirme mieux — il montre qu'une
minuterie réelle court ET se remet à zéro. Elle coûtait soixante-quinze secondes de plus sur le seul
gate obligatoire, où le temps d'attente d'un projet retarde les quinze autres.

Le délai court est obtenu **en servant le module de verrouillage avec une constante abaissée**, par
`page.route` — le fichier RÉEL du dépôt, une seule constante remplacée par une valeur que
`delaiDInactivite` accepte. Il n'y a aucune interface de réglage dans le produit (YAGNI écrit, ADR
0031 décision 2), donc aucun bouton par lequel une épreuve pourrait l'abaisser : l'interception est
du côté du réseau, là où le produit n'a rien à dire — le même motif que la substitution du Worker
juste en dessous.

Le relevé publié **juste avant le rechargement** est capturé par un `MutationObserver` posé par
`page.addInitScript` et rangé dans `sessionStorage` par l'ÉPREUVE. Son rappel est une microtâche,
donc il précède le `setTimeout` qui porte le rechargement : la capture est **ordonnée par la
plate-forme**, pas gagnée par une course. L'instrumentation appartient à l'épreuve, jamais au
produit — même motif que la sonde d'exfiltration de #162.

Le Worker est tué **par substitution de son module au niveau du réseau** (`page.route`), et jamais
par une poignée exposée par le produit : #162 a retiré le jeton de harnais du chemin de produit, et
lui rendre un `globalThis.tuerLeWorker` rouvrirait cette porte pour la commodité d'une épreuve.

**Bout en bout** — `tests/e2e/reprise-coquille-boot-froid.spec.mjs`, job `Reprise MVP`
(`.github/workflows/reprise.yml`). C'est le premier scénario de `tests/e2e/` qui part de
`public/index.html` au lieu de `/vm/reference.html` : deux origines réelles servies par les deux
rôles de `tools/serve.mjs`, déverrouillage par phrase, installation du disque applicatif, boot de
Rails **dans le Worker de confiance**, VERROUILLAGE par le geste, rechargement de la coquille
observé, instantané constaté PRÉSENT sur l'OPFS réel, page fermée, réouverture par un NOUVEAU geste
— et l'application n'est pas réinstallée : elle reprend l'instantané que le verrouillage a laissé.
Il exige Docker (`npm run image:build`) et les artefacts v86 (`npm run vm:fetch`) ; à défaut il se
déclare `skipped` avec la **condition explicite** qui l'a ignoré, jamais par défaut.

**Durée MESURÉE : 3,1 minutes** en local (4 vCPU, 16 Gio) après #169 — 2,9 minutes avant lui —, et
non les dix qu'une estimation prudente annonçait : le second démarrage ne reboote pas à froid, il
reprend l'instantané que le VERROUILLAGE a scellé. Relevé du 8 septembre 2026 : verrouillage **1
859,5 ms** (dont 1 854,6 ms de capture), boot à froid **114,1 s**, réouverture par instantané **1
038,2 ms** — et l'instantané de 256 Mio est constaté PRÉSENT sur l'OPFS entre les deux. Compter
davantage sur un exécutant partagé ; la marge du job (120 min) les couvre largement.

**Campagnes de mutation** — `node tools/muter-gardes-cycle-de-vie.mjs` : vingt-huit gardes,
vingt-huit mutants tués, table et survivant dans l'ADR 0030.
`node tools/muter-gardes-fins-d-onglet.mjs` : **dix-huit gardes, dix-huit mutants tués**, table dans
l'ADR 0032 — `pagehide` qui tue quel que soit `persisted` et dès que le Worker VIT, `pageshow` qui
ne recharge que restauré, le gel qui ne tue rien, la vérification d'échéance qui ne remet rien à
zéro, le verrouillage par délai qui reste DÛ pendant un boot, et `beforeunload` que rien ne branche.
Quatre de ces mutants viennent de la revue de sécurité de la PR #177.

### Les FINS D'ONGLET : une suite, une configuration, et ce qu'elle ne peut pas mesurer (#170)

`npm run test:fins-d-onglet` — `tests/fins-d-onglet/`, **trois moteurs plus un projet fenêtré**,
environ **1 min**, et **rattachée à `npm run check`**. Elle mesure ce que `pagehide`, `pageshow`,
`visibilitychange`, `freeze`/`resume` et `beforeunload` livrent à la fermeture, à la navigation, au
retour arrière et au gel ; elle éprouve aussi deux propriétés de PRODUIT — un onglet fermé sans
verrouillage laisse un coffre `verrouille` au document suivant, et la coquille ne se recharge pas
toute seule.

**Une configuration à elle, et le motif n'est pas la commodité.** Playwright lance Chromium avec
`--disable-back-forward-cache` : une mesure « jamais restauré » prise sous cet argument mesurerait
l'OUTIL, pas le moteur. `playwright.fins-d-onglet.config.mjs` le retire, **et là seulement** — les
suites ordinaires n'ont aucune raison de payer le non-déterminisme d'un cache de navigation qu'elles
ne mesurent pas. Ce que le harnais retire à chaque moteur est publié avec les chiffres, plutôt que
supposé : Firefox et WebKit, aucun argument.

**Le CANAL d'observation fait partie de la mesure.** Un événement livré à un document qui meurt ne
se lit pas depuis ce document. Trois canaux sont posés ensemble — un document TÉMOIN de la même
origine joint par `BroadcastChannel`, `page.on("console")`, et le document lui-même —, et **aucun ne
suffit seul** : Firefox livre `pagehide` à la fermeture mais le message diffusé pendant celui-ci
n'atteint pas le témoin ; WebKit fait l'inverse et perd la console. Un événement qu'un canal ne
rapporte pas n'est pas « non livré » : il est « non observé par ce canal », et la suite change de
canal avant de conclure.

**Un projet FENÊTRÉ, et c'est lui qui mesure le bfcache.** La première rédaction concluait « aucun
document n'est jamais restauré » ; c'était FAUX, et trois pièges de harnais s'additionnaient
(constat 2 de la revue de sécurité de la PR #177) : l'argument `--disable-back-forward-cache`, le
mode SANS FENÊTRE — où Chromium ne restaure rien et rend `masked`, un refus de dire —, et le
`BroadcastChannel` de la sonde, bloqueur connu du bfcache. Le projet `chromium-fenetre` rejoue donc
les épreuves marquées `@bfcache` avec une vraie fenêtre et un observateur LÉGER ; `ci.yml` lui donne
un affichage par `xvfb-run --auto-servernum`, et **sans affichage le projet n'est pas déclaré et le
DIT sur la sortie standard** — un skip nommé, jamais un silence.

**Ce que la suite NE PEUT PAS mesurer, et ce qui tient à la place.** Le GEL et l'onglet CACHÉ :
`Page.setWebLifecycleState` accepte la commande et ne gèle rien, et `document.hidden` reste faux sur
les trois moteurs. `freeze`, `resume` et le retour à la visibilité tiennent donc par
`tests/unit/coquille-fins-d-onglet.test.mjs`, où l'événement et l'horloge sont injectés, et par les
dix-huit mutants de `node tools/muter-gardes-fins-d-onglet.mjs`. La règle de #169 — « une propriété
ne peut être dite mesurée sur trois moteurs que si l'épreuve tourne sur trois moteurs » — s'applique
ici en sens inverse et avec la même rigueur : **ce qu'aucun moteur ne livre n'est pas décrit comme
mesuré**, et `docs/compatibility.md` écrit « non simulable » avec son motif, jamais une case vide.

**WebKit est DÉCLARÉ `indisponible`** partout où un coffre doit être ouvert — rien ne s'y ouvre —,
et les deux épreuves concernées le publient dans leur relevé au lieu de passer au vert par vacuité.
Les sept autres y tournent pour de bon.

### Le VERT PAR VACUITÉ, et ce qui le ferme

`reprise.yml` a rendu « 8 passed, 1 skipped » sur la première rédaction de #163 : le scénario ignoré
était celui que la tranche livrait, et rien dans le journal ne disait lequel ni pourquoi. Deux
défauts d'un coup, corrigés au même endroit (`tests/e2e/contexte-persistant.mjs`,
`exigerLesPrealables`) :

- la RAISON d'un scénario ignoré est **imprimée** sur la sortie standard, toujours, avec le nom du
  fichier. Un « 1 skipped » sans nom est ce qui a caché le défaut pendant une recette de deux heures
  ;
- sous **`VAULT_E2E_EXIGER=1`**, que `reprise.yml` pose, un scénario ignoré devient un **échec**
  avec la raison en clair. Cette recette construit l'image de référence et récupère les artefacts
  v86 : elle n'a aucune raison de voir un scénario s'ignorer, et un scénario ignoré y est un défaut
  de RECETTE. En local, sans la variable, le `skip` explicite reste — un développeur sans Docker
  doit pouvoir jouer le reste de la suite.

Les NEUF scénarios de `tests/e2e/` passent par cette porte, et pas seulement le nouveau : ils
avaient tous la même condition d'ignorance, donc tous la même exposition.

### Le VERT PAR REPRISE, et ce qu'il coûte (#178)

Le vert par vacuité a une soeur : le **vert par reprise**. La CI jouait avec `retries: 2`, le gate
local avec `retries: 0`, et le rapporteur `github` annonçait « 280 passed, **8 flaky** » sans dire
combien de fois chacune a été jouée. Sur le run 34330037820 (9 septembre 2026, PR #177), la réponse
était **trois fois chacune** : deux échecs, puis un succès à la dernière reprise admise. Les huit
étaient sur Firefox, aucune sur Chromium ni WebKit. Le job avait tenu en 24 min 54 s pour un plafond
de 28 : les reprises mangent la marge, et un jour un peu plus lent le plafond expire sans qu'aucune
épreuve ait échoué pour de bon.

**La règle, posée le 9 septembre 2026.**

1. **Une épreuve reprise n'est pas verte : elle est TOLÉRÉE.** « Flaky » n'est pas un état du
   produit, c'est un aveu du harnais, et un aveu se lit.
2. **Le compte est PUBLIÉ à chaque run.** `tools/compter-reprises.mjs` lit les rapports JSON de
   Playwright (rapporteur ajouté pour cela) et écrit dans le résumé du job le nombre d'épreuves
   reprises, leurs noms, **la suite d'où elles viennent**, leur projet — donc leur moteur — et leur
   nombre d'essais. La suite est lue dans le rapport lui-même (`config.rootDir`), jamais dans le nom
   du fichier passé en argument : une étiquette venue de la ligne de commande pourrait mentir sans
   que rien ne le voie. L'étape tourne en `if: always()`, y compris quand le gate a échoué, où le
   compte est le plus utile. Elle ne rougit jamais : elle publie. L'outil est éprouvé par
   `tests/unit/compter-reprises.test.mjs` sur un rapport à zéro reprise, un à une reprise, un où une
   épreuve a été reprise deux fois, une épreuve restée ROUGE après ses reprises, un `describe`
   imbriqué, deux suites dont chacune est nommée, **trois rapports dont un absent — le résumé dit
   lequel n'a pas été lu** —, et un rapport illisible, qui LÈVE parce qu'une absence de mesure n'est
   jamais un zéro.
3. **Depuis le 12 septembre 2026, `retries` vaut 0 partout, CI comprise.** La frontière fautive est
   maintenant attribuée au suivi de navigation Playwright ↔ Firefox (§ suivant). Sa signature
   mesurée possède un contournement étroit ; toute autre panne redevient un échec au premier essai.
4. **La récupération n'est pas une reprise d'épreuve.** Après 5 s, elle ne s'arme que si Firefox
   répond encore, se trouve exactement à l'URL demandée et annonce un document `complete`. Une
   seconde navigation identique libère alors le suivi bloqué. URL différente, document incomplet ou
   navigateur muet : aucune intervention, le timeout original reste probant.
5. **Chaque récupération est PUBLIÉE.** La fixture ajoute l'annotation
   `navigation-firefox-recuperee` au résultat JSON ; `tools/compter-reprises.mjs` la publie avec la
   suite, l'épreuve, le projet et l'URL. Les trois suites rendent toujours leurs rapports distincts.
   Le même relevé conserve le compte historique des reprises : il doit désormais rester à zéro.

### Le flottement Firefox : frontière attribuée et limite explicite (#178)

Les mesures locales du 9 septembre 2026 ont éliminé quatre causes propres au dépôt. Le 12 septembre,
un rapport amont indépendant a fourni la signature et le contournement qui manquaient. La cause
interne exacte du pilote n'est pas affirmée ; la frontière fautive, elle, est mesurée : la page et
Firefox ont fini, tandis que le suivi de navigation de Playwright attend encore.

**Le relevé de base.** Trois passages de la suite navigateur dans la configuration de
`npm run check` (`retries: 0`), sur `origin/main` : **trois pertes, une par passage**, toutes
Firefox, toutes dans une famille de frontière — `coquille-frontiere.spec.mjs:401`,
`coquille-deverrouillage.spec .mjs:954`, `coquille-frontiere.spec.mjs:269`. Chaque perte est un
`page.goto` qui ne rend jamais la main et emporte les 120 s du délai d'épreuve. Trois passages de
plus avec les trois moteurs sur TOUTES les familles : une perte du même genre, plus sept expirations
systématiques du projet de base `firefox`, que `npm run check` ne joue pas (dont les deux de #168,
corrigées par cette tranche).

**Ce que la cause n'est pas.**

| Hypothèse                                                         | Mesure                                                                                                                                                                                                                                                                                               | Verdict      |
| ----------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------ |
| (a) contention entre moteurs et entre projets                     | les sept projets Firefox joués SEULS perdent 2 épreuves sur 3 passages, puis 2 sur 3 ; en `--workers=1` — un seul navigateur, un seul ouvrier, aucun autre moteur — encore 1 sur 3                                                                                                                   | **éliminée** |
| (b) le `load` d'un document qui encadre une autre origine         | isolé, dix navigations par document : `load` sur `/index.html` en **92–108 ms** sous Firefox contre 86–107 ms sous Chromium ; et deux pertes attendaient `commit`, une troisième un fichier `.txt` statique                                                                                          | **éliminée** |
| (c) le serveur `tools/serve.mjs`                                  | un chien de garde HTTP sur les quatre serveurs, toutes les 250 ms pendant onze minutes : **un seul** ralentissement relevé — 3,1 s sur les quatre à la fois, à la chauffe — et rien au-dessus de 200 ms pendant les pertes ; les traces des expirations montrent les **39 requêtes finies en 3,2 s** | **éliminée** |
| (d) Firefox 153 et le Worker de module tenant un handle synchrone | isolé, dix navigations : `load` sur `/vm/opfs.html` (Worker + handle synchrone) en **45–53 ms**, sur `/vm/enveloppe.html` en 45–54 ms, sur `/vm/budget.html` (aucun Worker) en 37–40 ms                                                                                                              | **éliminée** |

**Ce qui est établi.** La perte est toujours sur Firefox ; c'est toujours un `page.goto` qui ne rend
pas la main dans le délai de l'épreuve ; elle ne dépend ni du `waitUntil` (`load` **et** `commit`
expirent), ni de la cible (document de coquille, document encadrant une origine hostile, fichier
texte statique de 46 octets), ni de la présence des autres moteurs, ni du degré de parallélisme.
Isolée — cinquante navigations réparties sur cinq documents, deux moteurs — elle ne se reproduit
jamais. Le taux tient autour d'**une perte par passage**, quel que soit le nombre d'épreuves du
passage.

**Ce que le flottement COÛTE, mesuré en CI.** Le run 34395610878 (9 septembre 2026, cette tranche) a
été **tué au plafond de vingt-huit minutes**, à 28 min 34 s, pendant `test:fins-d-onglet`. Le compte
publié dit pourquoi : **sept épreuves reprises sur 340**, toutes Firefox, et les sept premiers
essais ont expiré à **120 s chacun** sur `page.goto` — quatorze minutes de temps de test, sept
minutes de pendule sur deux ouvriers. `test:fins-d-onglet`, qui joue avec `retries: 0`, a perdu en
plus une épreuve sur le même geste, à **300 s**
(`page.goto("/index.html", { waitUntil: "commit" })`). La suite navigateur a rendu 19 min 30 s là
où, sans ces blocages, elle en aurait rendu douze et demie.

**La borne de navigation, et ce qu'elle n'est pas.** `navigationTimeout: 60_000` est posé dans
`playwright.config.mjs` et `playwright.fins-d-onglet.config.mjs` — les deux configurations où le
blocage a été mesuré. Ce n'est pas un délai raccourci « pour voir » : une navigation vers un
document servi en local prend une centaine de millisecondes et jamais plus de 487 ms sur cent essais
isolés, et quand le flottement la saisit elle ne prend pas plus longtemps — **elle ne rend jamais la
main**. Soixante secondes valent cent vingt fois la plus lente navigation saine relevée. La borne ne
cache rien : l'épreuve échoue, la reprise est comptée, le compte est publié. Elle empêche seulement
UN blocage du harnais de manger la marge du gate, et ramène un blocage de 300 s à 60.

**Trois runs consécutifs sur le commit final, et ce qu'ils disent.** Le compte est publié dans les
trois, et c'est le but de l'outil ; le reste est un relevé, pas une victoire.

| Run | Durée     | Suite navigateur | Reprises publiées | Verdict                                                      |
| --- | --------- | ---------------- | ----------------- | ------------------------------------------------------------ |
| 1   | 19 min 09 | 14 min 24        | 7 sur 328         | vert                                                         |
| 2   | 19 min 41 | 15 min 18        | 8 sur 328         | vert                                                         |
| 3   | 17 min 28 | 12 min 12        | 2 sur 328         | **rouge** — `fins-d-onglet.spec.mjs:681`, `page.goto` expiré |
| 4   | 20 min 20 | 14 min 00        | 6 sur 328         | **rouge** — `fins-d-onglet.spec.mjs:431`, `page.goto` expiré |

(Le run 4 porte le commit final ; il ne diffère du commit des trois premiers que par cette page.)

Les rouges méritent d'être lus en entier, parce qu'ils sont le fait le plus dur de cette tranche.
Ils ne viennent ni d'une régression, ni d'une épreuve du produit : `test:fins-d-onglet` joue avec
`retries: 0`, et le flottement de #178 l'y a saisi **deux fois sur cinq runs de cette branche** —
`fins-d-onglet.spec.mjs:681` puis `:431`, chaque fois `page.goto: Timeout 60000ms exceeded`, le
geste et le message exacts des trente autres pertes relevées ici. **Le flottement peut donc rendre
le gate ROUGE**, et pas seulement lui manger sa marge : il suffit qu'il tombe sur la seule suite qui
n'a pas de filet. Aucune reprise n'est ajoutée là pour le masquer — ce serait échanger un rouge
honnête contre un vert faux. Ce que la borne change quand même : avant elle, le tout premier run de
cette branche avait perdu `fins-d-onglet.spec.mjs:590` au bout de **300 s**, ce qui prouve que ces
navigations ne sont pas lentes mais SANS FIN, et que les borner ne fabrique aucun faux échec. La À
ce stade, la conséquence était écrite : faute d'attribution, une fusion pouvait être retardée par le
harnais et il fallait relancer. La mesure suivante retire précisément cette ancienne limite.

**La corroboration amont.** L'issue Playwright
[#42183](https://github.com/microsoft/playwright/issues/42183) décrit, sous Firefox et avec un seul
worker, un `page.goto` qui ne se résout plus alors que `readyState` vaut `complete`, que les
événements de chargement ont été reçus et que `page.evaluate` répond. `waitUntil: "load"`,
`"domcontentloaded"` et `"commit"` restent tous bloqués. Une seconde navigation vers la même URL a
libéré les occurrences observées par l'auteur. C'est la même signature que les pertes de #178 :
Firefox seul, document local déjà servi, `goto` seul sans fin, indépendamment du parallélisme et de
`waitUntil`.

**La limite, conservée.** Ce rapprochement attribue le défaut à la frontière Playwright ↔ Firefox,
pas à une fonction précise du pilote : l'issue amont a été fermée sans correctif ni reproducer local
fourni aux mainteneurs. La fixture `tests/support/test.mjs` applique donc le contournement seulement
après une sonde positive des trois faits mesurables (Firefox répond, URL exacte, document complet),
à 5 s — plus de dix fois la navigation saine la plus lente relevée (487 ms). Elle annote et publie
chaque intervention. Si la signature diffère ou si la seconde navigation échoue, l'épreuve rougit ;
les reprises globales ne peuvent plus transformer cette panne en vert.

**La preuve sur la campagne complète du 12 septembre 2026.** Avec `retries: 0`, `npm test` a rendu 1
688 épreuves unitaires vertes puis **329 épreuves navigateur vertes et 20 ignorées par contrat** en
5 min 12 s. Le défaut s'est produit trois fois sur Firefox : deux fois sur `/index.html`, une fois
sur `/vm/deverrouillage.html`. Chaque fois, la sonde a constaté le document complet après 5 s, la
navigation identique a libéré le pilote, l'épreuve a poursuivi sans être rejouée et le journal a
nommé l'intervention. La suite de compatibilité a ensuite rendu 6/6 ; la suite des fins d'onglet,
auparavant capable d'expirer seule à 300 s, a rendu 38 vertes et 2 ignorées par contrat en 2 min 30,
sans récupération. Ce passage démontre à la fois que le contournement mord sur le défaut réel et
qu'il ne dépend pas des reprises globales supprimées.

## Preuve rouge

Pour une implémentation TDD, la PR indique :

- le commit contenant le test avant l'implémentation ;
- la commande exécutée ;
- l'échec attendu et sa cause ;
- le commit qui rend la même commande verte.

Il n'est pas demandé de pousser un état rouge sur `main`. Les PR de documentation, spikes et audits
utilisent leurs preuves propres.

## Données de test

Les tests emploient uniquement des données synthétiques, déterministes et versionnées. Les scénarios
de corruption conservent une graine de reproduction.

La pièce jointe de l'invariant, `apps/reference/invariant/invariant.bin`, est le seul binaire
versionné du dépôt. Elle n'est pas arbitraire : ses 4096 octets sont la concaténation de 128 blocs
de 32 octets, le bloc `i` valant `SHA-256("railsbox-vault-reference/invariant/" + i)`. La règle est
publiée dans `apps/reference/vault-invariant.json` et **réappliquée** par
`apps/reference/test/lib/contract_test.rb`, qui compare le résultat au fichier commité : un octet
modifié dans le dépôt fait échouer la suite, sans qu'il faille faire confiance à une empreinte
recopiée à la main.

## Navigateurs

Chromium reste le moteur du harnais `test:browser`. La matrice de support du produit est établie par
`test:compat` sur Chromium, Firefox et WebKit, et publiée dans
[`docs/compatibility.md`](compatibility.md) avec sa date, son système et ses versions. Le projet
`webkit` de Playwright ne constitue pas à lui seul une qualification Safari : cette limite est
expliquée dans la même page.

### Aucune sortie silencieuse : les épreuves de l'écran « stockage inaccessible » (#231, ADR 0047)

Sous WebKit dans le contexte ÉPHÉMÈRE de la fixture, `getDirectory()` rejette `UnknownError`
(mesuré, voir `docs/compatibility.md`) : la coquille n'offre ni création ni moyen d'ouverture. Les
épreuves qui exigent l'écran de création ne s'y jouent pas. **La règle** : l'exception n'existe que
pour ce contexte, elle est identifiée par la FIXTURE (`browserName`, jamais ce que la page affiche),
et elle est visible au rapport (`test.skip(browserName === "webkit", RAISON)`) avec une épreuve
séparée qui VÉRIFIE l'écran inaccessible. Sous Chromium et Firefox les scénarios sont COMPLETS : si
l'écran devient inaccessible, ils ÉCHOUENT. Deux gardes tiennent la règle :
`tests/unit/epreuves-sans-sortie-silencieuse.test.mjs` (aucun `return` sur ce que la page affiche)
et l'épreuve d'`outils-d-apparence.spec.mjs` (`ouvrir` échoue sur Chromium et Firefox quand le
stockage rejette). Les `test.skip` ajoutés, tous `browserName === "webkit"` : `parcours.spec.mjs` et
`parcours-hierarchie.spec.mjs` d'apparence, `coquille-parcours.spec.mjs` (onze scénarios et la
phrase trop courte), `coquille-deverrouillage.spec.mjs` (la phrase et l'annonce d'attente),
`coquille-premier-clic.spec.mjs`, `coquille-stockage-indetermine.spec.mjs` — leurs pendants WebKit
vérifient l'écran. **Non mesuré sous WebKit** : la création d'un coffre, la reprise d'un coffre
existant, le geste long de #251 ; un contexte WebKit persistant, qui a l'OPFS, le permettrait.
