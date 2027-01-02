/**
 * @bark/authenticity - a creator signs, anyone verifies.
 *
 * Reuses the ed25519 path from @bark/txbuilder rather than inventing a second signing scheme, and
 * defines the canonical message in the same JSON-array style that avoided a collision elsewhere.
 *
 * To show a token as confirmed by its creator, use `gateSignedCreator`: it also refuses a claim made
 * for another network or mint, or past its own end date. `verifyClaim` remains for version 1 claims.
 *
 * To match a proof of either version with a recorded launch, use `matchCreatorProof`. It also keeps a
 * replayed proof apart from one that cannot be judged yet.
 */

export * from "./claims.js";
export * from "./creator-proof-replay.js";
export * from "./gate-signed-creators.js";
