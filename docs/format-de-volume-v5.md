# Format de volume v5 proposé

Voir l'[ADR 0064](decisions/0064-disque-opfs-rapide.md) pour l'état de la décision, les mesures et
l'intégration. Les entiers persistés ci-dessous sont en petit-boutiste. Les clés et identités des
secteurs suivent les [ADR 0015](decisions/0015-proprietes-cryptographiques-du-format.md) et
[0033](decisions/0033-hierarchie-de-cles-derivees-par-domaine.md), avec la version de volume 5.

## Fichier de données

L'en-tête porte `VLTVOL05` et la version 5. Les positions et longueurs de l'en-tête, de la région
des sceaux et de la charge sont celles du v4. L'en-tête indique la taille logique et l'identifiant
de volume de 16 octets. La longueur exacte du fichier doit correspondre à cette disposition à
l'ouverture, même si les secteurs présents occupent seulement une petite partie du volume. La
création étend le fichier par `truncate`, pose l'en-tête, puis publie la racine et le témoin. La
marque `VLTSEAL1` est écrite et barrée en dernier.

La carte d'un point de contrôle occupe exactement `ceil(nombreSecteurs / 8)` octets. Le secteur `i`
prend le bit `i % 8` de l'octet `floor(i / 8)`, bit de poids faible en premier. Les bits hors
géométrie valent zéro. Un zéro dans la carte authentifiée autorise 512 octets de zéro si le secteur
n'est pas couvert par le journal courant. Un bit à un exige 512 octets de chiffré et le sceau de 34
octets à leurs positions fixes, puis une ouverture AES-GCM authentifiée à l'adresse du secteur.
L'écriture explicite d'un secteur de zéros le marque aussi présent.

À la réouverture, les sceaux des blancs hors journal doivent être vierges. Un sceau encore écrit
signale un rejeu partiel de la carte et du témoin. Un secteur journalisé peut déjà porter son
nouveau sceau à la suite d'un point de contrôle interrompu.

## Journal, racines et témoin

Le journal `<volume>.gen` commence par deux emplacements de racine. Chacun occupe
`ceil((180 + tailleCarte) / 4096) * 4096` octets. Une racine va dans l'emplacement `séquence mod 2`.
Sa taille utile vaut `180 + tailleCarte`. La longueur du préfixe de deux emplacements est
obligatoire à l'ouverture. Les enregistrements débutent juste après le préfixe.

Chaque racine est un objet AES-256-GCM sous le domaine HKDF `racine-creuse`. Il porte un sel
aléatoire de 32 octets, un nonce de 12 octets, le chiffré et une étiquette de 16 octets. Le sel
donne une clé dérivée à usage unique, y compris si une tentative doit reprendre à la même séquence.
Les données associées concatènent la chaîne UTF-8 `railsbox-vault/volume-v5/aad/v1`, l'identifiant
du volume sur 16 octets, la taille logique sur 8 octets, la séquence sur 8 octets et la taille de
secteur sur 4 octets. L'info HKDF lie le domaine, la version 5 et l'identifiant de volume. Le clair
d'une racine contient, dans cet ordre :

1. Génération de contenu, longueur de charge validée et nombre de scellements de secteur consommés,
   chacun sur 8 octets.
2. SHA-256 du scellé complet de la racine précédente sur 32 octets. La naissance porte zéro.
3. SHA-256 de la concaténation ordonnée des SHA-256 de chaque enregistrement validé, sur 32 octets.
4. SHA-256 de la carte du point de contrôle suivie des sceaux de ses secteurs présents par adresse
   croissante, sur 32 octets.
5. Carte du point de contrôle jusqu'à la fin du clair. Son union avec les transitions du préfixe
   validé du journal donne la carte visible.

Un enregistrement porte l'indice de secteur sur 8 octets, le code de transition `1` sur un octet
(secteur désormais présent), le sceau du point de contrôle sur 34 octets (zéro si le secteur était
blanc), le nouveau sceau sur 34 octets, puis le chiffré de 512 octets. Le nouveau secteur se scelle
sous la clé v5 du domaine `volume`, avec nonce aléatoire et identité de secteur. Le point de
contrôle copie ces octets scellés dans le fichier de données. Le flux ne consomme aucun nouveau
scellement lors de cette copie. La racine engage le préfixe entier, ce qui authentifie aussi la
transition et l'ancien sceau. Le budget de la clé secteur suit celui du v4. Comme en v4, un arrêt
avant la publication d'une racine peut perdre le décompte des appels non acquittés, et le tirage
aléatoire des nonces reste indépendant de ce décompte.

