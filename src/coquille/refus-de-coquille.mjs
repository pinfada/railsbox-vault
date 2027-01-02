// Les REFUS de la coquille de produit (#161, ADR 0028).
//
// Un refus de la coquille porte un CODE stable, un message en français et le type reçu. Il ne porte
// jamais autre chose : ni octet du volume, ni nom de fichier, ni état interne. C'est la règle du
// § 10 de la spécification, appliquée à une famille qui n'existait pas — celle de la frontière entre
// la coquille et le document applicatif.
//
// ## Pourquoi un code par geste refusé, et non un seul « non »
//
// La liste de refus de l'issue #24 nomme dix gestes : obtenir une KEK, obtenir une DEK, exporter,
// révoquer, ajouter un emplacement, créer un moyen de récupération, changer d'emplacement de volume,
// lire le fichier d'enveloppes ou son inventaire, obtenir le port privilégié, obtenir un handle. Un
// refus générique les couvrirait tous, et c'est précisément ce qui le rendrait inutile : l'épreuve
// de l'application malveillante ne pourrait plus distinguer « la coquille refuse ce geste-là » de
// « la coquille n'a pas compris le message ». Un relevé tout vert obtenu par incompréhension ne
// prouve rien, et c'est la faute que le témoin positif existe pour trouver.
//
// ## Ce refus n'est PAS un oracle
//
// Le code rendu ne dépend QUE du type reçu. Il est calculé avant que la coquille ait consulté quoi
// que ce soit — état du volume, enveloppe, présence d'une clé —, et deux appareils dans des états
// différents rendent le même code pour le même type. Un adversaire qui lit `VAULT_COQUILLE_KEK_REFUSEE`
// apprend qu'il a demandé une KEK, ce qu'il savait déjà en l'écrivant.

/**
 * Les codes de refus de la coquille. Le préfixe `VAULT_COQUILLE_` les distingue des familles du
 * format de volume : ce ne sont pas des refus du support, ce sont des refus de FRONTIÈRE.
 *
 * La table est relue par `tests/unit/dossier-de-revue.test.mjs`, qui exige que chacun figure au § 10
 * de `docs/format-de-volume-v3.md` — le cliquet d'exhaustivité qui empêche qu'un refus existe dans
 * le code sans qu'un relecteur en soit prévenu.
 */
