// Point d'entrée du bundle vendu `vendor/sigstore/verificateur-sigstore.mjs` (#347, ADR 0059 § 9).
// Il n'expose que ce que `src/coquille/verificateur-sigstore.mjs` emploie : rien de plus n'entre
// dans l'interface du module vendu.
export { Verifier, toSignedEntity, toTrustMaterial } from "@sigstore/verify";
export { bundleFromJSON } from "@sigstore/bundle";
export { TrustedRoot } from "@sigstore/protobuf-specs";
