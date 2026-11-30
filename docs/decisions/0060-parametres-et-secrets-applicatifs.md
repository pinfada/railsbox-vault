# 0060 — Paramètres et secrets applicatifs du coffre

- Statut : proposé, mise en œuvre incomplète.
- Date : 2026-11-30.
- Contexte : #372, suite de #358 ; ADR 0055, 0056 et 0058.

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

Le descripteur actuel est en version 3. Un ancien lecteur en ignore les champs inconnus : y ajouter
un champ facultatif ne peut pas lui imposer cette nouvelle règle. Le chemin à étudier est une
version 4 explicite et strictement validée pour les paquets à paramètres, refusée par les anciens
lecteurs, avec maintien de la lecture v3 des paquets existants. La fabrication doit transmettre la
déclaration jusqu'au descripteur et lier le choix de reprise à cette déclaration validée. Le
scellement hors ligne couvre déjà le JSON entier, mais le descripteur servi en ligne repose
aujourd'hui sur l'origine de confiance : la signature de l'ADR 0059 n'est pas encore livrée. Ce
projet ne prétend donc pas authentifier une déclaration contre une origine compromise.

Une première tranche éprouve la propagation en mémoire par les contrats paquet v2, manifeste v2 et
descripteur v4 sous une option interne explicitement activée ; les lecteurs et outils de production
refusent encore ces versions par défaut. La sélection de l'instantané distribué refuse toute v4,
même si une déclaration était mal transmise. Cette garde n'active pas le parcours : elle prépare un
boot à froid lorsque la version et les autres contrats pourront être livrés ensemble.

Le canal à concevoir doit éviter de relire les valeurs persistées vers la page : le guest peut
annoncer quels noms déclarés sont déjà présents, puis recevoir uniquement les valeurs absentes. Le
Worker compare cette annonce à la déclaration vérifiée, n'envoie que les nouveaux secrets générés et
les saisies consenties, et ne relaie aucune de ces trames au journal. Le guest valide à nouveau les
noms, fusionne avec l'existant, synchronise avant de lancer l'application, et refuse une corruption
ou un échec d'écriture. Un protocole qui retransmettrait tous les secrets stockés ou accepterait une
déclaration distincte de celle du descripteur nécessite une autre preuve de sécurité.

## À démontrer avant adoption

Le format et l'origine de la déclaration, les champs du contrat de message, le dialogue accessible,
le canal vers le guest, l'écriture atomique et durable sur le volume chiffré, et leur intégration au
cycle de mise à jour et de restauration restent à réaliser et vérifier ensemble. En particulier, un
plan en mémoire ou un test unitaire ne prouve ni le chiffrement ni la durabilité. La présente
décision reste proposée tant que les preuves navigateur et guest de bout en bout ne sont pas
disponibles.
