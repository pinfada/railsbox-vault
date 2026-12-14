# 0060 — Paramètres et secrets applicatifs du coffre

- Statut : proposé. La preuve fonctionnelle Chromium passe. Le seuil de 60 s reste à qualifier.
- Date : 2026-11-30.
- Contexte : #372, étape 6 de #347, suite de #358 et des ADR 0055, 0056, 0058 et 0059.

Une application peut utiliser un secret local ou un justificatif émis par un service extérieur. Un
nom de variable, même terminé par `SECRET` ou `PASSWORD`, ne permet pas de savoir lequel : générer
un jeton externe arbitraire ferait croire à une configuration utilisable qui ne l'est pas. Les
résultats de l'analyse statique restent des indices, pas des déclarations d'usage.

## Décision proposée

Une déclaration explicite distingue les secrets générables localement des valeurs fournies par un
tiers. Le coffre génère les premiers une seule fois avec une source aléatoire cryptographique. Il ne
demande une valeur externe que si elle manque, sous un libellé compréhensible, sans exposer son nom
technique ; la saisie et la valeur restent facultatives. Aucune valeur manquante n'est inventée.

Les valeurs durables vivent dans le disque de données du coffre chiffré, comme le `SECRET_KEY_BASE`
de l'ADR 0055. Elles ne figurent ni dans le paquet public, ni dans les journaux, ni dans le document
applicatif. Une mise à jour conserve les valeurs existantes, y compris lorsqu'une déclaration est
retirée temporairement. Une restauration doit rendre les mêmes valeurs. Une erreur de lecture, de
validation ou d'écriture ne doit jamais provoquer silencieusement une nouvelle identité.

Les noms sont bornés et les variables réservées du processus ou du système sont refusées. Les
valeurs fournies ne peuvent pas écraser un secret généré. Les échanges doivent être bornés, sans
interpolation shell, et leurs erreurs ne doivent jamais contenir les valeurs.

L'instantané distribué de l'ADR 0058 est public et reprend après `guest-init` : aucun secret réel,
ni fichier de paramètres de fabrication, ne peut entrer dans sa mémoire ou son delta. L'intégration
doit soit étendre ses crochets derrière la barrière et après le réensemencement, soit imposer un
boot à froid aux paquets concernés. Elle doit démontrer que la reprise privée et la restauration
d'une archive conservent les valeurs. Une simple demande au boot ne couvre pas la reprise
distribuée.

Le descripteur était en version 3 lors de la proposition. Un ancien lecteur en ignore les champs
inconnus. Une version 4 explicite permet d'exiger la nouvelle règle tout en maintenant la lecture v3
des paquets existants. La fabrication doit transmettre la déclaration jusqu'au descripteur et lier
le choix de reprise à la déclaration du paquet retenu. Le scellement local couvre le JSON entier.
Pour une distribution signée, l'ADR 0059 lie l'identité de l'éditeur aux octets exacts du
descripteur. Un éventuel parcours v4 servi sans cette signature dépendrait de l'origine de
confiance.

La première tranche a éprouvé la propagation par le paquet v2, le manifeste v2 et le descripteur v4
sous une option interne. À ce stade, les lecteurs de production refusaient ces versions par défaut
et la sélection de l'instantané distribué écartait toute v4.

Le canal à concevoir doit éviter de relire les valeurs persistées vers la page : le guest peut
annoncer quels noms déclarés sont manquants, puis recevoir uniquement les valeurs absentes. Le
Worker compare cette annonce à la déclaration vérifiée, n'envoie que les nouveaux secrets générés et
les saisies consenties, et ne relaie aucune de ces trames au journal. Le guest valide à nouveau les
noms, fusionne avec l'existant, synchronise avant de lancer l'application, et refuse une corruption
ou un échec d'écriture. Un protocole qui retransmettrait tous les secrets stockés ou accepterait une
déclaration distincte de celle du descripteur nécessite une autre preuve de sécurité.

## Cas éprouvé sur le banc Node et Python

La déclaration publique `[{ "nom": "UPKEEP_PASSWORD", "mode": "genere" }]` ne déclenche aucun appel
de saisie. Au premier échange, le guest annonce le nom manquant. L'hôte tire 32 octets avec
`crypto.getRandomValues` et les code en 64 caractères hexadécimaux. Le guest acquitte après écriture
atomique et synchronisation de `.vault-parametres.json` sous `/app/var`. Le fichier est créé en mode
`0600`. Sur le banc, le processus lancé dans le guest de test hérite de la valeur via son
environnement. Au redémarrage, l'annonce est vide, le tirage n'est pas rappelé et le nouveau
processus hérite de la même valeur. Les valeurs d'une déclaration retirée restent sur disque et sont
absentes de l'environnement du processus.

