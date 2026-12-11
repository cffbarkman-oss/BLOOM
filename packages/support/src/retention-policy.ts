import { readFileSync } from "node:fs";
import { isProxy } from "node:util/types";

interface RetentionPolicyFields {
  /** Stable group ID from docs/privacy-data-map.md. */
  readonly store: string;
  /** Named personal/linkable field groups; actual adapter scope still requires review. */
  readonly fields: readonly string[];
  /** Never an assertion of legal authority. */
  readonly basis: "decision-needed: Q05";
}

export type RetentionPolicy = RetentionPolicyFields & (
  | { readonly retain: "placeholder"; readonly periodSeconds: number }
  | { readonly retain: "decision-needed"; readonly periodSeconds: null }
);

export interface RetentionConfig {
  readonly synthetic: true;
  readonly version: 1;
  readonly policies: readonly RetentionPolicy[];
}

function invalid(): never {
  // Avoid echoing untrusted values or configuration file paths.
  throw new TypeError("invalid retention policy configuration");
}

/** Plain JSON data only. In particular, do not evaluate input properties or accept hidden keys. */
function exactRecord(input: unknown, keys: readonly string[]): Record<string, unknown> {
  if (!input || typeof input !== "object" || isProxy(input) || Object.getPrototypeOf(input) !== Object.prototype) return invalid();
  const own = Reflect.ownKeys(input);
  if (own.length !== keys.length || own.some(key => typeof key !== "string" || !keys.includes(key))) return invalid();
  const result: Record<string, unknown> = Object.create(null);
  for (const key of keys) {
    const descriptor = Object.getOwnPropertyDescriptor(input, key);
    if (!descriptor || !descriptor.enumerable || !("value" in descriptor)) return invalid();
    result[key] = descriptor.value;
  }
  return result;
}

function denseValues(input: unknown): unknown[] {
  if (isProxy(input) || !Array.isArray(input) || Object.getPrototypeOf(input) !== Array.prototype ||
      input.length === 0 || Reflect.ownKeys(input).length !== input.length + 1) return invalid();
  const result: unknown[] = [];
  for (let i = 0; i < input.length; i++) {
    const descriptor = Object.getOwnPropertyDescriptor(input, String(i));
    if (!descriptor || !descriptor.enumerable || !("value" in descriptor)) return invalid();
    result.push(descriptor.value);
  }
  return result;
}

/**
 * Parse a detached, immutable synthetic configuration. Only explicit placeholder
 * periods are executable in a synthetic model. No value grants real-data authority.
 * The offline coverage gate joins these policies to the runtime and documented inventories.
 */
export function parseRetentionPolicies(input: unknown): RetentionConfig {
  const config = exactRecord(input, ["synthetic", "version", "policies"]);
  if (config.synthetic !== true || config.version !== 1) return invalid();
  const seen = new Set<string>();
  const policies: RetentionPolicy[] = [];
  for (const item of denseValues(config.policies)) {
    const row = exactRecord(item, ["store", "fields", "basis", "retain", "periodSeconds"]);
    if (typeof row.store !== "string" || !/^[a-z][a-z0-9-]{0,63}$/u.test(row.store) ||
        row.store === "constructor" || row.store === "prototype" || seen.has(row.store) ||
        row.basis !== "decision-needed: Q05") return invalid();
    seen.add(row.store);
    const fields: string[] = [];
    for (const field of denseValues(row.fields)) {
      if (typeof field !== "string" || !/^[A-Za-z][A-Za-z0-9_.-]{0,127}$/u.test(field) ||
          field.split(".").some(part => ["constructor", "prototype", "__proto__"].includes(part)) ||
          fields.includes(field)) return invalid();
      fields.push(field);
    }
    const base = { store: row.store, fields: Object.freeze(fields), basis: row.basis } as const;
    if (row.retain === "placeholder" && typeof row.periodSeconds === "number" &&
        Number.isSafeInteger(row.periodSeconds) && row.periodSeconds > 0) {
      policies.push(Object.freeze({ ...base, retain: row.retain, periodSeconds: row.periodSeconds }));
    } else if (row.retain === "decision-needed" && row.periodSeconds === null) {
      policies.push(Object.freeze({ ...base, retain: row.retain, periodSeconds: null }));
    } else {
      return invalid();
    }
  }
  return Object.freeze({ synthetic: true, version: 1, policies: Object.freeze(policies) });
}

/** JSON.parse alone discards duplicate members (even escaped spellings of one key).
 * Reject them instead of allowing a later member to silently overwrite a hold.
 * Called only on text already accepted by JSON.parse; this scans string tokens
 * and brackets, not a second JSON grammar.
 */
function rejectDuplicateKeys(text: string): void {
  const scopes: (Set<string> | undefined)[] = [];
  for (const match of text.matchAll(/"(?:[^"\\]|\\.)*"|[{}\[\]:,]/gsu)) {
    const token = match[0];
    if (token === "{") scopes.push(new Set<string>());
    else if (token === "[") scopes.push(undefined);
    else if (token === "}" || token === "]") scopes.pop();
    else if (token.startsWith('"')) {
      let offset = match.index + token.length;
      while (offset < text.length && /[ \t\r\n]/u.test(text[offset])) offset++;
      if (text[offset] !== ":") continue;
      const key: string = JSON.parse(token);
      const scope = scopes.at(-1);
      if (!scope || scope.has(key)) invalid();
      scope.add(key);
    }
  }
}

/** Offline read from an explicit path; no default config or policy fallback. */
export function loadRetentionPolicies(path: string | URL): RetentionConfig {
  let input: unknown;
  try {
    const text = readFileSync(path, "utf8");
    input = JSON.parse(text);
    rejectDuplicateKeys(text);
  } catch {
    return invalid();
  }
  return parseRetentionPolicies(input);
}
