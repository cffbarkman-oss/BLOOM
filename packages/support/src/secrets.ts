/** Conservative input-shape checks, not credential validation or a completeness claim.
 * No key decoding, derivation, signing, external lookup or matching-text return values.
 */
import { isProxy } from "node:util/types";

// Any run of at least twelve word-shaped tokens is suspicious, including
// languages with single-character words. No word list or checksum.
// Ordinary prose can match too.
const WORD_RUN = /(?:^|[^\p{L}\p{M}\p{N}])(?:[\p{L}\p{M}]{1,32}\s+){11}[\p{L}\p{M}]{1,32}(?![\p{L}\p{M}\p{N}])/u;
// The same twelve words written as a list, the way wallets show a recovery
// phrase: numbered ("1. word", "2) word", "#3 word"), bulleted, quoted, or split
// by commas, semicolons or bars. Every gap must hold a separator or a list marker,
// so a sentence with a few commas in it does not match here; twelve plain
// space-separated words are WORD_RUN's case. A long base58 token (a signature or
// an address) is one token, not twelve, and is left to the key-shape bands below.
const LIST_WORD = "[\"'\u2018\u2019\u201c\u201d]?[\\p{L}\\p{M}]{1,32}[\"'\u2018\u2019\u201c\u201d]?";
const LIST_MARKER = "(?:#?\\d{1,2}(?:\\s*[.):\\-])?|[-*\u2022\u00b7])";
const LIST_GAP = "(?:\\s*[,;|]\\s*(?:" + LIST_MARKER + "\\s*)?|\\s+" + LIST_MARKER + "\\s*)";
const WORD_LIST = new RegExp("(?:^|[^\\p{L}\\p{M}\\p{N}])" + LIST_WORD + "(?:" + LIST_GAP + LIST_WORD + "){11}(?![\\p{L}\\p{M}\\p{N}])", "u");
const BASE58_RUN = /[1-9A-HJ-NP-Za-km-z]+/g;
const HEX_SHAPE = /(?:^|[^0-9a-f])(?:0x)?(?:[0-9a-f]{128}|[0-9a-f]{64})(?![0-9a-f])/i;
const BYTE_ARRAY_LITERAL = /\[\s*\d{1,3}(?:\s*,\s*\d{1,3}){31}(?:(?:\s*,\s*\d{1,3}){32})?\s*\]/g;
const PEM_HEADER = /-----BEGIN [A-Z0-9][A-Z0-9 ]{0,80}-----/i;
const KEY_PREFIX = /(?:^|[^a-z0-9])(?:sk[-_]|gh[pousr]_|github_pat_|xox[baprs]-|AKIA|ASIA)[a-z0-9_-]+/i;
const SECRET_ASSIGNMENT = /\b(?:password|passphrase|passcode|mnemonic|seed[\s_-]*phrase|private[\s_-]*key|secret[\s_-]*key|api[\s_-]*key|client[\s_-]*secret|access[\s_-]*token|refresh[\s_-]*token|auth[\s_-]*token|authorization)\s*[:=]\s*\S/i;

/** True means reject. False means not detected, never "safe" or "not a secret". */
export function detectSecret(text: string): boolean {
  const normalized = text.normalize("NFKC");
  if (WORD_RUN.test(normalized) || WORD_LIST.test(normalized) || PEM_HEADER.test(normalized) ||
      KEY_PREFIX.test(normalized) || SECRET_ASSIGNMENT.test(normalized) ||
      HEX_SHAPE.test(normalized)) return true;
  // Fixed-width lexical byte arrays. Never deserialize them as credentials
  // or attempt validation; ordinary data can also collide with this shape.
  for (const match of normalized.matchAll(BYTE_ARRAY_LITERAL)) {
    if ((match[0].match(/\d+/g) ?? []).every(item => byteValue(Number(item)))) return true;
  }
  for (const match of normalized.matchAll(BASE58_RUN)) {
    const length = match[0].length;
    // Conservative character-length bands for base58 key-shaped strings.
    // May also match public addresses or opaque references. Never decode them.
    if ((length >= 32 && length <= 44) || (length >= 64 && length <= 88)) return true;
  }
  return false;
}

/** Fixed message and no cause or captured input, even for malformed data. */
export class SecretInputError extends Error {
  override readonly name = "SecretInputError";
  constructor() { super("Support input rejected; never provide credentials"); }
}

function credentialProperty(key: string): boolean {
  const normalized = key.normalize("NFKC").toLowerCase().replace(/[^a-z0-9]/g, "");
  return /password|passphrase|passcode|privatekey|secretkey|seedphrase|walletseed|mnemonic|apikey|clientsecret|accesstoken|refreshtoken|authtoken|bearertoken/.test(normalized) ||
    ["seed", "seeds", "secret", "token", "authorization", "credential", "credentials"].includes(normalized);
}

function reject(): never {
  throw new SecretInputError();
}

function byteValue(value: unknown): boolean {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 255;
}

function scan(value: unknown, ancestors: Set<object>): void {
  if (typeof value === "string") {
    if (detectSecret(value)) reject();
    return;
  }
  if (value === null || typeof value === "boolean" || typeof value === "bigint" ||
      (typeof value === "number" && Number.isFinite(value) && !Object.is(value, -0))) return;
  if (typeof value !== "object" || value === null || isProxy(value) || ancestors.has(value)) reject();

  // Match the plain-data contract of the project repository. Never call getters,
  // toJSON, custom iterators or proxy traps while examining user input.
  const array = Array.isArray(value);
  const prototype = Object.getPrototypeOf(value);
  if (array ? prototype !== Array.prototype : prototype !== Object.prototype && prototype !== null) reject();
  const keys = Reflect.ownKeys(value);
  ancestors.add(value);
  try {
    if (array) {
      if (keys.length !== value.length + 1) reject();
      let byteArray = value.length === 32 || value.length === 64;
      for (let i = 0; i < value.length; i++) {
        const property = Object.getOwnPropertyDescriptor(value, String(i));
        if (!property?.enumerable || !("value" in property)) reject();
        byteArray = byteArray && byteValue(property.value);
        scan(property.value, ancestors);
      }
      if (byteArray) reject();
    } else {
      for (const key of keys) {
        if (typeof key !== "string" || credentialProperty(key) || detectSecret(key)) reject();
        const property = Object.getOwnPropertyDescriptor(value, key);
        if (!property?.enumerable || !("value" in property)) reject();
        scan(property.value, ancestors);
      }
    }
  } finally {
    ancestors.delete(value);
  }
}

/** Reject suspicious strings, credential-labelled fields and non-plain data
 * before any storage or domain validation. Shared acyclic objects are allowed.
 */
export function assertNoSecrets(value: unknown): void {
  try {
    scan(value, new Set());
  } catch {
    // Also suppress errors from malformed or excessively nested input.
    throw new SecretInputError();
  }
}

/** Untrusted support text is never echoed to logs, even when nothing matches.
 * This protects arbitrary passwords that have no distinctive shape.
 */
export function redactForLog(text: string): string {
  return detectSecret(text) ? "[REDACTED: possible credential]" : "[OMITTED: support text]";
}
