import assert from "node:assert/strict";
import { test } from "node:test";
import { renderBelievePage } from "../src/believe-page.js";
import type { BelieveCoinRecord } from "../src/believe-record.js";

const record: BelieveCoinRecord = {
  mint: "MintA",
  ticker: "THEDEV",
  name: "The Dev comeback",
  status: "IN_PRESALE",
  verificationStatus: "UNVERIFIED",
  tokenCategory: "BELIEF",
  vanityId: "VycY0cF4",
  blockCreatorFees: true,
  coinHealth: "TBD",
  source: "IOS",
  totalSupply: 1_000_000_000,
  marketSummary: null,
  mintedAt: "2025-10-01T09:42:59.817Z",
  version: 4,
};

test("the page shows the record and its badges with the product-label caveat", () => {
  const html = renderBelievePage(record);
  assert.match(html, /The Dev comeback/);
  assert.match(html, /THEDEV/);
  assert.match(html, /Pre-sale/);
  assert.match(html, /Creator fees blocked/);
  assert.match(html, /1000000000/);
  assert.match(html, /product labels/);
});

test("record text is escaped rather than injected", () => {
  const html = renderBelievePage({ ...record, name: "<script>alert(1)</script>", ticker: "A&B" });
  assert.equal(html.includes("<script>alert(1)</script>"), false);
  assert.match(html, /&lt;script&gt;/);
  assert.match(html, /A&amp;B/);
});

test("an empty name falls back to the ticker, then to the mint", () => {
  assert.match(renderBelievePage({ ...record, name: "", ticker: "T" }), /<title>T<\/title>/);
  assert.match(renderBelievePage({ ...record, name: "", ticker: "" }), /<title>MintA<\/title>/);
});

test("AUD-098: invalid observations in a supplied view model are shown as unknown", () => {
  const html = renderBelievePage({ ...record, totalSupply: -1, version: 1.5 });
  assert.match(html, /<dt>Total supply<\/dt><dd>unknown<\/dd>/);
  assert.match(html, /<dt>Record version<\/dt><dd>unknown<\/dd>/);
  assert.match(renderBelievePage({ ...record, totalSupply: 0 }), /<dt>Total supply<\/dt><dd>0<\/dd>/);
});