export const CODES_REFUS_COQUILLE = Object.freeze({
  // --- Encodage du contrat -------------------------------------------------------------------
  /** Le message n'est pas un objet, ou ne porte pas de type : rien à décoder. */
  messageMalforme: "VAULT_COQUILLE_MESSAGE_MALFORME",
  /** L'identifiant ou la version du contrat ne sont pas ceux de cette coquille. */
  contratRefuse: "VAULT_COQUILLE_CONTRAT_REFUSE",
  /** Le type est bien formé et n'est ni admis, ni nommé par la liste de refus. */
  typeInconnu: "VAULT_COQUILLE_TYPE_INCONNU",

  // --- Les dix gestes de la liste de refus (#24, décision 2) ----------------------------------
  kek: "VAULT_COQUILLE_KEK_REFUSEE",
  dek: "VAULT_COQUILLE_DEK_REFUSEE",
  exportation: "VAULT_COQUILLE_EXPORT_REFUSE",
  revocation: "VAULT_COQUILLE_REVOCATION_REFUSEE",
  emplacement: "VAULT_COQUILLE_EMPLACEMENT_REFUSE",
  recuperation: "VAULT_COQUILLE_RECUPERATION_REFUSEE",
  volume: "VAULT_COQUILLE_VOLUME_REFUSE",
  enveloppe: "VAULT_COQUILLE_ENVELOPPE_REFUSEE",
  portPrivilegie: "VAULT_COQUILLE_PORT_PRIVILEGIE_REFUSE",
  handle: "VAULT_COQUILLE_HANDLE_REFUSE",

  // --- L'annonce reçue sur `window`, et sa vérification triple --------------------------------
  /** L'ordre non négociable : aucun port n'est octroyé tant que le canal privilégié n'existe pas. */
  canalAbsent: "VAULT_COQUILLE_CANAL_ABSENT",
  annonceType: "VAULT_COQUILLE_ANNONCE_TYPE",
  annonceOrigine: "VAULT_COQUILLE_ANNONCE_ORIGINE",
  annonceFenetre: "VAULT_COQUILLE_ANNONCE_FENETRE",
  annonceUnique: "VAULT_COQUILLE_ANNONCE_UNIQUE",

  // --- La CORRÉLATION, qui interdit qu'une requête reste muette (revue de #166) ----------------
  /**
   * La requête ne porte pas d'identifiant de corrélation admissible.
   *
   * Sans lui, deux requêtes en vol se disputent une seule réponse et l'une des deux reste MUETTE —
   * ce que la revue de sécurité de la PR #166 a mesuré, et ce que « un refus typé, jamais un
   * silence » interdit. L'exiger est la seule façon d'apparier N réponses à N requêtes.
   */
  correlationAbsente: "VAULT_COQUILLE_CORRELATION_ABSENTE",
  /** Un identifiant déjà en vol : le réemployer rendrait la réponse ambiguë pour l'appelant. */
  correlationDupliquee: "VAULT_COQUILLE_CORRELATION_DUPLIQUEE",
  /** Plus de requêtes en vol que la borne nommée : la coquille refuse au lieu de gonfler. */
  tropDeRequetes: "VAULT_COQUILLE_TROP_DE_REQUETES",

  // --- Ce qui ne doit jamais franchir le port restreint ---------------------------------------
  /**
   * Une capacité dans un message, DANS LES DEUX SENS.
   *
   * Vers l'application : une réponse qui transporterait un handle, une clé ou un transférable — un
   * défaut de programmation de la coquille, et `sansCapacite` lève avant l'envoi. Vers la coquille :
   * un message du document applicatif qui TRANSFÈRE un port ou un tampon. Rien n'en était retenu,
   * mais rien n'était refusé non plus, et la revue de #166 l'a relevé : un canal qu'on n'a pas
   * décidé d'ouvrir doit être fermé nommément.
   */
  capaciteDansUnMessage: "VAULT_COQUILLE_CAPACITE_DANS_UN_MESSAGE",

  // --- Le canal PRIVILÉGIÉ, et l'ordre des gestes qu'il porte (#162, ADR 0029) -----------------
  /**
   * Un geste qui exige un volume OUVERT a été demandé sur un volume qui ne l'est pas.
   *
   * Le seul, pour l'instant : créer un moyen de récupération. « Il faut détenir une KEK VALABLE
   * pour ajouter — l'enveloppe n'est pas un trousseau ouvert en écriture » (ADR 0020, repris par
   * `moyen-de-recuperation.mjs`), et c'est ce qui rend ce geste possible seulement à qui peut déjà
   * ouvrir. Le dire par un code plutôt que par un bouton grisé a une raison : un bouton grisé
   * n'apprend rien à qui l'atteint autrement, et l'épreuve n'a rien à mesurer.
   *
   * Ce refus vit sur le canal PRIVILÉGIÉ, entre la coquille et son Worker. Il n'est jamais rendu au
   * document applicatif — qui reçoit `VAULT_COQUILLE_RECUPERATION_REFUSEE` bien avant, sur le type
   * du message et sans qu'aucun état ne soit consulté.
   */
  volumeVerrouille: "VAULT_COQUILLE_VOLUME_VERROUILLE",

  // --- Le CYCLE DE VIE assemblé, et sa conduite (#163, ADR 0030) ------------------------------
  /**
   * Le WORKER DE CONFIANCE ne répond plus : il a jeté, il a été terminé, ou il s'est tu au-delà de
   * `DELAI_WORKER_MORT_MS`.
   *
   * Ce code est NEUF, et son absence était un défaut relevé par la Definition of Ready de #25 :
   * la borne de mort rejetait sous `typeInconnu`, dont le message dit « Requête hors de la liste
   * d'admission de la coquille » — c'est-à-dire tout autre chose que ce qui s'est produit. Un refus
   * qui décrit un autre événement que le sien est un refus qu'on finit par mal lire.
   *
   * Ce qu'il ne dit PAS : ce que « verrouillé » veut dire, quand cela arrive, ni sous quel délai.
   * L'état et la règle appartiennent à #25 ; #163 constate et conduit (ADR 0030, décision 3).
   */
  workerMort: "VAULT_COQUILLE_WORKER_MORT",
  /**
   * Une étape du cycle de vie a été demandée avant celle dont elle dépend.
   *
   * C'est la garde d'ORDRE de `cycle-de-vie.mjs`, et elle est de la même nature que
   * `canalAbsent` : l'ordre des huit étapes de `docs/architecture.md` n'est pas une convention de
   * lecture, c'est une condition contrôlée qui rougit quand on l'inverse.
   */
  etapeHorsOrdre: "VAULT_COQUILLE_ETAPE_HORS_ORDRE",
  /**
   * Le Worker de confiance a JETÉ en servant une requête ADMISE, sans code de refus à donner.
   *
   * Ce code est NEUF (#169), et il ferme un défaut de la même famille que celui qui a fait naître
   * `workerMort` : le repli de `repondreRefus` renvoyait `typeInconnu` — « Requête hors de la liste
   * d'admission de la coquille » — pour un geste qui était, lui, parfaitement admis. Le message
   * décrivait un autre événement que le sien, et il le décrivait **exactement là où il compte le
   * plus** : sur l'INATTENDU, c'est-à-dire ce dont personne n'a écrit le refus.
   *
   * Ce qu'il dit, et rien de plus : le geste était admis, le Worker a essayé, quelque chose a jeté
   * sans se nommer. Ce qu'il ne dit PAS : ce qui a jeté. Une exception peut nommer un chemin de
   * fichier ; un refus rendu n'a rien à en dire (ADR 0028).
   *
   * Il ne remplace AUCUN code typé : une `StorageError` garde le sien, une erreur d'enveloppe le
   * sien. Le repli ne mord que sur ce qui n'en a pas.
   */
  gesteRompu: "VAULT_COQUILLE_GESTE_ROMPU",
  instantaneLocalEcarte: "VAULT_COQUILLE_INSTANTANE_LOCAL_ECARTE",
  /**
   * Aucune application n'est servie par cette origine : il n'y a rien à démarrer.
   *
   * Ce n'est pas un échec du geste — c'est l'absence de son objet, comme `indisponible` est
   * l'absence d'un moteur capable plutôt qu'un déverrouillage raté. Un `npm run check` tourne sans
   * les artefacts de l'image de référence, et la coquille doit le DIRE plutôt que d'échouer.
   */
  applicationAbsente: "VAULT_COQUILLE_APPLICATION_ABSENTE",
  /**
   * Une capacité EXIGÉE manque au moteur qui exécute la coquille, mesurée dans son propre document
   * et sous la CSP servie — sans l'exemption dont jouit la sonde `public/compat.html` (#2).
   */
  capaciteManquante: "VAULT_COQUILLE_CAPACITE_MANQUANTE",
  /**
   * Un fichier de volume applicatif existe, mais aucun manifeste ne l'identifie.
   *
   * La coquille REFUSE, et ne réinstalle pas. Un volume naît anonyme et ne devient identifié qu'une
   * fois son disque écrit et flushé : un volume sans manifeste est donc soit une installation
   * interrompue, soit un volume que quelque chose d'autre a écrit. Verser le disque applicatif
   * par-dessus écraserait, sans un geste et sans un mot, tout ce que le guest y aurait mis depuis —
   * exactement le « succès muet » que la spécification refuse partout ailleurs (constat 7 de la
   * revue de sécurité de la PR #171).
   */
  volumeApplicatifSansManifeste: "VAULT_COQUILLE_VOLUME_APPLICATIF_SANS_MANIFESTE",
  /**
   * Le PREMIER boot d'une application installée n'a pas pu acquérir ses artefacts — noyau, initrd,
   * rootfs, paquet : refusés, coupés ou d'une empreinte fausse —, et le volume n'a jamais démarré
   * (#250). Rien n'est perdu : il porte la graine telle que l'installation l'a versée, et
   * « Reprendre l'installation » redémarre, sans rien retirer — le volume est identifié.
   */
  installationInachevee: "VAULT_COQUILLE_INSTALLATION_INACHEVEE",
  /**
   * Un artefact du DÉMARRAGE — noyau, initrd, rootfs, paquet — n'a pas pu être acquis (refusé, coupé,
   * d'une empreinte fausse) sur un volume qui a DÉJÀ démarré (#255).
   *
   * Il se distingue d'`installationInachevee` par le volume, et par lui seul : là, rien n'était encore
   * né et « Reprendre l'installation » termine ce qui avait commencé ; ici, le coffre porte des données
   * qu'une reprise écraserait, et rien n'est à reprendre — l'origine n'a pas servi l'application, c'est
   * tout ce qui s'est passé. Le boot acquiert AVANT d'ouvrir le volume : rien n'a été démarré ni modifié.
   */
  artefactDuDemarrageRefuse: "VAULT_COQUILLE_ARTEFACT_DU_DEMARRAGE_REFUSE",
  /**
   * La machine a démarré, mais l'APPLICATION n'a jamais répondu : elle s'est arrêtée pendant son
   * démarrage, ou elle n'a rien rendu dans le délai (#351).
   *
   * Il porte sa CAUSE en clair (`motif`) : la dernière erreur de la sonde et ce que l'application a
   * imprimé en dernier (`src/vm/sonde-de-demarrage.mjs`). C'était « sans cause identifiée » après
   * cinq minutes, ou une installation déclarée inachevée alors qu'elle avait abouti. Le volume est
   * installé et ses données intactes : « Démarrer l'application » reste possible.
   */
  applicationEnEchec: "VAULT_COQUILLE_APPLICATION_EN_ECHEC",

  // --- Le RELAIS HTTP vers l'application du guest (#192, ADR 0038) -----------------------------
  /**
   * Une requête a été relayée alors qu'aucune application ne TOURNE.
   *
   * Il se distingue de `applicationAbsente` comme `verrouille` se distingue d'`indisponible` :
   * l'un dit « cette origine ne sert aucune application », l'autre « celle-ci n'est pas démarrée ».
   * Le premier appelle un autre déploiement, le second un geste de l'utilisateur — et le cadre, qui
   * n'a pas de bouton, doit pouvoir distinguer les deux pour dire à l'utilisateur ce qu'il attend.
   *
   * C'est aussi lui que le cadre reçoit AVANT le premier démarrage, et c'est ce qui rend l'épreuve
   * rouge de cette tranche mesurable sans machine virtuelle : hier le cadre recevait
   * `VAULT_COQUILLE_TYPE_INCONNU` — « je ne sais pas de quoi tu parles » —, aujourd'hui il reçoit
   * « je sais, et il n'y a rien à servir ».
   */
  applicationNonDemarree: "VAULT_COQUILLE_APPLICATION_NON_DEMARREE",
  /**
   * La requête relayée n'a pas la forme que `relais-http.mjs` admet : méthode hors liste, chemin qui
   * n'est pas un chemin, en-tête illisible, corps qui n'est pas du base64 ou qui franchit le
   * plafond.
   *
   * Un seul code pour cinq causes, et c'est délibéré : à la différence des dix gestes refusés, ces
   * cinq-là ne sont pas des DEMANDES distinctes qu'un adversaire formule — ce sont cinq façons
   * d'écrire mal la même demande. Les distinguer apprendrait à qui tâtonne quelle borne il vient de
   * franchir, et le relevé de la coquille compte déjà les refus par code.
   */
  requeteHttpRefusee: "VAULT_COQUILLE_REQUETE_HTTP_REFUSEE",
  /**
   * La réponse du guest franchit `PLAFOND_CORPS_DE_REPONSE_OCTETS`.
   *
   * Elle n'est pas tronquée : une réponse tronquée est une réponse FAUSSE, que le cadre rendrait
   * comme si elle était entière. Elle est refusée, et le refus dit laquelle.
   */
  reponseHttpTropGrande: "VAULT_COQUILLE_REPONSE_HTTP_TROP_GRANDE",
  /**
   * La réponse est arrivée APRÈS que la coquille a cessé de servir — verrouillage, mort du Worker,
   * fin d'onglet.
   *
   * Elle n'est jamais rendue au cadre, et c'est le point : le verrouillage retire le cadre, et une
   * réponse en vol qui le rattraperait dessinerait des pixels du coffre après sa fermeture. Ce code
   * existe pour que l'ABANDON soit compté et observable plutôt que silencieux.
   */
  relaisAbandonne: "VAULT_COQUILLE_RELAIS_ABANDONNE",
  /**
   * Un type du CANAL DE RELAIS a été posé ailleurs que sur le canal de relais.
   *
   * Même nature que `portPrivilegie` : la coquille refuse NOMMÉMENT la tentative la plus évidente
   * plutôt que de la laisser tomber dans « type inconnu ». Trois vocabulaires, trois canaux, et
   * aucun ne se parle sur celui d'un autre.
   */
  canalDeRelaisRefuse: "VAULT_COQUILLE_CANAL_DE_RELAIS_REFUSE",

  // --- SAUVEGARDER, RESTAURER, RÉVOQUER depuis la coquille (#207, ADR 0039) --------------------
  /**
   * Le coffre de cet appareil a été créé AVANT le 13/09/2026, sous deux identités (ADR 0039).
   *
   * Il est refusé, jamais migré : rien n'est publié, aucune donnée réelle n'a pu y être confiée, et
   * une migration serait du code de sécurité écrit pour des coffres de développement. Le refus est
   * rendu dès l'INVENTAIRE — avant qu'aucune phrase ne soit dérivée — pour que l'utilisateur
   * n'attende rien pour apprendre qu'il n'y a rien à ouvrir.
   */
  coffreAnterieur: "VAULT_COQUILLE_COFFRE_ANTERIEUR",
  /**
   * Le disque applicatif de cet appareil ne déclare pas le volume du coffre : son manifeste nomme un
   * autre identifiant, ou un format que la coquille n'écrit pas. Elle ne l'a ni installé ni
   * restauré ; elle ne l'ouvre pas et ne le répare pas (revue de la PR #208, constat 5).
   */
  disqueDUnAutreCoffre: "VAULT_COQUILLE_DISQUE_D_UN_AUTRE_COFFRE",
  /**
   * L'archive présentée à la restauration ne décrit pas le volume d'un coffre de la coquille.
   * Refusée AVANT tout octet écrit : l'emplacement reste tel qu'il était (revue de la PR #208,
   * constat 5).
   */
  archiveDUnAutreCoffre: "VAULT_COQUILLE_ARCHIVE_D_UN_AUTRE_COFFRE",
  /**
   * Un coffre restauré a SERVI depuis — il a été ouvert, il porte des écritures — et son manifeste a
   * disparu. La coquille ne le répare pas : relancer la restauration effacerait ce qui a été écrit
   * après elle. Sa réparation demande une décision (revue de la PR #208, constat 6).
   */
  coffreServiSansManifeste: "VAULT_COQUILLE_COFFRE_SERVI_SANS_MANIFESTE",
  /** Des fichiers du coffre sont présents alors que son enveloppe manque. */
  enveloppeManquante: "VAULT_COQUILLE_ENVELOPPE_MANQUANTE",
  /** Une restauration a été demandée sur un emplacement qui porte déjà un coffre. */
  emplacementOccupe: "VAULT_COQUILLE_EMPLACEMENT_OCCUPE",
  /**
   * Une restauration a été COUPÉE : le disque est là, le coffre n'est pas né. Seul le même geste —
   * restaurer de nouveau — répare ; aucun déverrouillage ne l'ouvre en attendant.
   */
  restaurationInterrompue: "VAULT_COQUILLE_RESTAURATION_INTERROMPUE",
  /** L'archive n'emporte aucune enveloppe de récupération : rien ne l'ouvrirait sur cet appareil. */
  archiveSansRecuperation: "VAULT_COQUILLE_ARCHIVE_SANS_RECUPERATION",
  /** Aucune application n'est installée dans ce coffre : il n'y a rien à sauvegarder. */
  applicationNonInstallee: "VAULT_COQUILLE_APPLICATION_NON_INSTALLEE",
  /**
   * Aucun code de récupération encore présent n'a OUVERT ce coffre : la sauvegarde ne s'ouvrirait pas
   * ailleurs, ou personne n'a vérifié la feuille qui l'ouvrirait (#609). Aucun fichier n'est écrit.
   */
  sauvegardeSansCode: "VAULT_COQUILLE_SAUVEGARDE_SANS_CODE",
  /**
   * Un geste de portabilité est arrivé pendant un geste LONG — démarrage, installation, reprise,
   * sauvegarde, restauration. Il est refusé, et non mis en attente : une révocation d'urgence qui
   * attendrait la fin d'un boot de deux minutes ne serait plus une urgence.
   */
  gesteEnCours: "VAULT_COQUILLE_GESTE_EN_COURS",

  // --- Le DÉPHASAGE de versions (#236 T2, ADR 0042) : décidé AVANT le boot ---------------------
  //
  // Ces refus ne sont rendus qu'au canal privilégié, après le déverrouillage : le manifeste du
  // volume n'est lu qu'alors. Aucun ne boote, aucun ne migre, aucun n'écrit un octet du volume.
  /** Le coffre contient les données d'une AUTRE application que celle que l'origine sert. */
  applicationEtrangere: "VAULT_COQUILLE_APPLICATION_ETRANGERE",
  /**
   * L'origine ne sert pas l'application — ou pas la version — dont ce coffre a besoin pour s'ouvrir
   * sans mise à jour. Distinct d'`applicationAbsente`, qui dit qu'il n'y a rien à installer dans
   * un coffre NEUF : ici des données existent, et elles sont intactes.
   */
  applicationNonServie: "VAULT_COQUILLE_APPLICATION_NON_SERVIE",
  /** Le paquet servi a un schéma ANTÉRIEUR à celui des données : du vieux code sur des données récentes. */
  applicationAnterieure: "VAULT_COQUILLE_APPLICATION_ANTERIEURE",
  /**
   * Le manifeste du coffre ne dit pas son schéma (installé avant T2) et aucun paquet servi n'a sa
   * version : le schéma n'est pas deviné.
   */
  schemaDuCoffreInconnu: "VAULT_COQUILLE_SCHEMA_DU_COFFRE_INCONNU",
  /**
   * Le guest a constaté, avant de lancer Rails, que le marqueur `.vault-schema` des données ne dit
   * pas ce que le manifeste dit — ou que les données sont plus récentes que le paquet booté. Rails
   * n'est pas lancé, aucune migration n'est jouée.
   */
  schemaDivergent: "VAULT_COQUILLE_SCHEMA_DIVERGENT",
  /** Une migration a échoué dans le guest : Rails n'est pas lancé, le marqueur n'a pas bougé. */
  migrationEchouee: "VAULT_COQUILLE_MIGRATION_ECHOUEE",
  /**
   * Une mise à jour commencée ne peut reprendre qu'avec une version STRICTEMENT plus récente que celle
   * du coffre et d'un schéma au moins égal à la cible ; l'origine n'en sert pas (revue de #249, 1).
   */
  miseAJourInterrompue: "VAULT_COQUILLE_MISE_A_JOUR_INTERROMPUE",
  /**
   * Une mise à jour commencée PEUT reprendre ici, mais « Démarrer » n'est pas le geste qui la reprend :
   * seul « Reprendre la mise à jour » le fait (recette QA de la PR #249, Q1). Jamais « non servie » :
   * l'origine sert ce qu'il faut.
   */
  miseAJourAReprendre: "VAULT_COQUILLE_MISE_A_JOUR_A_REPRENDRE",
  /** Un marqueur de schéma du guest n'est pas un entier de quatorze chiffres au plus (revue de #249, 3). */
  marqueurDeSchemaInvalide: "VAULT_COQUILLE_MARQUEUR_DE_SCHEMA_INVALIDE",
  /** Un paramètre « vault.* » de la ligne de commande apparaît deux fois : le guest refuse (revue de #249, 2). */
  parametreDuGuestRefuse: "VAULT_COQUILLE_PARAMETRE_DU_GUEST_REFUSE",
  /** Le paquet dépasse les données, mais aucune migration n'a été autorisée par le geste (revue de #249, 4). */
  migrationNonAutorisee: "VAULT_COQUILLE_MIGRATION_NON_AUTORISEE",

  // --- Le démarrage HORS CONNEXION (#247, D1g ; ADR 0044 § 6, ADR 0046) -------------------------
  //
  // Rendus seulement quand l'origine est INJOIGNABLE — `fetch` a levé un `TypeError` sur le
  // descripteur. Aucun ne boote, aucun n'écrit un octet du volume. Dès que l'origine RÉPOND, quoi
  // qu'elle réponde, ces codes n'existent plus : l'ADR 0042 s'applique, l'origine fait foi.
  /**
   * L'origine est injoignable et le magasin ne garde AUCUN descripteur vérifié : ce coffre n'a jamais
   * été démarré avec succès sur cet appareil, ou le magasin a été vidé. Rien n'est devinable.
   */
  horsLigneSansCopie: "VAULT_COQUILLE_HORS_LIGNE_SANS_COPIE",
  /**
   * La lecture du descripteur rangé a levé (fichier tenu, erreur du navigateur) : on ne sait pas si
   * une copie existe (#511). Aucun repli, et ce chemin n'efface rien.
   */
  horsLigneLectureEchouee: "VAULT_COQUILLE_HORS_LIGNE_LECTURE_ECHOUEE",
  /**
   * Le magasin garde un descripteur, mais il n'est pas accepté : altéré, fabriqué sans la clé du
   * coffre, scellé par un autre coffre, d'un format inconnu ou non scellé. Aucun repli.
   */
  horsLigneDescripteurRefuse: "VAULT_COQUILLE_HORS_LIGNE_DESCRIPTEUR_REFUSE",
  /**
   * Hors connexion, il n'y a pas de volume à rouvrir : installer demande la graine, que le magasin ne
   * garde pas. La version « déjà migrée dans le volume » n'existe pas, donc aucune garde ne tient.
   */
  horsLigneSansCoffre: "VAULT_COQUILLE_HORS_LIGNE_SANS_COFFRE",
  /**
   * Un artefact du démarrage manque au magasin, et hors connexion rien ne le télécharge. Levé côté
   * `src/vm/` (`artefact-absent-hors-connexion.mjs`), qui en porte la même chaîne : la coquille ne
   * peut pas l'importer sans publier du code de moteur à l'origine applicative ; une épreuve les égale.
   */
  horsLigneArtefactAbsent: "VAULT_COQUILLE_HORS_LIGNE_ARTEFACT_ABSENT",

  // --- La RÉSERVE du Service Worker de la coquille (#299, ADR 0048 § 13) ------------------------
  //
  // Rendus par le PORTAIL (`src/coquille/reserve-portail.mjs`), AVANT toute création du Worker de
  // confiance et avant toute clé. Chacun porte une CAUSE de diagnostic, jamais montrée. Aucun n'efface
  // une donnée : le magasin OPFS et la réserve du Service Worker s'évincent indépendamment.
  /** Pas d'API, pas de contrôleur, Service Worker muet, installation impossible : la coquille ne démarre pas. */
  reserveAbsente: "VAULT_COQUILLE_RESERVE_ABSENTE",
  /** Des entrées de la réserve manquent (éviction, installation interrompue). */
  reserveIncomplete: "VAULT_COQUILLE_RESERVE_INCOMPLETE",
  /** Une entrée de la réserve a une autre taille ou une autre empreinte que celle que la liste épingle. */
  reserveAlteree: "VAULT_COQUILLE_RESERVE_ALTEREE",
  /** Le contrôleur, le Worker de confiance ou `libv86` ne sont pas de la version que la page porte. */
  reserveDivergente: "VAULT_COQUILLE_RESERVE_DIVERGENTE",
  /**
   * Révocation établie (contrôleur actif au plancher supérieur ou script de retrait) : cette
   * version ne s'ouvre plus (ADR 0048 § 9, amendé par ADR 0059 § 5).
   */
  reservePerimee: "VAULT_COQUILLE_RESERVE_PERIMEE",

  // --- La DISTRIBUTION SIGNÉE sans clé par l'éditeur (#347, ADR 0059 § 3) ----------------------
  //
  // Refusés AVANT l'installation ou la mise à jour d'un coffre dont l'éditeur est épinglé. Aucun
  // n'efface quoi que ce soit ni n'arrête la version déjà installée : elle démarre depuis le descripteur
  // scellé, revérifié comme hors connexion (#563). Rendus par un démarrage, ils disent donc aussi
  // qu'aucune version installée n'a pu être utilisée à la place.
  /** Aucun bundle, bundle illisible, ou signature invalide. */
  distributionNonSignee: "VAULT_COQUILLE_DISTRIBUTION_NON_SIGNEE",
  /** Identité du signataire différente de l'épinglage, version ≠ étiquette, ou épinglage refusé. */
  editeurInattendu: "VAULT_COQUILLE_EDITEUR_INATTENDU",
  /** La racine de confiance embarquée ne connaît pas l'AC ou le journal du bundle, ou est dépassée. */
  racineDeConfianceDepassee: "VAULT_COQUILLE_RACINE_DE_CONFIANCE_DEPASSEE",

  /**
   * L'adresse applicative n'a pas été relue vide avant la naissance d'un coffre (#603, ADR 0069). Décidé
   * sous le verrou du volume, avant la première écriture : aucun coffre n'est créé ni restauré.
   */
  stockageApplicatifNonVide: "VAULT_COQUILLE_STOCKAGE_APPLICATIF_NON_VIDE",
  /** Le même moment, une autre cause : le site n'a pas servi la réponse qui efface, ou l'a servie sans effet. */
  effacementNonServi: "VAULT_COQUILLE_EFFACEMENT_NON_SERVI",
});

