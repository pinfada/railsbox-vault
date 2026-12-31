// Le BANC de l'épreuve E3 (#505, épique #343) : enregistrer, bloc par bloc, ce que PostgreSQL écrit
// sur le disque de données pendant un checkpoint, puis reconstituer le disque tel qu'il est à
// l'instant d'une coupure.
//
// Il s'appuie sur le banc existant (`boot-reference.mjs` pour la machine, `v86-flush-bridge.mjs` pour
// les barrières) et n'ajoute que trois choses :
//
//  1. une CONSOLE du guest (`init=/bin/sh`), pour jouer un script SQL sans modifier l'image. Le
//     début de `guest-init.sh` est joué tel quel : le montage du disque est celui du coffre ;
//  2. la SUITE des écritures, des barrières et des lignes du guest, dans l'ordre où l'hôte les voit ;
//  3. la LECTURE de cette suite : bornes du checkpoint, pages touchées, coupures possibles.
//
// ## Pourquoi reconstituer au lieu d'arrêter la machine au vol
//
// Sous Node, le disque est un tampon que v86 écrit commande après commande. L'arrêter à la commande n
// laisse exactement « disque de départ + les n premières commandes » : c'est ce que `disqueApres`
// refait. On y gagne de voir la FIN du checkpoint, donc de prouver que la coupure la précède, et de
// tirer plusieurs coupures d'un seul passage.

import { ATA, BRIDGE_MODES, installDurabilityBridge } from "../../src/vm/v86-flush-bridge.mjs";
import { demarrerVm, pause } from "./boot-reference.mjs";

/** Une page de PostgreSQL, et le bloc du système de fichiers qui en porte la moitié. */
export const PAGE = 8192;
export const DEMI_PAGE = 4096;

/** Le texte que portent toutes les notes de l'épreuve : il désigne les pages de leur table. */
export const MARQUE_DES_NOTES = "note E3";

const COUPE_DE_L_INIT = "postgresql_refuse=non";

/** Les écritures, barrières et lignes du guest, dans l'ordre. Rend de quoi retirer le pont. */
function enregistrer(vm, suite) {
  const ide = vm.emulateur.v86.cpu.devices.ide;
  const tampon = ide.primary.slave.buffer;
  const ecrire = tampon.set.bind(tampon);
  tampon.set = (offset, octets, rappel) => {
    suite.push({ genre: "ecriture", offset, octets: octets.slice() });
    return ecrire(offset, octets, rappel);
  };
  // Mode `identify` : le disque annonce un cache d'écriture, donc le noyau émet ses FLUSH CACHE comme
  // dans le navigateur. Le pont ne demande au journal que `record`.
  return installDurabilityBridge({
    ideController: ide,
    adapter: tampon,
    mode: BRIDGE_MODES.identify,
    journal: {
      record: (_operation, { command }) => {
        if (command === ATA.cmdFlushCache || command === ATA.cmdFlushCacheExt) {
          suite.push({ genre: "barriere" });
        }
      },
    },
  });
}

async function attendre(condition, { delaiMs, quoi, journal }) {
  const debut = Date.now();
  while (!condition()) {
    if (Date.now() - debut > delaiMs) {
      throw new Error(
        `${quoi} : rien en ${Math.round(delaiMs / 1000)} s ; dernières lignes :\n${journal.slice(-30).join("\n")}`,
      );
    }
    await pause(20);
  }
}

/**
 * Boote `donnees` sur une console, joue le début de `guest-init.sh` puis `script`, et rend ce que le
 * guest a dit et écrit. Le script doit finir par la ligne `@@fin`.
 *
 * @param {{ manifeste: Record<string, any>, donnees: Uint8Array, script: string, delaiMs: number }} options
 */
