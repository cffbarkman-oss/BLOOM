// Hostile URL matrix for the community link allowlist (src/sanitize.ts).
//
// Each row yields the exact canonical href or throws InvalidContent at a
// named layer. The layers, in the order allowedHttpsUrl applies them:
//   allowlist: validateAllowedHosts refuses the allowlist itself.
//   ascii:     the literal pre-check (lower-case "https://", printable ASCII only,
//              and no backslash, quote, backtick or angle bracket).
//   authority: the exact authority check, before and after the WHATWG parse.
//   markup:    sanitize only, before any link (HTML delimiters, unsafe controls).
//
// Rows with `parsesAs` are parser differentials: a bare WHATWG parse of the
// input yields an https URL on that host with no credentials and no port, so
// a checker built only on `new URL(...)` would admit them. The refusal of such
// a row rests on the literal checks in sanitize.ts, which this file pins.
//
// Rows or tests marked FILED pass today but arguably should not. They are
// reported in the pull request text and left unfixed.

import assert from "node:assert/strict";
import test from "node:test";
import { allowedHttpsUrl, InvalidContent, sanitize, validateAllowedHosts } from "../src/index.js";

const HOST = "example.org";
const HOSTS: readonly string[] = [HOST];

const LAYER = {
  allowlist: /^Allowlist must contain exact canonical ASCII DNS hostnames$/,
  ascii: /^Link must be a literal ASCII HTTPS URL$/,
  authority: /^Link authority is not allowlisted$/,
  markup: /^HTML delimiters and unsafe control characters are forbidden$/,
} as const;
type Layer = keyof typeof LAYER;

// DNS limits a label to 63 octets and a whole name to 253.
const LABEL_63 = "a".repeat(63);
const MAX_HOST = [LABEL_63, "b".repeat(63), "c".repeat(63), "d".repeat(61)].join(".");
const HOST_254 = MAX_HOST + "d";
const LONG_PATH = "a".repeat(1 << 20);

interface Accepted {
  readonly why: string;
  readonly input: string;
  readonly href: string;
  readonly hosts?: readonly string[];
}

interface Refused {
  readonly why: string;
  readonly input: string;
  readonly layer: Exclude<Layer, "allowlist" | "markup">;
  readonly parsesAs?: string;
  readonly hosts?: readonly string[];
}

const accepted: readonly Accepted[] = [
  { why: "bare authority gains the root path", input: "https://example.org", href: "https://example.org/" },
  { why: "upper-case host folds to the allowlisted spelling", input: "https://EXAMPLE.ORG/", href: "https://example.org/" },
  { why: "host case folds; path, query and fragment keep case",
    input: "https://ExAmPlE.oRg/Path?Q=1#F", href: "https://example.org/Path?Q=1#F" },
  { why: "dot segments collapse on the allowed host", input: "https://example.org/a/%2e%2e/./b", href: "https://example.org/b" },
  // No caret here: Node 24 (ada 4) percent-encodes "^" in a path, Node 22 keeps it.
  { why: "unsafe path characters are percent-encoded", input: "https://example.org/{}|", href: "https://example.org/%7B%7D|" },
  { why: "a single quote in the query is percent-encoded", input: "https://example.org/?a'b", href: "https://example.org/?a%27b" },
  { why: "a host-only allowlist admits any path on that host",
    input: "https://example.org//evil.test/", href: "https://example.org//evil.test/" },
  { why: "a redirect parameter stays the allowed host's concern",
    input: "https://example.org/?next=https://evil.test/", href: "https://example.org/?next=https://evil.test/" },
  { why: "an exact subdomain entry admits that subdomain",
    input: "https://sub.example.org/", href: "https://sub.example.org/", hosts: [HOST, "sub.example.org"] },
  { why: "a 253-octet host is the longest admitted", input: `https://${MAX_HOST}/`, href: `https://${MAX_HOST}/`, hosts: [MAX_HOST] },
  // FILED: allowedHttpsUrl has no length cap of its own. Current callers bound
  // the text first (posting maxChatLength, social profile links at 2048).
  { why: "FILED: a 1 MiB path is admitted", input: `https://example.org/${LONG_PATH}`, href: `https://example.org/${LONG_PATH}` },
];

