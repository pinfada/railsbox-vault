# Feuille de route

La feuille de route détaillée vit dans les jalons et issues GitHub.
L'[issue d'index #31](https://github.com/pinfada/railsbox-vault/issues/31) rassemble toutes les
tranches et leur avancement. Ce document fixe l'ordre des preuves et les critères de sortie de
chaque étape.

## 0 — Fondation vérifiable

Le projet possède un harnais automatisé, une matrice de navigateurs explicite et des contrats de
composants suffisamment petits pour commencer les changements en TDD.

Ordre critique : #3 → (#2, #35) → #4 → #5. Le jalon se ferme avec les contrats opérationnels #34 et
les ADR produits par les spikes.

**Clos le 23 août 2026** — ADR 0001 à 0004. Le spike #41, rattaché à ce jalon, a été tranché le 25
août par l'[ADR 0010](decisions/0010-isolation-multi-origine.md) : la distribution n'impose pas
l'isolation multi-origine ; COOP `same-origin` seul reste recommandé sur la coquille, à poser par la
chaîne de publication #45. Reste ouvert : #40 (Safari réel).

## 1 — Persistance locale

Une vraie application Rails modifie son disque applicatif dans le navigateur, le navigateur est
entièrement fermé, puis un boot à froid retrouve ces données. Aucun chiffrement ni snapshot mémoire
ne masque encore les problèmes de cohérence.

Dépendances : #4 et #5. Ordre : #6 → #14 → #7, tandis que #8 et #9 doivent être fermées avant de
qualifier la persistance.

