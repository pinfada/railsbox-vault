import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";

const resolution = registerHooks({
  resolve(specifier, contexte, suivant) {
    return suivant(
      specifier.startsWith("/src/")
        ? new URL(`../..${specifier}`, import.meta.url).href
        : specifier,
      contexte,
    );
  },
});

const { monterLaCoquilleDeCadre, viderLaSession } =
  await import("../../public/cadre/courtier-du-cadre.mjs");
resolution.deregister();

function monter({ serviceWorker }) {
  Object.defineProperty(globalThis, "navigator", { value: { serviceWorker }, configurable: true });
  globalThis.parent = {
    get location() {
      throw new Error("origine distincte");
    },
  };
  const elements = [];
  const faits = [];
  const port = new EventTarget();
  const document = {
    createElement(balise) {
      return {
        balise,
        setAttribute(nom, valeur) {
          this[nom] = valeur;
        },
      };
    },
  };
  const montee = monterLaCoquilleDeCadre({
    port,
    document,
    emplacement: { append: (element) => elements.push(element) },
    publier: (fait) => faits.push(fait),
  });
  return { elements, faits, montee };
}

test("un refus Chromium affiche une alerte de stockage dans le cadre, sans iframe vide", async () => {
  const serviceWorker = Object.assign(new EventTarget(), {
    async register() {
      throw new DOMException(
        "The user denied permission to use Service Worker.",
        "NotSupportedError",
      );
    },
  });
  const { elements, faits } = monter({ serviceWorker });
  await new Promise((resoudre) => setImmediate(resoudre));
  assert.deepEqual(faits, [{ serviceWorker: "refuse:NotSupportedError" }]);
  assert.equal(elements.length, 1);
  assert.equal(elements[0].balise, "p");
  assert.equal(elements[0].role, "alert");
  assert.match(elements[0].textContent, /réglages de stockage de ce site/);
});

test("l’indisponibilité du Service Worker est visible dès le montage", () => {
  const { elements, montee } = monter({});
  assert.deepEqual(montee, { installee: false, motif: "service-worker-indisponible" });
  assert.equal(elements.length, 1);
  assert.equal(elements[0].role, "alert");
  assert.match(elements[0].textContent, /Le navigateur ne permet pas/);
});

test("la session de l’onglet est effacée puis RELUE ; un reste ou un refus se dit, et vaut « non »", () => {
  const essayer = (session) => {
    const alertes = [];
    const document = { createElement: () => ({ setAttribute() {} }) };
    const emplacement = { append: (alerte) => alertes.push(alerte.textContent) };
    return { vide: viderLaSession({ document, emplacement, session }), alertes };
  };
  let garde = 2;
  const quiEfface = {
    clear: () => (garde = 0),
    get length() {
      return garde;
    },
  };
  assert.deepEqual(
    essayer(() => quiEfface),
    { vide: true, alertes: [] },
  );
  assert.equal(garde, 0);
  const quiGarde = { clear() {}, length: 1 };
  const interdite = () => {
    throw new DOMException("refusé", "SecurityError");
  };
  for (const session of [() => quiGarde, interdite]) {
    const { vide, alertes } = essayer(session);
    assert.equal(vide, false);
    assert.match(
      alertes.join(),
      /Fermez cet onglet, puis rouvrez votre coffre dans un nouvel onglet/,
    );
  }
});
