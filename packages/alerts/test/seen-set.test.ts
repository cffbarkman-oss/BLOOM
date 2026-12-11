import assert from "node:assert/strict";
import { test } from "node:test";
import { BoundedSeenSet } from "../src/seen-set.js";
import { createEngine } from "../src/engine.js";
import { stdoutChannel } from "../src/delivery.js";

test("the set never exceeds its capacity and counts evictions", () => {
  const seen = new BoundedSeenSet(2);
  seen.add("a");
  seen.add("b");
  seen.add("c");
  assert.equal(seen.stats().size, 2);
  assert.equal(seen.stats().evictions, 1);
  assert.equal(seen.has("a"), false, "the oldest key was evicted");
  assert.equal(seen.has("c"), true);
});

test("re-seeing a key refreshes it, so it survives the next eviction", () => {
  const seen = new BoundedSeenSet(2);
  seen.add("a");
  seen.add("b");
  assert.equal(seen.has("a"), true);
  seen.add("c");
  assert.equal(seen.has("a"), true, "a was refreshed by the has()");
  assert.equal(seen.has("b"), false);
});

test("a capacity of zero is refused rather than silently empty", () => {
  assert.throws(() => new BoundedSeenSet(0), /positive integer capacity/);
});

test("the engine reports evictions, and a late duplicate after eviction can fire again", async () => {
  const seen = new BoundedSeenSet(1);
  const lines: string[] = [];
  const engine = createEngine(
    { rules: [{ id: "a", source: { kind: "token", mint: "MINT" }, channels: ["app"] }], channels: [stdoutChannel("app", (line) => lines.push(line))] },
    seen,
  );
  await engine.handle({ mint: "MINT", quoteSize: 1n, at: 1 }, "e1");
  await engine.handle({ mint: "MINT", quoteSize: 1n, at: 2 }, "e2");
  assert.equal(seen.stats().evictions, 1);
  const late = await engine.handle({ mint: "MINT", quoteSize: 1n, at: 3 }, "e1");
  assert.equal(late.duplicate, false, "e1 was evicted, so it is treated as new");
});
