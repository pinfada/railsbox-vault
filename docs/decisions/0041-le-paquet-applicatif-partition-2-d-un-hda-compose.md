# ADR 0041 — Le paquet applicatif : partition 2 d'un `hda` composé, données sur `hdb`, descripteur v2

- **Statut** : accepté
- **Date** : 2026-09-17
- **Issue** : [#236](https://github.com/pinfada/railsbox-vault/issues/236), tranche T1
- **Amende, sans changer leur format** : l'[ADR 0024](0024-instantane-de-reprise.md) (le paquet
  entre dans l'empreinte d'image d'une liaison d'instantané),
  l'[ADR 0004](0004-sqlite-pour-l-application-de-reference.md) (l'image ne cuit plus l'application
  dans un disque unique), l'[ADR 0030](0030-cycle-de-vie-assemble-dans-la-coquille.md) et
  l'[ADR 0038](0038-servir-l-application-dans-le-cadre.md) (le descripteur servi passe en v2).
- **Ne rouvre pas** : le format de volume v4 et la hiérarchie de clés (ADR 0033–0036), le contrat de
  messages (ADR 0028), « un coffre = une identité » (ADR 0039), la durabilité par le commit (#209 :
  `synchronous = extra`, ext4 journalisé, barrières), la garde de mémoire partagée (ADR 0010), le
  cache immuable par empreinte (ADR 0023), la chaîne de publication (#45).
- **Ne traite pas** (T2, #236) : le déphasage de versions — comparaison des schémas avant le boot,
  geste « Mettre à jour », refus `VAULT_APPLICATION_ANTERIEURE` et `VAULT_APPLICATION_ABSENTE`,
  rétention du paquet précédent, second paquet de démonstration. Hors périmètre de l'épique : le
  redimensionnement du disque de données (rouvrirait l'ADR 0035) et la signature de l'auteur d'un
  paquet (jalon 6).

## Note datée du 28/11/2026 — aucune signature n'existe (#347)

Le « jalon 6 » cité ici pour la signature de l'auteur d'un paquet ne désigne aucune issue : #26 est
l'enveloppe des échanges entre coffres, #27 et #28 l'export et GenealogyApp. #347 porte la signature
des versions de la coquille, qui installe et vérifie le paquet ; sa conception attend une décision
du mainteneur. **Une origine compromise n'a aujourd'hui aucune défense** : elle sert le paquet
qu'elle veut. Le reste de cette décision ne change pas.

**Décidé le 01/01/2027** ([ADR 0066](0066-la-page-du-coffre-n-est-pas-authentifiee.md)) : ce risque
est accepté pour des données réelles non sensibles, car un site web ordinaire ne peut pas refuser
une coquille non signée. La signature de l'application, elle, est décidée par
l'[ADR 0059](0059-la-distribution-signee-sans-cle-par-l-editeur.md).

## Contexte

L'application Rails était **cuite dans l'image** : l'étage `disque-app` copiait `apps/reference/`,
compilait le bundle i386, migrait la base et créait l'invariant dans le **même** disque
`reference-app.ext4` (`hdb`) que le coffre installe et que Rails écrit ensuite. Code et données
partageaient donc un disque : remplacer l'application, c'était perdre les données. Aucun geste «
installer une application » n'existait hors de l'image de référence, et le descripteur servi (v1) ne
portait aucune empreinte — seule la taille du disque était vérifiée à l'installation.

Le défi d'architecture du 17/09/2026 (rapport `ck-paquet-applicatif-236`) a écarté l'intention
initiale — le paquet en ISO 9660 sur le lecteur `cdrom` de v86 — sur trois coûts mesurés dans le
dépôt :

- `isofs` n'est chargeable ni par le rootfs (ses modules sont supprimés à la construction) ni sans
  reconstruire l'initramfs ;
- l'état IDE d'un `cdrom` v86 est un `SyncBuffer` dont `get_state` rend **le disque entier** :
  chaque instantané aurait gagné 120 à 150 Mio ;
- un support en lecture seule casse Bootsnap, `tmp/` et `log/` pour toute application tierce.

## Décision

### 1. Le paquet est une image ext4 sans journal, seconde partition d'un `hda` composé

Un **paquet** est fait de trois pièces, servies séparément sous leur empreinte :

| Pièce               | Nature                                                | Où elle vit                                                                             |
| ------------------- | ----------------------------------------------------- | --------------------------------------------------------------------------------------- |
| `image` (le paquet) | ext4 **sans journal**, marge +5 % + 16 Mio            | partition 2 de `hda`, montée sur `/app`                                                 |
| `graine`            | ext4 **journalisé**, taille fixe (512 Mio par défaut) | versée dans le volume `application` du coffre, vue par le guest en `hdb` sur `/app/var` |
| `paquet.json`       | contrat versionné (`contractVersion: 1`)              | à côté des images, relu par le manifeste d'image                                        |

La coquille **compose** `hda` (`src/vm/disque-compose.mjs`,
`src/vm/acquisition-du-disque-systeme.mjs`) : table MBR calculée (512 octets), partition 1 = le
rootfs **à l'octet près**, partition 2 = le paquet, aux décalages alignés sur 1 Mio d'un tampon
**préalloué une fois**. Chaque morceau est téléchargé directement à son décalage et **haché en
passant** : un écart d'empreinte ou de taille refuse le disque avant le premier battement du guest.
Le tampon est ensuite adopté par `creerTamponRootfs` (ADR 0024) : l'instantané ne publie toujours
que le **delta**. `boot.cmdline` devient `root=/dev/sda1`. Le `cdrom` n'est pas utilisé.

**Pourquoi composer plutôt que fabriquer un disque partitionné** : un disque partitionné serait un
seul artefact ; mettre à jour l'application retéléchargerait le rootfs entier (385 Mio) pour changer
140 Mio de code, et changerait l'empreinte de tout. Chaque morceau garde donc son adresse par
empreinte (ADR 0023), et seuls 512 octets sont calculés.

**Le noyau sait lire cette table** : `CONFIG_MSDOS_PARTITION=y` et `CONFIG_PARTITION_ADVANCED=y`,
lus dans `/boot/config-6.1.0-52-686` du rootfs réel (Debian bookworm, `linux-image-686`). C'était la
première vérification de la tranche, et la condition du repli ISO ; elle est positive.

### 2. Le code est ÉPHÉMÈRE, les données sont DURABLES

`guest-init.sh` monte `/dev/sda2` sur `/app` en lecture-écriture, puis un tmpfs sur `/app/log`, puis
`/dev/sdb` sur `/app/var` avec **exactement** les options de #209
(`barrier=1,data=ordered,errors=remount-ro`, journal), et relève l'état ext4 du disque de données
comme auparavant.

Les écritures dans `/app` (hors `/app/var`) vivent dans le delta en RAM du tampon du disque système
: elles survivent à une reprise par instantané, **et sont perdues au boot à froid, sans erreur**.
C'est une **exigence de compatibilité du paquet** (#210), écrite dans `SECURITY.md` : une
application qui doit conserver quelque chose l'écrit sous `/app/var`. Le montage en lecture seule —
qui ferait échouer franchement au lieu de perdre en silence — reste possible plus tard ; il
casserait aujourd'hui Bootsnap et `tmp/` de toute application tierce.

Le journal du paquet est **retiré** parce qu'il ne serait jamais rejoué : rien de ce qui y est écrit
ne survit à un boot à froid. Il coûterait des mébioctets à chaque visiteur et de la RAM sous une
cible de 1,2 Gio (#67).

### 3. L'installation verse la GRAINE, sans ses zéros, et vérifie son empreinte

Le volume `application` naît à la taille du disque de données (`graine.disqueOctets`) et reçoit la
graine :

- **les blocs nuls de 4 Kio ne sont pas écrits.** Un volume neuf est **entièrement scellé à zéro à
  sa naissance** (`scellerLeVolumeNeuf`, `src/vm/opfs-volume-ouverture.mjs` : « un secteur jamais
  écrit n'existe pas en v3 », ADR 0015) : un bloc nul de la graine se relit donc déjà à zéro, et
  l'écrire reviendrait à chiffrer des zéros pour obtenir ce que la lecture rend. Ce saut n'est
  demandé que par l'installation, sur un volume qu'elle vient de créer ; appliqué à un volume
  habité, il laisserait en place ce que la source veut effacer ;
- **l'empreinte de la source est confrontée pendant le versement**, avant la barrière et avant la
  datation. Un écart refuse l'installation, et le volume reste ANONYME donc non ouvrable. Jusqu'ici,
  l'empreinte du fichier écrit était rendue et relue par la datation, mais rien ne comparait jamais
  les octets reçus à ce que l'origine déclare.

### 4. Le descripteur servi passe en v2, et la v1 n'est pas portée

`artifacts/application.json` porte `descripteurVersion: 2`, `application { id, version, schema }`,
`runtime { version }`, `rootfs { nom, octets, sha256 }`, `paquet { … }`,
`graine { …, disqueOctets }`, `boot { cmdline, memoireOctets, kernel, initrd, bios, vgaBios }` et
`prefixeDesArtefacts`. Les bornes de taille et de mémoire, le refus de `..` et l'alphabet clos de la
ligne de commande sont conservés ; chaque morceau exige désormais une empreinte bien formée.

**Aucune compatibilité v1 n'est portée**, et c'est une décision : aucun déploiement réel n'existe,
et un lecteur qui accepterait les deux formes garderait un chemin d'installation sans empreinte.

### 5. `apps/reference` est le premier paquet, fabriqué par le chemin des applications tierces

`npm run app:paquet -- --source <dossier> [--id …] [--version …] [--taille-donnees=<Mio>]` fabrique
un paquet depuis n'importe quel dossier Rails. Un dossier **hors du dépôt** entre par un contexte de
construction nommé BuildKit (`--build-context application=<dossier>`, `COPY --from=application`) :
le contexte principal reste la racine du dépôt, et rien n'est copié dans l'arbre.

L'identité vient des options, puis de `vault-app.json` à la racine de l'application, puis — pour la
référence seule, par continuité — de `vault-invariant.json`. Le `secret_key_base` se dérive d'une
chaîne publique : `config/master.key`, `config/credentials.yml.enc` et
`config/credentials/production.key` font **refuser la fabrication**, avant le premier `docker build`
et de nouveau dans le Dockerfile — une application extérieure n'est pas dans l'arbre que
`verify-pinning.mjs` inspecte.

`npm run image:build` appelle ce même outil pour `apps/reference` : un second chemin de fabrication
pour la référence aurait divergé au premier correctif, et aurait surtout laissé le chemin des
applications tierces sans preuve.

### 6. Le paquet entre dans la liaison d'un instantané (ADR 0024 amendé, format inchangé)

`ARTEFACTS_DE_L_IMAGE` gagne `paquet` : l'empreinte d'image d'une liaison couvre désormais le code
de l'application. Un instantané pris sous un AUTRE paquet est écarté par le motif typé existant
(`ECART_IMAGE`), au même titre qu'un instantané pris sous une autre image. Le format de la liaison —
32 octets — ne change pas.

## Ce qui est écarté, et pourquoi

- **L'ISO 9660 sur le `cdrom`** : trois coûts nommés ci-dessus, dont un CRITICAL (l'instantané
  gonflé de 120–150 Mio) et une exigence de compatibilité de plus pour les tiers.
- **Ne pas séparer, et faire copier `/app` par le guest depuis un nouveau paquet** : le code
  cesserait d'être immuable et vérifiable par empreinte, il faudrait copier 200 à 400 Mio sur un
  i386 émulé à chaque mise à jour, et une coupure pendant la copie mêlerait deux versions dans une
  génération validée.
- **Publier les artefacts de l'image par la chaîne de publication** : la décision de l'ADR 0030 §
  Limites tient — la chaîne recopie et hache tout ce qu'elle émet, et un arbre d'un gibioctet ferait
  passer `npm run check` de deux minutes à des dizaines. Déposer les artefacts sur l'origine de
  confiance reste une obligation d'exploitant. Ce que #236 change : les noms du paquet et de la
  graine **portent leur empreinte** (`<id>-<version>-<sha256 tronqué>.ext4`), donc supportent un
  cache immuable dès qu'ils sont déposés, comme les artefacts v86 (#123).

## Ce que la revue de sécurité a laissé ouvert, et pourquoi

- **Le versement creux n'exige rien du volume** (constat 8). `sauterLesBlocsNuls` suppose un volume
  neuf ; appliqué à un volume habité, il laisserait en place ce que la source veut effacer. La
  fabrique n'est demandée qu'à l'installation, qui vient de CRÉER le volume, et le relecteur a
  vérifié qu'aucun chemin du produit ne l'atteint autrement. La garde manque néanmoins au module
  lui-même : elle demande un drapeau porté par le backend (« ce volume est neuf »), que le format ne
  publie pas aujourd'hui. À traiter avec le geste de mise à jour de T2, qui versera, lui, dans un
  volume habité — c'est là que l'option deviendrait dangereuse, et c'est là qu'elle doit être
  refusée plutôt que documentée.
- **Les artefacts du paquet sont servis `no-cache`** (constat 11). Leurs noms portent leur
  empreinte, ce qui rend un cache immuable TENABLE, mais la politique de cache est décidée par arbre
  publié (`tools/publier-en-tetes.mjs`) et les artefacts de l'image ne sont pas publiés par cette
  chaîne — c'est l'obligation d'exploitant de l'ADR 0030 § Limites. Le jour où une origine réelle
  les sert, l'en-tête `immutable` s'applique sous le même argument que les artefacts v86 (#123).

## Limites, mesurées

- Le paquet s'ajoute au rootfs **en RAM** : le disque système pèse rootfs + paquet, et le budget de
  mémoire du boot est relevé dans `docs/quality-attributes.md`. Une lecture à la demande du paquet
  (empreintes par bloc, requêtes `Range`, nouvelle définition de l'empreinte d'image) est un
  chantier d'intégrité à part, à ouvrir si la mesure dépasse la cible de 1,2 Gio (#67).
- La marge du paquet (+5 % + 16 Mio) borne ce qu'une session peut écrire dans `/app` : au-delà, le
  système de fichiers se remplit. Les journaux sont donc sur tmpfs.
- `db:migrate` n'est **pas** joué au boot : la graine naît migrée, et le marqueur `.vault-schema`
  qu'elle porte est ce que T2 comparera au schéma du paquet.

## Note du 19/09/2026 — morceaux gzip, rétention 1, et la garde « volume neuf » (#236 T2, ADR 0042)

- **Les trois morceaux voyagent en gzip** (RFC 1952), précompressés à la fabrication de façon
  déterministe ; le descripteur porte `compression` et `transfertOctets`, et `octets`/`sha256`
  restent ceux de l'image DÉCOMPRESSÉE. Premier démarrage : 1 034 → 177 Mio transférés. Pourquoi
  gzip : `DecompressionStream("gzip")` est livré par Chrome 80, Firefox 113 et Safari 16.4
  (mdn/browser-compat-data, `api/DecompressionStream.json`) ; brotli n'y est pas livré par Chrome,
  zstd nulle part. Pourquoi pas un format maison d'extents (première rédaction de T2) : il
  réinventait l'image creuse d'Android (`libsparse/sparse_format.h`) pour la seule graine. Le rootfs
  servi porte désormais l'empreinte de son image dans son nom, comme le paquet et la graine.
- **Le mode de cache ne change pas** (`no-store` pour le descripteur, `no-cache` à l'origine pour
  `/artifacts/`) : l'argument de la section « Ce que la revue a laissé ouvert » tient, mais les
  caches HTTP bornent des entrées de 48 à 128 Mio ; un magasin d'artefacts OPFS adressé par
  empreinte le remplacera (hors #236).
- **Rétention 1** : le descripteur porte le paquet `precedent`, refabriqué depuis une révision git
  épinglée ; voir l'ADR 0042 § 4.
- **Constat 8, fermé** : sauter les blocs nuls exige `backend.naissance === true`, posé par
  `openOpfsVolume` ; une mutation le tient (campagne `dephasage`).

## Note du 27/11/2026 — trois gardes de la source avant le premier `docker build` (#342)

La fabrication examinait le NOM des fichiers et rien d'autre. Trois manques sont fermés, dans
`tools/paquet/gardes-de-la-source.mjs`, sur la liste unique des fichiers retenus :

- **Les liens symboliques n'entrent pas.** `copyFileSync` suivait le lien : un `config/notes.txt`
  qui pointe vers `config/master.key`, vers un journal exclu ou vers `~/.ssh/` faisait entrer la
  cible. Tout lien est refusé, quelle que soit sa cible : le recopier comme lien supposerait de
  vérifier que sa cible entre aussi et reste dans la source. Les liens sont examinés en premier, et
  aucun lien n'est lu par les deux autres gardes.
- **Le Ruby demandé est vérifié.** La directive `ruby` du Gemfile est confrontée au seul Ruby du
  guest, lu dans `sources.json`. La lecture de la directive et la sémantique de `Gem::Requirement`
  sont reprises de RailsBox (`tools/detect/ruby-requirement.mjs`, même propriétaire, MIT). Ajout du
  coffre : `ruby file:` qui désigne un fichier absent du paquet est refusé, car Bundler le relit
  dans le guest. Le choix entre plusieurs Ruby reste hors périmètre.
- **Les secrets sont cherchés dans le contenu.** Les signaux de RailsBox
  (`tools/detect/env-secrets.mjs`) s'appliquent aux lignes des fichiers texte. La forme de jeton
  s'applique partout. Le nom de clé s'applique sous `config/` et dans les graines. La dérogation
  `secretsAssumesPublics` de `vault-app.json` nomme un fichier et une clé, et ne couvre jamais un
  jeton. Le balayage de l'historique Git reste hors périmètre : `.git/` n'entre pas.

Le refus rapporte toutes les anomalies d'un coup (`tools/paquet/rapport-de-refus.mjs`). La référence
passe sans changement : aucune anomalie, et la même liste de fichiers retenus.

## Note du 04/12/2026 — catalogue sur l'origine du coffre (`#ouvrir=<id>`, #368)

La coquille peut désormais ouvrir une application nommée dans un catalogue servi par **sa propre
origine**, via le fragment `#ouvrir=<id>` :

- `adresseDuDescripteur(hash)` (`src/coquille/descripteur-applicatif.mjs`) rend
  `/artifacts/<id>/application.json` lorsque `<id>` satisfait la règle de `PREFIXE_SERVI`
  (`^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$`, sans `..`), et `/artifacts/application.json` dans tous les
  autres cas (sans fragment, autre fragment, URL complète, autre origine ou remontée) ;
- `formeDuDescripteur` exige alors `prefixeDesArtefacts === "/artifacts/<id>/"` (en ligne comme sur
  le repli hors connexion de l'ADR 0046) ;
- un coffre déjà habité par une application `A` ouvert par `#ouvrir=B` reste refusé par
  `VAULT_COQUILLE_APPLICATION_ETRANGERE` sans rien installer, migrer ni écrire, avec une conduite
  indiquant `#ouvrir=A` ;
- la page transmet `location.hash` au Worker de confiance sur le canal privilégié ; le fragment
  survit aux rechargements et n'est jamais déplacé dans une query string. La CSP
  (`connect-src 'self'`) reste inchangée.

## Note du 07/12/2026 — Lecture différée et delta du paquet (#238)

Le contrat du § 2 reste inchangé : la partition 2 de HDA accepte les écritures invitées
**éphémères**. L'immuabilité porte sur l'artefact OPFS, jamais écrit par le lecteur. Aucun
changement de guest-init, de paquet ou de volume chiffré n'est nécessaire.

Avec une racine de tranches épinglée et un magasin disponible, HDA ne retient en RAM que son préfixe
(MBR, alignement, rootfs). La partition 2 est lue depuis OPFS, par tranches de 8 Mio vérifiées avant
remise au guest (ADR 0044). Une admission initiale peut encore employer un tampon complet
temporaire, libéré avant l'allocation du rootfs ; sans racine ou en cas de refus d'admission, le
repli conserve le paquet intégral vérifié en RAM. Si l'admission est refusée, le tampon temporaire
du paquet cohabite avec le HDA complet jusqu'à la copie, ce qui peut ajouter au pic transitoire la
taille entière du paquet par rapport à main.

Les écritures du paquet sont des pages COW de 4 Kio, hydratées depuis la source vérifiée pour une
écriture partielle. Elles ne modifient jamais l'artefact. Leur plafond est **32 Mio par session** :
un dépassement arrête la VM sans acquitter l'écriture ; aucune page modifiée n'est évincée.
`mesuresDuPaquet` expose la taille du cache, du delta et l'usage de la lecture différée dans le
compte rendu du boot. Les tampons de lecture et les pages préparées pour une écriture sont
transitoires et distincts de ce plafond de delta conservé.

Les instantanés gardent le format `[taille HDA, 4096, pages modifiées]`, pages du paquet comprises.
Leur identité d'image est inchangée. Après l'arrêt de v86, la capture attend **toutes les E/S HDA et
leurs callbacks IDE** ; une E/S en cours ou en échec interdit la sérialisation. Un ancien delta
valide est accepté sous le même plafond ; un delta mal formé ou trop grand est refusé avant
mutation. Si le delta du paquet d'un instantané local dépasse le plafond, le runtime retire cet
instantané et démarre à froid sur le volume validé, selon l'ADR 0024.

## Note du 27/12/2026 — les disques sont désignés par leur rôle, pas par leur nom (#165)

`root=/dev/sda1`, `/dev/sda2` et `/dev/sdb` supposaient que le noyau nomme toujours `sda` le disque
système (`hda`) et `sdb` le disque de données (`hdb`). C'est faux : sous Linux 6.1, la détection de
chaque disque est asynchrone, et les noms sont attribués dans l'ordre où elle SE TERMINE. Sur un
hôte ralenti — un exécutant de CI, un navigateur chargé —, le disque système reçoit `sdb`. Le noyau
cherchait alors la partition 1 du disque de données, qui n'en a pas, et finissait dans `(initramfs)`
: c'est le rouge de « Reprise MVP » des nuits du 24 au 26/12/2026, et la panne intermittente ouverte
depuis le 6 septembre.

Ce qui change, dans l'image seulement :

- **l'initramfs** porte un script `local-top` (`guest/initramfs-racine-par-cablage.sh`) qui cherche
  le disque câblé en MAÎTRE du premier canal — `hda` de v86, adresse SCSI `<hôte>:0:0:0` — et, s'il
  ne s'appelle pas `sda`, corrige la racine par `/conf/param.conf`, le mécanisme d'initramfs-tools.
  La recette échoue si l'initramfs fabriqué ne le contient pas ;
- **`guest-init.sh`** lit le disque système dans `/proc/mounts` (celui qui porte la racine), prend
  l'AUTRE pour disque de données, et dépose ce dernier dans `/run/vault-peripherique-de-donnees` ;
- **`canal-parametres.py`** vérifie `/app/var` contre ce périphérique désigné, et non plus contre
  `/dev/sdb`.

Ce qui ne change PAS : `boot.cmdline` reste `root=/dev/sda1`. Le descripteur l'exige mot pour mot
(`RACINE_EXIGEE`), les lecteurs déjà distribués aussi, et les descripteurs signés la portent ;
désigner la racine par `PARTUUID=` ou `LABEL=` aurait rompu ces trois contrats pour le même effet.
`/dev/sda1` y dit désormais « la partition 1 du disque système », que l'initramfs résout.

La recette pose aussi `RESUME=none` : sans lui, `update-initramfs` grave dans l'initramfs la
partition d'échange de la machine qui construit, et le guest l'attend 30 s à chaque boot.

**Le câblage, et non le contenu.** Une première écriture cherchait « le seul disque qui porte une
table de partitions ». La relecture l'a écartée : le contenu du disque de données appartient à la
personne, et à quiconque lui fait restaurer une sauvegarde. Les 1024 premiers octets d'un ext4 sont
libres ; un MBR à deux partitions s'y écrit sans abîmer le système de fichiers, et le disque de
données se serait fait passer pour le disque système — sa partition 1 montée en racine, son
`guest-init.sh` exécuté en PID 1, hors du rootfs dont le manifeste porte l'empreinte. Le câblage est
posé par l'hôte ; rien dans le guest ne le déplace. La même exposition existait AVANT ce correctif
chaque fois que le noyau nommait `sda` le disque de données : elle est fermée du même geste.

Preuve jouée le 27/12/2026, sur l'image reconstruite :

- la DÉCISION, dans les deux ordres de nommage et devant un disque de données qui porte deux
  partitions, est jouée par `tests/unit/guest-initramfs-racine.test.mjs` : le script tourne tel quel
  sur une arborescence factice de `/sys/block` (6 sur 6 sous Linux ; ignoré sous Windows, qui refuse
  les deux-points d'une adresse SCSI dans un nom de fichier) ;
- `tests/vm/racine-par-cablage.test.mjs` boote l'image réelle : le script est dans l'initramfs, il y
  tourne, il trouve le disque maître dans le `/sys` du noyau 6.1, l'init monte chaque disque selon
  ce rôle, `/vault/health` répond et l'invariant durable est conforme. L'épreuve accepte l'ordre de
  nommage que le boot a reçu et exige que les deux relais disent la même chose ;
- seize boots de l'image réelle, huit à la fois, noyau bavard (`ignore_loglevel`) : le noyau a
  interverti les noms de lui-même dans treize d'entre eux (`sd 0:0:0:0: [sdb]`), et les seize
  atteignent le pont série — treize par `racine /dev/sdb1`, trois par `/dev/sda1` ;
- « Reprise MVP » jouée sur la branche avec la première écriture (run 52090545199) : les lots 1 et
  3, rouges sur `main` la nuit du 26/12 en `VAULT_COQUILLE_APPLICATION_EN_ECHEC`, sont verts.

Limite : l'inversion des noms ne se commande pas depuis l'hôte — brancher les disques à l'envers
changerait le câblage, que le script lit. Sur l'image réelle, elle n'est donc éprouvée que les fois
où le noyau la produit de lui-même.
