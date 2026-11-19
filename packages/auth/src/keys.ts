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
 * 2. **Comparison is constant-time.** A byte-by-byte compare leaks how much of a guess was right.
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
  return { key, record };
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
    for (const record of records) this.byHash.set(record.hash, record);
  }

  add(record: ApiKey): void {
    this.byHash.set(record.hash, record);
  }

  size(): number {
    return this.byHash.size;
  }

  /** Verifies a presented key against the store's hashes. */
  verify(
    key: string,
    options: { now: number; requiredScope?: Scope },
  ): Verification {
    const hash = hashKey(key);
    let matched: ApiKey | undefined;
    for (const [stored, record] of this.byHash) {
      // compare every entry: returning early on the first match leaks which hash matched
      const a = Buffer.from(stored, "hex");
      const b = Buffer.from(hash, "hex");
      if (a.length === b.length && timingSafeEqual(a, b)) matched = record;
    }
    if (matched === undefined) return { ok: false, reason: "unknown" };
    if (matched.expiresAt !== null && matched.expiresAt <= options.now) {
      return { ok: false, reason: "expired" };
    }
    if (options.requiredScope !== undefined && !matched.scopes.includes(options.requiredScope)) {
      return { ok: false, reason: "insufficient-scope" };
    }
    return { ok: true, key: matched };
  }
}
