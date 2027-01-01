/**
 * API keys.
 *
 * The server has answered 401 on gated routes since round 41 - specified and gated rather than
 * missing - but nothing could actually authenticate. This issues keys and verifies them.
 *
 * Three decisions, each of which is a way real key systems fail:
 *
 * 1. **Only a hash is stored.** A key store that can print your key cannot be leaked safely, and the
 *    plaintext exists exactly once, in the response to the call that created it.
 * 2. **Comparison is constant-time, and a check costs the same for one key as for 10,000.** The store
 *    looks up the SHA-256 of the presented key, then compares that digest with the stored one without
 *    an early exit. Lookup timing could at most hint at a stored digest, and a digest leads nobody
 *    back to 24 random bytes.
 * 3. **A key is a bearer token, so it is parsed strictly** - exact scheme, no trailing junk, and the
 *    key itself carries a prefix so a leaked string is recognisable in a log or a screenshot.
 */

import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

export const KEY_PREFIX = "bk_";

export type Scope = "read" | "trade" | "admin";

export interface ApiKey {
  id: string;
  /** First characters of the key, for display; the rest is never stored. */
  prefix: string;
  /** SHA-256 of the full key, hex. */
  hash: string;
  scopes: Scope[];
  label: string;
  createdAt: number;
  /** Unix seconds, or null for no expiry. */
  expiresAt: number | null;
}

const FIELDS = ["id", "prefix", "hash", "scopes", "label", "createdAt", "expiresAt"] as const satisfies (keyof ApiKey)[];

export interface IssuedKey {
  /** The only time the full key exists. */
  key: string;
  record: ApiKey;
}

export type VerifyFailure = "missing" | "malformed" | "unknown" | "expired" | "insufficient-scope";

export type Verification =
  | { ok: true; key: ApiKey }
  | { ok: false; reason: VerifyFailure };

export function hashKey(key: string): string {
  return createHash("sha256").update(key, "utf8").digest("hex");
}

export function issueKey(options: {
  scopes: Scope[];
  label: string;
  now: number;
  expiresAt?: number | null;
}): IssuedKey {
  if (options.scopes.length === 0) throw new Error("a key must have at least one scope");
  const secret = randomBytes(24).toString("base64url");
  const key = KEY_PREFIX + secret;
  const record: ApiKey = {
    id: randomBytes(8).toString("hex"),
    prefix: key.slice(0, KEY_PREFIX.length + 6),
    hash: hashKey(key),
    scopes: [...new Set(options.scopes)],
    label: options.label,
    createdAt: options.now,
    expiresAt: options.expiresAt ?? null,
  };
  // CLAUDE-wallet-authority-009: never hand out a key that KeyStore.add would refuse (an unknown
  // scope, a bad clock, or an expiry that is not after creation).
  if (!wellFormedKey(record)) throw new Error("invalid key metadata");
  return { key, record };
}

/** The metadata rules shared by issueKey and KeyStore.add. */
function wellFormedKey(record: ApiKey): boolean {
  return Boolean(record) && typeof record.id === "string" && record.id.length > 0 && typeof record.prefix === "string"
    && record.prefix.length > 0 && typeof record.hash === "string" && /^[0-9a-f]{64}$/.test(record.hash)
    && typeof record.label === "string" && Array.isArray(record.scopes)
    && Array.from(record.scopes).every(scope => ["read", "trade", "admin"].includes(scope))
    && Number.isSafeInteger(record.createdAt) && record.createdAt >= 0
    && (record.expiresAt === null || (Number.isSafeInteger(record.expiresAt) && record.expiresAt > record.createdAt));
}

/**
 * Parses an Authorization header.
 *
 * Strict on purpose: "Bearer" with the wrong case, extra words, or a key without the prefix are all
 * malformed rather than "close enough", because leniency here is how a token from another system ends
 * up accepted.
 */
export function parseAuthorization(header: string | undefined): { ok: true; key: string } | { ok: false; reason: VerifyFailure } {
  if (header === undefined || header.length === 0) return { ok: false, reason: "missing" };
  const parts = header.split(" ");
  if (parts.length !== 2 || parts[0] !== "Bearer") return { ok: false, reason: "malformed" };
  const key = parts[1]!;
  if (!key.startsWith(KEY_PREFIX) || key.length < KEY_PREFIX.length + 16) {
    return { ok: false, reason: "malformed" };
  }
  return { ok: true, key };
}

export class KeyStore {
  private readonly byHash = new Map<string, ApiKey>();

  constructor(records: ApiKey[] = []) {
    for (const record of records) this.add(record);
  }

  add(record: ApiKey): void {
    // Read the caller's record once. verify() relies on each index entry holding the record with that
    // same hash, so the copy that is checked must also be the copy that is indexed.
    const kept = { ...record };
    // A spread skips a class getter and a hidden field. Read each of those once here, so that every
    // check sees its value. Answers leave them out, except the scopes and the id: the server takes the
    // id as the owner of a request, so keys without one would all share one owner.
    for (const name of FIELDS) {
      if (Object.hasOwn(kept, name)) continue;
      const enumerable = name === "scopes" || name === "id";
      Object.defineProperty(kept, name, { value: record?.[name], enumerable, writable: true });
    }
    if (Array.isArray(kept.scopes)) kept.scopes = [...kept.scopes];
    if (!wellFormedKey(kept)) throw new Error("invalid key metadata");
    this.byHash.set(kept.hash, kept);
  }

  /**
   * Revokes by key id or by the stored hash; every record matching either is removed, so the key
   * then verifies as "unknown". Returns whether anything was removed. Takes effect for the next
   * verify on this store, which the server holds by reference.
   */
  revoke(idOrHash: string): boolean {
    let removed = false;
    for (const [hash, record] of [...this.byHash]) {
      if (record.id === idOrHash || hash === idOrHash) removed = this.byHash.delete(hash) || removed;
    }
    return removed;
  }

  size(): number {
    return this.byHash.size;
  }

  /**
   * Verifies a presented key. It reads at most one record, however many the store holds. Nothing is
   * kept between calls, so the next check of an open stream sees an expiry or a revocation.
   */
  verify(
    key: string,
    options: { now: number; requiredScope?: Scope },
  ): Verification {
    const { now, requiredScope } = options;
    if (!Number.isSafeInteger(now) || now < 0) return { ok: false, reason: "expired" };
    const presented = hashKey(key);
    const matched = this.byHash.get(presented);
    // The index only names a candidate. The hash stored in the record decides, in constant time.
    if (matched === undefined || !timingSafeEqual(Buffer.from(matched.hash, "hex"), Buffer.from(presented, "hex"))) {
      return { ok: false, reason: "unknown" };
    }
    if (matched.createdAt > now || (matched.expiresAt !== null && matched.expiresAt <= now)) {
      return { ok: false, reason: "expired" };
    }
    if (requiredScope !== undefined && !matched.scopes.includes(requiredScope)) {
      return { ok: false, reason: "insufficient-scope" };
    }
    return { ok: true, key: { ...matched, scopes: [...matched.scopes] } };
  }
}