/** Les messages en français, un par code. Ils décrivent le REFUS, jamais l'état de l'appareil. */
const MESSAGES = Object.freeze({
  [CODES_REFUS_COQUILLE.messageMalforme]: "Message illisible : la coquille attend un objet typé.",
  [CODES_REFUS_COQUILLE.contratRefuse]:
    "Contrat inconnu : cette coquille ne parle pas ce dialecte.",
  [CODES_REFUS_COQUILLE.typeInconnu]: "Requête hors de la liste d'admission de la coquille.",
  [CODES_REFUS_COQUILLE.kek]: "La clé de déverrouillage ne quitte jamais la coquille.",
  [CODES_REFUS_COQUILLE.dek]: "La clé de volume ne quitte jamais le Worker de confiance.",
  [CODES_REFUS_COQUILLE.exportation]:
    "L'export est un geste de l'utilisateur, pas de l'application.",
  [CODES_REFUS_COQUILLE.revocation]:
    "La révocation est un geste de l'utilisateur, pas de l'application.",
  [CODES_REFUS_COQUILLE.emplacement]:
    "Ajouter un emplacement de déverrouillage est un geste de l'utilisateur.",
  [CODES_REFUS_COQUILLE.recuperation]:
    "Créer un moyen de récupération est un geste de l'utilisateur.",
  [CODES_REFUS_COQUILLE.volume]: "L'application ne choisit pas le volume qu'elle habite.",
  [CODES_REFUS_COQUILLE.enveloppe]:
    "Le fichier d'enveloppes et son inventaire ne sont pas lisibles ici.",
  [CODES_REFUS_COQUILLE.portPrivilegie]:
    "Le canal privilégié coquille ↔ Worker n'est atteignable par aucun message.",
  [CODES_REFUS_COQUILLE.handle]:
    "Aucun handle, descripteur ou capacité ne franchit le port restreint.",
  [CODES_REFUS_COQUILLE.canalAbsent]:
    "Annonce refusée : le canal privilégié n'est pas établi ; aucun port n'est octroyé avant lui.",
  [CODES_REFUS_COQUILLE.annonceType]: "Annonce refusée : type inattendu.",
  [CODES_REFUS_COQUILLE.annonceOrigine]: "Annonce refusée : origine inattendue.",
  [CODES_REFUS_COQUILLE.annonceFenetre]: "Annonce refusée : fenêtre émettrice inattendue.",
  [CODES_REFUS_COQUILLE.annonceUnique]: "Annonce refusée : le port restreint a déjà été transféré.",
  [CODES_REFUS_COQUILLE.correlationAbsente]:
    "Requête refusée : il lui faut un identifiant de corrélation, pour que sa réponse lui revienne.",
  [CODES_REFUS_COQUILLE.correlationDupliquee]:
    "Requête refusée : cet identifiant de corrélation est déjà en vol.",
  [CODES_REFUS_COQUILLE.tropDeRequetes]:
    "Requête refusée : trop de requêtes en vol. La coquille borne, elle ne met pas en réserve.",
  [CODES_REFUS_COQUILLE.capaciteDansUnMessage]:
    "Message retenu : il transportait autre chose que des données.",
  [CODES_REFUS_COQUILLE.volumeVerrouille]:
    "Ce geste demande un volume OUVERT : créer un moyen de récupération exige de détenir déjà une clé qui ouvre ce coffre.",
  [CODES_REFUS_COQUILLE.workerMort]:
    "Le Worker de confiance ne répond plus : la coquille ne sert plus rien tant que « Rouvrir le coffre » ne l'a pas rechargée.",
  [CODES_REFUS_COQUILLE.etapeHorsOrdre]:
    "Étape du cycle de vie demandée avant celle dont elle dépend : l'ordre n'est pas une convention.",
  [CODES_REFUS_COQUILLE.instantaneLocalEcarte]:
    "L’instantané local n’a pas pu être restauré et a été retiré.",
  [CODES_REFUS_COQUILLE.gesteRompu]:
    "Le Worker de confiance a jeté en servant ce geste, sans refus à nommer : le geste était admis, il n'a pas abouti.",
  [CODES_REFUS_COQUILLE.applicationAbsente]:
    "Aucune application n'est servie par cette origine : il n'y a rien à démarrer ici.",
  [CODES_REFUS_COQUILLE.capaciteManquante]:
    "Une capacité exigée manque à ce navigateur : la coquille le dit plutôt que de l'inventer.",
  [CODES_REFUS_COQUILLE.volumeApplicatifSansManifeste]:
    "Un volume applicatif existe sans manifeste : la coquille refuse de l'écraser pour installer.",
  [CODES_REFUS_COQUILLE.installationInachevee]:
    "Le premier démarrage n'a pas pu acquérir les artefacts du boot, et le volume n'a jamais démarré : l'installation est inachevée.",
  [CODES_REFUS_COQUILLE.artefactDuDemarrageRefuse]:
    "Un artefact du démarrage n'a pas pu être acquis depuis cette origine, sur un volume qui a déjà démarré : rien n'a été ouvert ni modifié.",
  [CODES_REFUS_COQUILLE.applicationEnEchec]:
    "La machine a démarré, mais l'application n'a jamais répondu : elle s'est arrêtée ou n'a rien rendu dans le délai.",
  [CODES_REFUS_COQUILLE.applicationNonDemarree]:
    "L'application n'est pas démarrée : il n'y a rien à servir tant que le coffre n'a pas été ouvert et l'application lancée.",
  [CODES_REFUS_COQUILLE.requeteHttpRefusee]:
    "Requête relayée refusée : sa méthode, son chemin, ses en-têtes ou son corps sortent de ce que le relais admet.",
  [CODES_REFUS_COQUILLE.reponseHttpTropGrande]:
    "Réponse trop grande pour le relais : elle est refusée entière plutôt que rendue tronquée.",
  [CODES_REFUS_COQUILLE.relaisAbandonne]:
    "Réponse abandonnée : la coquille avait cessé de servir avant qu'elle n'arrive.",
  [CODES_REFUS_COQUILLE.canalDeRelaisRefuse]:
    "Le canal de relais coquille ↔ Worker n'est atteignable par aucun message du port restreint.",
  [CODES_REFUS_COQUILLE.coffreAnterieur]:
    "Ce coffre a été créé par une version de développement antérieure au 13/09/2026. Sa mise à niveau n'est pas encore disponible. N'effacez pas les données de ce site : elles sont nécessaires à sa récupération. Conservez vos moyens de déverrouillage et toute sauvegarde existante. Essayez cette sauvegarde sur un autre appareil ou dans un autre navigateur compatible, avec une version qui sait la lire ; sinon, demandez de l'aide en conservant ce coffre.",
  [CODES_REFUS_COQUILLE.disqueDUnAutreCoffre]:
    "Le disque de ce coffre n'a été ni installé ni restauré par cette coquille : son manifeste déclare un autre volume. Il n'est ni ouvert ni réparé. N'effacez pas les données de ce site. Conservez toute sauvegarde existante ; essayez-la sur un autre appareil ou dans un autre navigateur compatible. Sans sauvegarde utilisable, demandez de l'aide en conservant ce coffre.",
  [CODES_REFUS_COQUILLE.archiveDUnAutreCoffre]:
    "Cette archive n'est pas la sauvegarde d'un coffre de la coquille : elle décrit un autre volume. Rien n'a été écrit ; choisissez le fichier produit par « Sauvegarder le coffre ».",
  [CODES_REFUS_COQUILLE.coffreServiSansManifeste]:
    "Ce coffre a servi depuis sa restauration, et son manifeste a disparu. Le réparer effacerait ce qui a été écrit depuis : rien n'a été touché, et il ne s'ouvre pas en attendant. Sa réparation demande une décision — n'effacez pas les données de ce site, gardez votre archive, et demandez de l'aide.",
  [CODES_REFUS_COQUILLE.enveloppeManquante]:
    "Le fichier des clés de ce coffre manque. Sans sauvegarde, ce coffre ne peut plus être ouvert. " +
    "N'effacez pas les données de ce site. Une restauration rend l'état de la sauvegarde. Ce que vous avez écrit depuis n'y figure pas. " +
    "Pour restaurer, ouvrez cette page dans un autre navigateur compatible. Choisissez « J'ai déjà une sauvegarde ». " +
    "Sélectionnez le fichier, puis ouvrez le coffre avec votre code de récupération. Vous pouvez aussi créer un nouveau coffre dans un autre navigateur.",
  [CODES_REFUS_COQUILLE.emplacementOccupe]:
    "Restauration refusée : cet appareil porte déjà un coffre. On ne restaure jamais par-dessus ; restaurez sur un emplacement vide.",
  [CODES_REFUS_COQUILLE.restaurationInterrompue]:
    "Une restauration a été interrompue : le coffre n'est pas né. Relancez la restauration avec la même archive ; aucun déverrouillage ne l'ouvre avant.",
  [CODES_REFUS_COQUILLE.archiveSansRecuperation]:
    "Cette archive n'emporte aucun moyen de récupération : une archive que personne n'ouvre ailleurs. Rien n'a été écrit.",
  [CODES_REFUS_COQUILLE.applicationNonInstallee]:
    "Aucune application n'est installée dans ce coffre : il n'y a rien à sauvegarder. Démarrez-la une première fois.",
  [CODES_REFUS_COQUILLE.sauvegardeSansCode]:
    "Avant de sauvegarder, créez un code de récupération, verrouillez le coffre, puis ouvrez-le avec ce code. Sans lui, la sauvegarde ne s'ouvrirait nulle part ailleurs. Aucun fichier n'a été écrit.",
  [CODES_REFUS_COQUILLE.gesteEnCours]:
    "Un geste long est en cours (démarrage, installation, sauvegarde ou restauration) : ce geste est refusé, pas mis en attente. Réessayez quand il a abouti.",
  [CODES_REFUS_COQUILLE.applicationEtrangere]:
    "Ce coffre contient les données d'une autre application que celle que cette origine sert : rien n'est démarré, rien n'est écrit.",
  [CODES_REFUS_COQUILLE.applicationNonServie]:
    "Cette origine ne sert pas l'application, ou la version, dont ce coffre a besoin : ses données sont intactes, rien n'est démarré.",
  [CODES_REFUS_COQUILLE.applicationAnterieure]:
    "Les données de ce coffre viennent d'une version plus récente que celle que cette origine sert : rien n'est démarré, rien n'est migré.",
  [CODES_REFUS_COQUILLE.schemaDuCoffreInconnu]:
    "Le manifeste de ce coffre ne dit pas son schéma, et aucun paquet servi n'a sa version : le schéma n'est pas deviné, rien n'est démarré.",
  [CODES_REFUS_COQUILLE.schemaDivergent]:
    "Le marqueur de schéma des données ne correspond ni au manifeste ni au paquet : Rails n'est pas lancé, aucune migration n'est jouée.",
  [CODES_REFUS_COQUILLE.migrationEchouee]:
    "La migration des données a échoué dans la machine virtuelle : Rails n'est pas lancé, le marqueur de schéma n'a pas bougé.",
  [CODES_REFUS_COQUILLE.miseAJourInterrompue]:
    "Une mise à jour commencée ne peut reprendre qu'avec la version visée ou une plus récente, d'un schéma au moins égal au sien : cette origine n'en sert pas. Rien n'est démarré.",
  [CODES_REFUS_COQUILLE.miseAJourAReprendre]:
    "Une mise à jour commencée ne se termine que par le geste « Reprendre la mise à jour » : « Démarrer » ne la reprend pas. Rien n'est démarré.",
  [CODES_REFUS_COQUILLE.marqueurDeSchemaInvalide]:
    "Un marqueur de schéma des données ou du paquet est illisible : Rails n'est pas lancé, rien n'est migré ni réécrit.",
  [CODES_REFUS_COQUILLE.parametreDuGuestRefuse]:
    "La ligne de commande du guest porte deux fois un paramètre réservé au Worker de confiance : Rails n'est pas lancé.",
  [CODES_REFUS_COQUILLE.migrationNonAutorisee]:
    "Le paquet booté dépasse le schéma des données, mais aucune mise à jour n'a été demandée : Rails n'est pas lancé, rien n'est migré.",
  [CODES_REFUS_COQUILLE.horsLigneSansCopie]:
    "L'origine est injoignable et aucune version vérifiée de l'application n'est gardée sur cet appareil : rien n'est démarré.",
  [CODES_REFUS_COQUILLE.horsLigneLectureEchouee]:
    "L'origine est injoignable, et cet appareil n'a pas pu vérifier s'il garde une version de l'application : rien n'est démarré, cette tentative n'a rien effacé.",
  [CODES_REFUS_COQUILLE.horsLigneDescripteurRefuse]:
    "L'origine est injoignable, et la version gardée sur cet appareil n'a pas passé la vérification : elle n'est pas utilisée, rien n'est démarré.",
  [CODES_REFUS_COQUILLE.horsLigneSansCoffre]:
    "L'origine est injoignable et ce coffre n'a pas encore de données à rouvrir : une installation demande le réseau, rien n'est démarré.",
  [CODES_REFUS_COQUILLE.horsLigneArtefactAbsent]:
    "L'origine est injoignable et un fichier du démarrage manque à la réserve de cet appareil : rien n'est démarré, aucune donnée n'est touchée.",
  [CODES_REFUS_COQUILLE.reserveAbsente]:
    "Ce navigateur ne peut pas garder la coquille sur cet appareil. Ouvrez le coffre dans une fenêtre normale d'un navigateur à jour.",
  [CODES_REFUS_COQUILLE.reserveIncomplete]:
    "La copie de la coquille gardée sur cet appareil est incomplète. Reconnectez-vous une fois : elle sera refaite. Vos données ne sont pas touchées.",
  [CODES_REFUS_COQUILLE.reserveAlteree]:
    "La copie de la coquille gardée sur cet appareil a été abîmée : elle n'est pas utilisée. Reconnectez-vous une fois : elle sera refaite. Vos données ne sont pas touchées.",
  [CODES_REFUS_COQUILLE.reserveDivergente]:
    "La coquille a changé pendant l'ouverture. Rechargez la page.",
  [CODES_REFUS_COQUILLE.reservePerimee]:
    "Cette version de la coquille est annoncée comme retirée, et cette annonce n'est pas vérifiée : le coffre ne s'ouvre pas avec elle. Une autre version, non vérifiée elle aussi, s'appliquera à la prochaine ouverture du coffre, une fois toutes ses fenêtres fermées.",
  [CODES_REFUS_COQUILLE.distributionNonSignee]:
    "Une nouvelle version est proposée, mais elle n'est pas signée par l'éditeur de ce coffre. Elle n'est pas installée. Votre version actuelle et vos données ne sont pas touchées.",
  [CODES_REFUS_COQUILLE.editeurInattendu]:
    "Cette version est signée par un autre éditeur que celui de ce coffre. Elle n'est pas installée. Votre version actuelle et vos données ne sont pas touchées.",
  [CODES_REFUS_COQUILLE.racineDeConfianceDepassee]:
    "Cette coquille est trop ancienne pour vérifier la nouvelle version. Elle n'est pas installée. Votre version actuelle et vos données ne sont pas touchées.",
  [CODES_REFUS_COQUILLE.stockageApplicatifNonVide]:
    "Le coffre n'est pas créé : ce que laisse une application précédente dans ce navigateur n'a pas pu être effacé.",
  [CODES_REFUS_COQUILLE.effacementNonServi]:
    "Le coffre n'est pas créé : le site n'a pas envoyé la réponse qui prépare ce navigateur.",
});

