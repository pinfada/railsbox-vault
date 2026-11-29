// Épreuve en conteneur jetable, sans réseau, sans montage et avec des valeurs de test uniquement.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { trameDesParametres } from "../../src/vm/parametres-applicatifs.mjs";

const source = readFileSync(
  new URL("../build-reference-image/guest/parametres-applicatifs.py", import.meta.url),
  "utf8",
);
const trameJavaScript = trameDesParametres({ EXEMPLE_PASSWORD: "valeur éphémère" }, [
  "EXEMPLE_PASSWORD",
]);
const epreuve = `
import tempfile
import io
assert decoder_trame(${JSON.stringify(trameJavaScript)}.encode('ascii'), ['EXEMPLE_PASSWORD']) == {'EXEMPLE_PASSWORD': 'valeur éphémère'}
def trame(texte):
    return b'@VLC1 ' + base64.b64encode(texte.encode())
valeur = "épreuve\\n$(non-exécuté)"
charge = json.dumps({"EXEMPLE_PASSWORD": valeur}, ensure_ascii=False)
valeurs = decoder_trame(trame(charge), ["EXEMPLE_PASSWORD"])
assert valeurs["EXEMPLE_PASSWORD"] == valeur
with tempfile.TemporaryDirectory() as dossier:
    enregistrer(dossier, valeurs)
    cible = os.path.join(dossier, '.vault-parametres.json')
    assert os.stat(cible).st_mode & 0o777 == 0o600
    assert json.load(open(cible, encoding='utf-8')) == valeurs
    assert charger(dossier, ["EXEMPLE_PASSWORD"]) == valeurs
    try:
        charger(dossier, [])
        raise AssertionError('déclaration divergente acceptée')
    except ValueError:
        pass
    enregistrer(dossier, {"EXEMPLE_PASSWORD": "nouveau"})
    assert json.load(open(cible, encoding='utf-8')) == {"EXEMPLE_PASSWORD": "nouveau"}
    assert os.listdir(dossier) == ['.vault-parametres.json']
with tempfile.TemporaryDirectory() as dossier:
    sortie = io.StringIO()
    assert recevoir(dossier, ['EXEMPLE_PASSWORD'], io.BytesIO(trame(charge) + b'\\n'), sortie)
    assert sortie.getvalue() == '@VLC1 PRET\\n@VLC1 OK\\n'
    assert valeur not in sortie.getvalue()
    environnement = environnement_application(dossier, ['EXEMPLE_PASSWORD'], {'PATH': '/bin'})
    assert environnement['EXEMPLE_PASSWORD'] == valeur and environnement['PATH'] == '/bin'
    sortie = io.StringIO()
    assert recevoir(dossier, ['EXEMPLE_PASSWORD'], io.BytesIO(b''), sortie)
    assert sortie.getvalue() == '@VLC1 EXISTANT\\n'
with tempfile.TemporaryDirectory() as dossier:
    sortie = io.StringIO()
    assert not recevoir(dossier, ['EXEMPLE_PASSWORD'], io.BytesIO(b'@VLC1 !\\n'), sortie)
    assert sortie.getvalue() == '@VLC1 PRET\\n@VLC1 REFUS\\n'
    assert not os.path.exists(os.path.join(dossier, '.vault-parametres.json'))
for message, autorises in [
    (trame('{"EXEMPLE_PASSWORD":"test","EXEMPLE_PASSWORD":"autre"}'), ['EXEMPLE_PASSWORD']),
    (trame('{"RUBYOPT":"test"}'), ['RUBYOPT']),
    (trame('{"CACHE_DATABASE_URL":"test"}'), ['CACHE_DATABASE_URL']),
    (trame('{"EXEMPLE_PASSWORD":"test"}'), []),
    (trame('{"EXEMPLE_PASSWORD":"\\\\ud800"}'), ['EXEMPLE_PASSWORD']),
    (b'@VLC1 !', ['EXEMPLE_PASSWORD']),
    (b'@VLC1 ' + b'A' * 16385, ['EXEMPLE_PASSWORD']),
]:
    try:
        decoder_trame(message, autorises)
        raise AssertionError('trame acceptée')
    except ValueError as erreur:
        assert 'test' not in str(erreur)
print('Paramètres : trames, refus et écriture atomique vérifiés.')
`;
const resultat = spawnSync(
  "docker",
  ["run", "--rm", "--network", "none", "-i", "--entrypoint", "python3", "node:22", "-"],
  { input: `${source}\n${epreuve}`, encoding: "utf8", timeout: 60000 },
);
if (resultat.error || resultat.status !== 0)
  throw new Error(`Épreuve échouée : ${resultat.error?.message ?? resultat.stderr}`);
console.log(resultat.stdout.trim());
