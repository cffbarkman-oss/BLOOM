/**
 * @bark/authenticity - a creator signs, anyone verifies.
 *
 * Reuses the ed25519 path from @bark/txbuilder rather than inventing a second signing scheme, and
 * defines the canonical message in the same JSON-array style that avoided a collision elsewhere.
 *
 * To show a token as confirmed by its creator, use `gateSignedCreator`: it also refuses a claim made
 * for another network or mint, or past its own end date. `verifyClaim` remains for version 1 claims.
 */

export * from "./claims.js";
export * from "./gate-signed-creators.js";
