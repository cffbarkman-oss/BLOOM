/** Input bounds in UTF-16 code units. Normalization expansion is bounded too. */
export const MAX_QUERY_LENGTH = 256;
export const MAX_TITLE_LENGTH = 512;
export const MAX_TICKER_LENGTH = 64;
export const MAX_TEXT_LENGTH = 4096;
export const MAX_ID_LENGTH = 200;
export const MAX_ADDRESS_LENGTH = 200;

// Unicode 15.1 full-fold exceptions to per-code-point lowercase after NFKC.
// Derived from the local Unicode database, not a third-party runtime library.
// Compatibility characters have already been normalized. Cherokee default
// folds to uppercase; simple folds use ECMAScript's locale-independent mapping.
const FULL_FOLDS: ReadonlyMap<string, string> = new Map([
  ["\u{DF}", "\u{73}\u{73}"],
  ["\u{1F0}", "\u{6A}\u{30C}"],
  ["\u{345}", "\u{3B9}"],
  ["\u{390}", "\u{3B9}\u{308}\u{301}"],
  ["\u{3B0}", "\u{3C5}\u{308}\u{301}"],
  ["\u{3C2}", "\u{3C3}"],
  ["\u{1C80}", "\u{432}"],
  ["\u{1C81}", "\u{434}"],
  ["\u{1C82}", "\u{43E}"],
  ["\u{1C83}", "\u{441}"],
  ["\u{1C84}", "\u{442}"],
  ["\u{1C85}", "\u{442}"],
  ["\u{1C86}", "\u{44A}"],
  ["\u{1C87}", "\u{463}"],
  ["\u{1C88}", "\u{A64B}"],
  ["\u{1E96}", "\u{68}\u{331}"],
  ["\u{1E97}", "\u{74}\u{308}"],
  ["\u{1E98}", "\u{77}\u{30A}"],
  ["\u{1E99}", "\u{79}\u{30A}"],
  ["\u{1E9E}", "\u{73}\u{73}"],
  ["\u{1F50}", "\u{3C5}\u{313}"],
  ["\u{1F52}", "\u{3C5}\u{313}\u{300}"],
  ["\u{1F54}", "\u{3C5}\u{313}\u{301}"],
  ["\u{1F56}", "\u{3C5}\u{313}\u{342}"],
  ["\u{1F80}", "\u{1F00}\u{3B9}"],
  ["\u{1F81}", "\u{1F01}\u{3B9}"],
  ["\u{1F82}", "\u{1F02}\u{3B9}"],
  ["\u{1F83}", "\u{1F03}\u{3B9}"],
  ["\u{1F84}", "\u{1F04}\u{3B9}"],
  ["\u{1F85}", "\u{1F05}\u{3B9}"],
  ["\u{1F86}", "\u{1F06}\u{3B9}"],
  ["\u{1F87}", "\u{1F07}\u{3B9}"],
  ["\u{1F88}", "\u{1F00}\u{3B9}"],
  ["\u{1F89}", "\u{1F01}\u{3B9}"],
  ["\u{1F8A}", "\u{1F02}\u{3B9}"],
  ["\u{1F8B}", "\u{1F03}\u{3B9}"],
  ["\u{1F8C}", "\u{1F04}\u{3B9}"],
  ["\u{1F8D}", "\u{1F05}\u{3B9}"],
  ["\u{1F8E}", "\u{1F06}\u{3B9}"],
  ["\u{1F8F}", "\u{1F07}\u{3B9}"],
  ["\u{1F90}", "\u{1F20}\u{3B9}"],
  ["\u{1F91}", "\u{1F21}\u{3B9}"],
  ["\u{1F92}", "\u{1F22}\u{3B9}"],
  ["\u{1F93}", "\u{1F23}\u{3B9}"],
  ["\u{1F94}", "\u{1F24}\u{3B9}"],
  ["\u{1F95}", "\u{1F25}\u{3B9}"],
  ["\u{1F96}", "\u{1F26}\u{3B9}"],
  ["\u{1F97}", "\u{1F27}\u{3B9}"],
  ["\u{1F98}", "\u{1F20}\u{3B9}"],
  ["\u{1F99}", "\u{1F21}\u{3B9}"],
  ["\u{1F9A}", "\u{1F22}\u{3B9}"],
  ["\u{1F9B}", "\u{1F23}\u{3B9}"],
  ["\u{1F9C}", "\u{1F24}\u{3B9}"],
  ["\u{1F9D}", "\u{1F25}\u{3B9}"],
  ["\u{1F9E}", "\u{1F26}\u{3B9}"],
  ["\u{1F9F}", "\u{1F27}\u{3B9}"],
  ["\u{1FA0}", "\u{1F60}\u{3B9}"],
  ["\u{1FA1}", "\u{1F61}\u{3B9}"],
  ["\u{1FA2}", "\u{1F62}\u{3B9}"],
  ["\u{1FA3}", "\u{1F63}\u{3B9}"],
  ["\u{1FA4}", "\u{1F64}\u{3B9}"],
  ["\u{1FA5}", "\u{1F65}\u{3B9}"],
  ["\u{1FA6}", "\u{1F66}\u{3B9}"],
  ["\u{1FA7}", "\u{1F67}\u{3B9}"],
  ["\u{1FA8}", "\u{1F60}\u{3B9}"],
  ["\u{1FA9}", "\u{1F61}\u{3B9}"],
  ["\u{1FAA}", "\u{1F62}\u{3B9}"],
  ["\u{1FAB}", "\u{1F63}\u{3B9}"],
  ["\u{1FAC}", "\u{1F64}\u{3B9}"],
  ["\u{1FAD}", "\u{1F65}\u{3B9}"],
  ["\u{1FAE}", "\u{1F66}\u{3B9}"],
  ["\u{1FAF}", "\u{1F67}\u{3B9}"],
  ["\u{1FB2}", "\u{1F70}\u{3B9}"],
  ["\u{1FB3}", "\u{3B1}\u{3B9}"],
  ["\u{1FB4}", "\u{3AC}\u{3B9}"],
  ["\u{1FB6}", "\u{3B1}\u{342}"],
  ["\u{1FB7}", "\u{3B1}\u{342}\u{3B9}"],
  ["\u{1FBC}", "\u{3B1}\u{3B9}"],
  ["\u{1FC2}", "\u{1F74}\u{3B9}"],
  ["\u{1FC3}", "\u{3B7}\u{3B9}"],
  ["\u{1FC4}", "\u{3AE}\u{3B9}"],
  ["\u{1FC6}", "\u{3B7}\u{342}"],
  ["\u{1FC7}", "\u{3B7}\u{342}\u{3B9}"],
  ["\u{1FCC}", "\u{3B7}\u{3B9}"],
  ["\u{1FD2}", "\u{3B9}\u{308}\u{300}"],
  ["\u{1FD6}", "\u{3B9}\u{342}"],
  ["\u{1FD7}", "\u{3B9}\u{308}\u{342}"],
  ["\u{1FE2}", "\u{3C5}\u{308}\u{300}"],
  ["\u{1FE4}", "\u{3C1}\u{313}"],
  ["\u{1FE6}", "\u{3C5}\u{342}"],
  ["\u{1FE7}", "\u{3C5}\u{308}\u{342}"],
  ["\u{1FF2}", "\u{1F7C}\u{3B9}"],
  ["\u{1FF3}", "\u{3C9}\u{3B9}"],
  ["\u{1FF4}", "\u{3CE}\u{3B9}"],
  ["\u{1FF6}", "\u{3C9}\u{342}"],
  ["\u{1FF7}", "\u{3C9}\u{342}\u{3B9}"],
  ["\u{1FFC}", "\u{3C9}\u{3B9}"],
]);