**Clos le 24 août 2026** — la reprise à froid hors ligne est prouvée de bout en bout (#7), l'accès
concurrent (#8) et le budget de stockage (#9) sont fermés. Deux décisions encadrent ce qui n'est pas
encore atteint : l'[ADR 0005](decisions/0005-qualification-de-la-reprise.md) a maintenu le gate de
reprise (60 s) fermé — p95 mesuré 162 s — jusqu'à ce que la voie retenue, #65, soit mesurée sur
l'environnement de référence (gate ouvert le 4 septembre 2026, boot à froid toujours hors budget) ;
et l'[ADR 0006](decisions/0006-conduite-refus-persistance.md) fixe la conduite quand `persist()` est
refusé (#42).

## 2 — Portabilité

L'utilisateur exporte un volume complet, vérifiable et versionné, puis le restaure sur une autre
origine avec la bonne version de l'application et du runtime.

Ordre : #10 → #11 → #12 → #13. La restauration inter-origine applique la topologie arrêtée par
l'[ADR 0002](decisions/0002-topologie-origine-de-confiance.md) : aucun canal implicite ne relie deux
origines, un export traverse la frontière comme un fichier choisi par l'utilisateur, et un
changement d'origine de la coquille est une migration qui exige un export préalable.

**Clos le 25 août 2026** — quatre décisions gelées :
[ADR 0007](decisions/0007-manifeste-de-volume.md) (manifeste versionné),
[ADR 0008](decisions/0008-format-d-archive-d-export.md) (archive vérifiable),
[ADR 0009](decisions/0009-restauration-inter-origine.md) (restauration : vérifier avant d'écrire,
identifier après relecture, ouvreur unique en écriture) et
[ADR 0011](decisions/0011-migration-de-format-et-reprise.md) (migration d'un format au suivant,
preuve exigée avant de muter, reprise depuis un journal). Les quatre scénarios de bout en bout
s'exécutent depuis le 26 août sur un OPFS adossé au disque
([ADR 0012](decisions/0012-support-des-scenarios-de-bout-en-bout.md), #73). Reste ouvert : #45
(chaîne de publication des deux origines), qui n'est pas requis pour ouvrir le jalon 3.

## 3 — Résilience transactionnelle

Les barrières du système invité atteignent le stockage. Les écritures partielles, arrêts brutaux et
corruptions injectées produisent soit l'état validé précédent, soit le nouvel état validé, jamais un
succès silencieux incohérent.

Ordre : #14 → #15 → #16. Le jalon 4 ne fige aucun format chiffré avant #16.

**Clos le 27 août 2026** — #15 a livré l'instrument (injecteur d'arrêts à graine et oracle de
classement, dont la première mesure donnait 12,5 % de coupures atomiques sur OPFS réel) ; #16 a
livré la garantie ([ADR 0014](decisions/0014-generation-transactionnelle.md) : journal d'intention
validé par une racine d'un secteur alternée entre deux pages, récupération nommée à l'ouverture) :
100 % sur trois graines avec un oracle conscient des générations, et boot à froid Rails après
coupure. Auparavant, #52 ([ADR 0013](decisions/0013-csp-de-la-coquille-et-boucle-de-v86.md)) et #74
ont fait battre le runtime sur les trois moteurs sans élargir la CSP. Non mesuré, dit : la perte de
cache volatil (mort de processus) ; suivi #91.

**#65 — l'instantané de reprise, construit et mesuré ; le gate est OUVERT.**
L'[ADR 0024](decisions/0024-instantane-de-reprise.md) pose le voisin `<volume>.instantane` : l'état
v86 chiffré sous la DEK, lié à une génération validée par un unique scellement dont les données
associées sont l'en-tête. Sept refus typés, chacun avec son témoin positif ; une campagne de
mutation qui retire réellement chaque garde, la relance et constate. Mesuré sur le harnais Node :
boot à froid p95 **85,8 s**, reprise par instantané p95 **1,53 s**, instantané **252,3 Mio**,
équivalence de l'invariant applicatif verte **4/4**. Ce relevé n'a PAS ouvert le gate : il ne venait
pas de l'environnement de référence. **Le gate « reprise ≤ 60 s » est ouvert depuis le 4 septembre
2026** sur le relevé du workflow `Mesure de la reprise`, joué sur un exécutant à 4 vCPU et 16 Go —
dix essais après échauffement, reprise p95 **0,84 s**, invariant identique 10/10 —, et sur le
scénario navigateur rejoué par `Reprise MVP` sur le même exécutant (0,27 s de santé, OPFS réel). Il
s'ouvre pour la reprise par instantané seulement : le boot à froid y coûte **125,9 s** p95 et reste
hors budget, ce que [`quality-attributes.md`](quality-attributes.md) écrit à côté du relevé.

## 4 — Volume chiffré

Le format assure confidentialité, authenticité des blocs et intégrité globale des générations. Il
détecte déplacement, rejeu, troncature et mélange de générations. Aucune promesse de production
n'est faite avant revue externe.

Ordre : #17 → #18 → #19 → #20. La revue externe publie constats, sévérité et disposition ; elle ne
simule pas une preuve TDD.

**Entamé le 27 août 2026** — #17 a livré
l'[ADR 0015](decisions/0015-proprietes-cryptographiques-du-format.md) et une spécification
exécutable : modèle de référence WebCrypto, vecteurs figés que #18 et #19 devront reproduire octet
pour octet, un test négatif par menace. Rien n'est chiffré dans le produit avant #18. Le nonce est
tiré aléatoirement — une revue a démontré qu'un nonce dérivé de l'état durable était réémis sur la
reprise réelle du magasin — et les questions laissées ouvertes (AES-GCM-SIV, retour arrière d'un
secteur, ancrage monotone, budget de clé) sont numérotées pour #20.

**#18 livré le 28 août 2026** — le format v3 est dans le produit
([ADR 0016](decisions/0016-format-de-volume-v3-dispositions.md)) : chaque secteur, chaque
enregistrement du journal et chaque racine sont scellés sous la clé de volume avec leur identité
logique en données associées, les vecteurs de l'ADR 0015 sont reproduits octet pour octet par le
chemin de production, la migration v2 → v3 reprend après une coupure à n'importe quelle écriture,
l'archive porte le fichier chiffré tel quel et se restaure sans clé. Deux revues bloquantes ont été
tenues avant la fusion groupée (jamais de `main` à mi-format).

**#19 livré** — [ADR 0019](decisions/0019-fraicheur-du-volume.md) : `SEC-GEN-001` passe de NON
EXERCÉ à **exercé**. Les planchers de séquence et de génération sont désormais PRÉSENTÉS par le
chemin de production — jusque-là les refus de rejeu de #18 étaient du code mort —, la racine scelle
une empreinte de la région d'authentification qui rend détectable le retour arrière d'un SECTEUR, et
un témoin voisin (`<volume>.temoin`) rend détectable le retour arrière PARTIEL du support. Coût
mesuré sur OPFS réel : 339 à 387 ms pour 512 Mio, soit 0,6 % du budget de reprise de l'ADR 0005. Le
retour arrière COMPLET reste **nommé non détecté** — il exige une ancre hors du support, renvoyée à
#23 — et une épreuve le montre plutôt que de l'écrire seulement.

**#20, moitié 1, livrée le 5 septembre 2026** — le dossier de revue existe avant le relecteur :
[`format-de-volume-v3.md`](format-de-volume-v3.md) décrit le format champ par champ, avec ses codes
de refus et ce qu'il ne protège pas ; les vecteurs de disposition sont figés par le chemin de
production et rejoués par un vérificateur indépendant (`node tools/verifier-vecteurs.mjs`,
`node:crypto` seul) ; les questions au relecteur sont numérotées ; `SECURITY.md` est statué au
vocabulaire fermé ; le gabarit de constat et [le registre](revue-externe/registre.md) reçoivent
chaque constat avec sa sévérité, sa disposition et sa preuve — le numéro de la PR, jamais une
empreinte seule. Une **pré-revue adverse interne**, menée depuis le seul dossier puis confrontée au
code, a rendu trois défauts réels du format, chacun contredisant une phrase de la spécification :
#143 (un enregistrement du journal et un secteur partageaient rang et étiquette de domaine) est
corrigé par la PR #146 — étiquette par magasin, journal de génération au format 4 avec rejeu unique
du 3, aucun octet du volume ne bouge ; #142 (un témoin authentique rejoué fabrique un refus
permanent) et #144 (l'alternance des racines garde le point de recul d'une génération sur le
support) sont traités par la PR #153 — #144 corrigé par une règle de conjonction (racine abîmée à
côté d'une racine retenue, sans témoin : refus ; témoin concordant : ouverture et code publié), #142
accepté comme limite écrite, sans changement de format.

**#20, moitié 2, achevée le 12 septembre 2026** — une revue adverse par un agent d'IA distinct des
auteurs a été reçue le 10 septembre sur `aa6be826ad0e14162a9e06e5`. Elle a découvert #181 (CRITICAL,
archive mélangeable) et #182 (HIGH, budget AES-GCM non global), corrigés respectivement par les PR
#184 et #186/#187. Le mainteneur reconnaît le 12 septembre son indépendance factuelle comme tierce
pour #20, sans la présenter comme un audit humain ou de cabinet. Le registre est sans CRITICAL/HIGH
ouvert ; #20 est clos. Les gates d'utilisation restent gouvernés séparément par `SECURITY.md`.

