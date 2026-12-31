# ADR 0044 — Le magasin d'artefacts

- Statut : accepté
- Date : 2026-10-04
- Complète : l'ADR 0006 (le volume a la priorité), l'ADR 0023 (cache par nature d'artefact), l'ADR
  0041 (le disque composé) et l'ADR 0042 (mise à jour décidée avant le boot)
- Issues : #247 (lot D1, `lot:artefacts`), #124 ; ferme #151 sans objet

## Contexte

Chaque démarrage retéléchargeait le rootfs et le paquet applicatif (177 Mio mesurés au lot D-0,
`docs/mesures/2026-10-lot-d-reference.md`), si bien que la réouverture d'un coffre coûtait 18 à 36 s
de transfert et ne pouvait pas avoir lieu sans réseau. Le défi C-K du lot D (rapport rendu sur #247,
run 4fb3, veille de l'état de l'art datée et sourcée) a conclu à un magasin OPFS rangé par artefact,
vérifié contre le descripteur, et qui cède toujours au volume. La DoR de #247 a été gelée sur ces
décisions.

## Décisions

1. **Rangement par artefact, sous son empreinte, jamais le disque composé.** Le magasin
   (`vault-artefacts/` de l'origine de confiance) range `<sha256>` et `<sha256>.tranches`. Le disque
   système reste une COMPOSITION calculée à chaque démarrage (ADR 0041) : ranger le disque composé
   lierait le cache à une table de partitions, et le guest écrit dans ce tampon.
2. **Tranches de 8 Mio, racine portée par le DESCRIPTEUR.** Un artefact est découpé en tranches de 8
   Mio ; leur liste d'empreintes forme une racine que `image:manifest` inscrit dans le descripteur
   (`racine`). Le magasin vérifie ce qu'il sert contre la racine du DESCRIPTEUR, jamais contre la
   liste qu'il a rangée lui-même : une liste altérée dans l'OPFS ne fait pas foi. Sans racine au
   descripteur, l'artefact est vérifié en entier (chemin lent, mais même garantie).
3. **Aucun octet servi avant vérification, aucun partiel servi.** Une admission écrit sous un nom
   provisoire puis renomme ; une lecture qui échoue, qui est altérée ou qui dépasse **20 s**
   (`DELAI_DU_MAGASIN_MS`) rend « absent » et le démarrage retombe sur le téléchargement.
4. **Un cache qui cède toujours au volume.** Une admission n'a lieu que si le budget de stockage
   laisse 256 Mio au volume (`MARGE_RESERVEE_AU_VOLUME`) ; une estimation indisponible refuse. Une
   réservation du volume qui manquerait de place purge d'abord le magasin, y compris avant la
   CRÉATION d'un volume. Une purge refusée est comptée et signalée
   (`VAULT-ARTEFACTS-PURGE-ECHOUEE`), jamais transformée en panne.
5. **Rétention.** Après une acquisition réussie, le magasin garde le rootfs courant, le paquet
   courant et le paquet précédent (ADR 0042 § 4), et oublie le reste. Le journal de rétention ne
   juge rien : altéré, il coûte au pire un téléchargement.
6. **Hors ligne : seulement si l'origine est INJOIGNABLE.** Le dernier descripteur vérifié est rangé
   au magasin. Il ne fait foi que si `fetch` LÈVE (échec réseau). Si l'origine répond autre chose —
   refus, erreur HTTP, descripteur différent —, la décision de l'ADR 0042 s'applique telle quelle :
   l'origine fait foi. La coquille dit alors à la personne qu'elle travaille hors connexion, avec la
   version de telle date. C'est un gel de version (« freeze » au sens de TUF), accepté par
   l'amendement du 04/10 de l'ADR 0042 tant que les paquets ne sont pas signés.
7. **Lecture groupée (lot D2), décision du 04/10.** La lecture par tranches à la demande est
   reportée au lot D2 ; D1 lit l'artefact entier depuis le magasin, en une passe vérifiée.

## État au 04/10/2026

Les décisions 1 à 5 sont en service (D1a, D1b, D1c). La décision 6 (hors ligne) était arrêtée mais
pas encore implémentée au 04/10 ; elle l'est depuis le lot D1g (amendement ci-dessous). La campagne
de mutation `magasin` couvre les gardes 2 à 5 (7 mutants, 7 tués) ; celle du hors-ligne viendra avec
son implémentation.

## Amendement — Revue de sécurité du 04/10/2026

Constats et correctifs (lot D1f) :

1. **HIGH — un `servir` abandonné à l'échéance écrivait encore dans le disque.** `Promise.race`
   rendait `false` sans arrêter la lecture, qui remplissait directement la plage que l'appelant
   retéléchargeait : le guest pouvait booter des octets non vérifiés. Désormais chaque tranche est
   lue dans un tampon privé de 8 Mio et copiée dans la cible seulement après vérification ; sans
   racine, rien n'est servi avant le `sha256` final, et un échec laisse toute la plage au
   téléchargement ; l'échéance pose un jeton d'annulation testé avant chaque copie, aussi pour
   l'admission, qui cesse d'écrire et ne renomme rien.
2. **MEDIUM — une racine fausse à la fabrication faisait réécrire l'artefact à chaque démarrage.**
   `admettre` reçoit la racine du descripteur : des tranches qui ne la donnent pas ne sont pas
   rangées (`MAGASIN_RACINE_INCOHERENTE`, journalisé). La fabrication (`racineDeFichier`, dans
   `fabriquer-paquet` et `image:manifest`) confronte le fichier au `sha256` déclaré.
3. **LOW — `retenir` n'était pas borné.** La rétention passe par la même échéance de 20 s.
4. **LOW — la purge retire le `.partiel` d'une admission d'un autre onglet.** Non traité dans ce lot
   : le coût d'un tel conflit est un téléchargement de plus, jamais un octet servi.

La campagne `magasin` compte désormais 12 gardes (12 tués) : copie après vérification, jeton testé
avant la copie, échéance qui annule, racine confrontée à l'admission, rétention bornée.

## Amendement — Le hors ligne et les restes de la revue de D1f (lot D1g, 17/11/2026)

La décision 6 est implémentée, et précisée par
l'[ADR 0046](0046-le-descripteur-scelle-et-le-demarrage-hors-connexion.md) (**proposé**, en attente
d'accord) : le descripteur rangé est **scellé** (HMAC-SHA-256, clé dérivée de la clé du coffre dans
un domaine dédié), « injoignable » est **uniquement un `TypeError` de `fetch`**, la version rangée
n'est jamais antérieure à celle du volume, la date est publiée, et le descripteur n'est rangé
qu'après une acquisition complète que la réserve tient tout entière. Wasm, BIOS, VGA BIOS, noyau et
initrd passent désormais par le magasin, épinglés. **`libv86` fait exception** (inexécutable depuis
l'OPFS sous la CSP) : cache HTTP, limite écrite dans l'ADR 0046.

Les restes de la revue de #292 sont soldés : `retenir` porte un jeton d'annulation testé avant
chaque geste visible (journal, purge), une admission abandonnée **retire son `.partiel`**, et la
campagne `magasin` tient les gardes du jeton avant `renommer` (20 gardes, 20 tuées). **Limite
écrite, inchangée** : la purge retire encore le `.partiel` d'une empreinte non gardée, y compris
celui d'une admission en cours d'un autre onglet — le coût est un téléchargement de plus, jamais un
octet servi.

## Conséquences

- La réouverture d'un coffre ne transfère plus le rootfs ni le paquet
  (`tests/e2e/magasin-d-artefacts.spec.mjs`) ; un magasin vidé n'empêche rien.
- **#151 est fermée sans objet** : le cas résiduel qu'elle gardait (un Service Worker qui rendrait
  un artefact pour une autre clé) n'existe pas, le magasin étant indexé par l'empreinte vérifiée et
  aucun Service Worker n'étant installé sur l'origine.
- Ce que le magasin protège et ne protège pas est décrit dans `SECURITY.md` § « Le magasin
  d'artefacts ».
- Les gardes ci-dessus sont mutées par la campagne `magasin` de `tools/rejouer-les-campagnes.mjs`.

## Renvois

- Rapport du défi C-K du lot D : commentaire sur #247 (run 4fb3, 20/09/2026).
- Mesures de référence : `docs/mesures/2026-10-lot-d-reference.md` ; mesures de sortie :
  `docs/quality-attributes.md`.

## Note du 07/12/2026 — Lecteur du paquet à la demande (#238)

`ouvrirLecture` vérifie la taille et la liste contre la racine **du descripteur**, sans lire le
paquet entier. Le lecteur sérialise ses lectures et conserve au plus **deux tampons privés de 8
Mio**. Chaque tranche nouvellement chargée est lue entièrement et confrontée à son SHA-256 avant la
copie des octets demandés. Une plage chevauchante n'est rendue qu'après vérification de toutes ses
tranches. Le cache évince la tranche la moins récemment utilisée. Une tranche évincée est relue et
revérifiée ; les sorties ne partagent jamais le cache.

Après ouverture, une lecture courte, une altération, une suppression, une erreur OPFS ou un délai de
20 s dépassé condamne le lecteur et arrête la VM. Aucun repli réseau ne remplace silencieusement une
source en cours de session. Le lecteur n'écrit ni ne supprime l'artefact ; les écritures du guest
restent dans le delta RAM de l'ADR 0041.

La capture d'un instantané pour une session qui lit son paquet dans OPFS utilise le quota courant
sans demander de purge. Si la place manque, elle rend `VAULT_INSTANTANE_CAPTURE_REFUSEE` et laisse
reprendre la session suspendue au repos. Une suppression externe ou la purge d'une autre opération
sur le même magasin peut interrompre la session à son prochain chargement. Les octets déjà en cache
restent ceux authentifiés. Toute tranche rechargée doit passer la vérification.

La racine suit exactement le descripteur acquis et son épinglage existant. Les deux tranches bornent
la mémoire retenue par le lecteur du paquet. Le rootfs reste intégralement en RAM. Les
[mesures appariées de #238](../mesures/2026-12-08-paquet-a-la-demande.md) décrivent le pic du
navigateur.
