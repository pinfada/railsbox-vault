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
    timeout: 10000,
  });
  assert.equal(enfant.status, 0, enfant.stderr);
  const resultat = JSON.parse(enfant.stdout);
  assert.equal(resultat.resultats.length, 2);
  for (const message of resultat.resultats) assert.match(message, /machine.*arrêtée/i);
  assert.equal(resultat.minuteries, 0);
});

test("les arrêts et les délais écartent les acquittements tardifs", () => {
  const script = `
    import assert from 'node:assert/strict';
    import { registerHooks } from 'node:module';
    const fauxV86 = 'data:text/javascript,' + encodeURIComponent(\`export class V86 {
      constructor() { this.envois = []; }
      add_listener(_, fn) { this.lecture = fn; }
      serial0_send(ligne) { this.envois.push(ligne); }
      async destroy() {}
      ack(id) { for (const octet of new TextEncoder().encode('@VLT1 ACK ' + id + String.fromCharCode(10))) this.lecture(octet); }
    }\`);
    const fauxDisque = 'data:text/javascript,' + encodeURIComponent('export async function composerLeDisqueSysteme() { return { chemin: "/dev/null", octets: 0 }; }');
    registerHooks({ resolve(specifier, context, next) {
      if (specifier === 'v86') return { url: fauxV86, shortCircuit: true };
      if (specifier === './composer-hda.mjs') return { url: fauxDisque, shortCircuit: true };
      return next(specifier, context);
    }});
    const { demarrerVm } = await import('./tools/vm/boot-reference.mjs');
    const creer = () => demarrerVm({ manifeste: { boot: { graine: 'null', bios: 'null', vgaBios: 'null', kernel: 'null', initrd: 'null', memoryMiB: 1, cmdline: '' } }, dossierArtefacts: '/dev' });
    const vm = await creer();
    const envoi = vm.requete('POST', '/notes', { corps: new Uint8Array([1]) });
    const rejet = assert.rejects(envoi, /machine virtuelle a été arrêtée/);
    const sante = assert.rejects(vm.attendreSante({ delaiTotalMs: 10 }), /^Error: la machine virtuelle a été arrêtée$/);
    const minuterieSante = globalThis.setTimeout;
    globalThis.setTimeout = (fn) => setImmediate(fn);
    await vm.arreter();
    await Promise.all([rejet, sante]);
    globalThis.setTimeout = minuterieSante;
    await assert.rejects(vm.requete('GET', '/'), /machine virtuelle a été arrêtée/);
    const nombre = vm.emulateur.envois.length;
    vm.emulateur.ack('r1');
    await Promise.resolve();
    assert.equal(vm.emulateur.envois.length, nombre);
    const autre = await creer();
    const vraiSetTimeout = globalThis.setTimeout;
    let expiration;
    globalThis.setTimeout = (fn) => { expiration = fn; return 0; };
    const attente = autre.requete('POST', '/notes', { corps: new Uint8Array([1]) });
    const depassement = assert.rejects(attente, /aucune réponse/);
    expiration();
    globalThis.setTimeout = vraiSetTimeout;
    await depassement;
    const avant = autre.emulateur.envois.length;
    autre.emulateur.ack('r1');
    await Promise.resolve();
    assert.equal(autre.emulateur.envois.length, avant);
    await autre.arreter();
  `;
  const enfant = spawnSync(process.execPath, ["--input-type=module", "-e", script], {
    encoding: "utf8",
    timeout: 10000,
  });
  assert.equal(enfant.status, 0, enfant.stderr);
});
