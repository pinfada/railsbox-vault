# 0060 — Paramètres et secrets applicatifs du coffre

- Statut : proposé, mise en œuvre incomplète.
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

Le descripteur actuel est en version 3. Un ancien lecteur en ignore les champs inconnus. Une version
4 explicite permet d'exiger la nouvelle règle tout en maintenant la lecture v3 des paquets
existants. La fabrication doit transmettre la déclaration jusqu'au descripteur et lier le choix de
reprise à la déclaration du paquet retenu. Le scellement local couvre le JSON entier. Pour une
distribution signée, l'ADR 0059 lie l'identité de l'éditeur aux octets exacts du descripteur. Un
éventuel parcours v4 servi sans cette signature dépendrait de l'origine de confiance.

Une première tranche éprouve la propagation en mémoire par les contrats paquet v2, manifeste v2 et
descripteur v4 sous une option interne explicitement activée ; les lecteurs et outils de production
refusent encore ces versions par défaut. La sélection de l'instantané distribué refuse toute v4,
même si une déclaration était mal transmise. Cette garde n'active pas le parcours : elle prépare un
boot à froid lorsque la version et les autres contrats pourront être livrés ensemble.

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

## À démontrer avant adoption

Le format et l'origine de la déclaration, les champs du contrat de message, le dialogue accessible,
le canal vers le guest, l'écriture atomique et durable sur le volume chiffré, et leur intégration au
cycle de mise à jour et de restauration restent à réaliser et vérifier ensemble. En particulier, un
plan en mémoire ou un test unitaire ne prouve ni le chiffrement ni la durabilité. La présente
décision reste proposée tant que les preuves navigateur et guest de bout en bout ne sont pas
disponibles. Le parcours de production de cette branche refuse encore la v4. L'image guest devra
embarquer le JSON des noms réservés à côté du module de stockage. Le parcours de démarrage réel
devra appeler les modules de paramètres avant la migration et le lancement de Rails.
