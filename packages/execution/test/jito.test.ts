import assert from "node:assert/strict";
import { test } from "node:test";
import { JITO_TIP_ACCOUNTS, isJitoTipAccount, summarizeTips } from "../src/jito.js";

test("only the documented accounts are recognised, and four of them are marked observed", () => {
  assert.equal(JITO_TIP_ACCOUNTS.length, 8);
  assert.equal(JITO_TIP_ACCOUNTS.filter((account) => account.observed).length, 4);
  assert.equal(isJitoTipAccount("96gYZGLnJYVFmbjzopPSU6QiEV5fGqZNyN9nmNhvrZU5"), true);
  assert.equal(isJitoTipAccount("11111111111111111111111111111111"), false);
});

test("tip summaries ignore zero and non-finite values", () => {
  assert.deepEqual(summarizeTips([97_851, 0, 1_369, 37_017]), {
    count: 3,
    minLamports: 1_369,
    medianLamports: 37_017,
    maxLamports: 97_851,
  });
  assert.equal(summarizeTips([0, 0]), null);
});

test("an even-sized sample reports the mean of the middle pair", () => {
  const summary = summarizeTips([100, 200]);
  assert.equal(summary?.medianLamports, 150);
});
