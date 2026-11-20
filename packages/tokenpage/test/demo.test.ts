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
