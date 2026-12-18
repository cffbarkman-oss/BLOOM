import { createHash } from "node:crypto";

/**
 * Versioned private-alpha participant notice (rules A20 and A21, Q17 B).
 *
 * The point texts are copied byte for byte from rule A20 of
 * docs/bark/product/private-alpha/DRAFT-Q11-Q16.md, which Charlie approved on 10 Dec 2026.
 * The version is the SHA-256 digest (lowercase hex) of the canonical text below.
 * Any change to a point, its number, its status or the language gives a new version.
 * A participant who agreed to another version has not agreed to the current notice.
 *
 * Points 6 and 7 are data-use topics: what Bark records, and what happens to data on leaving.
 * Retention and data-use answers still wait for the legal team (Q05, rule A33).
 * So both points keep the draft wording and carry the status "pending-Q05" until then.
 * Nothing here invents data-use terms.
 *
 * English only. Translations need a human check, so they are not part of this module.
 */

/** "approved": text approved on 10 Dec 2026. "pending-Q05": waits for the legal answers on data use. */
export type AlphaNoticePointStatus = "approved" | "pending-Q05";

export interface AlphaNoticePoint {
  /** 1-based position in the notice. */
  readonly number: number;
  /** Participant-facing English text. */
  readonly text: string;
  readonly status: AlphaNoticePointStatus;
}

/** Where the point texts come from. */
export const ALPHA_NOTICE_SOURCE = "docs/bark/product/private-alpha/DRAFT-Q11-Q16.md#A20";

/** Language of every point text. */
export const ALPHA_NOTICE_LANGUAGE = "en";

/** First line of the canonical text. It names the format, so a format change also gives a new version. */
const CANONICAL_HEADER = "bark-alpha-participant-notice\tformat-1\t" + ALPHA_NOTICE_LANGUAGE;

function point(number: number, text: string, status: AlphaNoticePointStatus): AlphaNoticePoint {
  return Object.freeze({ number, text, status });
}

/** The A20 notice, deeply frozen. */
export const ALPHA_NOTICE_POINTS: readonly AlphaNoticePoint[] = Object.freeze([
  point(1, "This is a private test of Bark. It is not the real product.", "approved"),
  point(2, "It runs on Solana devnet. Devnet tokens have no value. No real money is used.", "approved"),
  point(3, "Some data is synthetic. Synthetic data is always labelled.", "approved"),
  point(4, "Missing information is shown as \"unknown\". \"Unknown\" never means \"safe\".", "approved"),
  point(5, "Use a wallet that you keep only for this test. Bark never asks for your seed phrase. Anyone who asks for it is not Bark.", "approved"),
  point(6, "What Bark records about you, why, and how to ask for a copy or deletion.", "pending-Q05"),
  point(7, "How to leave at any time, and what happens to your data when you leave.", "pending-Q05"),
  point(8, "Who to contact, and how to report a problem or a suspicious link.", "approved"),
  point(9, "The conduct list, and that you can appeal a lasting penalty.", "approved"),
]);

function isStatus(value: unknown): value is AlphaNoticePointStatus {
  return value === "approved" || value === "pending-Q05";
}

/** One printable line: no control characters, no outer spaces, Unicode NFC. */
function isPlainLine(value: unknown): value is string {
  if (typeof value !== "string" || value.length === 0) return false;
  if (value !== value.trim() || value !== value.normalize("NFC")) return false;
  for (const char of value) {
    const code = char.codePointAt(0) ?? 0;
    if (code < 0x20 || (code >= 0x7f && code <= 0x9f) || code === 0x2028 || code === 0x2029) return false;
  }
  return true;
}

/**
 * Canonical text of a notice: a header line, then one tab-separated line per point
 * (number, status, text), each line ending in "\n".
 * Point texts can hold no tab or line break, so the encoding is one-to-one.
 * Throws RangeError on anything that is not a well-formed notice, so it fails closed.
 */
export function alphaNoticeCanonicalText(points: readonly AlphaNoticePoint[]): string {
  if (!Array.isArray(points) || points.length === 0) throw new RangeError("alpha notice: no points");
  let text = CANONICAL_HEADER + "\n";
  for (let i = 0; i < points.length; i += 1) {
    const entry: unknown = points[i];
    if (typeof entry !== "object" || entry === null) throw new RangeError("alpha notice: point " + (i + 1) + " is not an object");
    const { number, text: line, status } = entry as Record<string, unknown>;
    if (number !== i + 1) throw new RangeError("alpha notice: point " + (i + 1) + " has the wrong number");
    if (!isStatus(status)) throw new RangeError("alpha notice: point " + (i + 1) + " has an unknown status");
    if (!isPlainLine(line)) throw new RangeError("alpha notice: point " + (i + 1) + " is not one plain line");
    text += String(number) + "\t" + status + "\t" + line + "\n";
  }
  return text;
}

/** Version of a notice: SHA-256 of its UTF-8 canonical text, as lowercase hex. */
export function alphaNoticeVersion(points: readonly AlphaNoticePoint[]): string {
  return createHash("sha256").update(alphaNoticeCanonicalText(points), "utf8").digest("hex");
}

/** Version of the current notice. */
export const ALPHA_NOTICE_VERSION: string = alphaNoticeVersion(ALPHA_NOTICE_POINTS);

/** Numbers of the points that still wait for an answer. A final notice has no such points. */
export const ALPHA_NOTICE_PENDING_POINTS: readonly number[] = Object.freeze(
  ALPHA_NOTICE_POINTS.filter(entry => entry.status !== "approved").map(entry => entry.number),
);

/** The notice version a participant agreed to, as the caller stores it (rule A21). */
export interface AlphaNoticeAgreement {
  readonly noticeVersion: string;
}

export type AlphaNoticeCheck =
  | { readonly agreed: true }
  | { readonly agreed: false; readonly reason: "no-agreement" | "malformed-agreement" | "malformed-current-version" | "other-version" };

function isVersion(value: unknown): value is string {
  return typeof value === "string" && /^[0-9a-f]{64}$/u.test(value);
}

/**
 * Checks a stored agreement against the current notice version.
 * Only an own, plain data property `noticeVersion` that equals a well-formed current version counts.
 * Getters are never called; anything unexpected is refused, never treated as agreed.
 */
export function checkNoticeAgreement(agreement: unknown, currentVersion: string): AlphaNoticeCheck {
  if (!isVersion(currentVersion)) return { agreed: false, reason: "malformed-current-version" };
  if (agreement === undefined || agreement === null) return { agreed: false, reason: "no-agreement" };
  if (typeof agreement !== "object") return { agreed: false, reason: "malformed-agreement" };
  let stored: unknown;
  try {
    const descriptor = Object.getOwnPropertyDescriptor(agreement, "noticeVersion");
    if (descriptor === undefined || !("value" in descriptor)) return { agreed: false, reason: "malformed-agreement" };
    stored = descriptor.value;
  } catch {
    return { agreed: false, reason: "malformed-agreement" };
  }
  if (!isVersion(stored)) return { agreed: false, reason: "malformed-agreement" };
  return stored === currentVersion ? { agreed: true } : { agreed: false, reason: "other-version" };
}

/** True only when the stored agreement names exactly the current, well-formed notice version. */
export function noticeAgreed(agreement: unknown, currentVersion: string): boolean {
  return checkNoticeAgreement(agreement, currentVersion).agreed;
}
