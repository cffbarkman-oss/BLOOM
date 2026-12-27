import { readFileSync } from "node:fs";
import { validateAllowedHosts } from "./sanitize.js";
import type { CommunityPost, MarkupNode } from "./types.js";

/** Local pilot limits, not final product policy. Length is UTF-16 code units. */
export interface ChatPolicy {
  readonly status: "PREFERRED planning values, not final";
  readonly maxChatLength: number;
  readonly maxAnnouncementLength: number;
  readonly maxLinks: number;
  readonly maxPostsPerWindow: number;
  readonly rateWindowSeconds: number;
  readonly duplicateWindowSeconds: number;
  readonly allowedHosts: readonly string[];
}

const fields = [
  "status", "maxChatLength", "maxAnnouncementLength", "maxLinks",
  "maxPostsPerWindow", "rateWindowSeconds", "duplicateWindowSeconds", "allowedHosts",
] as const satisfies readonly (keyof ChatPolicy)[];

function integer(value: unknown, name: string, min: number, max: number): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < min || value > max) {
    throw new Error("Invalid policy field: " + name);
  }
  return value;
}

export function parseChatPolicy(value: unknown): ChatPolicy {
  if (!value || typeof value !== "object" ||
      (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null)) {
    throw new Error("Expected plain chat policy");
  }
  const raw = value as Record<string, unknown>;
  if (Reflect.ownKeys(raw).length !== fields.length || !fields.every(field => Object.hasOwn(raw, field)) ||
      raw.status !== "PREFERRED planning values, not final" || !Array.isArray(raw.allowedHosts)) {
    throw new Error("Invalid chat policy fields or planning status");
  }
  validateAllowedHosts(raw.allowedHosts);
  return Object.freeze({
    status: raw.status,
    maxChatLength: integer(raw.maxChatLength, "maxChatLength", 1, 16_000),
    maxAnnouncementLength: integer(raw.maxAnnouncementLength, "maxAnnouncementLength", 1, 16_000),
    maxLinks: integer(raw.maxLinks, "maxLinks", 0, 20),
    maxPostsPerWindow: integer(raw.maxPostsPerWindow, "maxPostsPerWindow", 1, 1000),
    rateWindowSeconds: integer(raw.rateWindowSeconds, "rateWindowSeconds", 1, 86_400),
    duplicateWindowSeconds: integer(raw.duplicateWindowSeconds, "duplicateWindowSeconds", 1, 86_400),
    allowedHosts: Object.freeze([...raw.allowedHosts] as string[]),
  });
}

export function loadChatPolicy(path: string | URL = new URL("../../../../config/community.json", import.meta.url)): ChatPolicy {
  const text = readFileSync(path, "utf8");
  const value: unknown = JSON.parse(text);
  // Syntax validation precedes this scan. All valid policy number fields
  // are integers; JSON.parse alone can round a fractional literal to one.
  // Skip complete strings and refuse ambiguous duplicate fields, using the
  // same exact-token approach as the workspace's curve/config loader.
  const keys = new Set<string>();
  const tokens = /"(?:[^"\\]|\\.)*"|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/g;
  for (const match of text.matchAll(tokens)) {
    const token = match[0];
    if (token.startsWith('"')) {
      let next = match.index! + token.length;
      while (next < text.length && /\s/.test(text[next])) next++;
      if (text[next] !== ":") continue;
      const field = JSON.parse(token) as string;
      if (keys.has(field)) throw new Error("Duplicate policy field");
      keys.add(field);
    } else {
      const [mantissa, exponent = "0"] = token.split(/[eE]/);
      const places = (mantissa.split(".")[1]?.length ?? 0) - Number(exponent);
      const digits = mantissa.replace(/[-.]/g, "");
      if (places > 0 && /[1-9]/.test(digits.slice(-places))) {
        throw new Error("Expected exact policy integer literal");
      }
    }
  }
  return parseChatPolicy(value);
}

export interface ContentDecision {
  readonly decision: "allow" | "hold" | "deny";
  readonly reasons: readonly string[];
}

/** TODO(Q04): impersonation, link-safety and anti-scam rules and review flow.
 * Allow means structurally admissible, never verified or safe. Holds do not post. */
export interface ContentPolicy {
  decide(post: CommunityPost): ContentDecision;
}

