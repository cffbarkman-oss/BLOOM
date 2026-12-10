import assert from "node:assert/strict";
import { test } from "node:test";
import { parseSentimentPosts } from "../src/sentiment-ingest.js";

const line = (over: Record<string, unknown>) => JSON.stringify({ id: "1", author: "a", followers: 10, at: 100, text: "moon", ...over });

test("valid posts are parsed and malformed lines are counted, not guessed", () => {
  const result = parseSentimentPosts([line({}), "not json", line({ id: "2", text: "rug" }), "{]", ""].join(String.fromCharCode(10)));
  assert.equal(result.posts.length, 2);
  assert.equal(result.skipped, 2);
  assert.equal(result.posts[0]?.author, "a");
});

test("duplicate ids keep the first record and report the rest", () => {
  const result = parseSentimentPosts([line({ text: "first" }), line({ text: "second" })].join(String.fromCharCode(10)));
  assert.equal(result.posts.length, 1);
  assert.equal(result.posts[0]?.text, "first");
  assert.equal(result.duplicates, 1);
});

test("invalid field types are refused: missing author, negative followers, fractional time", () => {
  const result = parseSentimentPosts([line({ author: "" }), line({ followers: -1 }), line({ at: 1.5 })].join(String.fromCharCode(10)));
  assert.equal(result.posts.length, 0);
  assert.equal(result.skipped, 3);
});
