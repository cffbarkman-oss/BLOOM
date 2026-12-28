import assert from "node:assert/strict";
import { test } from "node:test";
import { readSeriesFlags, type SeriesFlags } from "../src/series-cli.js";

// Synthetic arguments only. The function is called directly: no file is opened, no server is asked.
const DEFAULTS = { watchSeconds: 30, server: "http://127.0.0.1:8080" };
const ABSENT: SeriesFlags = { summaryPath: "", outPath: "", watchSeconds: 30, server: DEFAULTS.server };

const FLAGS = [
  { flag: "--summary", field: "summaryPath", valid: "/tmp/synthetic-summary.jsonl" },
  { flag: "--out", field: "outPath", valid: "/tmp/synthetic-out.jsonl" },
  { flag: "--server", field: "server", valid: "http://127.0.0.1:9090" },
] as const;

const read = (...argv: string[]): SeriesFlags => readSeriesFlags(argv, DEFAULTS);

/** The whole message is compared, so a refusal that also echoed the rejected value would fail here. */
function refused(argv: string[], message: string): void {
  assert.throws(() => read(...argv), { name: "Error", message }, JSON.stringify(argv));
}

test("absent flags keep the defaults of the calling command", () => {
  assert.deepEqual(read("lag"), ABSENT);
  // basis passes an empty server, and a default is never refused
  assert.deepEqual(readSeriesFlags(["basis", "SOL/USDC"], { watchSeconds: 0, server: "" }),
    { summaryPath: "", outPath: "", watchSeconds: 0, server: "" });
});

for (const { flag, field, valid } of FLAGS) {
  test(flag + " sets only its own field", () => {
    assert.deepEqual(read("lag", flag, valid), { ...ABSENT, [field]: valid });
    assert.deepEqual(read("lag", flag, valid, "--watch", "10"), { ...ABSENT, [field]: valid, watchSeconds: 10 });
  });

  test(flag + " as the last argument is refused", () => {
    refused(["lag", flag], flag + " requires a value");
    refused(["lag", "--watch", "10", flag], flag + " requires a value");
  });

  test(flag + " with a blank value is refused", () => {
    for (const blank of ["", " ", "   ", "\t", "\n", " \t\r\n "]) {
      refused(["lag", flag, blank], flag + " requires a value");
      refused(["lag", flag, blank, "--watch", "10"], flag + " requires a value");
    }
  });

  test(flag + " never takes the next flag as its value", () => {
    for (const next of ["--watch", "--json", "--chain", "--unknown-synthetic", "--", flag]) {
      refused(["lag", flag, next], flag + " requires a value");
      refused(["lag", flag, next, "10"], flag + " requires a value");
    }
    for (const other of FLAGS) {
      if (other.flag === flag) continue;
      // the other flag is complete, so it must not be the one named
      refused(["lag", flag, other.flag, other.valid], flag + " requires a value");
      refused(["lag", other.flag, other.valid, flag], flag + " requires a value");
    }
  });

  test(flag + " returns an accepted value unchanged", () => {
    // a file name may start with one dash; two dashes mean a flag
    for (const value of ["-", "-x", "-5", "-synthetic.jsonl", " --out", "a--b", "  spaced name.jsonl  ", "0"]) {
      assert.deepEqual(read("lag", flag, value), { ...ABSENT, [field]: value }, JSON.stringify(value));
    }
  });
}

test("a bare --watch keeps its default next to a valid --out", () => {
  const expected = { ...ABSENT, outPath: "samples.jsonl" };
  assert.deepEqual(read("lag", "--watch", "--out", "samples.jsonl"), expected);
  assert.deepEqual(read("lag", "--out", "samples.jsonl", "--watch"), expected);
});

test("all flags together are read in any order", () => {
  const expected = { summaryPath: "s.jsonl", outPath: "o.jsonl", watchSeconds: 12, server: "http://127.0.0.1:9090" };
  const pairs = [["--summary", "s.jsonl"], ["--out", "o.jsonl"], ["--watch", "12"], ["--server", "http://127.0.0.1:9090"]];
  assert.deepEqual(read("lag", ...pairs.flat()), expected);
  assert.deepEqual(read("lag", ...pairs.reverse().flat()), expected);
});

test("the first refusal is predictable: --watch, --summary, --out, --server", () => {
  // given in the opposite order, so position on the command line cannot decide
  assert.throws(() => read("lag", "--server", "", "--out", "", "--summary", "", "--watch", "ten"),
    /^Error: --watch requires a duration/);
  refused(["lag", "--server", "", "--out", "", "--summary", ""], "--summary requires a value");
  refused(["lag", "--server", "", "--out", ""], "--out requires a value");
  refused(["lag", "--server", ""], "--server requires a value");
});