// A combining mark (an accent), or a half-width kana mark that unfolds to one. Marks that
// visibleText removes do not count: the text around them joins up again.
const MARK = /(?:(?!\p{Default_Ignorable_Code_Point})[\p{M}\uff9e\uff9f])/u.source;
const MARKS_ONLY = new RegExp(`^.?${MARK}{31,}.?$`, "su");
const LONG_MARKS = new RegExp(`(?<!${MARK})(${MARK}{32})${MARK}+`, "gu");
/** Keeps the first 32 marks of a long run, for the link check only: normalize() sorts a run in
 * quadratic time. The decision stays the same, whichever runs are cut: a letter takes in at most
 * three marks and stays a letter, and any mark left over only ends a word for the expressions
 * below, or is removed before DOMAIN looks again. Looking at half of the text finds each run of
 * 191 or more; shorter runs are cheap to sort. */
function cutLongMarks(text: string): string {
  for (let end = 64; end <= text.length; end += 128) {
    if (MARKS_ONLY.test(text.slice(end - 64, end))) return text.replace(LONG_MARKS, "$1");
  }
  return text;
}
/** What a reader sees: every node's text joined in order, as a renderer shows it,
 * with characters that draw nothing removed and compatibility forms folded. A
 * link split across emphasis markers, or broken by a zero-width character or a
 * soft hyphen, is whole again here. */
function visibleText(content: readonly MarkupNode[]): string {
  return cutLongMarks(content.map(node => node.text).join("")).normalize("NFKC")
    .replace(/[\p{Default_Ignorable_Code_Point}\p{Cf}]/gu, "")
    // Browsers accept these as the dot in a host name.
    .replace(/[\u3002\uff0e\uff61]/g, ".");
}
// Any scheme or a www. prefix. A scheme holds a letter, so it is enough to look from its
// last letter to "://". Looking from every letter costs quadratic time on a long word.
const SCHEME = /[a-z][0-9+.-]*:\/\/|www\./i;
// A bare domain, with or without a path: dot-joined labels ending in a label of two
// or more letters. This is a lexical hold, so ordinary text such as "end.Start" is
// held too; "e.g.", "3.5" and "wait...what" are not. Only the last two labels are read:
// they are a bare domain themselves, and repeating the first is quadratic on "a.a.a.".
// The last label may also be the ASCII form of an internationalized one. That is "xn--" and up
// to 59 more characters, the last of them no hyphen. So "evil.xn--p1ai" is held like its
// Cyrillic form.
const DOMAIN = /(?<![\p{L}\p{N}-])[\p{L}\p{N}](?:[\p{L}\p{N}-]{0,61}[\p{L}\p{N}])?\.(?:\p{L}{2,63}|[xX][nN][-]{2}[A-Za-z0-9-]{0,58}[A-Za-z0-9])(?![\p{L}\p{N}-])/u;
// Vowel signs, tone signs and enclosing marks that normalize() left outside a letter. Host names
// in many scripts need them, yet DOMAIN counts them as neither letter nor number.
const LOOSE_MARKS = /\p{M}+/gu;
// An IPv4 host followed by a port or a path.
const IPV4_HOST = /(?<![\d.])(?:\d{1,3}\.){3}\d{1,3}(?=[:/])/;

/** No claims of safety; URL-like text and clickable links need an explicit
 * future policy. The local structured-link exception requires prior exact
 * host sanitization and is not an exception for URL-like text. */
export function conservativeContentDecision(content: readonly MarkupNode[], allowStructuredLinks = false): ContentDecision {
  const visible = visibleText(content);
  // Both views count: a name may be whole only without its marks, and a mark may be what ends it.
  const bare = visible.replace(LOOSE_MARKS, "");
  if (content.some(node => node.kind === "link" && !allowStructuredLinks) ||
      SCHEME.test(visible) || DOMAIN.test(visible) || IPV4_HOST.test(visible) ||
      (bare !== visible && DOMAIN.test(bare))) {
    return { decision: "hold", reasons: ["Q04 link safety unavailable"] };
  }
  return { decision: "allow", reasons: ["structural admission only; Q04 content safety and identity not evaluated"] };
}

export const conservativeContentPolicy: ContentPolicy = Object.freeze({
  decide(post: CommunityPost): ContentDecision {
    return conservativeContentDecision(post.content);
  },
});
