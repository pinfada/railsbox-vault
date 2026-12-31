import dns from "node:dns/promises"; import { networkInterfaces } from "node:os";
console.log("sans indice (écoute)", JSON.stringify(await dns.lookup("localhost", { all: true })));
console.log("ADDRCONFIG (connexion)", JSON.stringify(await dns.lookup("localhost", { all: true, hints: (await import("node:dns")).ADDRCONFIG })));
console.log(Object.entries(networkInterfaces()).map(([n, a]) => n + " " + a.map((x) => x.address)));
