import { examinerLaSource, preparerLArbreDuPaquet } from "../paquet/fabriquer-paquet.mjs";

const source = "tests/fixtures/application-rails-new";
const { base, fichiers, schema } = examinerLaSource(source, {
  id: "essai-ruby-i386",
  version: "1.0.0",
});
if (base !== "sqlite3") throw new Error("Le témoin doit utiliser SQLite.");
const { arbre } = preparerLArbreDuPaquet(source, fichiers);
console.log(`${arbre}\t${schema}`);
