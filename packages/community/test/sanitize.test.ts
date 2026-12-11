import assert from "node:assert/strict";
import test from "node:test";
import { allowedHttpsUrl, sanitize } from "../src/index.js";

const hosts = ["example.org"];

test("sanitizer emits only flat data nodes and exact allowed HTTPS links", () => {
  assert.deepEqual(sanitize("Hello **world** *there* `code` [docs](https://EXAMPLE.org/a)", hosts), [
    { kind: "text", text: "Hello " }, { kind: "strong", text: "world" },
    { kind: "text", text: " " }, { kind: "emphasis", text: "there" },
    { kind: "text", text: " " }, { kind: "code", text: "code" },
    { kind: "text", text: " " }, { kind: "link", text: "docs", href: "https://example.org/a" },
  ]);
});

test("script tags, executing embeds and event attributes are rejected", () => {
  for (const input of ["<script>alert(1)</script>", '<img src="x" onerror="alert(1)">', '<iframe src="https://example.org">', '<a onclick="x">click</a>']) {
    assert.throws(() => sanitize(input, hosts), /forbidden/);
  }
});

test("javascript and non-HTTPS markup links cannot produce active nodes", () => {
  for (const url of ["javascript:alert%281%29", "data:text/html,test", "//example.org", "http://example.org", "https://example.org@evil.example", "https://example.org:443/a"]) {
    assert.throws(() => sanitize("[link](" + url + ")", hosts));
  }
});

test("homographs, normalized authorities and deceptive subdomains are rejected", () => {
  for (const url of [
    "https://еxample.org", "https://xn--xample-2of.org", "https://example.org.evil.org",
    "https://%65xample.org", "https://example.org.", "https://evil.org\\@example.org", "https://example.org\n",
    "https://example.org\u202e", "https://127.0.0.1",
  ]) assert.throws(() => allowedHttpsUrl(url, hosts));
  assert.throws(() => allowedHttpsUrl("https://example.org", []));
  assert.throws(() => sanitize("[link](https://Kite.example)", ["kite.example"]));
  assert.throws(() => allowedHttpsUrl("https://xn--xample-2of.org", ["xn--xample-2of.org"]));
});

test("plain URLs, escaped entities and unsupported markup stay inert", () => {
  const text = "javascript:alert(1) https://example.org &lt;script&gt; !image";
  assert.deepEqual(sanitize(text, hosts), [{ kind: "text", text }]);
  assert.throws(() => sanitize("a\u0000b"));
  assert.throws(() => sanitize("a\u202eb"));
});
