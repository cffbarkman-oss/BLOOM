import assert from "node:assert/strict";
import { test } from "node:test";
import { aggregateSentiment, scorePost } from "../src/sentiment.js";

test("positive and negative posts score in the right direction", () => {
  assert.ok(scorePost("this is based, sending to the moon").score > 0);
  assert.ok(scorePost("confirmed rug, exit now").score < 0);
  assert.equal(scorePost("hello world").score, 0);
});

test("negation flips a term instead of being ignored", () => {
  const notRug = scorePost("this is not a rug");
  assert.ok(notRug.score > 0);
  assert.deepEqual(notRug.hits, ["not-rug"]);
  assert.equal(notRug.negated, true);
});

test("aggregation keeps one post per author, filters and reports author-based confidence", () => {
  const posts = [
    { id: "1", author: "a", followers: 100, at: 10, text: "won" },
    { id: "2", author: "a", followers: 100, at: 30, text: "rug" },
    { id: "3", author: "b", followers: 5, at: 20, text: "moon" },
    { id: "4", author: "c", followers: 100, at: 5, text: "moon" },
  ];
  const summary = aggregateSentiment(posts, { minFollowers: 10, since: 10 });
  assert.equal(summary.posts, 1);
  assert.equal(summary.authors, 1);
  assert.ok(summary.score < 0);
  assert.equal(summary.confidence, 0.2);
});

test("no posts returns a zero summary rather than NaN", () => {
  const summary = aggregateSentiment([], {});
  assert.deepEqual(summary, { score: 0, posts: 0, authors: 0, confidence: 0, bullish: 0, bearish: 0 });
});