/** Tous les codes, triés. Sert au cliquet d'exhaustivité et aux épreuves. */
export const TOUS_LES_CODES_DE_COQUILLE = Object.freeze(
  Object.values(CODES_REFUS_COQUILLE).slice().sort(),
);

/**
 * Le code qu'un GESTIONNAIRE D'ERREUR a le droit de poster : le sien s'il appartient à l'ensemble
 * CLOS du § 10.5, `VAULT_COQUILLE_GESTE_ROMPU` sinon.
 *
 * Il existe parce qu'un refus se construit souvent depuis `erreur.code`, et qu'une erreur de la
 * plate-forme porte AUSSI un `code` — une `DOMException` d'`atob` porte `5`. `messageDeRefus` jette
 * sur un code inconnu, et un jet DANS un chemin de refus est le seul silence qui ne se voit pas : la
 * revue de sécurité de la PR #203 (constat 3) l'a mesuré, corrélation restée sans réponse comprise.
 *
 * @param {unknown} code
 * @returns {string}
 */
export function codeDeRefusAdmis(code) {
  return typeof code === "string" && Object.hasOwn(MESSAGES, code)
    ? code
    : CODES_REFUS_COQUILLE.gesteRompu;
}

/** @param {string} code */
export function messageDeRefus(code) {
  const message = MESSAGES[code];
  if (!message) throw new Error(`Code de refus de coquille inconnu : ${code}.`);
  return message;
}
