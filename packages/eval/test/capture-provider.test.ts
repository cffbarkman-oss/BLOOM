import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";

type Replies = Record<string, (mint: string) => Response>;

const identity = (mint: string, pairAddress = "synthetic-pair") => ({
  synthetic: true, chainId: "solana", dexId: "synthetic-dex", pairAddress,
  baseToken: { address: mint, name: "Synthetic", symbol: "SYN" },
  quoteToken: { address: "synthetic-quote", name: "Quote", symbol: "Q" },
});

const positive = (mint: string) => Response.json({ pairs: [
  { ...identity(mint, "p1"), liquidity: { usd: 30_000 }, volume: { h24: 25_000 } },
  { ...identity(mint, "p2"), liquidity: { usd: 10_000 }, volume: { h24: 50_000 } },
] });
const empty = () => Response.json({ pairs: [] });
const unavailable: Replies = {
  rejected: () => { throw new Error("synthetic connection failure"); },
  rateLimited: () => Response.json({ pairs: [] }, { status: 429 }),
  malformedJson: () => new Response("{", { status: 200 }),
  missingPairs: () => Response.json({}),
  nullPairs: () => Response.json({ pairs: null }),
};
const malformedPairs: Replies = {
  wrongShape: () => Response.json({ pairs: {} }),
  missingLiquidity: (mint) => Response.json({ pairs: [{ ...identity(mint), volume: { h24: 100 } }] }),
  invalidLiquidity: (mint) => Response.json({ pairs: [{ ...identity(mint), liquidity: { usd: "0" }, volume: { h24: 100 } }] }),
};

