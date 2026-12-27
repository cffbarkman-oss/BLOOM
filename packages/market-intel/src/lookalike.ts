/**
 * Lookalike detection.
 *
 * Why this exists: while watching the live launch feed, two different tokens
 * launched within the same minute with the same symbol and name ("cnb",
 * "coldest nigga breathing") under different mints and different creators.
 * That is the everyday shape of an impersonation attempt - someone copies a
 * token that is trending to catch the flow.
 *
 * Detection here is deterministic and explainable: normalise, then compare
 * with named rules, and always return the rule that fired. No fuzzy score
 * without a reason attached.
 */

export interface TokenFingerprint {
  mint: string;
  symbol: string;
  name: string;
  creator?: string;
}

export interface LookalikeMatch {
  candidate: TokenFingerprint;
  score: number;
  reasons: string[];
}

export interface LookalikeOptions {
  /** Ignore pairs that share a creator - a relaunch is not impersonation. */
  ignoreSameCreator?: boolean;
  /**
   * Minimum score to report, a finite number from 0 to 1. Default 0.6.
   * A candidate is reported only when at least one rule fired, so even 0
   * never reports the token itself or an unrelated token.
   */
  threshold?: number;
  /** Most matches to return, a non-negative safe integer. Default 10. */
  limit?: number;
}

const HOMOGLYPHS: Record<string, string> = {
  "0": "o",
  "1": "l",
  "2": "z",
  "3": "e",
  "4": "a",
  "5": "s",
  "6": "g",
  "7": "t",
  "8": "b",
  "9": "g",
  "@": "a",
  $: "s",
  "!": "i",
  "|": "l",
  "€": "e",
  // Cyrillic and Greek lookalikes seen in real token names
  "а": "a",
  "в": "b",
  "е": "e",
  "к": "k",
  "м": "m",
  "н": "h",
  "о": "o",
  "р": "p",
  "с": "c",
  "т": "t",
  "у": "y",
  "х": "x",
  "і": "i",
  "ј": "j",
  "ѕ": "s",
  "ԁ": "d",
  "ν": "v",
  "ω": "w",
};

/**
 * Raised trademark signs (SM, TM, MC, MD, MR). NFKD spells them as capital
 * letters, so they go first: "BONK™" is a decorated "BONK", not "bonktm".
 */
const TRADEMARK_SIGNS = /[\u2120\u2122\u{1f16a}-\u{1f16c}]/gu;

/** Characters that render as nothing, NUL padding and the blank braille cell included. */
const INVISIBLE = /[\p{Default_Ignorable_Code_Point}\p{Cc}\u2800]/gu;

/** Names the runtime type of a rejected value without echoing the value itself. */
function kindOf(value: unknown): string {
  if (value === null) {
    return "null";
  }
  return Array.isArray(value) ? "array" : typeof value;
}

function requireString(value: unknown, label: string): asserts value is string {
  if (typeof value !== "string") {
    throw new TypeError(label + " must be a string, got " + kindOf(value));
  }
}

/**
 * Checks one fingerprint from an untyped caller. The mint must be a non-empty
 * string. Otherwise two missing mints would compare as one token and hide a
 * clone. A creator, when present, must also be a non-empty string: under
 * `ignoreSameCreator`, two unknown creators are not one creator.
 */
function requireFingerprint(value: unknown, label: string): asserts value is TokenFingerprint {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new TypeError(label + " must be an object, got " + kindOf(value));
  }
  const fields = value as Record<string, unknown>;
  requireString(fields.mint, label + ".mint");
  if (fields.mint.length === 0) {
    throw new TypeError(label + ".mint must not be empty");
  }
  requireString(fields.symbol, label + ".symbol");
  requireString(fields.name, label + ".name");
  if (fields.creator !== undefined) {
    requireString(fields.creator, label + ".creator");
    if (fields.creator.length === 0) {
      throw new TypeError(label + ".creator must not be empty; leave it out when the creator is unknown");
    }
  }
}

/**
 * Strips decoration, lowercases, folds homoglyphs and collapses separators.
 * The result holds only a-z, so text in an unsupported script gives "".
 *
 * NFKD runs before the lowercasing. Styled capitals such as "𝐁" have no
 * lowercase form of their own, and only NFKD turns them into plain letters.
 */
