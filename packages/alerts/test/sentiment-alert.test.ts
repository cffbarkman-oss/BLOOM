import assert from "node:assert/strict";
import { test } from "node:test";
import { sentimentAlert } from "../src/sentiment-alert.js";

const summary = (over: Partial<Record<string, number>> = {}) => ({ score: -0.7, posts: 8, authors: 5, confidence: 0.8, bullish: 1, bearish: 6, ...over });

test("confident negative sentiment with enough posts fires", () => {
  const alert = sentimentAlert("MintA", summary());
  assert.equal(alert?.kind, "sentiment");
  assert.match(alert?.message ?? "", /sentiment -0.70 across 8 posts by 5 authors/);
});

test("thin, mistimed or positive sentiment stays quiet", () => {
  assert.equal(sentimentAlert("MintA", summary({ confidence: 0.2 })), null);
  assert.equal(sentimentAlert("MintA", summary({ posts: 2 })), null);
  assert.equal(sentimentAlert("MintA", summary({ score: 0.4 })), null);
  assert.equal(sentimentAlert("MintA", summary({ score: -0.3 })), null);
});

test("thresholds are options, and an out-of-range score is refused", () => {
  assert.notEqual(sentimentAlert("MintA", summary({ score: -0.3 }), { minScoreDrop: 0.2 }), null);
  assert.equal(sentimentAlert("MintA", summary({ score: -0.9 }), { minPosts: 20 }), null);
  assert.throws(() => sentimentAlert("MintA", summary({ score: -2 })), /-1..1/);
  assert.throws(() => sentimentAlert("MintA", summary({ confidence: 2 })), /0..1/);
});

test("sentiment alert translation preserves observations and English plural wording", () => {
  const english = sentimentAlert("MintA", summary())!;
  const swedish = sentimentAlert("MintA", summary(), { locale: "sv" })!;
  assert.equal(english.message, "MintA sentiment -0.70 across 8 posts by 5 authors (confidence 0.80)");
  assert.equal(swedish.message, "MintA sentiment −0,70 över 8 inlägg av 5 författare (tillförlitlighet 0,80)");
  assert.deepEqual({ ...swedish, message: english.message }, english);
});