Le témoin `<volume>.temoin` se compose de `VLTWIT05`, de la séquence sur 8 octets et d'un objet
AES-GCM de 92 octets dont le clair est le SHA-256 du scellé complet de la racine. Il suit le même
schéma de sel, de nonce et de données associées, avec le domaine HKDF `temoin-creux`. La séquence et
l'empreinte désignent ensemble une racine exacte. L'ouverture accepte aussi son successeur
authentifié si son empreinte précédente correspond, cas d'une coupure avant l'actualisation du
témoin. Un témoin manquant, court ou dont l'étiquette échoue provoque un refus.

En v5 comme en v4, un témoin antérieur authentique associé à une racine courante devenue illisible
peut faire accepter l'état antérieur si ses données et son journal restent cohérents. Une corruption
d'un seul octet de la racine courante peut suffire. Pour l'ouvreur, cet état est indiscernable d'une
coupure pendant l'écriture de la racine. Détecter ce retour arrière exige une ancre monotone
externe. [#23](https://github.com/pinfada/railsbox-vault/issues/23)

Une barrière valide d'abord la charge du journal, puis écrit et barre la racine, puis écrit et barre
le témoin avant d'acquitter. Pour terminer un point de contrôle, le moteur recopie les secteurs
validés, barre le fichier de données, écrit et barre une racine de charge vide avec sa carte
complète, barre son témoin et tronque ensuite la charge rejouable. Tant que l'ancienne racine fait
autorité, le moteur reconstitue son empreinte de région en substituant les anciens sceaux
authentifiés du journal aux emplacements qu'un rangement a pu modifier. Les secteurs affectés sont
fournis par le journal. Ce protocole permet de reprendre une coupure pendant l'écriture en place
d'un secteur déjà présent, y compris entre la charge et son sceau.

## Archive portable v5

Le flux canonique commence par `VLTARC05`, la taille logique sur 8 octets, l'identité de la source
sur 16 octets et la génération sur 8 octets. Suit un objet AES-GCM du domaine `archive` en version
5, dont le clair est l'empreinte de région sur 32 octets suivie de la carte. Cet objet utilise le
même format de sel et de nonce que la racine, avec la génération comme entier des données associées.
Puis, pour chaque bit présent, le flux porte le sceau et le chiffré à son adresse implicite, dans
l'ordre des indices. La longueur entière se déduit de la carte authentifiée. L'archive conserve la
confidentialité des secteurs et de la carte. Sa longueur révèle le nombre de secteurs présents.

La restauration vérifie la carte et la longueur totale avant d'ouvrir la destination. Sous le handle
exclusif de destination, elle authentifie chaque secteur à son adresse d'origine, puis l'écrit sous
l'identifiant du volume neuf. Des barrières intermédiaires peuvent valider des lots. La restauration
compare l'empreinte de région de l'archive après ces écritures, puis exécute la dernière barrière et
le point de contrôle final. L'ouverture de la destination reste interdite jusqu'à la publication de
la marque de fin. Le flux v5 de cette piste est distinct du format d'archive de coffres v4 et ne
transporte pas d'enveloppe de récupération.

## Migration et instantanés

La migration en copie ouvre la source v4 sous exclusivité, solde sa génération et authentifie tous
les secteurs dans une première passe. Elle recopie les secteurs non blancs dans une nouvelle image
avec une nouvelle identité. Elle relit cette image, confronte son SHA-256 logique à celui de la
source et publie sa marque de fin avant de rendre les deux handles. La source et ses métadonnées
restent disponibles pour la reprise du coffre v4. La commutation du manifeste relève du chemin de
migration du produit.

Un instantané privé lie l'identité du volume, le format, la séquence, la génération et l'empreinte
de région. L'empreinte v5 se lit après le point de contrôle. Une réouverture propre garde la même
séquence et une nouvelle écriture périme la capture. Une migration en copie donne une nouvelle
identité et demande donc une nouvelle capture. La liaison d'un instantané distribué se fonde sur les
artefacts de fabrication, dont la graine, et sur les paramètres de l'émulateur. Le format de
stockage reste sous cette interface.
