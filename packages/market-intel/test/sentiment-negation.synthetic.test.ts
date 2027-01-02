import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { aggregateSentiment, scorePost, type SentimentPost } from "../src/sentiment.js";

// Synthetic, offline posts only. The curly apostrophe is written as an escape so it cannot be mistaken.

const CURLY = "\u2019";

const NOT_RUG = { score: 0.45, hits: ["not-rug"], negated: true };
const RUG = { score: -0.45, hits: ["rug"], negated: false };
const NOT_BUY = { score: -0.2, hits: ["not-buy"], negated: true };
const BUY = { score: 0.2, hits: ["buy"], negated: false };
const NEUTRAL = { score: 0, hits: [], negated: false };

/** Every contraction in the closed list, with a straight apostrophe. */
const CONTRACTIONS = [
  "isn't", "ain't", "don't", "doesn't", "didn't", "won't", "can't", "aren't", "wasn't", "weren't", "shouldn't",
  "wouldn't",
];

/** Asserts one result for the straight and the curly spelling of a text. */
function expectBoth(text: string, expected: { score: number; hits: string[]; negated: boolean }): void {
  const curly = text.replaceAll("'", CURLY);
  assert.notEqual(curly, text, "the case needs an apostrophe: " + text);
  assert.deepEqual(scorePost(text), expected, text);
  assert.deepEqual(scorePost(curly), expected, "curly " + text);
}

describe("contracted negations", () => {
  test("a contraction flips a bearish word to bullish", () => {
    expectBoth("this isn't a rug", NOT_RUG);
  });

  test("a contraction flips a bullish word to bearish", () => {
    expectBoth("don't buy", NOT_BUY);
  });

  test("every listed contraction flips in every spelling", () => {
    for (const contraction of CONTRACTIONS) {
      expectBoth(contraction + " a rug", NOT_RUG);
      expectBoth(contraction.toUpperCase() + " BUY", NOT_BUY);
      const plain = contraction.replace("'", "");
      assert.deepEqual(scorePost(plain + " a rug"), NOT_RUG, plain);
      assert.deepEqual(scorePost(plain + " buy"), NOT_BUY, plain);
    }
  });

  test("a contraction counts as one word of the two-word window", () => {
    expectBoth("don't you buy", NOT_BUY);
    expectBoth("don't you ever buy", BUY);
    // A contraction after the word does not reach back.
    expectBoth("buy, don't wait", BUY);
  });

  test("punctuation around a contraction does not hide it", () => {
    expectBoth("(don't) buy!", NOT_BUY);
    expectBoth("it 'isn't' a rug", NOT_RUG);
    expectBoth("shouldn't've buy", NOT_BUY);
  });

  test("each word in a mixed post keeps its own polarity", () => {
    expectBoth("it isn't a rug but i sell", { score: 0.25, hits: ["not-rug", "sell"], negated: true });
    // 0.9 + 0.9 + 1.0 halves to 1.4, which is held at 1.
    expectBoth("isn't a rug, isn't a scam, isn't a honeypot", {
      score: 1,
      hits: ["not-rug", "not-scam", "not-honeypot"],
      negated: true,
    });
  });
});

describe("being unable to sell", () => {
  const TRAPPED = { score: -0.2, hits: ["sell"], negated: false };

  test("a blocked sale stays a warning", () => {
    expectBoth("you can't sell", TRAPPED);
    expectBoth("you can't even sell", TRAPPED);
    expectBoth("can't exit", { score: -0.25, hits: ["exit"], negated: false });
    assert.deepEqual(scorePost("cant sell"), TRAPPED);
  });

  test("a blocked sale does not deny the word after it", () => {
    expectBoth("can't sell honeypot", { score: -0.7, hits: ["sell", "honeypot"], negated: false });
    expectBoth("can't exit scam", { score: -0.7, hits: ["exit", "scam"], negated: false });
  });

  test("the same contraction still flips every other word", () => {
    expectBoth("can't rug", NOT_RUG);
    expectBoth("can't ever rug", NOT_RUG);
    expectBoth("can't dump", { score: 0.35, hits: ["not-dump"], negated: true });
    // The word it does deny keeps its flip when a sale follows.
    expectBoth("can't rug sell", { score: 0.25, hits: ["not-rug", "sell"], negated: true });
  });

  test("choosing not to sell still flips", () => {
    for (const contraction of CONTRACTIONS.filter((entry) => entry !== "can't")) {
      expectBoth(contraction + " sell", { score: 0.2, hits: ["not-sell"], negated: true });
      expectBoth(contraction + " exit", { score: 0.25, hits: ["not-exit"], negated: true });
    }
    // Another negation in the window counts even when "cant" does not.
    expectBoth("can't not sell", { score: 0.2, hits: ["not-sell"], negated: true });
  });
});

describe("other apostrophes", () => {
  test("a possessive still matches its lexicon word", () => {
    expectBoth("rug's", RUG);
    expectBoth("the dev's rug", RUG);
    expectBoth("the moon's close", { score: 0.4, hits: ["moon"], negated: false });
    expectBoth("isn't the rug's fault", NOT_RUG);
  });

  test("only a whole ending is joined", () => {
    // Joining inside "moon'the" or "pump'n'dump" would lose a lexicon word.
    expectBoth("moon'the", { score: 0.4, hits: ["moon"], negated: false });
    assert.deepEqual(scorePost("pump'n'dump").hits, ["pump", "dump"]);
    // A broken contraction is two words, neither of them a negation.
    expectBoth("don 't buy", BUY);
  });

  test("a plain word ending in nt is not a negation", () => {
    for (const word of ["went", "want", "giant", "current", "wonted", "t", "nt"]) {
      assert.deepEqual(scorePost(word + " buy"), BUY, word);
    }
  });
});

describe("unchanged results", () => {
  test("uncontracted negations score as before", () => {
    for (const text of ["this is not a rug", "no rug", "never a rug", "isnt a rug", "aint a rug"]) {
      assert.deepEqual(scorePost(text), NOT_RUG, text);
    }
    assert.deepEqual(scorePost("this is a rug"), RUG);
    assert.deepEqual(scorePost("buy"), BUY);
  });

  test("an inherited property name stays neutral, negated or not", () => {
    for (const name of ["constructor", "toString", "hasOwnProperty", "__proto__", "valueOf"]) {
      assert.deepEqual(scorePost(name), NEUTRAL, name);
      expectBoth("don't " + name, NEUTRAL);
    }
  });

  test("text without a lexicon word stays neutral", () => {
    for (const text of ["", "'", CURLY, "n't", "n" + CURLY + "t", "don't", "isn't it"]) {
      assert.deepEqual(scorePost(text), NEUTRAL, JSON.stringify(text));
    }
  });
});

describe("aggregation", () => {
  test("contracted posts land on the right side of the summary", () => {
    const post = (author: string, text: string): SentimentPost => ({ id: author, author, followers: 1, at: 1, text });
    const summary = aggregateSentiment([
      post("a", "this isn" + CURLY + "t a rug"),
      post("b", "won't rug"),
      post("c", "don't buy"),
    ]);
    assert.equal(summary.bullish, 2);
    assert.equal(summary.bearish, 1);
    assert.equal(summary.authors, 3);
    assert.equal(summary.score, (0.45 + 0.45 - 0.2) / 3);
  });
});