export async function jouerDansLeGuest({ manifeste, donnees, script, delaiMs }) {
  const suite = [];
  const journal = [];
  let serie = "";
  const vm = await demarrerVm({
    manifeste,
    donnees,
    autostart: false,
    cmdlineEnPlus: "init=/bin/sh",
    surSerie: (fragment) => {
      serie = `${serie}${fragment}`.slice(-4096);
    },
    surJournal: (ligne) => {
      journal.push(ligne);
      suite.push({ genre: "ligne", texte: ligne });
      if (process.env.VAULT_VM_VERBEUX === "1") console.log(`[guest] ${ligne}`);
    },
  });
  let pont = null;
  try {
    await vm.attendrePret();
    pont = enregistrer(vm, suite);
    vm.emulateur.run();
    await attendre(() => /# $/.test(serie), { delaiMs, quoi: "console du guest", journal });

    // Une commande à la fois, chacune acquittée : l'entrée série de v86 est un tampon borné.
    const commander = async (commande) => {
      serie = "";
      vm.emulateur.serial0_send(`${commande}\n`);
      await attendre(() => /# $/.test(serie), { delaiMs: 60_000, quoi: commande, journal });
    };
    await commander("stty -echo");
    const encode = Buffer.from(script, "utf8").toString("base64");
    for (let debut = 0; debut < encode.length; debut += 1000) {
      await commander(`echo ${encode.slice(debut, debut + 1000)} >> /opt/vault/e3.b64`);
    }
    await commander("base64 -d /opt/vault/e3.b64 > /opt/vault/e3.sh");
    // Le vrai init, jusqu'au démarrage de PostgreSQL exclu : mêmes montages, mêmes options.
    await commander(
      `grep -qx ${COUPE_DE_L_INIT} /opt/vault/guest-init.sh && ` +
        `sed '/^${COUPE_DE_L_INIT}$/,$d' /opt/vault/guest-init.sh > /opt/vault/e3-init.sh && ` +
        "echo 'set +e; . /opt/vault/e3.sh; while :; do sleep 3600; done' >> /opt/vault/e3-init.sh",
    );
    vm.emulateur.serial0_send("exec sh /opt/vault/e3-init.sh\n");
    await attendre(() => journal.includes("@@fin"), { delaiMs, quoi: "fin du script", journal });
    return { suite, journal };
  } finally {
    pont?.uninstall();
    await vm.arreter();
  }
}

const PG_BIN = "/usr/lib/postgresql/15/bin";
const NOTES_DE_DEPART = 400;
const NOTES_PENDANT = 200;

/**
 * La CARTE : pour chaque fichier de relation, les blocs du disque qui le portent, demandés au noyau
 * (FIBMAP). `hdb` n'a pas de partition : un numéro de bloc y est une position sur le disque. Chaque
 * ligne donne des suites `premier+longueur` de blocs de 4 Kio, dans l'ordre du fichier.
 */
const CARTE_DES_BLOCS = `
import fcntl, glob, os, re, struct
os.chdir("/app/var/pg")
for nom in sorted(glob.glob("base/*/*") + glob.glob("global/*")):
    if not re.fullmatch(r"\\d+(_fsm|_vm|_init)?(\\.\\d+)?", os.path.basename(nom)):
        continue
    suites = []
    with open(nom, "rb") as fichier:
        for rang in range(os.fstat(fichier.fileno()).st_size // ${DEMI_PAGE}):
            bloc = struct.unpack("i", fcntl.ioctl(fichier, 1, struct.pack("i", rang)))[0]
            if suites and suites[-1][0] + suites[-1][1] == bloc:
                suites[-1][1] += 1
            else:
                suites.append([bloc, 1])
    print("@@carte", nom, *["%d+%d" % tuple(suite) for suite in suites], flush=True)
`.trim();

/**
 * Le script qui ÉCRIT : des notes, un premier checkpoint, des modifications acquittées, puis un
 * second checkpoint pendant que d'autres notes sont acquittées. C'est ce second que l'on coupe.
 *
 * `pleinesPages: false` est le TÉMOIN. Dans les deux cas, seule la ligne de commande du lanceur
 * change, dans la copie en mémoire du disque système. `log_checkpoints` y est ajouté, sans quoi le
 * serveur ne dit pas quand un checkpoint commence. Rien n'est écrit dans le VOLUME par le banc : un
 * ajout non synchronisé à `postgresql.auto.conf` y était lui-même abîmé par la coupure.
 */
export function scriptDuCheckpoint({ pleinesPages }) {
  return `
${pleinesPages ? "" : `sed -i '/^DURABILITE=/s/full_page_writes=on/full_page_writes=off/' /opt/vault/postgresql.sh`}
sed -i '/^DURABILITE=/s/"$/ -c log_checkpoints=on"/' /opt/vault/postgresql.sh
sh /opt/vault/postgresql.sh demarrer
sh /opt/vault/postgresql.sh verifier
tail -n 0 -f /var/log/postgresql.log &
URL=$(sh /opt/vault/postgresql.sh url)
cat > /opt/vault/e3-checkpoint.sh <<'FIN'
su -s /bin/sh postgres -c "${PG_BIN}/psql -X -q -h /run/postgresql -d postgres -c CHECKPOINT"
echo "@@checkpoint-rendu"
FIN
${PG_BIN}/psql -X -q -A -t -v ON_ERROR_STOP=1 -d "$URL" <<'FIN'
INSERT INTO notes (libelle, created_at, updated_at)
  SELECT '${MARQUE_DES_NOTES} depart-' || n || ' ' || repeat(md5(n::text), 20), now(), now()
  FROM generate_series(1, ${NOTES_DE_DEPART}) n;
\\! sh /opt/vault/e3-checkpoint.sh
SELECT '@@table ' || pg_relation_filepath('notes');
UPDATE notes SET libelle = replace(libelle, 'depart-', 'modifiee-') WHERE id % 3 = 0;
\\echo @@acquittee modifiee
${Array.from({ length: NOTES_PENDANT }, (_, rang) =>
  [
    `INSERT INTO notes (libelle, created_at, updated_at) VALUES ('${MARQUE_DES_NOTES} pendant-${rang}', now(), now());`,
    `\\echo @@acquittee pendant-${rang}`,
    ...(rang === 2 ? ["\\! sh /opt/vault/e3-checkpoint.sh &"] : []),
  ].join("\n"),
).join("\n")}
FIN
until [ "$(grep -c 'checkpoint complete' /var/log/postgresql.log)" = 2 ]; do sleep 0.2; done
sync
cat > /opt/vault/e3-carte.py <<'FIN'
${CARTE_DES_BLOCS}
FIN
python3 /opt/vault/e3-carte.py
echo "@@fin"
`;
}

/**
 * Le script du REDÉMARRAGE À FROID : le lanceur livré, la relecture des notes, `pg_amcheck` sur
 * toutes les tables et tous les index de la base, puis `pg_checksums` sur le cluster arrêté.
 *
 * Avec une `page`, `pg_waldump` dit aussi ce que le journal REJOUÉ porte pour elle, du premier au
 * dernier enregistrement de la reprise.
 *
 * @param {{ fichier: string, bloc: number } | null} page
 */
export function scriptDeReprise(page = null) {
  return `
dire_le_code() { "$@" 2>&1; echo "@@code $NOM $?"; }
NOM=demarrer; dire_le_code sh /opt/vault/postgresql.sh demarrer
if [ ! -S /run/postgresql/.s.PGSQL.5432 ]; then echo "@@fin"; return; fi
sed 's/^/[journal] /' /var/log/postgresql.log
NOM=verifier; dire_le_code sh /opt/vault/postgresql.sh verifier
${page === null ? "" : releveDuRejeu(page)}
${PG_BIN}/psql -X -A -t -P pager=off -d "$(sh /opt/vault/postgresql.sh url)" \\
  -c "SELECT '@@relue ' || split_part(libelle, ' ', 3) FROM notes ORDER BY id" \\
  -c "SELECT '@@index ' || indexrelid::regclass FROM pg_index WHERE indrelid = 'notes'::regclass"
echo "@@amcheck"
NOM=amcheck; dire_le_code su -s /bin/sh postgres -c \\
  "${PG_BIN}/pg_amcheck -v -h /run/postgresql -d vault --install-missing --heapallindexed"
NOM=arreter; dire_le_code sh /opt/vault/postgresql.sh arreter
NOM=checksums; dire_le_code su -s /bin/sh postgres -c "${PG_BIN}/pg_checksums --check -D /app/var/pg"
sync
echo "@@fin"
`;
}

/**
 * Le relevé de ce que la reprise a REJOUÉ, du premier au dernier enregistrement compris. La borne
 * `-e` de `pg_waldump` est EXCLUSIVE, et `redo done at` désigne le début du dernier enregistrement :
 * la borne est donc le début du suivant. Chaque code est dit sans passer par un tube, et ce que
 * `pg_waldump` écrit sur sa sortie d'erreur est relayé à part. `rejeuVerifie` juge le tout.
 *
 * @param {{ fichier: string, bloc: number }} page
 * @param {{ waldump?: string, wal?: string, serveur?: string, dossier?: string }} [chemins]
 */
export function releveDuRejeu(
  { fichier, bloc },
  {
    waldump = `${PG_BIN}/pg_waldump`,
    wal = "/app/var/pg/pg_wal",
    serveur = "/var/log/postgresql.log",
    dossier = "/run",
  } = {},
) {
  const reference = `rel ${fichier.replace(/^base/, "1663")} blk ${bloc}( |,|$)`;
  return `
PREMIER=$(sed -n 's/.*redo starts at \\([0-9A-F/]*\\).*/\\1/p' ${serveur})
DERNIER=$(sed -n 's/.*redo done at \\([0-9A-F/]*\\).*/\\1/p' ${serveur})
echo "@@wal-attendu $PREMIER $DERNIER"
${waldump} -p ${wal} -s "$DERNIER" -n 2 > ${dossier}/e3-suivant 2> ${dossier}/e3-diagnostic
echo "@@wal-code borne $?"
FIN=$(sed -n '2s/.*, lsn: \\([0-9A-F/]*\\),.*/\\1/p' ${dossier}/e3-suivant)
${waldump} -p ${wal} -s "$PREMIER" -e "$FIN" > ${dossier}/e3-rejeu 2>> ${dossier}/e3-diagnostic
echo "@@wal-code releve $?"
sed 's/^/@@wal-diagnostic /' ${dossier}/e3-diagnostic
sed -n '1s/^/@@wal-premier /p' ${dossier}/e3-rejeu
sed -n '$s/^/@@wal-dernier /p' ${dossier}/e3-rejeu
grep -E '${reference}' ${dossier}/e3-rejeu | sed 's/^/@@rejeu /'
`;
}

/** `0/1B7A1B0` et `0/01B7A1B0` sont la même adresse : le serveur et `pg_waldump` l'écrivent chacun. */
const adresse = (texte) =>
  texte
    ?.split("/")
    .map((partie) => Number.parseInt(partie, 16))
    .join("/");

/**
 * Les enregistrements rejoués qui touchent la page, ou une ERREUR si le relevé n'est pas entier :
 * `pg_waldump` en échec, un diagnostic, un premier ou un dernier enregistrement qui n'est pas celui
 * que le serveur a annoncé.
 *
 * @param {readonly string[]} journal
 * @returns {string[]}
 */
export function rejeuVerifie(journal) {
  const lignes = (prefixe) =>
    journal.filter((l) => l.startsWith(`${prefixe} `)).map((l) => l.slice(prefixe.length + 1));
  const codes = lignes("@@wal-code").join(", ");
  if (codes !== "borne 0, releve 0") throw new Error(`pg_waldump a échoué : ${codes}`);
  const diagnostics = lignes("@@wal-diagnostic");
  if (diagnostics.length > 0) throw new Error(`pg_waldump a dit : ${diagnostics.join(" ; ")}`);
  const [premier, dernier] = lignes("@@wal-attendu")[0].split(" ");
  for (const [lequel, attendu] of [
    ["premier", premier],
    ["dernier", dernier],
  ]) {
    const lu = lignes(`@@wal-${lequel}`)[0]?.match(/^rmgr: .*, lsn: ([0-9A-F/]+),/)?.[1];
    if (lu === undefined || adresse(lu) !== adresse(attendu)) {
      throw new Error(`relevé tronqué : ${lequel} enregistrement ${lu}, le serveur dit ${attendu}`);
    }
  }
  return lignes("@@rejeu");
}

const lireU32 = (octets, position) =>
  new DataView(octets.buffer, octets.byteOffset, octets.byteLength).getUint32(position, true);

/** `pg_control` de PostgreSQL 15 : version 1300, catalogue 202209061, à la suite de l'identifiant. */
function positionDuCheckpointValide({ octets }) {
  for (let position = 0; position + 512 <= octets.byteLength; position += DEMI_PAGE) {
    if (lireU32(octets, position + 8) === 1300 && lireU32(octets, position + 12) === 202209061) {
      // i386 aligne sur 4 octets : état (16), heure (20), puis l'adresse du dernier checkpoint (28).
      return `${lireU32(octets, position + 32)}/${lireU32(octets, position + 28)}`;
    }
  }
  return null;
}

/**
 * Les bornes du DERNIER checkpoint, en rangs de la suite. Le début est la ligne que le serveur écrit
 * avant sa première page ; le relais de la série ne peut que la retarder, donc rétrécir l'intervalle.
 * La fin est l'écriture de `pg_control` qui publie le nouveau checkpoint : avant elle, une reprise
 * repart du checkpoint PRÉCÉDENT.
 */
export function bornesDuCheckpoint(suite) {
  const debut = suite.findLastIndex(
    ({ genre, texte }) => genre === "ligne" && /LOG: {2}checkpoint starting/.test(texte),
  );
  if (debut === -1) throw new Error("le serveur n'a annoncé aucun checkpoint : rien à couper");
  let publie = null;
  for (let rang = 0; rang < suite.length; rang += 1) {
    if (suite[rang].genre !== "ecriture") continue;
    const adresse = positionDuCheckpointValide(suite[rang]);
    if (adresse === null) continue;
    if (rang > debut && publie !== null && adresse !== publie) return { debut, fin: rang };
    publie = adresse;
  }
  throw new Error("aucun pg_control ne publie la fin du dernier checkpoint : rien à couper");
}

/** Le disque tel que les `rang` premiers gestes de la suite le laissent. */
export function disqueApres(depart, suite, rang) {
  const disque = depart.slice();
  for (const { genre, offset, octets } of suite.slice(0, rang)) {
    if (genre === "ecriture") disque.set(octets, offset);
  }
  return disque;
}

/**
 * Les pages de toutes les relations, lues dans la carte du guest : le fichier, le numéro de bloc tel
 * que PostgreSQL le dit, et la place de chaque MOITIÉ sur le disque.
 */
export function pagesDesRelations(suite) {
  const pages = [];
  for (const { genre, texte } of suite) {
    if (genre !== "ligne" || !texte.startsWith("@@carte ")) continue;
    const [, fichier, ...suites] = texte.split(" ");
    const places = suites.flatMap((morceau) => {
      const [premier, longueur] = morceau.split("+").map(Number);
      return Array.from({ length: longueur }, (_, rang) => (premier + rang) * DEMI_PAGE);
    });
    for (let bloc = 0; 2 * bloc + 1 < places.length; bloc += 1) {
      pages.push({ fichier, bloc, moities: [places[2 * bloc], places[2 * bloc + 1]] });
    }
  }
  return pages;
}

const couvre = ({ genre, offset, octets }, place) =>
  genre === "ecriture" && offset <= place && place + DEMI_PAGE <= offset + octets.byteLength;

/**
 * Les pages de `fichier` que le checkpoint réécrit d'UNE commande et que le disque portait DÉJÀ :
 * leurs deux moitiés changent, donc n'en écrire qu'une laisse une page déchirée. `rang` est la
 * commande, `position` la place de la page dans la commande. Rendues par numéro de bloc.
 */
export function pagesDechirables(depart, suite, { debut, fin }, fichier) {
  const disque = disqueApres(depart, suite, debut);
  const candidates = pagesDesRelations(suite).filter((page) => page.fichier === fichier);
  const trouvees = new Map();
  for (let rang = debut; rang < fin; rang += 1) {
    const commande = suite[rang];
    if (commande.genre !== "ecriture") continue;
    const { offset, octets } = commande;
    for (const page of candidates) {
      const [place, suivante] = page.moities;
      if (suivante !== place + DEMI_PAGE || trouvees.has(page.bloc)) continue;
      if (!couvre(commande, place) || !couvre(commande, suivante)) continue;
      const change = page.moities.every((ici) => {
        const avant = disque.subarray(ici, ici + DEMI_PAGE);
        const apres = octets.subarray(ici - offset, ici - offset + DEMI_PAGE);
        return Buffer.from(avant).includes(MARQUE_DES_NOTES) && Buffer.compare(avant, apres) !== 0;
      });
      if (change) trouvees.set(page.bloc, { ...page, rang, position: place - offset });
    }
    disque.set(octets, offset);
  }
  return [...trouvees.values()].sort((a, b) => a.bloc - b.bloc);
}

/** La page de 8 Kio qui commence à `place`, telle que `disque` la porte, et sa somme INSCRITE. */
export function sommeInscrite(disque, place) {
  return disque[place + 8] | (disque[place + 9] << 8);
}

/** Le disque coupé AU MILIEU d'une page : tout ce qui précède est écrit, la seconde moitié manque. */
export function disqueDechire(depart, suite, { rang, position }) {
  const disque = disqueApres(depart, suite, rang);
  const { offset, octets } = suite[rang];
  disque.set(octets.subarray(0, position + DEMI_PAGE), offset);
  return disque;
}

/**
 * Les barrières du checkpoint, chacune avec `fin` : la barrière suivante. Une coupure entre les deux
 * laisse à un COFFRE l'état de la première, quel que soit son instant exact.
 */
export function barrieresDuCheckpoint(suite, { debut, fin }) {
  const rangs = [];
  for (let rang = debut; rang < fin; rang += 1) {
    if (suite[rang].genre === "barriere") rangs.push(rang);
  }
  return rangs.map((rang, index) => ({ rang, fin: rangs[index + 1] ?? fin }));
}

/** Les écritures acquittées avant `rang` : leur accusé est sorti du guest avant la coupure. */
export function acquitteesAvant(suite, rang) {
  const acquittees = suite
    .slice(0, rang)
    .filter(({ genre, texte }) => genre === "ligne" && texte.startsWith("@@acquittee "))
    .map(({ texte }) => texte.slice("@@acquittee ".length));
  return acquittees.flatMap((nom) =>
    nom === "modifiee"
      ? Array.from({ length: NOTES_DE_DEPART }, (_, rangee) => rangee + 1).map((n) =>
          n % 3 === 0 ? `modifiee-${n}` : `depart-${n}`,
        )
      : [nom],
  );
}
