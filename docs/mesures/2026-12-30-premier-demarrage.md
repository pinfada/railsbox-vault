# Premier démarrage à froid sur une machine au calme (#444)

Ce document a été écrit et poussé **avant** la série. Les résultats sont ajoutés ensuite, sous le
protocole, sans le modifier ; tout écart au protocole est signalé dans les résultats.

### Changement du 30/12/2026, avant toute mesure

La première rédaction faisait passer le robot par le code de récupération, un verrouillage et une
réouverture avant le clic. C'est l'ancien ordre du parcours : depuis l'ADR 0043, l'application vient
d'abord. Le banc n'a donc produit aucun chiffre (run 52652774055, les deux applications arrêtées à
l'échauffement). Le parcours avant le clic est corrigé et le temps depuis « Créer mon coffre » est
ajouté. Le début et la fin de la mesure, le débit, le nombre d'essais et les applications ne
changent pas.

Seconde précision, le même jour : la fin de la mesure exclut les pages d'attente et de refus du
coffre (attribut `data-cadre`). L'essai de validation (run 52725765201) s'arrêtait sur la page « Le
coffre démarre », avant la première page de l'application. Ses temps sont trop courts et ne sont pas
retenus.

## Protocole

### Machine

- Exécutant GitHub `ubuntu-24.04` : 4 processeurs virtuels, 16 Gio. Le modèle de processeur, la
  mémoire et la charge sont relevés avant chaque essai.
- **Au calme** : le job de mesure ne construit rien. Les paquets sont fabriqués par un autre job,
  sur un autre exécutant, puis téléchargés avant le premier essai. Rien d'autre ne tourne pendant la
  série, hormis le pilote Playwright, les deux serveurs du dépôt et le relais qui bride le débit.

### Navigateur et série

- Chromium de Playwright (canal `chromium`, sans fenêtre), avec les réglages `CHROMIUM_COMPLET` des
  épreuves de bout en bout.
- Un **profil neuf** par essai : ni cache HTTP, ni magasin d'artefacts, ni coffre.
- Un échauffement hors série, puis **dix essais**. Les essais se suivent, un seul à la fois.
- Médiane et p95 au **plus proche rang** (la méthode de `tools/vm/mesurer-boot.mjs`) : sur dix
  essais, la médiane est la cinquième valeur et le p95 est le maximum.
- Un essai en échec est publié avec son motif et n'est pas remplacé. Sous dix essais réussis, la
  série ne vaut pas preuve.

### Débit

- **100 Mbit/s** (10⁸ bits par seconde), la valeur de l'environnement de référence de
  `docs/quality-attributes.md`. Aucune latence n'est ajoutée.
- Le débit est imposé par un relais HTTP local placé devant les deux serveurs du dépôt. Toutes les
  réponses, des deux origines, partagent le même lien. Le relais vaut aussi pour les requêtes des
  Workers, que le bridage des outils de développement de Chromium n'atteint pas de façon sûre.
- Le débit obtenu est relevé pour chaque essai : octets servis et temps pendant lequel le lien a
  transmis.

### Début et fin

- **Début** : le clic « Démarrer l'application ».
- **Fin** : la première page de l'application est affichée, c'est-à-dire que la coquille annonce
  `application-demarree` **et** que le corps de la page servie par l'application est visible et non
  vide (ni la page d'attente du coffre, ni un refus).
- Le parcours avant le clic est celui d'une personne : « Commencer », la phrase, « Créer mon coffre
  », puis « Travailler dans l'application » (ADR 0043, l'application d'abord). Il est joué par un
  robot **sans temps de lecture**. Le démarrage ne part pas seul : il demande le clic.
- **Relevé à part** : le temps de « Créer mon coffre » à la première page. C'est ce que vit la
  personne ; il comprend la création du coffre et, ici, aucun temps de réflexion avant le clic.

La coquille télécharge une partie des artefacts pendant la visite, avant le premier démarrage
(#348). Le robot clique très vite : la part de téléchargement qui reste après le clic est donc
**plus grande** que pour une personne qui lit l'écran. Le relevé publie les octets reçus avant et
après le clic.

### Applications

| Application | Source                                                                  |
| ----------- | ----------------------------------------------------------------------- |
| Référence   | `apps/reference`, à la révision mesurée                                 |
| Extérieure  | `joelgaff/home-hq` au commit `18a4536d9e332340ad2208cf22079c8ef3eb4e69` |

`home-hq` est une application Rails 8.1 sous licence MIT, avec quatre bases SQLite en production
(principale, cache, file, câble). C'est du **code tiers** : son paquet est fabriqué uniquement dans
la CI, dans un job sans secret et en `contents: read`.

Ni l'un ni l'autre paquet n'a d'instantané distribué : c'est bien un démarrage à froid.

### Décomposition

Les étapes se suivent sans se recouvrir, et leur somme est le total.

| Étape                         | Contenu                                                             | Nature  |
| ----------------------------- | ------------------------------------------------------------------- | ------- |
| Téléchargement et préparation | du clic à l'acquisition du runtime : graine, vérification, écriture | déduite |
| Noyau et initramfs            | émulateur, BIOS, noyau, initramfs, jusqu'au premier montage         | mesurée |
| Montage                       | du premier montage au lancement de l'application                    | mesurée |
| Chargement de Rails           | du lancement à la première réponse de santé                         | mesurée |
| Première réponse              | invariant, puis première page affichée                              | mesurée |

Les étapes mesurées viennent des jalons de `src/vm/decomposition-du-boot.mjs` (horloge du Worker) et
du pilote. L'étape « déduite » est le total moins les autres. Le temps pendant lequel le lien
transmettait après le clic est publié à part : il **recouvre** l'installation et ne s'additionne
pas.

## Résultats

Ajoutés le 30/12/2026, après la série. Le protocole ci-dessus n'a pas été retouché depuis.

Série : [run 52744793199](https://github.com/pinfada/railsbox-vault/actions/runs/52744793199),
commit `8f6f3e8`, Chromium 156.0.8078.4, 100 Mbit/s. **Dix essais réussis sur dix** pour chaque
application, après un échauffement. Relevés bruts :
[référence](2026-12-30-premier-demarrage-reference.json),
[`home-hq`](2026-12-30-premier-demarrage-exterieur.json).

### Le chiffre

**La cible de 60 secondes est manquée d'environ une minute et demie à deux minutes.**

| Du clic à la première page           | Référence (EPYC 7763) | `home-hq` (EPYC 9V74) |
| ------------------------------------ | --------------------: | --------------------: |
| Médiane                              |           **171,3 s** |           **155,4 s** |
| p95 (le maximum)                     |               171,9 s |               162,6 s |
| Depuis « Créer mon coffre », médiane |               173,2 s |               157,2 s |
| Depuis « Créer mon coffre », p95     |               173,8 s |               164,5 s |

**Ces deux colonnes ne comparent pas les deux applications.** Les deux séries ont tourné sur des
machines différentes (voir plus bas).

### Décomposition

Médiane / p95, en secondes. Les médianes des étapes ne somment pas exactement à la médiane du total.

| Étape                         | Référence       | `home-hq`       | Nature  |
| ----------------------------- | --------------- | --------------- | ------- |
| Téléchargement et préparation | 36,1 / 36,5     | 33,8 / 34,7     | déduite |
| Noyau et initramfs            | 32,4 / 33,2     | 24,3 / 26,0     | mesurée |
| Montage                       | 2,6 / 2,8       | 2,2 / 2,8       | mesurée |
| **Chargement de Rails**       | **98,1 / 98,9** | **91,7 / 98,5** | mesurée |
| Première réponse              | 2,0 / 2,2       | 2,0 / 2,1       | mesurée |

**Le chargement de Rails pèse le plus** : 57 % du total pour la référence, 59 % pour `home-hq`. Il
dépasse à lui seul 60 secondes dans les vingt essais de la série.

Sur le téléchargement, mesuré au relais :

- environ 31 Mo passent avant le clic, pour les deux applications ;
- environ 133 Mo et 141 Mo passent après ;
- le lien transmet pendant 10,7 s et 11,3 s après le clic, et le dernier octet arrive vers 35 s et
  32 s.

Ce temps de transmission est calculé à partir des créneaux que le relais réserve à 100 Mbit/s. Ce
n'est pas une vérification indépendante du débit ; l'épreuve unitaire du relais vérifie seulement
qu'il n'envoie pas plus vite.

### Sur des machines différentes, les temps observés diffèrent beaucoup

L'essai unique de validation,
[run 52733889307](https://github.com/pinfada/railsbox-vault/actions/runs/52733889307), a joué le
même banc et le même code de produit sur d'autres machines. Il ne s'agit pas d'une série : un essai
compté par application. Il a relevé 110,5 s pour la référence (EPYC 9V45), contre 171,3 s de médiane
dans la série (EPYC 7763), et 130,7 s pour `home-hq` (Xeon 6973P-C), contre 155,4 s (EPYC 9V74). Ces
relevés ne permettent pas d'attribuer l'écart à une cause. Relevés :
[référence](2026-12-30-premier-demarrage-validation-reference.json),
[`home-hq`](2026-12-30-premier-demarrage-validation-exterieur.json).

La dispersion à l'intérieur d'une série est faible, mais une série tient sur **une seule machine** :
son p95 ne dit rien de l'écart entre machines.

### Ce qui est déduit, et ce qui n'est pas mesuré

- **Déduit** : l'étape « téléchargement et préparation » est une soustraction. Elle réunit le reste
  du téléchargement, la vérification, la décompression et l'écriture de la graine ; le banc ne les
  sépare pas.
- **Observé**, sur ces machines et à 100 Mbit/s : dans chacun des vingt essais de la série, le
  dernier octet passe par le relais avant le début de l'étape « chargement de Rails », avec au moins
  27 s d'avance. Ce début est reconstitué à partir des durées (total moins Rails et première
  réponse).
- **Simple soustraction**, et non une prévision : la médiane du total moins la médiane de l'étape «
  téléchargement et préparation » donne environ 135 s (référence) et 122 s (`home-hq`). Elle ne dit
  pas ce que donnerait un autre débit.
- La charge relevée avant le clic va de 15 à 25 %. Le job ne lance rien d'autre que le banc ; le
  relevé ne dit pas quelle part vient du produit, du navigateur ou du banc lui-même.
- **Non mesuré** : le démarrage par instantané distribué (#349, ADR 0058). Les paquets d'ici n'en
  ont pas.
- **Non mesuré** : le moment où la page devient utilisable avec toutes ses ressources. La fin
  retenue est l'affichage de la page.
- **Non mesuré** : une machine physique de bureau. L'exécutant GitHub a 4 processeurs virtuels ; la
  référence de `quality-attributes.md` demande 4 cœurs physiques.

Écart au protocole : la charge et la mémoire libre sont relevées avant chaque essai, mais le modèle
de processeur et la mémoire totale une seule fois par série, qui tient sur une seule machine.
