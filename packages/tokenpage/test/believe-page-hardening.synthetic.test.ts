import assert from "node:assert/strict";
import { test } from "node:test";
import { renderBelievePage } from "../src/believe-page.js";
import type { BelieveCoinRecord } from "../src/believe-record.js";

// Synthetic record: every value is invented and names no real coin.
const record: BelieveCoinRecord = {
  synthetic: true,
  mint: "SynthMintAbcdefgh",
  ticker: "SYN",
  name: "Synthetic coin",
  status: "IN_PRESALE",
  verificationStatus: "UNVERIFIED",
  tokenCategory: "BELIEF",
  vanityId: "VanityX1",
  blockCreatorFees: true,
  coinHealth: "GOOD",
  source: "IOS",
  totalSupply: 1_000_000_000,
  marketSummary: null,
  mintedAt: "2026-12-01T00:00:00.000Z",
  version: 2,
} as BelieveCoinRecord;

/** The markup after the inline style block, so CSS attribute selectors are not mistaken for elements. */
function body(html: string): string {
  const end = html.indexOf("</style>");
  assert.notEqual(end, -1, "the page keeps its inline style block");
  return html.slice(end);
}

test("a null or non-object record throws a TypeError before any rendering", () => {
  for (const bad of [null, undefined, 0, "record", true]) {
    assert.throws(
      () => renderBelievePage(bad as unknown as BelieveCoinRecord),
      (error: unknown) => error instanceof TypeError && /renderBelievePage expects a record object/.test(error.message),
      String(bad),
    );
  }
  assert.throws(() => renderBelievePage(null as unknown as BelieveCoinRecord), /got null/);
  assert.throws(() => renderBelievePage(7 as unknown as BelieveCoinRecord), /got number/);
});

test("a runtime name that is not a string fails closed with a TypeError", () => {
  const broken = { ...record, name: undefined } as unknown as BelieveCoinRecord;
  assert.throws(() => renderBelievePage(broken), TypeError);
});

test("single quotes in record text are escaped as numeric references", () => {
  const html = renderBelievePage({
    ...record,
    name: "O'Reilly coin",
    ticker: "IT'S",
    mint: "Mint'Quote",
    status: "it's live",
    verificationStatus: "'pending'",
    mintedAt: "2026'12",
  });
  assert.match(html, /<title>O&#39;Reilly coin<\/title>/);
  assert.match(html, /<h1>O&#39;Reilly coin<\/h1>/);
  assert.match(html, /<div class=ticker>IT&#39;S &middot; <code>Mint&#39;Quote<\/code><\/div>/);
  assert.match(html, /<dt>Status<\/dt><dd>it&#39;s live<\/dd>/);
  assert.match(html, /<dt>Verification<\/dt><dd>&#39;pending&#39;<\/dd>/);
  assert.match(html, /<dt>Minted<\/dt><dd>2026&#39;12<\/dd>/);
  // The static template has no apostrophe, so a raw one could only be unescaped record text.
  assert.equal(html.includes("'"), false);
});

test("all five HTML metacharacters are escaped together in one value", () => {
  const html = renderBelievePage({ ...record, name: `a&b<c>"d"'e'` });
  assert.match(html, /<h1>a&amp;b&lt;c&gt;&quot;d&quot;&#39;e&#39;<\/h1>/);
  assert.equal(html.includes("<c>"), false);
});

test("every badge carries a double-quoted data-tone attribute", () => {
  const markup = body(renderBelievePage(record));
  assert.match(markup, /<li class=badge data-tone="info">Pre-sale<\/li>/);
  assert.match(markup, /<li class=badge data-tone="warn">Unverified<\/li>/);
  assert.match(markup, /<li class=badge data-tone="warn">Creator fees blocked<\/li>/);
  assert.match(markup, /<li class=badge data-tone="good">Health: GOOD<\/li>/);
  assert.match(markup, /<li class=badge data-tone="neutral">Launched on IOS<\/li>/);
  const tones = markup.match(/data-tone=/g) ?? [];
  assert.equal(tones.length, 6);
  assert.equal(/data-tone=[^"]/.test(markup), false);
});

test("badge labels with quotes stay inside their element", () => {
  const markup = body(renderBelievePage({ ...record, source: `x" onmouseover="y`, vanityId: "a'b" }));
  assert.match(markup, /<li class=badge data-tone="neutral">Launched on x&quot; onmouseover=&quot;y<\/li>/);
  assert.match(markup, /<li class=badge data-tone="neutral">Vanity a&#39;b<\/li>/);
  assert.equal(markup.includes(`onmouseover="`), false);
});

test("a whitespace-only name falls back to the ticker in the title and heading", () => {
  const html = renderBelievePage({ ...record, name: "   " });
  assert.match(html, /<title>SYN<\/title>/);
  assert.match(html, /<h1>SYN<\/h1>/);
  assert.equal(html.includes("<h1>   </h1>"), false);
});

test("whitespace-only name and ticker fall back to the mint prefix", () => {
  const html = renderBelievePage({ ...record, name: " \t\n ", ticker: "\u00a0 \u2003" });
  assert.match(html, /<title>SynthMin<\/title>/);
  assert.match(html, /<h1>SynthMin<\/h1>/);
});

test("an empty name with a whitespace-only ticker still reaches the mint", () => {
  const html = renderBelievePage({ ...record, name: "", ticker: "  " });
  assert.match(html, /<title>SynthMin<\/title>/);
});

test("a padded name or ticker is trimmed for the title", () => {
  assert.match(renderBelievePage({ ...record, name: "  Padded  " }), /<title>Padded<\/title>/);
  assert.match(renderBelievePage({ ...record, name: " ", ticker: "  TKR " }), /<h1>TKR<\/h1>/);
});

test("a normal record renders unchanged apart from the hardening", () => {
  const html = renderBelievePage(record);
  assert.match(html, /<title>Synthetic coin<\/title>/);
  assert.match(html, /<h1>Synthetic coin<\/h1>/);
  assert.match(html, /<div class=ticker>SYN &middot; <code>SynthMintAbcdefgh<\/code><\/div>/);
  assert.match(html, /<dt>Total supply<\/dt><dd>1000000000<\/dd>/);
  assert.match(html, /<dt>Record version<\/dt><dd>2<\/dd>/);
  assert.match(html, /product labels/);
});
