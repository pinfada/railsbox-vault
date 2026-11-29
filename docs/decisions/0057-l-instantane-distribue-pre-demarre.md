# ADR 0057 — L'instantané pré-démarré distribué : une mémoire publique, liée à sa machine, rendue unique avant la première requête

- Statut : proposé
- Date : 2026-11-29
- Issue : [#349](https://github.com/pinfada/railsbox-vault/issues/349) · lot `lot:vm` · liée à #238
  (budget mémoire), #334 (découpage des artefacts), #351 (ADR 0055, le secret fourni par le coffre)
- **Amende** l'[ADR 0024](0024-instantane-de-reprise.md) : un second instantané existe, qui n'est
  pas un voisin du volume. **Amende**
  l'[ADR 0041](0041-le-paquet-applicatif-partition-2-d-un-hda-compose.md) § 6 : la liaison d'un
  instantané distribué nomme la graine, en plus de l'image et du paquet.
- Reprend : l'expérience C-K P3 (branche `experience/ck-p3-instantane-distribue`, commit `718c030`,
  `tools/experience-p3/`) et `pinfada/railsbox`, `tools/build-v86-image/make-snapshot.mjs` (MIT,
  même propriétaire), **sauf** sa lacune : aucun réensemencement de l'aléa après restauration.

## Contexte

Le premier démarrage d'un coffre est un boot à froid : 90 à 100 s sous Node, plusieurs minutes dans
Chrome, dont l'essentiel pour Rails. L'instantané de l'ADR 0024 reprend en 1 à 2 s, mais il ne naît
qu'après un premier boot à froid suivi d'un verrouillage, et il est propre à chaque volume.

L'expérience C-K P3 a montré sous Node qu'un état v86 pris **après un boot de fabrication, sur la
graine**, se restaure dans un processus neuf, sur une graine neuve, et répond en 2,9 à 3,0 s
(restauration, crochets, `GET /` en 200). Elle a aussi montré le danger : **sans crochets, trois
restaurations rendent le même `SecureRandom.hex`, le même `OpenSSL::Random`, le même
`secret_key_base`**. Elle a laissé cinq questions ouvertes (a à e), que cet ADR tranche.

## La phrase qui gouverne tout le reste

> **Un instantané distribué est une mémoire PUBLIQUE, la même pour tous. Il ne sert que la machine
> exacte qui l'a produite, il ne sert jamais une requête avant d'avoir été rendu unique, et tout
> écart ou tout échec mène au boot à froid normal — jamais à un coffre à moitié restauré.**

## Décision 1 — Ce qui est distribué

Deux fichiers, à côté des artefacts de la distribution, déclarés par un champ **facultatif**
`instantane` du descripteur (v3, inchangé) :

| Fichier                                          | Contenu                                                 | Brut               | Servi (gzip 9) |
| ------------------------------------------------ | ------------------------------------------------------- | ------------------ | -------------- |
| `<app>-<version>-instantane-<sha8>.v86.gz`       | l'état v86 après le boot de fabrication                 | 223 Mio            | 80,4 Mio       |
| `<app>-<version>-instantane-delta-<sha8>.bin.gz` | les blocs que ce boot a écrits sur le disque de DONNÉES | 144 Kio (36 blocs) | 3 Kio          |

**Le delta (constat a).** Le boot de fabrication écrit sur `hdb` : journal ext4, base, fichiers de
Rails. Ces blocs sont dans la mémoire capturée — le cache de pages les tient pour écrits. Sous Node,
`hdb` était un fichier dont v86 gardait les écritures dans l'état ; dans le navigateur, `hdb` est le
volume OPFS chiffré, et l'état n'en porte rien. La fabrication enregistre donc les blocs écrits
(`tools/instantane-distribue/enregistreur-de-donnees.mjs`) et les distribue à part
(`src/vm/instantane-distribue/delta.mjs` : marque `VLTDELT1`, blocs de 4096 octets à index
strictement croissants, longueur exacte). La coquille les écrit dans le volume **après la graine et
avant la restauration**, par la voie transactionnelle du guest, avec une barrière tous les 4 Mio
(une génération plafonne à 16 Mio) et une dernière à la fin.

