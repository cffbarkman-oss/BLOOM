// CLAUDE-community-intel-003: the default link hold must not be bypassed by markup splits,
// invisible characters or a bare domain.
import assert from "node:assert/strict";
import { test } from "node:test";
import { conservativeContentDecision, sanitize } from "../../packages/community/dist/src/index.js";

const decide = (text, hosts = []) => conservativeContentDecision(sanitize(text, hosts), hosts.length > 0).decision;

test("control: a literal URL is held and ordinary chat is allowed", () => {
  assert.equal(decide("https://evil.example/claim"), "hold");
  for (const text of ["gm, bought at 3.5 and sold at 4", "e.g. the curve, i.e. before graduation", "wait...what",
    "Thanks.\nSee you tomorrow", "**bold** and *soft* and `code`", "a.m. or p.m.?", "ratio 1.2.3.4 of holders", "v1.2 is out"]) {
    assert.equal(decide(text), "allow", text);
  }
});

test("a URL split by markup is held", () => {
  for (const text of ["ht*tp*s://evil.example/claim", "ww**w**.evil.example/claim", "evil.*example*/claim", "`evil`.example", "h**tt**p://198.51.100.7/claim"]) {
    assert.equal(decide(text), "hold", text);
  }
});

test("a URL broken by a character that draws nothing is held or refused", () => {
  // Zero-width space, soft hyphen, word joiner and the byte-order mark are refused outright.
  for (const text of ["h\u200bttps://evil.example/claim", "h\u00adttps://evil.example", "evil\u2060.example/claim", "evil.\ufeffexample"]) {
    assert.throws(() => sanitize(text), { name: "InvalidContent" }, JSON.stringify(text));
  }
  // Zero-width joiner and non-joiner, a variation selector and a combining grapheme joiner stay
  // legal in text (emoji, scripts) but are ignored when looking for a link.
  for (const text of ["h\u200dttps://evil.example/claim", "evil\u200c.example/claim", "evil.\ufe0fexample", "ww\u034fw.evil.example"]) {
    assert.equal(decide(text), "hold", JSON.stringify(text));
  }
  assert.equal(decide("family \ud83d\udc68\u200d\ud83d\udc69\u200d\ud83d\udc67 says gm"), "allow");
});

test("a bare domain is held, with or without a path", () => {
  for (const text of ["go to evil.example/claim now", "claim at evil.example", "evil.example", "DM me at drop.evil-site.xyz!",
    "ｅｖｉｌ．ｅｘａｍｐｌｅ／ｃｌａｉｍ", "evil。example", "198.51.100.7/claim", "198.51.100.7:8080", "ipfs://synthetic-content", "пример.рф"]) {
    assert.equal(decide(text), "hold", text);
  }
});

test("the structured-link exception is not an exception for URL-like text", () => {
  const hosts = ["docs.example"];
  assert.equal(decide("[the docs](https://docs.example/start)", hosts), "allow");
  assert.equal(decide("[the docs](https://docs.example/start) or evil.example/claim", hosts), "hold");
  assert.equal(decide("[evil.example](https://docs.example/start)", hosts), "hold");
  assert.equal(conservativeContentDecision(sanitize("[the docs](https://docs.example/start)", hosts)).decision, "hold");
});