export function wellFormed(value: string): boolean {
  // With /u a valid surrogate pair is one scalar, not a surrogate match.
  return !/[\uD800-\uDFFF]/u.test(value);
}

function requireText(value: string): void {
  if (typeof value !== "string" || !wellFormed(value) || value.length > MAX_TEXT_LENGTH) throw new RangeError("invalid search text");
}

/** Compatibility and case folding of text within the raw limit. The result can
 * be longer than the input, so every caller has to apply its own bound. */
function fold(value: string): string {
  requireText(value);
  if (/^[\x00-\x7F]*$/.test(value)) return value.toLowerCase();
  let folded = "";
  for (const char of value.normalize("NFKC")) {
    const code = char.codePointAt(0)!;
    if ((code >= 0x13A0 && code <= 0x13F5) ||
        (code >= 0x13F8 && code <= 0x13FD) || (code >= 0xAB70 && code <= 0xABBF)) {
      folded += char.toUpperCase();
    } else {
      folded += FULL_FOLDS.get(char) ?? char.toLowerCase();
    }
  }
  return folded.normalize("NFKC");
}

export function foldText(value: string): string {
  return bounded(fold(value));
}

/** The whole folded form of a title or ticker, to tell displayed titles apart.
 * It accepts a title that `foldText` refuses. Nothing is left out, so a cut
 * cannot make two titles compare as equal. The raw title limit bounds the
 * result: one unit folds to at most 18 (U+FDFA), so 512 units to 9,216.
 */