const refused: readonly Refused[] = [
  // Userinfo, including shapes that put the allowlisted name outside the host.
  { why: "userinfo name", input: "https://user@example.org/", layer: "authority" },
  { why: "userinfo name and password", input: "https://user:password@example.org/", layer: "authority" },
  { why: "empty userinfo vanishes in WHATWG", input: "https://@example.org/", layer: "authority", parsesAs: HOST },
  { why: "allowlisted name as userinfo", input: "https://example.org@evil.test/", layer: "authority" },
  { why: "encoded at-sign inside userinfo", input: "https://user%40example.org@evil.test/", layer: "authority" },
  { why: "fragment hides the allowlisted name", input: "https://evil.test#@example.org/", layer: "authority" },
  { why: "query hides the allowlisted name", input: "https://evil.test?@example.org/", layer: "authority" },

  // Ports: WHATWG drops the default port, so url.port alone never shows any of these.
  { why: "explicit default port", input: "https://example.org:443/", layer: "authority", parsesAs: HOST },
  { why: "explicit default port, upper-case host", input: "https://EXAMPLE.org:443/", layer: "authority", parsesAs: HOST },
  { why: "explicit default port, no path", input: "https://example.org:443", layer: "authority", parsesAs: HOST },
  { why: "zero-padded default port", input: "https://example.org:0443/", layer: "authority", parsesAs: HOST },
  { why: "empty port", input: "https://example.org:/", layer: "authority", parsesAs: HOST },
  { why: "non-default port", input: "https://example.org:8443/", layer: "authority" },

  // Trailing dot and near-miss hosts.
  { why: "trailing-dot host", input: "https://example.org./", layer: "authority" },
  { why: "trailing-dot upper-case host", input: "https://EXAMPLE.ORG./", layer: "authority" },
  { why: "unlisted subdomain, no wildcard", input: "https://www.example.org/", layer: "authority" },
  { why: "allowlisted name as a prefix label", input: "https://example.org.evil.test/", layer: "authority" },
  { why: "allowlisted name as a suffix", input: "https://evilexample.org/", layer: "authority" },
  { why: "semicolon inside the authority", input: "https://example.org;evil.test/", layer: "authority" },
  { why: "encoded slash inside the authority", input: "https://example.org%2fevil.test/", layer: "authority" },
  { why: "percent-encoded host letter", input: "https://%65xample.org/", layer: "authority", parsesAs: HOST },
  { why: "64-octet label", input: `https://${"a".repeat(64)}.org/`, layer: "authority" },
  { why: "254-octet host", input: `https://${HOST_254}/`, layer: "authority" },

  // IDN, punycode and homographs.
  { why: "punycode host", input: "https://xn--e1afmkfd.org/", layer: "authority" },
  { why: "upper-case punycode host", input: "https://XN--E1AFMKFD.org/", layer: "authority" },
  { why: "punycode label under an allowed name", input: "https://xn--e1afmkfd.example.org/", layer: "authority" },
  { why: "Unicode IDN host", input: "https://\u043f\u0440\u0438\u043c\u0435\u0440.org/", layer: "ascii" },
  { why: "Cyrillic homograph of the allowed host", input: "https://\u0435xample.org/", layer: "ascii" },
  { why: "fullwidth letter folds to ASCII", input: "https://\uff45xample.org/", layer: "ascii", parsesAs: HOST },
  { why: "ideographic full stop folds to a dot", input: "https://example\u3002org/", layer: "ascii", parsesAs: HOST },

  // IP literals: WHATWG canonicalises every IPv4 spelling to dotted decimal.
  { why: "IPv4 dotted decimal", input: "https://127.0.0.1/", layer: "authority", parsesAs: "127.0.0.1" },
  { why: "IPv4 as one decimal number", input: "https://2130706433/", layer: "authority", parsesAs: "127.0.0.1" },
  { why: "IPv4 hex octet", input: "https://0x7f.0.0.1/", layer: "authority", parsesAs: "127.0.0.1" },
  { why: "IPv4 octal octet", input: "https://0177.0.0.1/", layer: "authority", parsesAs: "127.0.0.1" },
  { why: "IPv4 short form", input: "https://127.1/", layer: "authority", parsesAs: "127.0.0.1" },
  { why: "IPv6 loopback", input: "https://[::1]/", layer: "authority", parsesAs: "[::1]" },
  { why: "IPv4-mapped IPv6", input: "https://[0:0:0:0:0:ffff:7f00:1]/", layer: "authority", parsesAs: "[::ffff:7f00:1]" },

  // Backslash and slash authority tricks. WHATWG reads each backslash as a forward slash.
  { why: "backslashes in place of slashes", input: "https:\\\\example.org/", layer: "ascii", parsesAs: HOST },
  { why: "mixed slash and backslash", input: "https:/\\example.org/", layer: "ascii", parsesAs: HOST },
  { why: "backslash before a fake userinfo", input: "https://example.org\\@evil.test/", layer: "ascii", parsesAs: HOST },
  { why: "backslash read as userinfo by RFC parsers", input: "https://evil.test\\@example.org/", layer: "ascii" },
  { why: "three slashes", input: "https:///example.org/", layer: "authority", parsesAs: HOST },
  { why: "four slashes", input: "https:////example.org/", layer: "authority", parsesAs: HOST },
  { why: "one slash", input: "https:/example.org/", layer: "ascii", parsesAs: HOST },
  { why: "no slash", input: "https:example.org/", layer: "ascii", parsesAs: HOST },
  { why: "upper-case scheme", input: "HTTPS://example.org/", layer: "ascii", parsesAs: HOST },

  // Whitespace and controls. WHATWG strips tab, newline and any outer C0 control or space.
  { why: "tab inside the host", input: "https://exa\tmple.org/", layer: "ascii", parsesAs: HOST },
  { why: "line feed inside the host", input: "https://exa\nmple.org/", layer: "ascii", parsesAs: HOST },
  { why: "carriage return inside the host", input: "https://exa\rmple.org/", layer: "ascii", parsesAs: HOST },
  { why: "leading space", input: " https://example.org/", layer: "ascii", parsesAs: HOST },
  { why: "trailing NUL", input: "https://example.org/\u0000", layer: "ascii", parsesAs: HOST },
  { why: "tab inside the path", input: "https://example.org/a\tb", layer: "ascii" },
  { why: "space inside the path", input: "https://example.org/a b", layer: "ascii" },
  { why: "no-break space", input: "https://example.org/\u00a0", layer: "ascii" },
  { why: "bidi override", input: "https://example.org/\u202e", layer: "ascii" },

  // Other schemes, including tab-split and host-shaped script URLs.
  { why: "javascript scheme", input: "javascript:alert(1)", layer: "ascii" },
  { why: "mixed-case javascript scheme", input: "JavaScript:alert%281%29", layer: "ascii" },
  { why: "tab-split javascript scheme", input: "java\tscript:alert(1)", layer: "ascii" },
  { why: "javascript URL with an allowed-looking host", input: "javascript://example.org/%0aalert(1)", layer: "ascii" },
  { why: "data URL", input: "data:text/html,%3Cscript%3Ealert(1)%3C/script%3E", layer: "ascii" },
  { why: "plain http", input: "http://example.org/", layer: "ascii" },
  { why: "scheme-relative", input: "//example.org/", layer: "ascii" },

  // Attribute and markup delimiters are refused rather than encoded.
  { why: "double quote", input: "https://example.org/\"onmouseover=x", layer: "ascii" },
  { why: "backtick", input: "https://example.org/`x`", layer: "ascii" },
  { why: "angle brackets", input: "https://example.org/<x>", layer: "ascii" },
];