## 5 — Déverrouillage et origine de confiance

Une clé de volume aléatoire est enveloppée par une ou plusieurs clés de déverrouillage. Perte,
rotation, révocation et récupération sont testées. La coquille de confiance est isolée du code
applicatif.

La décision #35 est prise (ADR 0002 : origine distincte pour le document applicatif) et précède les
interfaces persistantes ; #24 en réalise la version complète avant toute levée du gate « données
sensibles ». Ordre des clés : #21 → #22 → #23, avec #25 avant qualification produit.

**#21 livré le 28 août 2026** — l'enveloppe de clé est dans le produit
([ADR 0020](decisions/0020-enveloppe-de-cle.md)) : un quatrième voisin `<volume>.cles` dans
l'origine de confiance, deux pages alternées, jusqu'à huit emplacements portant chacun la clé de
volume enveloppée sous AES-256-GCM avec identifiant de volume, identifiant d'emplacement, version de
format, type et paramètres du dérivateur en données associées — jamais `AES-KW`. Créer, ouvrir,
ajouter, remplacer et révoquer sont atomiques à chaque rang et sous quatre sinistres ; le fichier de
volume reste identique à l'octet après chaque rotation ; une clé révoquée et une clé inconnue
rendent le même refus, au même nombre d'appels AEAD près ; un volume sans enveloppe est refusé par
un code distinct. Les vecteurs figés sont reproduits octet pour octet par le chemin de production,
la frontière tourne sur les trois moteurs, et treize gardes ont été mutées puis tuées — dont une qui
a corrigé le raisonnement de l'ADR au lieu du code. **Deux défauts trouvés par exécution** :
l'alternance de pages laissait une clé révoquée rouvrir l'état précédent, et une écriture déchirée
faisait perdre une clé légitime. Reste : #22 (dérivation d'une KEK), #23 (récupération et révocation
d'urgence), #24 (interface), et l'ancrage monotone hors du fichier, sans lequel un retour arrière
complet ressuscite une clé révoquée.

