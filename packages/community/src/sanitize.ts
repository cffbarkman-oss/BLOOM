import type { MarkupNode } from "./types.js";

/** Only data, never HTML, CSS, executable embeds or autolinks. */
export class InvalidContent extends Error {
  override readonly name = "InvalidContent";
}

// Controls, bidirectional overrides, and characters that draw nothing and have no
// use in chat text: soft hyphen, zero-width space, word joiner, invisible operators
// and the byte-order mark. Zero-width joiner and non-joiner stay (emoji, scripts).
const unsafeText = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u00ad\u061c\u180e\u200b\u200e\u200f\u202a-\u202e\u2060-\u2069\ufeff]/u;
const hostname = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

function validHost(host: string): boolean {
  return host.length <= 253 && hostname.test(host) && !host.split(".").some(label => label.startsWith("xn--"));
}

export function validateAllowedHosts(hosts: readonly string[]): void {
  if (!Array.isArray(hosts) || Array.from(hosts).some(host => typeof host !== "string" || !validHost(host))) {
    throw new InvalidContent("Allowlist must contain exact canonical ASCII DNS hostnames");
  }
}

/** Exact HTTPS allowlist, not a reputation or link-safety assessment. No redirects fetched. */
export function allowedHttpsUrl(input: string, allowedHosts: readonly string[]): string {
  validateAllowedHosts(allowedHosts);
  if (typeof input !== "string" || !/^https:\/\//.test(input) || /[^\x21-\x7e]|[\\<>"`]/u.test(input)) {
    throw new InvalidContent("Link must be a literal ASCII HTTPS URL");
  }
  const authority = /^https:\/\/([^/?#]+)/.exec(input)?.[1];
  if (!authority || !validHost(authority.toLowerCase()) || !allowedHosts.includes(authority.toLowerCase())) {
    throw new InvalidContent("Link authority is not allowlisted");
  }
  let url: URL;
  try { url = new URL(input); } catch { throw new InvalidContent("Invalid URL"); }
  if (url.protocol !== "https:" || url.username || url.password || url.port ||
      url.hostname !== authority.toLowerCase() || !allowedHosts.includes(url.hostname)) {
    throw new InvalidContent("Link authority is not allowlisted");
  }
  return url.href;
}

/**
 * Flat, bounded-markup grammar: **strong**, *emphasis*, backtick code, and
 * [label](https://exact-host/path). Unknown syntax stays text, not markup.
 * Raw angle brackets are rejected rather than parsed as HTML. No entity
 * decoding, nested nodes, automatic URL detection, or HTML serialisation.
 */
export function sanitize(input: string, allowedHosts: readonly string[] = []): readonly MarkupNode[] {
  validateAllowedHosts(allowedHosts);
  if (typeof input !== "string" || unsafeText.test(input) || /[<>]/u.test(input)) {
    throw new InvalidContent("HTML delimiters and unsafe control characters are forbidden");
  }
  const text = input.replace(/\r\n?/g, "\n");
  const nodes: MarkupNode[] = [];
  const pattern = /\[([^\[\]\n]+)\]\(([^()\n]*)\)|\*\*([^*\n]+)\*\*|\*([^*\n]+)\*|`([^`\n]+)`/gu;
  let start = 0;
  for (const match of text.matchAll(pattern)) {
    const index = match.index!;
    if (index > start) nodes.push({ kind: "text", text: text.slice(start, index) });
    if (match[1] !== undefined) {
      nodes.push({ kind: "link", text: match[1], href: allowedHttpsUrl(match[2]!, allowedHosts) });
    } else if (match[3] !== undefined) {
      nodes.push({ kind: "strong", text: match[3] });
    } else if (match[4] !== undefined) {
      nodes.push({ kind: "emphasis", text: match[4] });
    } else {
      nodes.push({ kind: "code", text: match[5]! });
    }
    start = index + match[0].length;
  }
  if (start < text.length) nodes.push({ kind: "text", text: text.slice(start) });
  return nodes;
}