function hostsOf(row: { readonly hosts?: readonly string[] }): readonly string[] {
  return row.hosts ?? HOSTS;
}

function refusal(run: () => unknown, why: string): InvalidContent {
  try {
    run();
  } catch (error) {
    assert.ok(error instanceof InvalidContent, `${why}: expected InvalidContent, got ${String(error)}`);
    assert.equal(error.name, "InvalidContent", why);
    return error;
  }
  assert.fail(`${why}: admitted, expected InvalidContent`);
}

function refusedAt(run: () => unknown, layer: Layer, why: string): void {
  assert.match(refusal(run, why).message, LAYER[layer], why);
}

test("allowedHttpsUrl returns the exact canonical href for every accepted row", () => {
  assert.ok(accepted.length >= 10);
  for (const row of accepted) assert.equal(allowedHttpsUrl(row.input, hostsOf(row)), row.href, row.why);
});

test("allowedHttpsUrl refuses every hostile row with InvalidContent at its named layer", () => {
  assert.ok(refused.length >= 60);
  for (const row of refused) refusedAt(() => allowedHttpsUrl(row.input, hostsOf(row)), row.layer, row.why);
});

test("rows that a bare WHATWG parse admits are refused by the literal checks", () => {
  const differentials = refused.filter(row => row.parsesAs !== undefined);
  assert.ok(differentials.length >= 25);
  for (const row of differentials) {
    const url = new URL(row.input);
    assert.equal(url.protocol, "https:", row.why);
    assert.equal(url.hostname, row.parsesAs, row.why);
    assert.equal(url.username + url.password + url.port, "", row.why);
    // An allowlist naming the parsed host must not admit the input.
    if (row.parsesAs === HOST) assert.ok(hostsOf(row).includes(HOST), row.why);
    else refusedAt(() => validateAllowedHosts([row.parsesAs!]), "allowlist", row.why);
  }
});

