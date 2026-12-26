import assert from "node:assert/strict";
import { test } from "node:test";
import { identifierKinds } from "../src/incident.js";

// Synthetic text only. The link rule as it was before its scheme part was rewritten.
const OLD = /(?:[a-z][a-z0-9+.-]*:\/\/|www\.|\b[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9-]+)*\.[a-z]{2,}[\/?#])\S/iu;
function same(text: string): boolean {
  const old = OLD.test(text.normalize("NFKC").replace(/\p{Cf}/gu, ""));
  if (identifierKinds(text, []).includes("link") !== old) assert.fail("link was " + old + ": " + JSON.stringify(text));
  return old;
}

test("synthetic: every string of up to six link characters keeps its link verdict", () => {
  let level = [""], links = 0;
  for (let length = 1; length <= 6; length++) {
    level = level.flatMap(head => ["a", "1", "+", ".", ":", "/", " "].map(tail => head + tail));
    for (const text of level) if (same(text)) links++;
  }
  assert.ok(links > 100);
});

test("synthetic: seeded texts and long words keep their link verdict", () => {
  const parts = ["a", "Z", "w", "www", "www.", "https", "://", ":", "/", "//", ".", "-", "+", "1", " ", "\n", "?", "#", "com", "x.com/", "é", "\u0301", "中",
    "\u212a", "\u017f", "\uff1a", "\uff0f", "㎭", "\u200b", "\ud83d", "\ude00", "😀", "a".repeat(70), "a-".repeat(30)];
  let seed = 20261228, links = 0;
  const next = () => {
    seed = (seed + 0x6d2b79f5) >>> 0;
    let v = Math.imul(seed ^ (seed >>> 15), seed | 1);
    v ^= v + Math.imul(v ^ (v >>> 7), v | 61);
    return ((v ^ (v >>> 14)) >>> 0) / 4294967296;
  };
  for (let i = 0; i < 30_000; i++) {
    if (same(Array.from({ length: 1 + Math.floor(next() * 9) }, () => parts[Math.floor(next() * parts.length)]!).join(""))) links++;
  }
  assert.ok(links > 3000 && links < 27_000, "both answers are covered: " + links);
  for (const tail of ["", "://", "://a", ":// a", "1+.-://a", "é://a", ".co/a"]) same("a".repeat(275) + tail);
});
