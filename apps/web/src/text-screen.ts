// The one screen for supplied text and observation times, shared by risk-panel.tsx and watchlist.tsx.
// Keep it free of run-time imports. The wording rule is neutralText in @bark/evidence. That package
// loads node:fs, and a browser bundle cannot.

const UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?Z$/;
// Controls (C0 and C1), format characters (bidirectional, zero-width) and line or paragraph separators. They
// reorder, split or break the text around them, so text that holds one is withheld whole.
const HIDDEN = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u;
// Every other character that draws nothing: variation selectors, blank fillers, reserved ignorable code points
// and the blank braille pattern. An emoji may carry one, but none may split a listed word or pass as wording.
const BLANK = /[\p{Default_Ignorable_Code_Point}\u2800]/gu;

// The wording screen of neutralText, made stricter on hidden characters. Anything that is not text is refused.
export function neutral(text: unknown): text is string {
  if (typeof text !== "string") return false;
  const seen = text.normalize("NFKC").replace(BLANK, "");
  return seen.trim().length > 0 && !/safe|clean|trusted|scam/i.test(seen) && !HIDDEN.test(text);
}

// A real calendar time. Date.parse moves 30 February and hour 24 to a later day. So the result must read back
// unchanged.
export function isUtcTime(text: unknown): text is string {
  if (typeof text !== "string" || !UTC.test(text)) return false;
  const ms = Date.parse(text);
  return Number.isFinite(ms) && new Date(ms).toISOString().startsWith(text.slice(0, -1));
}
