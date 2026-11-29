# Validation de l'import Git

Le 28 novembre 2026, les deux fabrications ont été lancées depuis l'interface locale dans Chromium,
avec Docker et un dossier de sortie isolé pour ne pas remplacer les artefacts existants.

| Source                                                 | Git utilisé                                                                                                          | Résultat                                                                                                   |
| ------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| Application vierge générée par `rails new` avec SQLite | Dépôt local, accessible à l'interface par une URL HTTPS de test redirigée localement par Git ; commit `d19f35128e8f` | Paquet `rails-vierge`, version `0.0.0-git.d19f35128e8f`, schéma `0` ; compilation des assets réussie       |
| [Upkeep](https://github.com/sansari/upkeep)            | URL HTTPS publique, commit `31019d98a731e3fde6642d0451026a07a7729139`                                                | Paquet `upkeep`, version `0.0.0-git.31019d98a731`, schéma `20261001000000` ; PostgreSQL et assets préparés |

Chaque dossier de sortie contient `paquet.json`, l'image applicative, la graine et leurs versions
compressées. Les deux dépôts étaient sans tag : la version provient donc du commit. Le comportement
avec tag est vérifié par les tests unitaires. La preuve Rails vierge utilise une redirection Git
locale : elle vérifie le clonage, pas la connectivité HTTPS à un serveur distant. La preuve Upkeep
utilise réellement GitHub.

Après les dernières modifications de l'import, les deux fabrications ont été rejouées depuis
l'interface : deux tests Playwright réussis pour chacune. Les contrats des deux résultats ont été
validés, puis la taille et l'empreinte SHA-256 des quatre fichiers de chaque paquet ont été
contrôlées sur disque. Les deux fabrications ont conservé les identités et commits du tableau.

La fabrication d'Upkeep a été rejouée après l'ajout de la reprise du suivi : l'interface affiche le
chemin réel du dossier de sortie isolé et conserve l'avertissement concernant `UPKEEP_PASSWORD`. Un
test distinct vérifie la reconnexion après une interruption réseau, puis le rechargement de la page
pendant une fabrication, sans lancer de nouvelle construction.

Après isolation des sorties par défaut et utilisation des identifiants d'images Docker propres à
chaque construction, Upkeep puis le dépôt Rails vierge du tableau ont de nouveau été fabriqués
depuis l'interface, sans variable de sortie imposée. Les tests ont vérifié que le descripteur
`artifacts/application.json` et le contrat `artifacts/reference-image/paquet.json` restent
inchangés. Chaque résultat est dans un dossier distinct sous `artifacts/paquets/`. Ces deux essais
ont d'abord été exécutés successivement.

Un essai de deux fabrications simultanées a ensuite mis en évidence une course : l'une des images
Docker devenait inaccessible lorsque l'autre construction déplaçait leur étiquette partagée. Après
correction, le même test a réussi avec Upkeep et le dépôt Rails vierge en parallèle : il relit
`config/application.rb` dans chaque image produite et vérifie que le code correspond bien à
l'identité déclarée. Le test est dans `tests/e2e/interface-paquet-git.spec.mjs` et s'active avec
`VAULT_TEST_CONCURRENCE=1` ; l'URL du dépôt Rails vierge y est redirigée vers le dépôt local, comme
pour les essais précédents. Ce résultat précède le nouveau contrôle des schémas secondaires : avec
la révision récente d'Upkeep, le test ne peut plus aboutir tant que ces schémas ne sont pas pris en
charge.

La garde des liens symboliques a été vérifiée sous Linux : les 16 tests de contrôle de source ont
réussi, sans test ignoré. L'import examine aussi le mode des fichiers dans l'index Git, car sous
Windows un lien peut être extrait comme un fichier ordinaire. Ce cas a été testé avec
`core.symlinks=false` sous Windows et sous Linux.

Une autre application vierge générée avec `rails new -d postgresql` déclare quatre connexions
distinctes. Avant ajout du contrôle, sa construction échouait car seul `DATABASE_URL` était
configuré. L'import refuse désormais cette configuration avant Docker en nommant les connexions.

Les deux paquets fabriqués ont ensuite été démarrés sous v86 dans le banc Node
`tools/vm/verifier-paquet-git.mjs`, avec le rootfs local et une copie de leur graine : Upkeep a
répondu HTTP 401 sur `/` en 119,9 s, et l'application Rails vierge HTTP 404 en 122,6 s. Ces statuts
attestent que leurs applications ont répondu ; ce banc ne vérifie pas leur parcours complet dans la
coquille ni la conservation de données après fermeture.

Une vérification HTML du paquet Upkeep récent a ensuite reçu une redirection vers `/session/new`,
puis une page de connexion HTTP 200. À ce commit, l'authentification lit `UPKEEP_PASSWORD` ; le
runtime de l'image testée ne fournit pas cette variable et le code de l'application refuse toute
connexion si elle est absente. **Ce paquet démarre donc, mais son tableau de bord n'a pas été rendu
utilisable par cette fabrication.** Le paquet Upkeep 1.0.0 déjà présent et ouvert dans le navigateur
est différent de ce commit et ne démontre pas que sa version récente peut se connecter.

Un essai supplémentaire sur une copie jetable du rootfs et de la graine a fourni un mot de passe de
test, puis soumis le formulaire de connexion. Il a obtenu HTTP 500 :
`ActiveRecord::StatementInvalid`, `PG::UndefinedTable`, table `solid_cache_entries` absente. Le
schéma de cache est distinct du schéma principal, bien que les deux connexions utilisent la même
`DATABASE_URL`. Les constructions réussies ci-dessus ne prouvent donc pas une base complète. Le
contrôle refuse maintenant les schémas ou migrations secondaires détectés, y compris avec une URL
partagée, plutôt que de produire à nouveau ce paquet incomplet. La prise en charge générique de ces
schémas reste à réaliser ; le test du formulaire utilise uniquement une valeur jetable.

Deux expériences complémentaires, dans des conteneurs Docker jetables sans réseau ni données du
coffre, vérifient pourquoi le simple chargement de tous les schémas dans une base partagée serait
insuffisant. Avec deux migrations de même numéro sur des connexions distinctes, la seconde est
ignorée lorsque les connexions partagent la table `schema_migrations` : résultat `1|0`. Dans le
prototype avec une base PostgreSQL distincte par connexion, les deux migrations sont appliquées :
résultat `1|1`. Les bancs sont `tools/vm/demontrer-collision-migrations.mjs` et
`tools/vm/demontrer-bases-separees.mjs` ; ils utilisent une image de test contenant l'application
Rails et n'installent aucun mécanisme dans le produit. Cette expérience ne couvre pas encore la
gestion des mises à jour, des sauvegardes ni des secrets applicatifs. Le refus des configurations
concernées reste donc en place jusqu'à leur prise en charge complète.

Le second banc simule aussi l'échec d'une migration après la validation d'une migration sur une
autre connexion : l'état intermédiaire constaté est `1|0`, puis une nouvelle exécution de
`db:migrate` aboutit à `1|1`. Le résultat a été obtenu avec des URL secondaires explicites et en
supprimant ces URL dans une copie jetable de la configuration. Il valide le comportement Rails dans
ce cas précis ; il ne démontre pas encore la reprise après une coupure réelle du coffre, ni que le
mécanisme actuel détecte une modification du seul schéma secondaire.

Un premier composant de comparaison suit désormais chaque base séparément et refuse une régression,
y compris vers une cible antérieure à une migration interrompue. Ses tests couvrent aussi l'ajout
d'une base et les marqueurs invalides. Un contrat expérimental conserve aussi ces versions et
l'intention de migration dans un manifeste de format futur. Le format actuel refuse ces champs :
ainsi un ancien lecteur ne peut pas les ignorer sur un coffre qu'il accepterait d'ouvrir. Ce format
futur reste lui-même refusé par le runtime actuel. Le suivi n'est pas encore raccordé au guest ni au
processus de migration : il ne change donc pas encore le comportement de l'import.

La décision de mise à jour sait maintenant comparer ces vecteurs : une modification secondaire
demande une migration, et une cible ou un paquet précédent dont une base a régressé est refusé. Le
manifeste refuse également une réécriture qui omettrait les schémas constatés. Ces chemins restent
expérimentaux : aucun format multi-bases n'est encore émis ni ouvert en production.

Le Worker peut aussi conserver une intention contenant toutes les bases et attend désormais, pour ce
contrat expérimental, un constat complet du guest avant de faire suivre le manifeste. Le lecteur de
série refuse un constat prématuré, mal formé ou répété. Ces règles ont été testées sur des constats
simulés ; le guest ne produit pas encore ce constat multi-bases et la reprise réelle après coupure
reste à vérifier.

Le prototype d'isolation PostgreSQL a été extrait dans un fichier générique, encore inactif dans
l'image. Il redirige uniquement les connexions secondaires explicitement déclarées vers des bases
locales distinctes ; les noms invalides, les doublons et les URL étrangères sont refusés. Les essais
de migrations utilisent ce même prototype et les contrôles de configuration sont exercés dans des
conteneurs jetables (`tools/vm/verifier-connexions-postgresql.mjs`).

Un second prototype interroge directement les tables `schema_migrations` de chaque base locale et ne
publie le constat que si toutes les versions maximales correspondent et si les migrations attendues
sont présentes. Le banc PostgreSQL réel vérifie le refus d'une base absente, d'une version
divergente et d'une migration ancienne retirée alors que le maximum reste inchangé. Un prototype
produit maintenant cette liste depuis le cluster préparé ; le banc la réutilise pour les
vérifications et contrôle aussi les refus de base absente et de nom répété. Une option de
fabrication strictement expérimentale génère l'inventaire dans l'image du paquet : l'essai a
construit le commit Upkeep `31019d9` (trois bases, dont huit migrations principales) et un
`rails new -d postgresql` vierge `87015f5` (quatre bases sans migration). Rails vierge a également
signalé l'absence de libvips, qui peut limiter le traitement d'images. Les inventaires ont été
confrontés aux bases présentes dans des copies jetables de ces deux images, avec succès. Le guest
dispose d'un chemin expérimental de vérification avant lancement, autorisé par un paramètre de test
et qui refuse toute migration. Dans la VM v86, avec des copies jetables des images, le contrôle a
précédé une réponse HTTP pour Rails vierge (404 en 149,3 s, aucune page d'accueil configurée) et
Upkeep (401 en 134,3 s). Le banc `tools/vm/verifier-boot-multibases.mjs` n'ouvre aucun coffre réel.
Deux autres démarrages sur des copies jetables de Rails vierge ont vérifié que l'absence du
paramètre expérimental et une demande de migration sont refusées avant le lancement de Rails. Ces
essais ne démontrent pas leur utilisation dans le navigateur ni la connexion Upkeep ; les secrets et
les mises à jour restent à raccorder. L'import normal continue de refuser ces configurations.

Sur une autre copie jetable, un essai exploratoire a chargé les schémas `cache` et `queue` avant
Rails et fourni un mot de passe temporaire. Le chargement manuel neutralise la protection Rails de
production et certains dumps utilisent `force: :cascade` : il est limité à cette copie vierge et ne
constitue pas une procédure de migration sûre. Avec ces schémas et un signal HTTPS fixé par le banc,
la connexion a réussi et le tableau de bord a répondu. Sans ce signal, Rails n'émettait pas le
cookie marqué `Secure`. Le relais du Worker pose maintenant ce signal pour son transport local privé
; le cadre applicatif ne peut pas en choisir la valeur. Le banc a ensuite rejoué la connexion par le
module de relais réel : le tableau de bord répond et le cookie n'est pas transmis au cadre. Il
s'agit d'une épreuve Node avec un port simulé, pas encore d'un parcours complet dans le navigateur
avec le paquet récent.

L'import signale désormais les références littérales à des variables pouvant contenir des secrets,
sans lire ni inclure leur valeur. C'est un avertissement statique : il ne détermine pas si chaque
variable est requise, ne détecte pas toutes les références dynamiques et ne fournit pas de mécanisme
de saisie ou d'injection sécurisée des secrets dans le coffre. Cette capacité reste à concevoir pour
les applications qui en ont besoin.

Un prototype isolé valide désormais une trame de paramètres et écrit un fichier privé atomiquement
dans un répertoire de données fourni ; les noms de variables sensibles au fonctionnement du runtime
sont interdits. Les essais en conteneur jetable couvrent les trames mal formées, les doublons, les
tailles et la relecture. Un encodeur JavaScript et un récepteur Python ont été éprouvés avec une
valeur jetable. Dans la VM Upkeep expérimentale, un mot de passe jetable est transmis sur le port
série avant Rails : la connexion et le tableau de bord fonctionnent, sans écho de la valeur ni de sa
trame sur la série. Le banc utilise une graine temporaire non chiffrée ; il ne prouve pas encore le
stockage chiffré, la réouverture, ni l'interface et le Worker du produit. Un autre banc Chrome écrit
une valeur jetable dans un secteur du backend OPFS chiffré réel, le referme puis le relit : la
valeur est retrouvée avec la bonne clé, une mauvaise clé est refusée et elle n'apparaît pas en clair
dans les six fichiers inspectés. Cet essai ne passe pas par le système de fichiers de la VM et ne
prouve donc pas à lui seul le stockage des paramètres du guest de bout en bout. La session de
confiance utilise désormais le même canal expérimental et ne transmet les paramètres qu'après le
signal du guest ; les octets reçus pendant l'échange sont exclus du diagnostic. Le banc VM a rejoué
la connexion avec ce filtre. Le passage depuis l'interface du produit jusqu'à la session reste à
vérifier avec le volume chiffré. Le canal peut demander les valeurs à la réception de `PRET`, et
n'appelle pas la saisie si le guest signale des paramètres déjà présents. La demande différée et la
connexion Upkeep ont été rejouées dans la VM ; la réouverture est vérifiée dans le banc navigateur
décrit plus bas.

Un courtier expérimental prépare l'échange sur le canal privilégié : une seule demande à la fois,
identifiant éphémère, contrôle des noms et refus des réponses tardives. La réponse peut être reçue
pendant le démarrage sans attendre derrière lui dans la file du Worker. Une boîte de saisie
générique côté coquille écoute cette demande et répond sur le canal privé. Le banc navigateur
vérifie les champs masqués, la validation et l'annulation, sans démarrer le Worker ni la VM. Un test
unitaire relie désormais le contrat expérimental, le courtier et le canal série sans placer les
valeurs dans la ligne du noyau. Un essai navigateur isolé relie aussi la boîte, le courtier et le
filtre par un vrai `MessageChannel`, avec un guest simulé ; il vérifie que la valeur et sa trame ne
figurent pas dans le diagnostic simulé. À ce stade, le lecteur de production refusait ce contrat ;
les validations et le raccordement réalisés depuis sont décrits plus bas.

La fabrication expérimentale peut aussi inscrire la liste des noms de paramètres dans l'image, sans
leurs valeurs. Un paquet Upkeep préparé ainsi a été démarré dans la VM et la connexion a réussi sans
modifier manuellement cette déclaration. Le banc peut maintenant proposer automatiquement les noms
repérés dans le code : `UPKEEP_PASSWORD` pour Upkeep, aucun pour l'application Rails vierge. Les
deux images expérimentales ont été fabriquées ; l'image Upkeep issue de la détection a les mêmes
couches que celle utilisée pour l'essai VM précédent. L'analyse statique peut manquer des lectures
dynamiques ou proposer des valeurs facultatives : elle ne démontre pas qu'une variable est
obligatoire. Son transport dans un descripteur compatible et son utilisation par l'import normal
restent à réaliser. Un contrat expérimental versionné vérifie désormais ces déclarations en
conservant les contrôles de la version actuelle ; le lecteur de production refusait alors cette
version. Sa forme a été essayée avec les métadonnées des images Upkeep et Rails vierge, sans publier
ni ouvrir ces descripteurs.

Il signale aussi les lectures littérales `ENV.fetch("NOM")` sans valeur par défaut lorsque la
variable ne figure pas dans la configuration explicite du guest, y compris si son nom ne ressemble
pas à un secret. Les fichiers de test et les appels avec défaut ou bloc ne sont pas retenus par ce
contrôle. Une alerte indique un risque à vérifier, pas la preuve que le chemin de code est exécuté
en production ; les lectures dynamiques et les autres formes Ruby peuvent lui échapper.

Un banc isolé réunit maintenant le guest Upkeep expérimental et le backend OPFS chiffré réel dans
Chrome, avec un profil et une origine temporaires. Il prépare un volume neuf ; la boîte de saisie et
le courtier du produit transmettent une valeur jetable au Worker du banc, qui l'envoie au guest. Le
banc se connecte à Upkeep, arrête la VM et ferme le volume. Après réouverture du même volume et un
second démarrage à froid sur une image système neuve, Upkeep accepte à nouveau la connexion sans
redemander le paramètre. La valeur, son encodage direct et la trame de paramètres complète ne
figurent ni dans les journaux série filtrés ni en clair dans les six fichiers OPFS inspectés. Ce
test est reproductible avec `node tools/vm/verifier-guest-parametres-opfs.mjs` après fabrication de
l'image expérimentale `railsbox-vault-experience:upkeep-auto`. Il utilise un Worker de test : il ne
vérifie pas encore le Worker du produit ni les migrations multi-bases.

Le banc de fabrication peut déduire les noms des bases secondaires de `database.yml` en mode `auto`,
sans connaître l'application. Il trouve `cache` et `queue` dans Upkeep, et `cable`, `cache` et
`queue` dans l'application Rails PostgreSQL vierge. Les deux images construites avec cette détection
ont été vérifiées en conteneur jetable : les bases présentes et leurs versions concordent avec
l'inventaire produit. Le contrôle refuse aussi une migration inattendue, même inférieure au maximum
déjà appliqué : ce cas a été injecté dans une copie jetable d'Upkeep. Ce mode reste expérimental :
l'import normal continue de refuser les configurations qu'il ne sait pas encore préparer et ouvrir
sûrement.

La construction Rails vierge a signalé l'absence de libvips. L'import avertit désormais lorsque
`image_processing` figure dans les dépendances : les miniatures peuvent échouer si elles sont
utilisées, car le runtime ne fournit pas les outils natifs de transformation d'images. L'alerte ne
prétend pas que l'application utilise effectivement cette fonctionnalité.

Pour SQLite, l'import refuse désormais les schémas secondaires conventionnels ou les chemins de
migrations littéraux qui existent : le manifeste actuel ne sait pas suivre leur version. Une
application Rails vierge dont ces chemins n'existent pas passe ce contrôle. L'inspection est
statique ; elle ne prouve pas qu'une configuration Ruby dynamique soit entièrement analysée.

La fabrication isolée utilise ses propres étiquettes Docker et ne déplace pas les étiquettes
historiques. Elle attend également le succès de l'export et de la construction des disques : un
export interrompu ou un destinataire arrêté est un échec. Les deux cas sont rejoués en test ; une
application Rails SQLite vierge a aussi été fabriquée dans un dossier de sortie séparé, sans changer
l'identifiant de l'image Docker historique.

Un planificateur expérimental confronte maintenant les inventaires de départ, constaté et cible,
ainsi que l'intention de migration. Il n'écrit aucune donnée. Sur Upkeep dans deux conteneurs
jetables, avec URL PostgreSQL explicite puis héritée, une erreur déclenchée dans une migration
laisse une base migrée et l'autre non ; le plan reconnaît la reprise uniquement avec l'intention
correcte. Il refuse notamment une migration antérieure manquante, une migration inattendue et le
retrait d'une base. L'ajout d'une base est également refusé pour l'instant. Cette expérience simule
une erreur Rails, pas une coupure réelle du navigateur ou de l'alimentation ; le planificateur n'est
pas encore raccordé au produit.

Un second banc met en œuvre ce plan avec une intention écrite et synchronisée avant `db:migrate`.
Sur une copie jetable d'Upkeep, il vérifie le refus sans autorisation, puis une erreur Rails et un
arrêt forcé du processus de migration après modification d'une base. Dans les deux cas, l'intention
reste présente et la reprise autorisée termine la seconde base ; le marqueur final est avancé et une
nouvelle reprise est sans effet. PostgreSQL est arrêté puis redémarré entre les étapes. Cette preuve
reste limitée à un conteneur : elle ne simule pas une coupure du navigateur, du stockage OPFS ou de
l'alimentation, et n'autorise pas encore les changements de liste de bases. Le banc confronte aussi
l'inventaire à une ancre simulant le manifeste du Worker : une divergence est refusée, et un
marqueur final déjà avancé est accepté avec l'intention correspondante. Le transport authentifié de
cette ancre depuis le Worker du produit est maintenant essayé au démarrage, comme indiqué
ci-dessous. Le manifeste voisin actuel est un fichier OPFS contrôlé par l'origine de confiance ; son
contenu n'est pas, à lui seul, une preuve cryptographique d'authenticité.

La graine expérimentale construite avec plusieurs bases embarque maintenant une copie privée de
l'inventaire initial. Dans le banc de migration, ce fichier du répertoire de données et un marqueur
d'intention voisin sont réellement mis à jour ; la copie de l'inventaire dans le paquet reste
inchangée. Cette fabrication reste distincte de l'import normal.

Le banc peut transmettre une ancre de versions et d'empreintes sur le port série, après l'échange
des paramètres applicatifs. Les codecs JavaScript et Python vérifient sa forme et sa taille ; le
récepteur refuse d'écraser un fichier existant. Dans une VM Upkeep expérimentale, l'ancre correcte a
été comparée aux inventaires avant le lancement de Rails, puis la connexion et le tableau de bord
ont fonctionné. L'essai pilote les canaux par un harnais : il ne prouve pas encore le démarrage
complet par le Worker du produit ni la migration dans un coffre OPFS après une coupure.

Un autre essai dans Chrome, sur une origine et un profil temporaires, a créé un coffre OPFS et
démarré l'image Upkeep multi-bases avec le Worker du produit, son dialogue de paramètre et son ancre
de migrations. Le lecteur de descripteur expérimental n'était activé que par substitution en mémoire
dans ce banc. Le formulaire de connexion et le tableau de bord ont répondu après authentification.
Ce premier résultat ne rend pas le lecteur expérimental disponible en production.

Une première tentative de réouverture a révélé une limite : le contrôle de l'emplacement exigeait le
format de manifeste 4 et classait le manifeste expérimental 5 comme un disque étranger, même quand
son identifiant était correct. Le banc a d'abord franchi ce contrôle par substitution en mémoire ;
le raccordement et les vérifications réalisés depuis sont décrits ci-dessous.

Avec ces deux substitutions limitées au banc, un nouvel essai Chrome a créé le coffre, connecté
Upkeep, verrouillé le coffre puis l'a rouvert avec sa phrase. L'application a redémarré sans
redemander son paramètre ; l'essai vérifie l'état de démarrage et l'inventaire des bases, mais ne
rejoue pas la connexion après ce second démarrage. Une migration après coupure reste à vérifier dans
ce parcours, ainsi que la prise en charge du format 5 par la sauvegarde et la restauration.

Le codec d'archive distingue désormais le manifeste expérimental 5 du fichier chiffré 4 qu'il
décrit. Un test en mémoire exporte puis restaure une petite archive en conservant les schémas et
leur empreinte ; il vérifie aussi le refus d'une géométrie incohérente ou d'une autre identité avant
ouverture de la cible. Le contrôle de compatibilité ordinaire refuse toujours ce format : l'essai ne
démontre ni une sauvegarde OPFS complète ni une restauration utilisable par le produit.

Un essai Chrome ultérieur a sauvegardé le coffre expérimental réel, puis restauré cette archive dans
un second profil temporaire, avec un stockage OPFS indépendant. Le code de récupération a ouvert le
coffre restauré et l'application a redémarré sans redemander son paramètre. En plus des deux
substitutions déjà décrites, le banc autorise explicitement le format 5 dans les attentes de
restauration. Il vérifie le démarrage et l'inventaire des bases, pas une nouvelle connexion dans
l'application restaurée. Ces substitutions n'activent pas le format en production ; les migrations
après interruption restent à démontrer de bout en bout.

Après raccordement des contrôles de portabilité au code du Worker, le même parcours a réussi avec
une seule substitution : l'activation du lecteur de descripteur expérimental. Le Worker reconnaît le
manifeste 5 et transmet à la restauration la plage de formats du descripteur. La sauvegarde, la
restauration dans le second profil et le redémarrage ont réussi. À ce stade, le lecteur de
production refusait le descripteur expérimental et l'import Git ne fabriquait pas encore ce paquet.

La fabrication expérimentale extrait désormais l'inventaire et les noms de paramètres depuis
l'identifiant immuable de l'image qu'elle vient de construire, dans un conteneur sans réseau et en
lecture seule. Elle refuse une divergence entre ces métadonnées et les bases ou paramètres détectés
dans la source. Cette vérification a réussi sur Upkeep (trois bases, un paramètre) et sur Rails
vierge (quatre bases, aucun paramètre). Elle ne rend pas encore le paquet disponible depuis
l'interface d'import Git.

La fabrique de paquets possède désormais un mode expérimental isolé qui utilise cette détection,
construit les disques et écrit `paquet-multibases-experimental.json`. Il exige un dossier de sortie
vide, ne publie pas `paquet.json` et refuse les gestes de rétention. Deux fabrications complètes ont
réussi, sur Upkeep et sur Rails vierge ; les empreintes des disques et des fichiers compressés ont
été relues et les deux contrats ont été assemblés avec un runtime de test pour vérifier leur forme.
Le runtime lui-même n'a pas été vérifié dans cet assemblage, et l'interface Git n'active pas encore
ce mode.

Un essai Chrome ultérieur a utilisé directement le contrat, les disques et les fichiers compressés
du paquet Upkeep ainsi fabriqué, après contrôle de leurs empreintes. Sur un runtime temporaire
adapté et avec le lecteur expérimental activé dans le banc, Upkeep s'est affiché et la connexion a
réussi ; après sauvegarde et restauration dans un second profil, l'application a redémarré sans
redemander son paramètre. Cet essai ne valide pas encore la connexion après restauration, ni le
paquet Rails vierge dans ce même parcours. Les démarrages ont duré plusieurs minutes ; ce banc ne
détermine pas la cause de cette durée.

Le même banc a ensuite utilisé le paquet PostgreSQL fabriqué depuis une application Rails vierge.
Dans Chrome, elle a affiché sa page 404 attendue, car elle ne définit aucune route racine ; aucune
saisie de paramètre n'a été demandée. Après verrouillage, sauvegarde et restauration dans un second
profil, le Worker a déclaré l'application redémarrée avec son inventaire de quatre bases. Le banc
n'a pas vérifié une seconde fois le contenu de la page après restauration. Il emploie toujours un
runtime et un lecteur de descripteur expérimentaux, et ne valide pas encore l'import depuis l'URL.

Le mode de banc de l'interface a ensuite fabriqué deux paquets à partir d'adresses Git saisies dans
Chrome. Upkeep a été cloné depuis son URL HTTPS réelle ; pour Rails vierge, une URL HTTPS de test a
été redirigée par la configuration Git du seul banc vers un dépôt local. En l'absence de tag, les
versions produites portent les commits clonés. Les fichiers et leurs empreintes ont été vérifiés.
L'interface indique que le résultat est expérimental et ne peut pas encore être installé par le
parcours normal. Ce mode est réservé au banc et n'active pas le parcours multi-bases normal.

Pour préparer l'activation du lecteur, le guest expérimental reçoit désormais l'ancre avant de
monter le disque de données. Une garde de l'adaptateur refuse les écritures et barrières avant cet
accord et reste fermée après une tentative prématurée. Les tests unitaires couvrent ces refus ; dans
une VM Upkeep utilisant le même adaptateur et un disque temporaire en mémoire, l'accord a précédé
les écritures, puis la connexion et le tableau de bord ont fonctionné. Une autre VM a refusé une
ancre divergente avant Rails. Ces essais ne vérifient pas encore cette garde dans le parcours OPFS
du Worker de production, ni une coupure pendant une migration multi-bases.

Un essai supplémentaire a démarré l'ancien runtime dans une VM avec cette garde et une copie du
disque en mémoire. Sa première tentative d'écriture a été refusée sans acquittement ; l'empreinte du
disque est restée identique et Rails n'a pas démarré. Cet essai ne remplace pas le contrôle dans le
navigateur avec OPFS.

Le premier démarrage a ensuite été rejoué dans Chrome avec la garde branchée au Worker et à un
coffre OPFS temporaire. Le banc utilisait directement le paquet Upkeep fabriqué depuis l'URL Git ;
la connexion et le tableau de bord ont fonctionné. Le lecteur de descripteur reste activé par une
substitution de test et cet essai ne couvre ni une coupure ni une migration. Le démarrage a dépassé
dix minutes ; cet essai ne mesure pas où ce temps a été passé.

Le lecteur accepte désormais un descripteur multi-bases complet en appliquant les contrôles communs
aux artefacts et refuse les déclarations de paquet précédent : les mises à jour multi-bases restent
indisponibles. Dans un nouvel essai Chrome avec le lecteur réel et la garde OPFS, le paquet Upkeep
issu de Git a démarré et la connexion a réussi. Le runtime de ce banc reste temporairement adapté ;
l'import normal et la publication de ce runtime ne sont pas encore raccordés.

Une image runtime a ensuite été reconstruite depuis le Dockerfile et les sources du dépôt, dans un
dossier isolé, sans remplacer les artefacts servis. Un assembleur de banc a regroupé ce runtime avec
chacun des deux paquets issus de Git, dans deux autres dossiers isolés. Il vérifie les tailles et
empreintes des fichiers, y compris après décompression, avant d'écrire le descripteur. Ces
distributions restent expérimentales : leur assemblage seul ne prouve pas leur démarrage ni leur
installation par le parcours normal.

Avec ce runtime reconstruit, le premier démarrage d'Upkeep issu de Git a ensuite réussi dans Chrome,
y compris la connexion et l'accès au tableau de bord. Le paquet Rails vierge a aussi démarré dans
Chrome en servant les fichiers de sa distribution assemblée ; il a renvoyé sa page 404 attendue, car
aucune route racine n'est définie. Ces deux essais utilisent des profils et coffres temporaires. Ils
ne valident ni l'intégration de l'assemblage dans l'interface normale, ni les mises à jour
multi-bases, qui restent refusées.

Le banc de l'interface a ensuite enchaîné automatiquement le clonage, la fabrication du paquet, la
reconstruction du runtime et l'assemblage pour Upkeep et Rails vierge. La distribution Upkeep issue
de ce même enchaînement a démarré dans Chrome et permis la connexion. L'interface normale a depuis
été raccordée à cet enchaînement. Les mises à jour multi-bases restent indisponibles et la
distribution nécessite le lecteur compatible.

Sans les options de banc de l'importeur, l'interface normale a fabriqué la distribution Upkeep à
partir de son URL réelle. Une distribution Upkeep issue de l'enchaînement expérimental a aussi été
recopiée et vérifiée par `copierLImage`, le contrôle d'intégrité du publieur, vers un dossier local
isolé. Ce contrôle n'a pas publié l'application. Le même parcours normal a fabriqué la distribution
Rails vierge à partir d'une URL HTTPS de test redirigée vers le dépôt local par la configuration Git
du banc. La distribution Rails vierge issue du banc expérimental a démarré dans Chrome et renvoyé sa
page 404 attendue. Les essais restent locaux ; aucune application n'a été publiée.

Enfin, la distribution Upkeep produite par le parcours normal lui-même a été servie dans Chrome : le
premier démarrage et la connexion ont réussi. La distribution Rails vierge produite par le même
parcours a également démarré dans Chrome et renvoyé sa page 404 attendue. Les essais utilisent des
profils et des coffres temporaires.

Avec cette même distribution Upkeep issue du parcours normal, un essai ultérieur a verrouillé et
rouvert le coffre, créé une sauvegarde, puis restauré celle-ci dans un second profil Chrome. Le
paramètre applicatif n'a pas été redemandé et la connexion au tableau de bord a réussi après la
restauration. L'essai ne crée pas de nouvelle donnée métier avant la sauvegarde.

La suite unitaire complète a ensuite réussi sous Windows : 3 514 réussites et cinq épreuves ignorées
pour des fonctions propres à Unix. Ces cinq épreuves ont été rejouées avec succès dans un conteneur
Linux isolé. Le contrôle ESLint ne rapporte aucune erreur ; deux avertissements préexistants restent
sur des directives `eslint-disable` inutilisées. Les essais d'envoi utilisent un exécuteur simulé :
ils ne constituent pas une publication et ne vérifient pas un envoi réel depuis Windows.

Le constructeur de publication accepte maintenant une distribution isolée comme source de l'image.
Un essai local a construit les deux arbres à partir de la distribution Upkeep, puis vérifié leurs
inventaires et empreintes. L'origine de cet essai est locale et ne constitue pas une mise en ligne.
La source et la sortie sont contrôlées avant la construction : un recouvrement, même à travers une
jonction, est refusé avant l'effacement des anciens arbres.

Ces deux arbres locaux ont ensuite été servis seuls, sans substitution du descripteur ni des
artefacts. Dans Chrome, Upkeep a démarré et la connexion a réussi. La barre du coffre mesurait 44
pixels ; son menu permettait d'accéder aux actions. L'origine était locale et le profil temporaire.

Le parcours standard a également fabriqué un paquet SQLite depuis l'interface. L'URL HTTPS de test
était redirigée vers un dépôt Rails local par la configuration Git isolée du banc ; le contrat
`paquet.json` a été vérifié et les fichiers déjà servis sont restés inchangés.

Le parcours SQLite a ensuite été complété pour assembler, lui aussi, une distribution avec le
runtime et un descripteur standard. L'interface a construit cette distribution depuis la même URL de
test ; le Rails vierge a démarré dans Chrome et a affiché sa page 404 attendue. Les deux arbres
locaux de publication ont été construits à partir de cette distribution, puis leurs inventaires et
empreintes ont été vérifiés. Ces essais n'envoient rien chez un hébergeur.

Les arbres SQLite ont ensuite été servis seuls dans Chrome, sans substitution du descripteur ni des
artefacts. Le Rails vierge a démarré et répondu avec sa page 404 attendue ; la barre du coffre
mesurait 44 pixels et ses actions restaient accessibles.

Après cette généralisation, l'interface a de nouveau fabriqué Upkeep depuis son URL HTTPS réelle. La
distribution multi-bases ainsi obtenue a démarré dans Chrome : la connexion et le tableau de bord
ont fonctionné, avec la barre du coffre mesurée à 44 pixels et ses actions accessibles.

Une vérification supplémentaire a porté sur une écriture métier réelle. Le banc a cloné Upkeep à la
révision `31019d98a731e3fde6642d0451026a07a7729139` et ajouté une tâche uniquement à ses données
initiales, avec la fixture `tests/fixtures/upkeep-donnees-pour-restauration.patch`. Après
fabrication du paquet depuis une URL de test redirigée vers ce clone local, le journal était vide ;
dans Chrome, la tâche a été marquée comme terminée et le journal l'a affichée. Le coffre a ensuite
été sauvegardé, restauré dans un second profil, puis rouvert : la même tâche figurait toujours dans
le journal après reconnexion. Le code applicatif Upkeep n'a pas été modifié et aucun dépôt distant
n'a été changé.

La fabrication signale désormais les références littérales à des ressources distantes dans les vues
et assets retenus, sans recopier leurs adresses. Avec le dépôt Upkeep réel, l'interface a signalé le
fichier de la vue concernée et l'avertissement est resté visible après la fabrication complète.
Cette détection est indicative : elle ne couvre pas toutes les adresses produites à l'exécution. Le
téléchargement des micrologiciels du fabricant est borné à 30 secondes ; une panne ou un délai
dépassé sont expliqués. Ce délai concerne la fabrication du paquet, pas le démarrage du coffre.

Une coupure de connexion au service local affiche les étapes de reprise tout en poursuivant la
reconnexion. Des essais Chrome couvrent une coupure avant l'envoi, une réponse perdue après
lancement et l'arrêt du service : lorsque le service répond encore, le résultat est retrouvé sans
lancer une seconde fabrication ; lorsqu'il est arrêté, l'interface indique comment le relancer. Ces
essais ne déterminent pas la cause de l'interruption observée lors d'un précédent banc.

Un dépôt Rails vierge de test, enrichi d'une vue dont le nom comporte des accents et un espace, a
été cloné depuis une URL HTTPS de test redirigée localement. Dans Chrome, l'interface a construit le
paquet et sa distribution. Des tests vérifient aussi la copie exacte du nom et l'exclusion des
fichiers ignorés par Git ; sous Linux, ils couvrent un nom contenant un saut de ligne. La
fabrication s'arrête si la liste des fichiers d'un dépôt Git ne peut pas être lue.

Un autre essai complet dans Chrome a utilisé une copie du même dépôt dont le tag `v1.2.3` désigne un
commit antérieur à la branche par défaut. La fabrication a abouti et l'avertissement indiquant que
le tag ne correspond pas au commit construit est resté visible à la fin du parcours. La version
reste celle du tag : il faut créer un nouveau tag pour distinguer une nouvelle version distribuée.