**#22 livré le 28 août 2026** — une clé de déverrouillage se DÉRIVE désormais d'un geste
([ADR 0021](decisions/0021-derivation-des-cles-de-deverrouillage.md)), et la limite 4 de l'ADR 0020
(« la KEK n'existe que sous harnais ») est levée. Deux dérivateurs à contrat commun rendent une KEK
`CryptoKey` **non extractible** : `phrase`, par Argon2id RFC 9106 calculé par un artefact
WebAssembly VENDU dans le dépôt — empreinte vérifiée avant instanciation ET dans l'inventaire de
publication, vecteurs de la RFC rejoués sur les trois moteurs, NFC appliquée, plancher de coût égal
à la deuxième option recommandée par la RFC (64 Mio, 3 passes, 4 voies), vérifié à l'écriture ET à
la lecture ; et `webauthn-prf`, par l'extension `prf` avec un sel de 32 octets par emplacement,
`signCount` jamais lu. Les deux étirent leur matériau par HKDF-SHA-256 dont l'info lie volume,
emplacement et version. Les quatre conduites sont décidées et mesurées — PRF indisponible à
l'enregistrement, extension ignorée à l'assertion, annulation sans repli ni compteur, type inconnu
refusé sans toucher au fichier —, l'authentificateur virtuel Chromium rejoue les trois premières, et
une sonde fouille les six stockages de l'origine et les deux sens du port. **Vingt-trois gardes
mutées, vingt-trois tuées**, dont cinq seulement après avoir écrit l'épreuve qui manquait.
**Mesuré** : 364 ms (p50) sur Chromium, 324 ms sur WebKit, **2 136 ms sur Firefox** — près de six
fois le prix pour le même travail, ce qui appelle un travail d'interface (#24) et non un abaissement
du coût. Reste : #23 (récupération, second moyen, révocation d'urgence), #24 (interface de
déverrouillage), #25 (verrouillage), et toujours l'ancrage monotone hors du fichier.

**#23 raffiné le 5 septembre 2026** et scindé en trois tranches ordonnées : #147 (un moyen de
récupération — un code généré, rendu une seule fois, qui ouvre un volume dont aucun autre moyen ne
subsiste), #148 (la révocation d'urgence — retirer tous les emplacements sauf le sien, en une
version et une barrière), #149 (transporter la capacité d'ouvrir — une enveloppe de récupération
seule dans l'archive, par ADR de révision de la décision 6 de l'ADR 0020, et une ancre de fraîcheur
tenue par l'utilisateur). Constat de fond relevé par cette Definition of Ready : une archive v3
restaurée sur un autre appareil donne aujourd'hui un volume que personne n'ouvre, parce qu'aucun
module d'export ou d'import ne connaît `.cles` — le gate « portabilité » est prouvé pour un volume
v2 seulement, jusqu'à #149.