function scratch(t: TestContext): string {
  const directory = mkdtempSync(join(tmpdir(), "bark-label-test-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  return join(directory, "labels.jsonl");
}

function labels(file: string): Array<Record<string, unknown>> {
  return existsSync(file) ? readFileSync(file, "utf8").trim().split("\n").filter(Boolean).map((line) => JSON.parse(line)) : [];
}

let run = 0;
async function runScript(t: TestContext, script: "label-capture" | "label-decay", file: string, replies: Replies) {
  const calls: Array<{ mint: string; signal: AbortSignal | null | undefined }> = [];
  const fetchMock = t.mock.method(globalThis, "fetch", async (input: string, init?: RequestInit) => {
    const url = new URL(input);
    if (url.hostname === "api.dexscreener.com" && url.pathname.startsWith("/latest/dex/tokens/")) {
      const mint = url.pathname.slice("/latest/dex/tokens/".length);
      calls.push({ mint, signal: init?.signal });
      return replies[mint](mint);
    }
    if (script === "label-capture" && url.hostname === "api.dexscreener.com" &&
        ["/token-profiles/latest/v1", "/token-boosts/latest/v1", "/token-boosts/top/v1"].includes(url.pathname)) {
      return Response.json(Object.keys(replies).map((mint) => ({ chainId: "solana", tokenAddress: mint })));
    }
    throw new Error("Unexpected offline fetch: " + input);
  });
  // Keep CLI rate-limiting in production; only elide the 1,100ms pause in these offline tests.
  const nativeTimeout = globalThis.setTimeout;
  const timerMock = t.mock.method(globalThis, "setTimeout", (callback: (...args: unknown[]) => void, ms?: number, ...args: unknown[]) =>
    nativeTimeout(callback, ms === 1_100 ? 0 : ms, ...args));
  let errors = "";
  const stderrMock = t.mock.method(process.stderr, "write", (message: unknown) => { errors += String(message); return true; });
  const originalArgv = process.argv;
  const url = new URL("../../../../scripts/" + script + ".mjs", import.meta.url);
  url.searchParams.set("test", String(run++));
  try {
    process.argv = [process.execPath, url.pathname, "--file", file];
    await import(url.href);
  } finally {
    process.argv = originalArgv;
    stderrMock.mock.restore();
    timerMock.mock.restore();
    fetchMock.mock.restore();
  }
  assert.deepEqual(calls.map(({ mint }) => mint), Object.keys(replies), "every candidate must be observed");
  return { errors, calls };
}

function assertSkipped(errors: string, replies: Replies): void {
  for (const mint of Object.keys(replies)) assert.match(errors, new RegExp("skipping " + mint + ":"));
}

test("capture defers provider failures without blocking later capture", async (t) => {
  const file = scratch(t);
  const { errors } = await runScript(t, "label-capture", file, unavailable);
  assert.deepEqual(labels(file), []);
  assertSkipped(errors, unavailable);
  await runScript(t, "label-capture", file, { rejected: positive });
  assert.deepEqual(labels(file).map(({ mint, verdict }) => ({ mint, verdict })), [{ mint: "rejected", verdict: "survivor" }]);
});

test("capture skips malformed pair evidence but continues to a measured candidate", async (t) => {
  const file = scratch(t);
  const bad = {
    ...malformedPairs,
    missingVolume: (mint: string) => Response.json({ pairs: [{ ...identity(mint), liquidity: { usd: 100 } }] }),
    invalidVolume: (mint: string) => Response.json({ pairs: [{ ...identity(mint), liquidity: { usd: 100 }, volume: { h24: -1 } }] }),
  };
  const { errors } = await runScript(t, "label-capture", file, { ...bad, measured: positive });
  assertSkipped(errors, bad);
  assert.deepEqual(labels(file).map(({ mint, verdict }) => ({ mint, verdict })), [{ mint: "measured", verdict: "survivor" }]);
});

test("capture retains explicit empty and positive measurements and bounds pair reads", async (t) => {
  const file = scratch(t);
  const { calls } = await runScript(t, "label-capture", file, { empty, positive });
  assert.deepEqual(labels(file).map(({ mint, verdict, liquidityUsd, volume24hUsd }) => ({ mint, verdict, liquidityUsd, volume24hUsd })), [
    { mint: "empty", verdict: "rug", liquidityUsd: 0, volume24hUsd: 0 },
    { mint: "positive", verdict: "survivor", liquidityUsd: 30_000, volume24hUsd: 50_000 },
  ]);
  for (const call of calls) assert.ok(call.signal instanceof AbortSignal, "pair read must have an abort signal");
});

function priorLabels(replies: Replies): string {
  return Object.keys(replies).map((mint) =>
    JSON.stringify({ mint, capturedAt: 100, liquidityUsd: 1_000, verdict: "survivor", notes: "prior observation" }, null, 0)
  ).join("\n") + "\n\n";
}

test("decay provider failures leave the labels file byte-for-byte unchanged", async (t) => {
  const file = scratch(t);
  const before = priorLabels(unavailable);
  writeFileSync(file, before);
  const { errors } = await runScript(t, "label-decay", file, unavailable);
  assert.equal(readFileSync(file, "utf8"), before);
  assertSkipped(errors, unavailable);
});

test("decay malformed liquidity leaves the labels file byte-for-byte unchanged", async (t) => {
  const file = scratch(t);
  const before = priorLabels(malformedPairs);
  writeFileSync(file, before);
  const { errors } = await runScript(t, "label-decay", file, malformedPairs);
  assert.equal(readFileSync(file, "utf8"), before);
  assertSkipped(errors, malformedPairs);
});

test("decay changes only records with valid evidence of liquidity loss", async (t) => {
  const file = scratch(t);
  const replies = {
    failed: unavailable.rejected,
    empty,
    positive: (mint: string) => Response.json({ pairs: [{ ...identity(mint), liquidity: { usd: 1_000 } }] }),
  };
  writeFileSync(file, priorLabels(replies));
  const { calls } = await runScript(t, "label-decay", file, replies);
  assert.deepEqual(labels(file).map(({ mint, verdict }) => ({ mint, verdict })), [
    { mint: "failed", verdict: "survivor" },
    { mint: "empty", verdict: "rug" },
    { mint: "positive", verdict: "survivor" },
  ]);
  for (const call of calls) assert.ok(call.signal instanceof AbortSignal, "pair read must have an abort signal");
});

const measuredPair = (mint: string) => ({ ...identity(mint), liquidity: { usd: 1 }, volume: { h24: 1 } });
const mismatchedPairs: Replies = {
  wrongChain: (mint) => Response.json({ pairs: [{ ...measuredPair(mint), chainId: "ethereum" }] }),
  unrelated: (mint) => Response.json({ pairs: [{ ...measuredPair(mint), baseToken: { address: "another-mint", symbol: "SYN" } }] }),
  noPairAddress: (mint) => Response.json({ pairs: [{ ...measuredPair(mint), pairAddress: "" }] }),
  noQuote: (mint) => Response.json({ pairs: [{ ...measuredPair(mint), quoteToken: null }] }),
  partialIdentity: (mint) => Response.json({ pairs: [measuredPair(mint), { ...measuredPair(mint), chainId: "ethereum" }] }),
};

test("AUD-010/130: identity mismatches cannot become labels; explicit empty still can", async (t) => {
  const file = scratch(t);
  const { errors } = await runScript(t, "label-capture", file, { ...mismatchedPairs, empty, positive });
  assertSkipped(errors, mismatchedPairs);
  assert.deepEqual(labels(file).map(({ mint, verdict }) => ({ mint, verdict })), [
    { mint: "empty", verdict: "rug" },
    { mint: "positive", verdict: "survivor" },
  ]);
});

test("AUD-010/130: decay leaves mismatched or incomplete pair identities unchanged", async (t) => {
  const file = scratch(t);
  const before = priorLabels(mismatchedPairs);
  writeFileSync(file, before);
  const { errors } = await runScript(t, "label-decay", file, mismatchedPairs);
  assert.equal(readFileSync(file, "utf8"), before);
  assertSkipped(errors, mismatchedPairs);
});

test("AUD-010: provider failure, timeout, malformed response, mismatch and empty are distinct outcomes", async (t) => {
  const url = new URL("../../../../scripts/label-observation.mjs", import.meta.url);
  const { fetchLaunchObservation } = await import(url.href);
  const cases: Array<[() => Promise<unknown>, string, string | undefined]> = [
    [async () => { throw new Error("synthetic outage"); }, "unavailable", "provider-failure"],
    [async () => Response.json({ pairs: [] }, { status: 503 }), "unavailable", "provider-failure"],
    [async () => Response.json({ pairs: null }), "unavailable", "malformed-response"],
    [async () => new Response("{"), "unavailable", "malformed-response"],
    [async () => Response.json({ pairs: [{ ...measuredPair("A"), chainId: "ethereum" }] }), "unavailable", "mismatch"],
    [async () => new Promise(() => {}), "unavailable", "timeout"],
    [async () => ({ ok: true, json: () => new Promise(() => {}) }), "unavailable", "timeout"],
    [async () => empty(), "empty", undefined],
    [async () => positive("A"), "observed", undefined],
    [async () => Response.json({ pairs: [measuredPair("A")] }), "observed", undefined],
    [async () => Response.json({ pairs: [{ ...measuredPair("A"), baseToken: { address: "B" }, quoteToken: { address: "A" } }] }), "observed", undefined],
  ];
  for (const [reply, status, reason] of cases) {
    const mock = t.mock.method(globalThis, "fetch", reply);
    try {
      const result = await fetchLaunchObservation("A", { timeoutMs: 100 });
      assert.equal(result.status, status);
      if (reason !== undefined) {
        assert.equal(result.reason, reason);
        assert.equal("value" in result, false);
      } else if (status === "empty") {
        assert.deepEqual({ ...result.value, capturedAt: 0 }, {
          mint: "A", capturedAt: 0, liquidityUsd: 0, volume24hUsd: 0, hasPair: false,
        });
      }
    } finally {
      mock.mock.restore();
    }
  }
});
