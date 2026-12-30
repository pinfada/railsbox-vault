# Premier démarrage à froid sur une machine au calme (#444)

Ce document a été écrit et poussé **avant** la série. Les résultats sont ajoutés ensuite, sous le
protocole, sans le modifier ; tout écart au protocole est signalé dans les résultats.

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
- Médiane et p95 au **plus proche rang** (`percentile` de `tools/vm/mesurer-boot.mjs`) : sur dix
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
  `application-demarree` **et** que le corps du cadre applicatif est visible et non vide.
- Le parcours avant le clic est celui d'une personne (créer le coffre, recevoir le code,
  verrouiller, rouvrir par le code), joué par un robot **sans temps de lecture**.

La coquille télécharge une partie des artefacts pendant la création du coffre (#348). Le robot
clique très vite : la part de téléchargement qui reste après le clic est donc **plus grande** que
pour une personne qui lit et recopie son code. Le relevé publie les octets reçus avant et après le
clic.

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