**Au 16 septembre 2026 — le parcours utilisateur (épique #195) est sur `main`, sauf son gate
humain.** Après #24 et #25, la coquille portait tous les gestes sans guider personne. L'épique #195
les a ordonnés en quatre tranches, toutes fusionnées : **P1** (#192,
[ADR 0038](decisions/0038-servir-l-application-dans-le-cadre.md)) sert la page Rails réelle dans le
cadre par un Service Worker de l'origine applicative et un troisième canal du Worker de confiance ;
**P2a** (#207, [ADR 0039](decisions/0039-sauvegarder-restaurer-revoquer-depuis-la-coquille.md))
branche sauvegarder, restaurer et révoquer dans la coquille, sous une seule identité de coffre ;
**P2** (#193, [ADR 0040](decisions/0040-le-parcours-est-un-ordre-pas-une-decision.md)) en fait neuf
étapes, un écran à la fois ; **P3** (#194, [direction visuelle](direction-visuelle.md)) les met en
forme, accessibilité et apparence mesurées sur trois moteurs. L'épique ne se ferme que par une
relecture non technique (`docs/parcours/relecture-p2.md`) par une personne que le mainteneur désigne
: c'est sa décision, pas une tranche.

La revue de P2 a trouvé **#214** (CRITICAL) : un second « créer un moyen de récupération » rendait
un code qui n'ouvrait rien, parce que l'ouverture prenait le PREMIER emplacement de type 4 et
dérivait le code sous le mauvais sel. Le 16 septembre, après un défi d'architecture, la décision est
d'**élargir** : plusieurs codes sont admis (l'ADR 0025 le permettait déjà, dix au plus), et
l'ouverture par code les essaie tous, sans court-circuit, sans refus neuf et sans toucher `src/vm/`
— la PR #219 est en recette. Remplacer le code a été écarté (il périmait la clé retenue quand c'est
le code qui a ouvert), « révoquer puis créer » aussi (il détruisait la passkey). Suite ordonnée :
#215, #217, #218 (retirer un code perdu sans détruire la passkey), #220 (`emplacementADeriver` exige
l'identifiant dès qu'un type est porté deux fois), #191, #197, #210, #212.

**#239 clos le 19 septembre 2026** (PR #244, 00 h 14 UTC, `main` `6e38781`) — le parcours quotidien
existe : l'accueil d'un coffre déjà installé est l'écran « travailler » (et non plus la seule visite
guidée vers l'avant), et la preuve qu'une feuille de récupération a ouvert vit désormais dans le
coffre lui-même (secteur 1 du volume `coquille`, écrit par le Worker de confiance après une
ouverture par le code réussie, jamais affirmée par la page) : `parcours.json` reste non probant
(VULN-04 inchangée) et ne sert plus qu'à choisir le premier écran d'un coffre verrouillé. La
confirmation de l'étape 3 devient une ouverture réelle par le code. Après « Parcours terminé »,
l'étape 9 (révocation d'urgence) est facultative : « Révoquer maintenant » ou « Terminer sans
révoquer ». Contrôles : défi C-K (décision « SIMPLIFIER »), 327 mutants tués sur onze campagnes,
revue de sécurité par exécution (0 CRITICAL, 0 HIGH, 1 MEDIUM, 4 LOW), recette QA puis
contre-recette (quatre majeurs corrigés).