test("every accepted href is a fixed point, as stored-content replay requires", () => {
  // social.ts linksAllowed re-checks stored hrefs with `allowedHttpsUrl(href) === href`.
  for (const row of accepted) {
    assert.equal(allowedHttpsUrl(row.href, hostsOf(row)), row.href, row.why);
    assert.ok(hostsOf(row).includes(new URL(row.href).hostname), row.why);
  }
});

test("a markdown link never carries an href the direct call refused", () => {
  for (const row of accepted) {
    assert.deepEqual(sanitize(`[x](${row.input})`, hostsOf(row)), [{ kind: "link", text: "x", href: row.href }], row.why);
  }
  for (const row of refused) {
    let nodes: ReturnType<typeof sanitize>;
    try {
      nodes = sanitize(`[x](${row.input})`, hostsOf(row));
    } catch (error) {
      assert.ok(error instanceof InvalidContent, `${row.why}: ${String(error)}`);
      continue;
    }
    // Parentheses or a line break end the link grammar, so the row stays text.
    assert.match(row.input, /[()\n\r]/, row.why);
    assert.deepEqual(nodes.filter(node => node.kind === "link"), [], row.why);
  }
});

test("nested and stacked markdown brackets cannot smuggle a second destination", () => {
  for (const text of [
    "[a](https://example.org/x](https://evil.test/)",
    "[a](https://evil.test/](https://example.org/)",
    "[a](https://example.org/a](https://evil.test/b)",
    "[a](b](https://example.org/)",
    "[a](javascript:alert(1))",
  ]) assert.deepEqual(sanitize(text, HOSTS), [{ kind: "text", text }], text);

  assert.deepEqual(sanitize("[a](https://example.org/)](https://evil.test/)", HOSTS), [
    { kind: "link", text: "a", href: "https://example.org/" },
    { kind: "text", text: "](https://evil.test/)" },
  ]);
  assert.deepEqual(sanitize("**[a](https://evil.test/)**", HOSTS), [{ kind: "strong", text: "[a](https://evil.test/)" }]);
  assert.deepEqual(sanitize("`[a](https://evil.test/)`", HOSTS), [{ kind: "code", text: "[a](https://evil.test/)" }]);
  assert.deepEqual(sanitize("[a](https://example.org/\r\n)", HOSTS), [{ kind: "text", text: "[a](https://example.org/\n)" }]);

  // The allowlisted outer wrapper cannot launder an inner link. One bad link
  // refuses the whole text instead of being dropped.
  refusedAt(() => sanitize("[[a](https://evil.test/)](https://example.org/)", HOSTS), "authority", "inner link");
  refusedAt(() => sanitize("[a](https://example.org/)[b](https://evil.test/)", HOSTS), "authority", "second link");
  refusedAt(() => sanitize("[a](https://example.org/x\\)", HOSTS), "ascii", "escaped closing parenthesis");
  refusedAt(() => sanitize("[a]( https://example.org/)", HOSTS), "ascii", "space before the URL");
  refusedAt(() => sanitize("[a](<https://example.org/>)", HOSTS), "markup", "angle-bracket autolink");
});