Le disque de données de la fabrication ne rend dans l'état v86 qu'une **marque**
(`["vault-instantane-distribue", taille, 4096]`), jamais ses octets. L'adaptateur OPFS ne l'accepte
que s'il a été **armé** — le delta appliqué à ce volume pour cette restauration — et sur un disque
de la même taille. Une mémoire distribuée restaurée sur un volume qui n'a pas reçu son delta est
refusée par construction.

**Avant la capture**, l'opération `preparer-capture` du canal de contrôle pose la barrière du guest
(décision 3), ÉCRASE puis retire le fichier du secret de fabrication, et synchronise. Le delta ne
contient donc aucun secret à relire : un boot à froid sur graine + delta tire un secret neuf, comme
un premier démarrage.

**Seulement au premier démarrage.** La reprise distribuée n'est tentée que si l'installation VIENT
de verser la graine (`installee`), et que le descripteur sert un instantané. Une distribution sans
instantané, ou un coffre qui a déjà démarré, bootent comme avant. L'instantané de volume de l'ADR
0024 reste le chemin des ouvertures suivantes, inchangé : il est capturé à la fermeture.

## Décision 2 — Les empreintes qui lient (constat b)

`instantane.liaison` porte onze grandeurs, et **une seule qui diffère écarte l'instantané**
(`src/vm/instantane-distribue/liaison.mjs`) :

| Grandeur                              | Ce qu'elle garantit                                                                                     |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `rootfs`, `paquet`, `graine`          | les disques que la mémoire a vus — les mêmes octets, vérifiés à l'acquisition et à l'installation       |
| `libv86`, `wasm`                      | l'émulateur qui relit l'état (manifeste `vendor/v86/MANIFEST.json` épinglé)                             |
| `kernel`, `initrd`, `bios`, `vgaBios` | ce que la mémoire a chargé (`boot.empreintes`)                                                          |
| `memoireOctets`                       | la taille de la mémoire du guest                                                                        |
| `cmdline`                             | la ligne de commande **à l'octet** : un `vault.schema=…` ajouté par le Worker décrit un autre démarrage |

La liaison PRÉSENTE est construite par la coquille depuis le descripteur contrôlé, la ligne de
commande préparée et le manifeste v86 — jamais copiée de la liaison déclarée. Une grandeur absente
d'un côté est un écart : rien n'est complété. L'état et le delta sont confrontés à leur taille
décompressée, à leur taille transférée et à leur empreinte SHA-256 **avant** qu'un octet du volume
ne soit écrit.

Conséquence : **chaque mise à jour du paquet, du rootfs, de la graine ou de v86 exige un nouvel
instantané**, fabriqué par `tools/instantane-distribue/fabriquer-l-instantane.mjs` sur les mêmes
modules que la coquille (composition du disque système, session, pont de durabilité). Un instantané
oublié n'est pas dangereux : il est écarté, et la distribution démarre à froid.

## Décision 3 — Les crochets, et la barrière des requêtes (constats c et d)

Après la restauration, l'hôte joue, par le **canal de contrôle** `@VLT1 CTL` du pont
(`tools/build-reference-image/guest/controle_du_coffre.py`), dans cet ordre :

1. `horloge` — l'heure de l'hôte (`CLOCK_REALTIME`) ;
2. `entropie` — 64 octets de `crypto.getRandomValues`, crédités par `RNDADDENTROPY` (512 bits), puis
   `RNDRESEEDCRNG` : le CRNG du noyau repart d'un état que personne d'autre ne tient ;
3. `secret` — un `secret_key_base` NEUF tiré DANS le guest par `secret-du-coffre.sh`, APRÈS le
   réensemencement, puis SIGWINCH à Puma (pas SIGPWR, que Puma 8 prend pour son relevé des fils) :
   `reensemencement-rails.rb` (chargé par `RUBYOPT`) fait reprendre la clé à Rails, oublie ses
   dérivés (générateurs de clés, vérificateurs, configuration d'environnement mémoïsée,
   vérificateurs d'ActiveStorage et de GlobalID), réensemence `Random` et OpenSSL, et ferme les
   connexions PostgreSQL. Le pont exige que Rails rende le condensat du nouveau secret ;
4. `liberer` — la barrière du guest tombe ; puis, seulement, celle de l'hôte.

**Les fils de Puma (constat c).** Chaque fil tient son propre DRBG OpenSSL, cloné avec la mémoire.
`OpenSSL::Random.seed` réensemence le DRBG PRIMAIRE, et OpenSSL ≥ 1.1.1 **propage** ce
réensemencement : un DRBG enfant compare, à chaque tirage, le compteur de réensemencement de son
parent au sien. Tous les fils — ceux qui dorment dans la réserve de Puma compris — tirent donc d'un
état neuf dès leur tirage suivant. Le crochet REFUSE sous une bibliothèque plus ancienne (et la
coquille démarre à froid). L'épreuve est l'IV du cookie de session chiffré, tiré dans un fil de Puma
créé avant l'instantané (§ Preuves).

**La barrière (constat d).** Elle est double, et posée avant le premier battement :

- dans le **guest** : `preparer-capture` la pose AVANT la capture, si bien qu'elle est DANS
  l'instantané. Un guest restauré refuse toute requête (`ERR … 75 requete-avant-reensemencement`,
  après avoir acquitté ses tranches) tant que `liberer` n'est pas venu ;
