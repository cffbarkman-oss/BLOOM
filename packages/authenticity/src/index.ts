/**
 * @bark/authenticity - a creator signs, anyone verifies.
 *
 * Reuses the ed25519 path from @bark/txbuilder rather than inventing a second signing scheme, and
 * defines the canonical message in the same JSON-array style that avoided a collision elsewhere.
 */

export * from "./claims.js";