export function normalizeTokenText(value: string): string {
  requireString(value, "normalizeTokenText: value");
  const lowered = value.replace(TRADEMARK_SIGNS, "").normalize("NFKD").toLowerCase();
  let stripped = "";
  for (const char of lowered) {
    if (char.charCodeAt(0) >= 0x300 && char.charCodeAt(0) <= 0x36f) {
      continue;
    }
    // Own keys only: an inherited property (for example from a polluted
    // Object.prototype) must never rewrite a character.
    if (Object.hasOwn(HOMOGLYPHS, char)) {
      stripped += HOMOGLYPHS[char] as string;
      continue;
    }
    if (/[a-z0-9]/.test(char)) {
      stripped += char;
    }
  }
  return stripped;
}

/**
 * One symbol or name, ready to compare. `folded` stays "" unless `latin` is
 * empty. A text that has a Latin form is only ever compared by that form.
 */
interface ComparableText {
  latin: string;
  folded: string;
}

/** A checked fingerprint with its text prepared once. */
interface ComparableFingerprint {
  mint: string;
  symbol: ComparableText;
  name: ComparableText;
}

/**
 * The original text as NFKC, case-folded and trimmed, with every invisible
 * character removed. Blank text gives "".
 *
 * Lower, upper, lower is a full case fold: one toLowerCase() would keep "ς" and
 * "σ" apart. It runs on NFKD text: uppercasing a composed "ᾳ" would move
 * its iota in front of the next accent.
 */
function foldOriginalText(value: string): string {
  const visible = value.replace(INVISIBLE, "").normalize("NFKD");
  return visible.toLowerCase().toUpperCase().toLowerCase().normalize("NFKC").trim();
}

function comparableText(value: string): ComparableText {
  const latin = normalizeTokenText(value);
  return { latin, folded: latin.length === 0 ? foldOriginalText(value) : "" };
}

function comparableFingerprint(value: TokenFingerprint): ComparableFingerprint {
  return { mint: value.mint, symbol: comparableText(value.symbol), name: comparableText(value.name) };
}

/**
 * Equal Latin forms, or equal folded originals when neither text has a Latin
 * form. Two blank texts are missing metadata, not identical text.
 */
function identicalText(a: ComparableText, b: ComparableText): boolean {
  if (a.latin.length > 0 || b.latin.length > 0) {
    return a.latin === b.latin;
  }
  return a.folded.length > 0 && a.folded === b.folded;
}

/** Levenshtein distance over UTF-16 code units, iterative with two rows. */
export function editDistance(a: string, b: string): number {
  requireString(a, "editDistance: a");
  requireString(b, "editDistance: b");
  if (a === b) {
    return 0;
  }
  if (a.length === 0) {
    return b.length;
  }
  if (b.length === 0) {
    return a.length;
  }
  let previous = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i += 1) {
    const current = [i];
    for (let j = 1; j <= b.length; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      const insertion = (current[j - 1] as number) + 1;
      const deletion = (previous[j] as number) + 1;
      const substitution = (previous[j - 1] as number) + cost;
      current[j] = Math.min(insertion, deletion, substitution);
    }
    previous = current;
  }
  return previous[b.length] as number;
}

function similarity(a: string, b: string): number {
  if (a.length === 0 || b.length === 0) {
    return 0;
  }
  const longest = Math.max(a.length, b.length);
  return 1 - editDistance(a, b) / longest;
}

/**
 * Scores how closely one token imitates another, with reasons.
 *
 * Returns 0 for the same mint (that is the token itself, not an imitation).
 * Throws TypeError unless each fingerprint is an object with a non-empty string
 * mint, string symbol and name, and an optional non-empty string creator.
 */
export function compareFingerprints(
  target: TokenFingerprint,
  candidate: TokenFingerprint,
): { score: number; reasons: string[] } {
  requireFingerprint(target, "compareFingerprints: target");
  requireFingerprint(candidate, "compareFingerprints: candidate");
  return scorePair(comparableFingerprint(target), candidate);
}

/**
 * The scoring rules, for fingerprints that were already checked. The target is
 * prepared by the caller, so a scan over many candidates prepares it once.
 */