- dans l'**hôte** : `createSerialHttpClient.retenir()` est appelé avant `restore_state`, et
  `request()` refuse alors sans émettre une trame (`VAULT_REQUETE_AVANT_REENSEMENCEMENT`). La sonde
  de santé ne part qu'après le dernier crochet.

Les trames CTL ne viennent que de ttyS0, que seul l'hôte écrit : toute requête de la page voyage
encodée dans une trame REQ que l'hôte construit, et ni Rails ni la page n'atteignent le canal. Les
crochets ne rendent que des condensats tronqués et des échantillons d'aléa, jamais une clé.

## Décision 4 — Le repli : tout écart ou tout échec mène au boot à froid normal

`src/vm/instantane-distribue/reprise-distribuee.mjs` :

- **avant d'écrire** (forme, liaison, téléchargement, tailles, empreintes, delta illisible ou d'un
  autre disque) : un MOTIF est rendu, **aucun octet du volume n'a été écrit**, et le boot à froid
  part du même montage. Le motif est publié dans `instantane.motif` ;
- **après avoir écrit** (application du delta, restauration, un crochet refusé ou muet, la santé qui
  ne vient pas) : une erreur marquée `repliAFroid` ferme la session et le volume, et
  `demarrerAvecRepli` reboote À FROID. Le motif est publié dans `repliDistribue`. Le volume porte
  alors la graine, le delta et peut-être quelques écritures du guest restauré : un état cohérent
  pour ext4 (barrières actives, `data=ordered`), rejoué au montage comme après une coupure, et sans
  fichier de secret à relire ;
- toute autre erreur remonte telle quelle : le repli n'absorbe que ce qu'il sait réparer.

Le coffre n'est jamais SERVI à moitié réensemencé : la barrière ne tombe qu'au dernier crochet
réussi.

## Décision 5 — Sécurité : ce qui reste partagé, et qu'on nomme

Ce que les crochets rendent unique : le CRNG du noyau, `SecureRandom` (qui lit `getrandom`), le
`Random` de Ruby, les DRBG d'OpenSSL de tous les fils, le `secret_key_base` et tout ce qui en
dérive, les processus PostgreSQL (rouverts, donc forkés après le réensemencement), l'horloge.

**Risque RESTANT, accepté par cet ADR et non résolu par lui : la disposition de la mémoire est
PARTAGÉE.** Tous les coffres restaurés du même instantané ont la même disposition ASLR du noyau et
de chaque processus (adresses de pile, de tas, de bibliothèques), les mêmes canaris de pile et les
mêmes gardes de pointeurs de glibc, le même `boot_id`, les mêmes identifiants de processus. Un
attaquant qui exploite une faille mémoire de Rails, de Ruby ou de PostgreSQL dans UN coffre connaît
ces valeurs pour TOUS : l'ASLR ne le ralentit plus. Ce n'est pas une faille par elle-même — il faut
une corruption mémoire exploitable, et le guest n'a pas de réseau —, mais c'est une défense en
profondeur perdue. Seul un boot à froid la rend. Le mainteneur peut la rendre facultative (une
distribution qui ne sert pas d'instantané), pas la réparer ici.

Le secret de fabrication reste dans la mémoire publiée : il est public, comme la graine, et il n'est
jamais servi — `secret` en tire un neuf avant la première requête, et le fichier qui le portait a
été écrasé avant la capture.

## Décision 6 — La taille

**+80,4 Mio** (84 290 687 octets) au premier téléchargement pour l'application de référence (état
gzip 9, 223 Mio brut), le delta pesant 3 Kio. Le banc P3 relevait ≈ 87 Mio en gzip et ≈ 76 Mio en
`zstd -19` pour upkeep ; une application plus lourde pèse donc davantage. `zstd` gagnerait ≈ 12 %,
mais `DecompressionStream` ne décompresse pas `zstd` sur les trois moteurs : le format servi reste
gzip, comme le rootfs, le paquet et la graine. Au-delà de 25 Mio par fichier, la publication sur un
hébergeur à plafond exige le découpage de #334 : cet ADR ne le livre pas, et un instantané non
découpé ne se publie que sur un hébergeur sans ce plafond.

