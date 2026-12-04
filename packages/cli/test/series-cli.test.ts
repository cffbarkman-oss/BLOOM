import assert from "node:assert/strict";
import { test } from "node:test";
import { readSeriesFlags, runNotes } from "../src/series-cli.js";

test("flags default when absent", () => {
  const flags = readSeriesFlags(["lag"], { watchSeconds: 30, server: "http://127.0.0.1:8080" });
  assert.deepEqual(flags, { summaryPath: "", outPath: "", watchSeconds: 30, server: "http://127.0.0.1:8080" });
});

test("flags override, and a missing value falls back rather than becoming NaN", () => {
  const flags = readSeriesFlags(
    ["lag", "--watch", "12", "--out", "/tmp/l.jsonl", "--summary", "/tmp/s.jsonl", "--server", "http://x"],
    { watchSeconds: 30, server: "http://127.0.0.1:8080" },
  );
  assert.equal(flags.watchSeconds, 12);
  assert.equal(flags.outPath, "/tmp/l.jsonl");
  assert.equal(flags.summaryPath, "/tmp/s.jsonl");
  assert.equal(flags.server, "http://x");

  const missing = readSeriesFlags(["lag", "--watch"], { watchSeconds: 30, server: "http://d" });
  assert.equal(missing.watchSeconds, 30, "a bare --watch is not a zero-second run");
});

test("a quiet run prints nothing at all", () => {
  assert.equal(runNotes({ failures: 0, unmeasured: 0 }), "");
  assert.equal(runNotes({ failures: 0, unmeasured: 0, lateReads: 0 }), "");
});

test("non-zero counts are named as what they are", () => {
  const notes = runNotes({ failures: 2, unmeasured: 1 });
  assert.match(notes, /unmeasured 1 read\(s\)/);
  assert.match(notes, /fetch failures 2 \(not written as samples\)/);
});

test("AUD-091: explicit watch duration must be a positive bounded number", () => {
  const defaults = { watchSeconds: 30, server: "http://d" };
  for (const invalid of ["ten", "", "0", "-2", "Infinity", "3601"]) {
    assert.throws(() => readSeriesFlags(["lag", "--watch", invalid], defaults), /--watch/);
  }
  assert.equal(readSeriesFlags(["lag", "--watch", "3600"], defaults).watchSeconds, 3600);
  assert.equal(readSeriesFlags(["lag", "--watch", "0.5"], defaults).watchSeconds, 0.5);
  assert.equal(readSeriesFlags(["lag", "--watch", "--out", "samples.jsonl"], defaults).watchSeconds, 30);
});

test("AUD-164: watch notes separately report late read completions", () => {
  const notes = runNotes({ failures: 2, unmeasured: 1, lateReads: 1 });
  assert.match(notes, /unmeasured 1 read\(s\)/);
  assert.match(notes, /fetch failures 2 \(not written as samples\)/);
  assert.match(notes, /late reads 1 \(completed after watch window\)/);
});