Le banc utilise des tubes et un répertoire temporaire. En production, la protection du JSON au repos
doit être assurée par le backend du volume chiffré sous sa clé existante. Le contrôle `/app/var` sur
`/dev/sdb` vérifie le montage côté guest. La liaison de ce disque au backend chiffré doit être
vérifiée côté Worker.

## Accord du 14 décembre 2026

L'arbitrage délégué par le propriétaire approuve le format paquet v2, manifeste v2, descripteur v4
et registre `.vault-parametres.json` avec conservation des valeurs retirées. Il approuve le tirage
de 256 bits et le chiffrement authentifié du volume pour les valeurs stockées. La déclaration
explicite doit être liée au paquet démarré. Le canal Worker–guest doit fonctionner sans écho ni
journal. Une valeur fournie manquante reste absente.

- **1a.** Le démarrage à froid systématique des paquets v4 est accepté pour la première tranche. La
  suivante doit injecter les secrets privés après la reprise de l'instantané public, derrière la
  barrière et après le réensemencement. Cette tranche ou une mesure sous 60 s est nécessaire pour
  valider l'étape 6.
- **1b.** Le statut reste proposé jusqu'à la preuve de bout en bout dans le navigateur, sur le
  volume chiffré réel. Upkeep doit s'ouvrir sans saisie et la valeur doit survivre au verrouillage,
  à la réouverture et à une restauration.
- **1c.** Un autre fournisseur que celui qui implémente doit relire la frontière de confiance à
  effort maximal.
- **1d.** Le câblage ultérieur peut étendre la Piste B au démarrage du Worker et de la VM, à
  `guest.Dockerfile` et à `guest-init.sh`. La Piste D laisse ces fichiers à B. Si B a besoin d'un
  fichier de D, tel que `build-image.mjs`, elle attend la fusion de D.

## Conditions de câblage relevées en relecture

- Appliquer `stty raw -echo` et faire vérifier par le guest le mode brut et l'absence d'écho avant
  d'annoncer les noms manquants. Refuser l'échange si le réglage ne peut pas être confirmé.
- Vérifier la capacité du transport réel avec les trames près de 16 Kio. Traiter explicitement les
  ajouts cumulés qui dépassent ce plafond alors que chaque valeur respecte les 4 096 octets.
- Définir et éprouver le passage de `fourni` à `genere` avec une valeur déjà persistée. Le guest
  actuel refuse une ancienne valeur qui ne respecte pas le format du secret généré. Le changement ne
  doit ni écraser cette valeur ni créer silencieusement une nouvelle identité.
- Accorder le délai de saisie avec les délais du canal et du boot. Éprouver une saisie tardive et un
  abandon sans envoi tardif de valeurs.
- Vérifier la limite `maxlength` du formulaire et la borne réelle en octets UTF-8. Éprouver la
  saisie d'un PEM multiligne en conservant ses retours à la ligne.

## Mise en œuvre de la tranche 2

La fusion de cette tranche active la v4 dans les lecteurs de production et la déclaration dans
`fabriquer-paquet`. La fabrication lit `vault-app.json` et transmet la déclaration du paquet v2 au
manifeste v2 puis au descripteur v4. Le Worker retient les déclarations du descripteur admis pour le
boot, y compris depuis un descripteur signé et depuis sa copie scellée hors connexion. Il exige un
backend OPFS chiffré et vérifie que l'adaptateur de ce backend est branché en IDE primaire esclave
(`/dev/sdb`). Le guest contrôle le montage correspondant sur `/app/var`.