## Mesures et preuves (29/11/2026)

Application de RÉFÉRENCE 1.1.0 (SQLite), choisie parce qu'elle est la moins chère à booter ; rootfs
de référence avec les pièces guest de cette tranche posées par
`tools/instantane-distribue/injecter-dans-le-rootfs.sh`. Machine de 28 cœurs, CHARGÉE par des
constructions Docker parallèles : la charge est relevée à chaque mesure.

**Fabrication** (`fabriquer-l-instantane.mjs`, Node) : boot à froid jusqu'à la première réponse en
219 s et 333 s (CPU de la machine à 58 % et 49 %), 36 blocs écrits sur le disque de données, delta
du rootfs de 2,9 Mio dans l'état.

**Sous Node** (`eprouver-sous-node.mjs`, chemin de la coquille sur un volume en mémoire) :

|                       | Restauration → 1re réponse         | IV du cookie (fil de Puma), 3 coffres         | Secret    |
| --------------------- | ---------------------------------- | --------------------------------------------- | --------- |
| avec crochets         | 2,0 à 7,7 s (crochets 1,1 à 5,2 s) | **distincts**                                 | distincts |
| sans crochets (rouge) | 2,1 s                              | **identiques** (`reemHpZmt3++kdPn` deux fois) | identique |

L'épreuve rouge prouve que l'IV de la PREMIÈRE réponse, tiré par OpenSSL dans un fil de la réserve
de Puma créé avant l'instantané, est cloné sans crochets ; l'épreuve verte qu'il ne l'est plus avec.

**Dans Chromium** (`mesurer-dans-chromium.mjs`, Playwright, profil neuf, coffre créé, premier «
Démarrer l'application ») :

|                       | Clic → application | Boot (`bootMs`)     | Pic mémoire Chromium, résident / privé      |
| --------------------- | ------------------ | ------------------- | ------------------------------------------- |
| à froid (2 essais)    | 203 s, 227 s       | 146 s, 154 s        | 1,67 / 1,94 Gio ; 1,66 / 1,81 Gio           |
| instantané (3 essais) | 177 s, 82 s, 93 s  | 5,4 s, 5,9 s, 6,9 s | 2,18 / 2,07 ; 2,22 / 2,10 ; 2,15 / 2,02 Gio |

Le boot passe de 146–154 s à 5,4–6,9 s (téléchargement de l'état 3,3 à 3,7 s, delta 18 à 29 ms,
crochets 1,7 à 2,0 s). Le reste du clic → application est l'installation de la graine et
l'acquisition du runtime, communes aux deux chemins (le premier essai par instantané, à 177 s, porte
un pic de charge de la machine). Le pic de mémoire RÉSIDENTE monte d'environ 0,5 Gio : l'état de 223
Mio est tenu, avec son flux de décompression, à côté de la mémoire du guest pendant la restauration
(#238 reste ouvert). Trois coffres neufs ont rendu trois secrets, trois aléas du noyau, trois aléas
d'OpenSSL et trois de `SecureRandom` distincts. Une empreinte d'état corrompue démarre à froid (voir
la PR).

## Ce que cet ADR ne fait pas

- Il ne publie aucun instantané dans l'arbre de `npm run publier` : l'inventaire de publication et
  le découpage (#334) sont une tranche suivante.
- Il ne fabrique aucun instantané en CI : la fabrication est un outil, que le workflow d'image devra
  appeler après le paquet.
- Il ne réduit pas le pic de mémoire (#238) : l'état est tenu en mémoire du téléchargement à la
  restauration, puis lâché.
