import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";

test("l'arrêt termine une requête en vol et retire sa minuterie", () => {
  const script = `
    import { registerHooks } from 'node:module';
    const fauxV86 = 'data:text/javascript,' + encodeURIComponent('export class V86 { add_listener() {} serial0_send() {} async destroy() {} }');
    const fauxDisque = 'data:text/javascript,' + encodeURIComponent('export async function composerLeDisqueSysteme() { return { chemin: "/dev/null", octets: 0 }; }');
    registerHooks({ resolve(specifier, context, next) {
      if (specifier === 'v86') return { url: fauxV86, shortCircuit: true };
      if (specifier === './composer-hda.mjs') return { url: fauxDisque, shortCircuit: true };
      return next(specifier, context);
    }});
    const { demarrerVm } = await import('./tools/vm/boot-reference.mjs');
    const vm = await demarrerVm({ manifeste: { boot: { graine: 'null', bios: 'null', vgaBios: 'null', kernel: 'null', initrd: 'null', memoryMiB: 1, cmdline: '' } }, dossierArtefacts: '/dev' });
    const resultats = [];
    for (const [methode, reglages] of [['GET', {}], ['POST', { corps: new Uint8Array([1]) }]]) {
      vm.requete(methode, '/notes', { ...reglages, delaiMs: 600000 }).then(() => resultats.push('succès'), (erreur) => resultats.push(erreur.message));
    }
    await vm.arreter();
    setImmediate(() => {
      console.log(JSON.stringify({ resultats, minuteries: process.getActiveResourcesInfo().filter((type) => type === 'Timeout').length }));
      process.exit();
    });
  `;
  const enfant = spawnSync(process.execPath, ["--input-type=module", "-e", script], {
    encoding: "utf8",
  });
  assert.equal(enfant.status, 0, enfant.stderr);
  const resultat = JSON.parse(enfant.stdout);
  assert.equal(resultat.resultats.length, 2);
  for (const message of resultat.resultats) assert.match(message, /machine.*arrêtée/i);
  assert.equal(resultat.minuteries, 0);
});