La fabrication de l'instantané public démarre et chauffe Puma sans échange de paramètres. Le guest
refuse la capture publique dès qu'un échange a été engagé ou qu'un registre est présent. En reprise,
le Worker applique le delta et attend sa barrière durable. Il corrige l'horloge, réensemence le
noyau et exécute le crochet Rails de l'ADR 0058. Sous les deux barrières de requêtes, le pont
obtient les paramètres et remplace le Puma de fabrication. Les migrations et le nouveau Puma
héritent des valeurs via leur environnement. Les initialiseurs Rails retrouvent ainsi les paramètres
même s'ils les lisent une seule fois. Si l'arrêt du Puma public échoue après la fusion durable, le
guest signale un repli à froid. Ce démarrage relit le registre durable et retrouve les mêmes
valeurs. Le Worker sonde ensuite la disponibilité de Rails. Le crochet `secret` vérifie le condensat
de la clé du coffre après sa prise en compte par le Puma de fabrication. Il rapporte le condensat
`cleCookie` de ce processus réensemencé avant son arrêt. Le pont lit le même fichier du coffre pour
transmettre la `SECRET_KEY_BASE` au Puma relancé. Le test guest oppose cette valeur à la clé de
fabrication héritée du pont.

À froid, le Worker ajoute `vault.parametres=1` à la ligne du noyau. Après montage et démarrage
éventuel de PostgreSQL, le guest ouvre le pont série et attend l'échange avant les migrations et
Puma. Le même chemin relit le registre lors d'une réouverture et après une restauration. La v4
n'utilise pas de capture mémoire privée dans cette tranche. Une version antérieure du paquet ou le
retrait d'une déclaration laisse le registre sur le volume.

Le pont règle `stty raw -echo` et le guest vérifie les attributs avec `termios` avant d'annoncer la
disponibilité du canal. La série transporte des tranches acquittées de 1 024 caractères base64.
Chaque valeur forme un document distinct, borné à 16 Kio, ce qui permet de dépasser 16 Kio cumulés
tout en gardant la borne de 4 096 octets UTF-8 par valeur. Le guest valide tous les ajouts, fusionne
et synchronise le registre en une seule opération. Le Worker filtre l'échange avant le transcript et
le pont exclut les journaux pendant l'échange. Le canal applicatif du cadre reste à l'écart de la
saisie.

Lors d'un passage de `fourni` à `genere`, une valeur persistée est gardée si elle possède déjà la
forme attendue, soit 64 chiffres hexadécimaux minuscules. Le guest refuse l'échange avant d'annoncer
les noms manquants si la valeur a une autre forme. Une saisie peut être omise. La page et le
courtier bornent l'attente à 120 s, le Worker borne l'échange à 145 s et le guest à 150 s. Un
abandon termine le démarrage et une réponse expirée ne part pas vers le guest. Le champ multiligne
conserve les retours à la ligne et mesure la taille en octets avant envoi.

## Preuve navigateur

`tests/e2e/parametres-applicatifs.spec.mjs` utilise un vrai Rails et un profil Chromium persistant.
Le témoin est bâti sur l'application de référence SQLite et déclare `UPKEEP_PASSWORD` en mode
`genere`. Le parcours PostgreSQL d'Upkeep avec échange de paramètres reste à éprouver dans le
navigateur. Un initialiseur lit la valeur au lancement de Rails et le document applicatif rend son
SHA-256. L'épreuve compare cette empreinte après reprise publique, verrouillage et réouverture, puis
après restauration de l'archive dans l'OPFS d'une seconde origine. Une autre ouverture transporte un
PEM et quatre champs de 4 Kio par le vrai port série. Le témoin écrit la valeur de
`CERTIFICAT_TRANSPORT` sur les sorties de Puma. La sonde observe la série brute du guest pour
vérifier l'absence d'écho et de fuite via les journaux. Le lot 7 de `reprise.yml` fabrique le paquet
témoin et son instantané.

Le 14 décembre 2026, Chromium a rendu la même empreinte aux trois ouvertures. La reprise distribuée
a rendu le témoin en 142,529 s, dont 85,143 s à partir du lancement de la VM. La réouverture à froid
a pris 119,335 s et le démarrage après restauration 126,960 s. Le relevé provient d'un environnement
partagé. La relecture indépendante a vérifié le lien au disque chiffré et l'ordre de reprise.
L'objectif de 60 s reste une condition d'adoption.

Le lot 7 de la recette GitHub 49221123556, exécutée sur `94014971`, a aussi passé le scénario de
conservation sur une image construite par Docker. Le témoin a répondu en 83,065 s après le clic,
dont 49,497 s depuis le lancement de la VM. La réouverture à froid a pris 82,221 s et le démarrage
après restauration 89,726 s. Le délai jusqu'à l'application utilisable dépasse encore 60 s.
