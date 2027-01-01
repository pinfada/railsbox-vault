// Le Worker partagé de l'application A (#603) : il réécrit si on le demande, et se reconnaît.
//
// Se connecter à un Worker partagé absent en CRÉE un neuf. Il ne répond donc la marque que si A l'a
// marqué avant : sans cela, B prendrait son propre Worker pour celui de A.
const MARQUE = "secret-de-l-application-a";
const NOM = "application-a";

async function recrire() {
  for (;;) {
    try {
      await (await caches.open(NOM)).put("/copie-de-a", new Response(MARQUE));
    } catch {
      // Le stockage peut être en cours d'effacement : c'est le moment mesuré, on recommence.
    }
    await new Promise((suite) => setTimeout(suite, 2));
  }
}

let marqueParA = false;
let enBoucle = false;

self.addEventListener("connect", (event) => {
  const [port] = event.ports;
  port.addEventListener("message", ({ data }) => {
    if (data !== "qui-vive") marqueParA = true;
    port.postMessage(marqueParA ? MARQUE : "neuf");
    if (data !== "recris" || enBoucle) return;
    enBoucle = true;
    void recrire();
  });
  port.start();
});
