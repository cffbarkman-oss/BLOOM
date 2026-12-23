// synthetic: true
import assert from "node:assert/strict";
import { test } from "node:test";
import { applyTestConcurrency, resolveTestConcurrency } from "./test-concurrency.mjs";

test("BARK_TEST_CONCURRENCY defaults to 4 when unset or invalid", () => {
  assert.equal(resolveTestConcurrency({}), 4);
  assert.equal(resolveTestConcurrency({ BARK_TEST_CONCURRENCY: "" }), 4);
  assert.equal(resolveTestConcurrency({ BARK_TEST_CONCURRENCY: "foo" }), 4);
  assert.equal(resolveTestConcurrency({ BARK_TEST_CONCURRENCY: "1.5" }), 4);
  assert.equal(resolveTestConcurrency({ BARK_TEST_CONCURRENCY: "4x" }), 4);
  assert.equal(resolveTestConcurrency({ BARK_TEST_CONCURRENCY: " " }), 4);
});

test("BARK_TEST_CONCURRENCY accepts bounded overrides 1, 2, 6 and 8", () => {
  for (const value of ["1", "2", "6", "8"]) {
    assert.equal(resolveTestConcurrency({ BARK_TEST_CONCURRENCY: value }), Number(value));
  }
  assert.equal(resolveTestConcurrency({ BARK_TEST_CONCURRENCY: "4" }), 4);
});

test("BARK_TEST_CONCURRENCY clamps out-of-range integers and rewrites the node flag", () => {
  assert.equal(resolveTestConcurrency({ BARK_TEST_CONCURRENCY: "0" }), 1);
  assert.equal(resolveTestConcurrency({ BARK_TEST_CONCURRENCY: "-3" }), 1);
  assert.equal(resolveTestConcurrency({ BARK_TEST_CONCURRENCY: "9" }), 8);
  assert.equal(resolveTestConcurrency({ BARK_TEST_CONCURRENCY: "99" }), 8);
  assert.deepEqual(
    applyTestConcurrency(["--test", "--test-reporter=tap", "--test-concurrency=4", "file.mjs"], {}),
    ["--test", "--test-reporter=tap", "--test-concurrency=4", "file.mjs"],
  );
  assert.deepEqual(
    applyTestConcurrency(["--test", "--test-reporter=tap", "--test-concurrency=4", "file.mjs"], { BARK_TEST_CONCURRENCY: "6" }),
    ["--test", "--test-reporter=tap", "--test-concurrency=6", "file.mjs"],
  );
  assert.deepEqual(
    applyTestConcurrency(["--test-concurrency", "4"], { BARK_TEST_CONCURRENCY: "0" }),
    ["--test-concurrency", "1"],
  );
});