test("validateAllowedHosts admits only exact canonical ASCII DNS names within length bounds", () => {
  for (const hosts of [[], [HOST], [HOST, "sub.example.org"], [MAX_HOST], [`${LABEL_63}.org`]]) {
    assert.equal(validateAllowedHosts(hosts), undefined, hosts.join(","));
  }
  for (const host of [
    "EXAMPLE.org", "example.org.", "127.0.0.1", "[::1]", "xn--e1afmkfd.org", "sub.xn--e1afmkfd.org",
    "\u043f\u0440\u0438\u043c\u0435\u0440.org", "localhost", "example.org:443", "*.example.org", "exa_mple.org",
    "-x.org", "x-.org", "example.org/", "https://example.org", " example.org", "", `${"a".repeat(64)}.org`, HOST_254,
  ]) refusedAt(() => validateAllowedHosts([host]), "allowlist", JSON.stringify(host));

  const sparse: string[] = new Array<string>(2);
  sparse[0] = HOST;
  for (const [why, hosts] of [
    ["bare string", HOST], ["undefined", undefined], ["array-like object", { length: 1, 0: HOST }],
    ["number element", [1]], ["boxed string element", [Object(HOST)]], ["sparse hole", sparse],
  ] as const) refusedAt(() => validateAllowedHosts(hosts as unknown as readonly string[]), "allowlist", why);
});

test("an invalid allowlist refuses before any URL or text is read", () => {
  refusedAt(() => allowedHttpsUrl("https://EXAMPLE.org/", ["EXAMPLE.org"]), "allowlist", "same spelling in both");
  refusedAt(() => allowedHttpsUrl("javascript:alert(1)", ["localhost"]), "allowlist", "scheme never reached");
  refusedAt(() => sanitize("plain text, no link", ["127.0.0.1"]), "allowlist", "no link in the text");
  refusedAt(() => allowedHttpsUrl("https://example.org/", []), "authority", "empty allowlist admits nothing");
  refusedAt(() => sanitize("[a](https://example.org/)"), "authority", "default allowlist is empty");
});

test("FILED: an allowlist object that answers differently on a later read is not snapshotted", () => {
  // validateAllowedHosts walks the iterator; the membership test then calls
  // the object's own `includes` and re-reads its elements. Each object below
  // validates, then admits a host it never listed. Callers today pass plain
  // arrays from policy objects, so the PR files this instead of fixing it.
  class AlwaysIncludes extends Array<string> {
    override includes(): boolean { return true; }
  }
  const subclass = AlwaysIncludes.from([HOST]);
  assert.equal(validateAllowedHosts(subclass), undefined);
  assert.equal(allowedHttpsUrl("https://evil.test/", subclass), "https://evil.test/");

  let reads = 0;
  const swapping: string[] = [];
  Object.defineProperty(swapping, 0, { enumerable: true, get: () => (reads++ === 0 ? HOST : "evil.test") });
  assert.equal(swapping.length, 1);
  assert.equal(allowedHttpsUrl("https://evil.test/", swapping), "https://evil.test/");
});
