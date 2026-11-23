import assert from "node:assert/strict";
import { test } from "node:test";
import { renderDemoPage } from "../src/demo.js";

test("the demo names the four views and links the server endpoints", () => {
  const html = renderDemoPage({ apiBase: "http://127.0.0.1:8080/", mint: "Mint111", wallet: "Wallet111" });
  assert.equal(html.includes("http://127.0.0.1:8080/launches"), true);
  assert.equal(html.includes("/tokens/Mint111/page"), true);
  assert.equal(html.includes("/wallets/Wallet111"), true);
  assert.equal(html.includes("Launch feed"), true);
  assert.equal(html.includes("Token page"), true);
});

test("a non-http base is refused and a missing mint falls back to the bare route", () => {
  assert.throws(() => renderDemoPage({ apiBase: "javascript:alert(1)" }), /http\(s\) URL/);
  const html = renderDemoPage({ apiBase: "https://example.com" });
  assert.equal(html.includes("https://example.com/tokens/"), true);
  assert.equal(html.includes("&lt;"), false);
});
test("a Believe record adds a card with its product badges and a caveat", () => {
  const record = {
    mint: "Mint111",
    ticker: "THEDEV",
    name: "The Dev comeback",
    status: "IN_PRESALE",
    verificationStatus: "UNVERIFIED",
    tokenCategory: "BELIEF",
    vanityId: null,
    blockCreatorFees: false,
    coinHealth: "TBD",
    source: "IOS",
    totalSupply: 1,
    marketSummary: null,
    mintedAt: null,
    version: 4,
  };
  const html = renderDemoPage({ apiBase: "https://example.com", believe: record });
  assert.equal(html.includes("Believe coin"), true);
  assert.equal(html.includes("Pre-sale"), true);
  assert.equal(html.includes("product labels"), true);
  assert.equal(renderDemoPage({ apiBase: "https://example.com" }).includes("Believe coin"), false);
});
test("alert samples add an alerts section, escaped, and say the page sends nothing", () => {
  const html = renderDemoPage({ apiBase: "https://example.com", alerts: [{ title: "Sentiment <fires>", delivery: { ruleId: "kol-sentiment", mint: "Mint111", message: "a < b" } }] });
  assert.equal(html.includes("<h2>Alerts</h2>"), true);
  assert.equal(html.includes("Sentiment &lt;fires&gt;"), true);
  assert.equal(html.includes("a &lt; b"), true);
  assert.equal(html.includes("sends nothing"), true);
});