**#236 — installer une application Rails extérieure — livré en deux tranches, après un défi
d'architecture ÉLARGIR le 17 septembre 2026** (paquet en image ext4 sans journal plutôt qu'en ISO
9660 sur `cdrom`, pour rester chargeable sans reconstruire l'initramfs et sans recopier un tampon
synchrone entier à chaque instantané). **T1 close le 18 septembre 2026** (PR #237, 19 h 46 UTC,
`main` `c4efe5e`, [ADR 0041](decisions/0041-le-paquet-applicatif-partition-2-d-un-hda-compose.md)) :
un paquet applicatif se fabrique depuis un dossier Rails extérieur au dépôt
(`npm run app:paquet -- --source … --id … --version …`) sans copier ni secret ni historique Git ; le
code (rootfs + paquet, partitions 1 et 2 d'un `hda` composé) et les données (`hdb`, options de
durabilité de #209 inchangées) sont séparés ; le descripteur servi (v2) désigne le paquet par son
empreinte. Revue de sécurité par exécution : 2 CRITICAL (secrets d'une source tierce non balayés —
`.git/`, `vendor/`, `log/`, clés par environnement — et une graine plus petite que le disque annoncé
admise), tous corrigés avant fusion. Recette QA : fusionnable avec réserves documentaires et de
mesure. **T2 close le 19 septembre 2026** (PR #249, 19 h 00 UTC, `main` `730d09e`,
[ADR 0042](decisions/0042-le-dephasage-de-versions-le-schema-decide-avant-le-boot.md)) : le
manifeste du volume de données porte `app.id`, `app.version` et le schéma ; la coquille décide AVANT
tout boot (refus d'un `id` étranger, d'une application non servie, d'un retour arrière déclaré, d'un
schéma antérieur ; geste « Mettre à jour l'application » avec sauvegarde proposée et « Plus tard » —
rétention 1 du paquet précédent) ; une migration interrompue reprend seule, sans perte de donnée,
sous marqueur d'intention synchronisé ; les morceaux sont servis en gzip. Contrôles, en deux passes
: une première revue de sécurité (1 CRITICAL — la reprise acceptait une version inférieure — et 2
HIGH) et une première recette QA (5 majeurs) ont conclu non fusionnable ; corrigées, une
contre-recette (2 réserves, corrigées) puis un contrôle ciblé (coupure provoquée en pleine migration
: reprise aboutie, aucune donnée perdue) ont conclu fusionnable. Depuis le 19 septembre, les issues
de suite sont traitées par lot plutôt qu'une à une
([stratégie publiée sur #31](https://github.com/pinfada/railsbox-vault/issues/31#issuecomment-5744955316))
: reste ouvert, lot A (en cours) — **#250** (critique, antérieur à T2 : un premier démarrage dont un
morceau échoue enferme le coffre sans geste de reprise), #251 (le premier clic après l'affichage de
l'application est parfois perdu) ; lot D, T3 de #236, après un défi d'architecture avec veille —
#247 (le disque système, environ 206 Mio, est retéléchargé à chaque démarrage), #238 (pic mémoire) ;
lot E — #243 ; lot C — #245 ; lot B — #246 ; lot J, après le jalon 6 — #248. #241 (résolue par cette
PR) et #172 (absorbée par l'ADR 0033) sont closes.

**#347 (critique) : la coquille n'est authentifiée par rien.** Une coquille piégée publiée par
l'hébergeur, son compte ou la CI reçoit la phrase au prochain déverrouillage, et **ce risque n'a
aujourd'hui aucune défense**. `SECURITY.md` renvoyait sa réponse à « la signature des paquets
(jalon 6) » : aucune issue ne la portait, et le jalon 6 ne la contient pas. #347 suit ce risque.
**Décidé le 01/01/2027** ([ADR 0066](decisions/0066-la-page-du-coffre-n-est-pas-authentifiee.md)) :
un site web ordinaire ne peut pas refuser une coquille non signée ; le risque est accepté pour des
données réelles non sensibles, et le gate « données sensibles » reste fermé. Après le MVP, la cible
est la coquille installée.

**Ce qui ferme l'épique #195 reste inchangé et vous revient** : une personne non technique, que vous
désignez, suit les neuf écrans et leurs trois échecs sans aide (`docs/parcours/relecture-p2.md`) ;
ses retours vont dans une issue ; ce qui passe ferme #195 et ouvre la proposition du palier « usage
sur données non sensibles ». Les gates de sécurité ne bougent pas.

#52 est tranchée par l'[ADR 0013](decisions/0013-csp-de-la-coquille-et-boucle-de-v86.md) : la CSP de
la coquille n'est **pas** élargie — `worker-src` reste `'self'` — parce que la mesure a montré
qu'une boucle d'ordonnancement fournie par Vault couvre les trois moteurs sans elle. La CSP possède
désormais des épreuves de frontière dans les deux sens, sur les trois moteurs et dans
`npm run check`, et un contexte qui ne peut pas exécuter le runtime rend un code `VAULT_RUNTIME_*`
au lieu de se taire. La boucle elle-même appartenait à **#74**, à qui cette mesure a apporté la
cause du blocage Firefox ; #74 l'a livrée (`src/vm/scheduling-loop.mjs`, amendement de l'ADR 0013),
et le runtime bat désormais sur les trois moteurs sous la CSP servie — ce que `npm run test:vm`
mesure, moteur par moteur.

**Du 26 au 28 novembre 2026 — fusionné : coquille, paquet, scène.** Fusionnées les 26 et 27 novembre
: #323 (D1h-b, le Service Worker de la coquille sert la
[réserve hors connexion](decisions/0048-le-service-worker-de-la-coquille-sert-la-reserve-hors-connexion.md),
#299) ; #314 (C5, revalidation de l'emplacement et de la clé de volume sous le handle, #311) et #321
(C2, interface de la révocation d'urgence) ; #332 et #333 (l'image dans l'arbre publié et l'envoi
inerte, [ADR 0050](decisions/0050-l-image-dans-l-arbre-publie-et-l-envoi-inerte.md), proposé) ; #338
(README) ; #339 (la scène, [ADR 0051](decisions/0051-la-scene-sombre-petrole-et-laiton.md), accepté
le 27 novembre ; le laiton du bouton est uni, un dégradé ayant produit des à-coups sous WebKit
Linux) ; #345 (#341, le cadre ne peut rien envoyer hors de son origine,
[ADR 0052](decisions/0052-le-cadre-ne-peut-rien-envoyer-hors-de-son-origine.md), accepté par #346) ;
#344 (#342, gardes de fabrication du paquet : Ruby demandé vérifié, secrets par contenu, liens
symboliques refusés) ; #331 (Playwright 1.64.1).