function scorePair(
  target: ComparableFingerprint,
  candidate: TokenFingerprint,
): { score: number; reasons: string[] } {
  if (target.mint === candidate.mint) {
    return { score: 0, reasons: [] };
  }

  const reasons: string[] = [];
  let score = 0;

  const { symbol, name } = comparableFingerprint(candidate);
  const targetSymbol = target.symbol.latin;
  const candidateSymbol = symbol.latin;
  const targetName = target.name.latin;
  const candidateName = name.latin;

  if (identicalText(target.symbol, symbol)) {
    score = Math.max(score, 0.95);
    reasons.push("identical symbol");
  } else if (targetSymbol.length > 2 && candidateSymbol.length > 2) {
    const symbolSimilarity = similarity(targetSymbol, candidateSymbol);
    if (symbolSimilarity >= 0.8) {
      score = Math.max(score, 0.7 * symbolSimilarity);
      reasons.push("similar symbol (" + Math.round(symbolSimilarity * 100) + "%)");
    }
  }

  if (identicalText(target.name, name)) {
    score = Math.max(score, 0.9);
    reasons.push("identical name");
  } else if (targetName.length > 4 && candidateName.length > 4) {
    const nameSimilarity = similarity(targetName, candidateName);
    if (nameSimilarity >= 0.85) {
      score = Math.max(score, 0.6 * nameSimilarity);
      reasons.push("similar name (" + Math.round(nameSimilarity * 100) + "%)");
    }
  }

  if (
    targetSymbol !== candidateSymbol &&
    // A containment match needs at least two supported characters in both
    // symbols. Missing or unsupported metadata is not symbol evidence.
    targetSymbol.length > 1 &&
    candidateSymbol.length > 1 &&
    (candidateSymbol.includes(targetSymbol) || targetSymbol.includes(candidateSymbol))
  ) {
    score = Math.max(score, 0.75);
    reasons.push("symbol is a superstring of the original");
  }

  if (reasons.length >= 2) {
    score = Math.min(1, score + 0.1);
    reasons.push("matches on multiple fields");
  }

  return { score: Number(score.toFixed(3)), reasons };
}

/**
 * Ranks candidates that look like the target, most similar first. Equal scores
 * are ordered by candidate mint, comparing UTF-16 code units (not locale
 * collation), so the result and any cut at `limit` do not depend on the order
 * of `candidates`.
 *
 * Fails closed instead of silently reporting fewer lookalikes. A malformed
 * target or candidate throws TypeError, even one that `ignoreSameCreator` would
 * skip. So does a non-array `candidates`. An out-of-range `threshold` or
 * `limit` throws RangeError.
 */
export function findLookalikes(
  target: TokenFingerprint,
  candidates: TokenFingerprint[],
  options: LookalikeOptions = {},
): LookalikeMatch[] {
  requireFingerprint(target, "findLookalikes: target");
  if (!Array.isArray(candidates)) {
    throw new TypeError("findLookalikes: candidates must be an array, got " + kindOf(candidates));
  }
  for (let i = 0; i < candidates.length; i += 1) {
    requireFingerprint(candidates[i], "findLookalikes: candidates[" + i + "]");
  }
  if (typeof options !== "object" || options === null || Array.isArray(options)) {
    throw new TypeError("findLookalikes: options must be an object, got " + kindOf(options));
  }
  const { ignoreSameCreator, threshold = 0.6, limit = 10 } = options;
  if (ignoreSameCreator !== undefined && typeof ignoreSameCreator !== "boolean") {
    throw new TypeError("findLookalikes: options.ignoreSameCreator must be a boolean, got " + kindOf(ignoreSameCreator));
  }
  if (typeof threshold !== "number") {
    throw new TypeError("findLookalikes: options.threshold must be a number, got " + kindOf(threshold));
  }
  if (!Number.isFinite(threshold) || threshold < 0 || threshold > 1) {
    throw new RangeError("findLookalikes: options.threshold must be a finite number from 0 to 1");
  }
  if (typeof limit !== "number") {
    throw new TypeError("findLookalikes: options.limit must be a number, got " + kindOf(limit));
  }
  if (!Number.isSafeInteger(limit) || limit < 0) {
    throw new RangeError("findLookalikes: options.limit must be a non-negative safe integer");
  }

  const comparableTarget = comparableFingerprint(target);
  const matches: LookalikeMatch[] = [];
  for (const candidate of candidates) {
    if (ignoreSameCreator === true && target.creator !== undefined && candidate.creator === target.creator) {
      continue;
    }
    const result = scorePair(comparableTarget, candidate);
    // No match without a rule that fired. At threshold 0, a zero score (the
    // token itself or an unrelated one) is not a lookalike.
    if (result.reasons.length > 0 && result.score >= threshold) {
      matches.push({ candidate, score: result.score, reasons: result.reasons });
    }
  }

  matches.sort((a, b) => {
    if (a.score !== b.score) {
      return b.score - a.score;
    }
    return a.candidate.mint < b.candidate.mint ? -1 : a.candidate.mint > b.candidate.mint ? 1 : 0;
  });
  return matches.slice(0, limit);
}