export function foldTitle(value: string): string {
  if (typeof value !== "string" || value.length > MAX_TITLE_LENGTH) throw new RangeError("invalid search text");
  return fold(value);
}

const WORD = /[\p{L}\p{N}][\p{L}\p{N}\p{M}]*/gu;

function words(value: string): string[] {
  return value.match(WORD) ?? [];
}

/** Unicode words. Preserve combining marks instead of erasing distinctions. */
export function tokenize(value: string): string[] {
  return words(foldText(value));
}

/** Unicode words of text that is not a name: a body, or the title of a post or
 * help article. Folding can lengthen text that passed the raw limit: "\u2026"
 * becomes "...". Such text is not refused. Keep the whole words that end within
 * MAX_TEXT_LENGTH folded units, and never a part of a word. Never use this for a
 * name: leaving words out could make two names compare as equal.
 */
export function tokenizeBody(value: string): string[] {
  const folded = fold(value);
  if (folded.length <= MAX_TEXT_LENGTH) return words(folded);
  const kept: string[] = [];
  for (const match of folded.matchAll(WORD)) {
    if (match.index + match[0].length > MAX_TEXT_LENGTH) break;
    kept.push(match[0]);
  }
  return kept;
}

const GROUPS: Readonly<Record<string, string>> = {
  a: "аα", b: "вβ", c: "сϲ", e: "еε", h: "нη", i: "іι", j: "ј",
  k: "кκ", m: "мμ", n: "п", o: "оο", p: "рρ", s: "ѕ",
  t: "тτ", x: "хχ", y: "уυ", z: "ζ",
};
const SKELETON_FOLDS = new Map<string, string>();
for (const [latin, equivalents] of Object.entries(GROUPS)) {
  for (const char of equivalents) SKELETON_FOLDS.set(char, latin);
}
// Listed letters, in both cases, that foldText would turn into another letter
// before the table is read. Derived from the table, so no entry can be dead.
// Today only the Greek lunate sigma: drawn as a C, normalized to a sigma.
const LOST_BY_FOLDING = new RegExp("[" + [...SKELETON_FOLDS].flatMap(([char, latin]) =>
  [char, char.toUpperCase()].filter(form => SKELETON_FOLDS.get(foldText(form)) !== latin)).join("") + "]", "gu");

/** Bounded, conservative visual-equivalence subset for names/tickers only.
 * Map common Greek/Cyrillic letters after compatibility/case folding, except
 * those whose shape that folding would lose, which are mapped before it;
 * normalize marks canonically and discard default-ignorable code points.
 * Not an exhaustive UTS #39 table, identity proof or an abuse classifier.
 * TODO(frontier: F14): Q04/Q05 approval of real identity/presentation policy.
 */
export function confusableSkeleton(value: string): string {
  requireText(value);
  const folded = foldText(value.replace(LOST_BY_FOLDING, char => SKELETON_FOLDS.get(char.toLowerCase())!));
  if (/^[\x00-\x7F]*$/.test(folded)) return words(folded).join(" ");
  let mapped = "";
  for (const char of folded.normalize("NFD")) {
    if (/\p{Default_Ignorable_Code_Point}/u.test(char)) continue;
    mapped += SKELETON_FOLDS.get(char) ?? char;
  }
  return bounded(words(mapped.normalize("NFC")).join(" "));
}

/** The input bound alone does not bound the output: NFKC can turn one code unit
 * into 18 (U+FDFA). A skeleton can also turn one unit into two (U+1F50). Refuse the
 * text rather than truncate it, since truncation could make two distinct names
 * compare as equal. Only tokenizeBody may leave words out.
 */
function bounded(result: string): string {
  if (result.length > MAX_TEXT_LENGTH) throw new RangeError("invalid search text");
  return result;
}