**28 novembre 2026 — fusionné : applications tierces, PostgreSQL, inactivité.** #353 (#351, une
application Rails extérieure, non modifiée, démarre dans un coffre ;
[ADR 0055](decisions/0055-une-application-rails-exterieure-demarre-sans-s-adapter.md) : assets
compilés dans un étage amd64, `db:prepare` et graines à la fabrication, `db:migrate` seul au boot) ;
#354 (#343, PostgreSQL durable dans le guest ;
[ADR 0056](decisions/0056-postgresql-durable-dans-le-guest.md)) ; #357 (#356, le délai d'inactivité
est suspendu pendant un démarrage, note à l'ADR 0032) ; #350 (#347, textes du bandeau). Essai réel
sous Chrome, sur ces PR : une application Rails 8.1 sur PostgreSQL, non modifiée, s'affiche avec ses
styles et ses dix zones semées ; sans aucun geste pendant le démarrage, le coffre n'a été ni
verrouillé ni rechargé. Exigence du mainteneur (27 novembre) : l'outil s'adapte à l'application
Rails, jamais l'inverse, et rien n'y est propre à une application.

Restent ouverts : #347 (critique, la coquille n'est authentifiée par rien) ; #352 (#348,
téléchargement anticipé, gain de bout en bout non prouvé) ; un premier démarrage de 7 à 10 minutes
après la création du coffre, contre 2 minutes ensuite, de cause non établie ; l'identité de
l'application, que la fabrication ne devine pas encore ; le geste « Reprendre l'installation », que
la suspension de #357 ne couvre pas.

## 6 — Échanges chiffrés optionnels

Deux utilisateurs peuvent échanger des paquets confidentiels, authentifiés et résistants au rejeu
sans confier leurs données au relais. RailsBox Vault fournit les primitives ; chaque application
conserve ses règles de fusion métier. L'authentification de la coquille
([ADR 0066](decisions/0066-la-page-du-coffre-n-est-pas-authentifiee.md)) et la signature du paquet
applicatif (ADR 0059) n'en font pas partie.

## Règle de passage

Un jalon n'est terminé que lorsque son scénario de sortie est automatisé au niveau approprié et que
ses limites restantes sont écrites. Une démonstration manuelle seule ne ferme pas un jalon.
