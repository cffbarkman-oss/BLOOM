import { describe, test } from "node:test";
import assert from "node:assert/strict";
import fc from "fast-check";
import { evaluateQuoteValidity } from "../src/crosschain-validity.js";
import type {
  QuoteValidityEvidence, QuoteValidityLimit, QuoteValidityResult, SolanaCluster,
} from "../src/crosschain-validity.js";

// Synthetic heights and times only: no provider, network, clock or key. The chain ids are the public ones.
const BASE = 8453;
const BNB = 56;
const CLUSTERS: readonly SolanaCluster[] = ["mainnet-beta", "devnet", "testnet", "localnet"];
const TWO_53 = 2n ** 53n;
const U64_MAX = 2n ** 64n - 1n;
/** 2026-12-28T00:00:00Z, in both units. */
const SECONDS = 1_798_416_000;
const MS = 1_798_416_000_000;

const solanaLimit = (lastValidBlockHeight: bigint, cluster: SolanaCluster = "devnet"): QuoteValidityLimit =>
  ({ kind: "solana-block-height", cluster, lastValidBlockHeight });
const evmLimit = (lastValidBlockNumber: bigint, chainId = BASE): QuoteValidityLimit =>
  ({ kind: "evm-block-number", chainId, lastValidBlockNumber });
const clockLimit = (deadlineMs: number): QuoteValidityLimit => ({ kind: "unix-ms", deadlineMs });

const solanaAt = (blockHeight: bigint | "unknown", cluster: SolanaCluster = "devnet"): QuoteValidityEvidence =>
  ({ kind: "solana-block-height", cluster, blockHeight });
const evmAt = (blockNumber: bigint | "unknown", chainId = BASE): QuoteValidityEvidence =>
  ({ kind: "evm-block-number", chainId, blockNumber });
const clockAt = (nowMs: number | "unknown"): QuoteValidityEvidence => ({ kind: "unix-ms", nowMs });

const blocks = (remaining: bigint) => ({ unit: "blocks", remaining }) as const;
const milliseconds = (remaining: number) => ({ unit: "milliseconds", remaining }) as const;
const unknown = (reason: string) => ({ status: "unknown", reason, headroom: "unknown" });

/** Caller data that does not fit the types. */
const badLimit = (value: unknown): QuoteValidityLimit => value as QuoteValidityLimit;
const badEvidence = (value: unknown): QuoteValidityEvidence => value as QuoteValidityEvidence;

/** One limit per variant, with a matching observation well inside it. */
const pairs: readonly (readonly [name: string, limit: QuoteValidityLimit, evidence: QuoteValidityEvidence])[] = [
  ["solana", solanaLimit(500n), solanaAt(400n)],
  ["evm", evmLimit(500n), evmAt(400n)],
  ["clock", clockLimit(MS), clockAt(MS - 400)],
];

describe("the exact limit", () => {
  for (const [name, limit, at] of [
    ["solana block height", solanaLimit(500n), solanaAt],
    ["evm block number", evmLimit(500n), evmAt],
  ] as const) {
    test(name + ": the last valid block itself is still valid", () => {
      assert.deepEqual(evaluateQuoteValidity(limit, at(499n)),
        { status: "valid", reason: "within-limit", headroom: blocks(1n) });
      assert.deepEqual(evaluateQuoteValidity(limit, at(500n)),
        { status: "valid", reason: "within-limit", headroom: blocks(0n) });
      assert.deepEqual(evaluateQuoteValidity(limit, at(501n)),
        { status: "expired", reason: "block-limit-passed", headroom: blocks(-1n) });
    });
  }

  test("unix deadline: the deadline itself is already expired", () => {
    assert.deepEqual(evaluateQuoteValidity(clockLimit(MS), clockAt(MS - 1)),
      { status: "valid", reason: "within-limit", headroom: milliseconds(1) });
    assert.deepEqual(evaluateQuoteValidity(clockLimit(MS), clockAt(MS)),
      { status: "expired", reason: "deadline-reached", headroom: milliseconds(0) });
    assert.deepEqual(evaluateQuoteValidity(clockLimit(MS), clockAt(MS + 1)),
      { status: "expired", reason: "deadline-reached", headroom: milliseconds(-1) });
  });

  for (const [name, limitOf, at] of [["solana", solanaLimit, solanaAt], ["evm", evmLimit, evmAt]] as const) {
    test(name + ": heights that a float cannot tell apart stay one block apart", () => {
      assert.equal(Number(TWO_53), Number(TWO_53 + 1n), "the two heights are equal as floats");
      assert.deepEqual(evaluateQuoteValidity(limitOf(TWO_53), at(TWO_53 + 1n)),
        { status: "expired", reason: "block-limit-passed", headroom: blocks(-1n) });
      assert.deepEqual(evaluateQuoteValidity(limitOf(TWO_53 + 1n), at(TWO_53)),
        { status: "valid", reason: "within-limit", headroom: blocks(1n) });
    });

    test(name + ": the whole u64 range gives an exact headroom", () => {
      assert.deepEqual(evaluateQuoteValidity(limitOf(U64_MAX), at(1n)),
        { status: "valid", reason: "within-limit", headroom: blocks(18_446_744_073_709_551_614n) });
      assert.deepEqual(evaluateQuoteValidity(limitOf(1n), at(U64_MAX)),
        { status: "expired", reason: "block-limit-passed", headroom: blocks(-18_446_744_073_709_551_614n) });
    });
  }
});

describe("evidence from another chain decides nothing", () => {
  test("a Base block never answers a BNB limit, whatever its number", () => {
    for (const height of [1n, 499n, 500n, 501n, U64_MAX]) {
      assert.deepEqual(evaluateQuoteValidity(evmLimit(500n, BNB), evmAt(height, BASE)), unknown("chain-mismatch"));
      assert.deepEqual(evaluateQuoteValidity(evmLimit(500n, BASE), evmAt(height, BNB)), unknown("chain-mismatch"));
    }
    assert.equal(evaluateQuoteValidity(evmLimit(500n, BNB), evmAt(499n, BNB)).status, "valid");
  });

  test("a height from one Solana cluster answers for that cluster only", () => {
    for (const asked of CLUSTERS) {
      for (const seen of CLUSTERS) {
        const result = evaluateQuoteValidity(solanaLimit(500n, asked), solanaAt(499n, seen));
        assert.deepEqual(result, asked === seen
          ? { status: "valid", reason: "within-limit", headroom: blocks(1n) } : unknown("chain-mismatch"));
      }
    }
  });

  test("every pairing of different kinds is unknown and names the mismatch", () => {
    const reasons = pairs.map(([limitName, limit]) => pairs.map(([evidenceName, , evidence]) => {
      const { status, reason } = evaluateQuoteValidity(limit, evidence);
      return limitName + " <- " + evidenceName + ": " + status + ", " + reason;
    }));
    assert.deepEqual(reasons, [
      ["solana <- solana: valid, within-limit", "solana <- evm: unknown, chain-mismatch", "solana <- clock: unknown, evidence-kind-mismatch"],
      ["evm <- solana: unknown, chain-mismatch", "evm <- evm: valid, within-limit", "evm <- clock: unknown, evidence-kind-mismatch"],
      ["clock <- solana: unknown, evidence-kind-mismatch", "clock <- evm: unknown, evidence-kind-mismatch", "clock <- clock: valid, within-limit"],
    ]);
  });
});

describe("seconds never pass as milliseconds", () => {
  test("a deadline in Unix seconds throws", () => {
    assert.throws(() => evaluateQuoteValidity(clockLimit(SECONDS), clockAt(MS)),
      { name: "RangeError", message: /deadlineMs must be whole Unix milliseconds, never seconds/ });
  });

  test("a clock reading in Unix seconds is unknown instead of decades of headroom", () => {
    assert.deepEqual(evaluateQuoteValidity(clockLimit(MS), clockAt(SECONDS)), unknown("evidence-malformed"));
  });

  test("microseconds are refused on both sides", () => {
    assert.throws(() => evaluateQuoteValidity(clockLimit(MS * 1000), clockAt(MS)), RangeError);
    assert.deepEqual(evaluateQuoteValidity(clockLimit(MS), clockAt(MS * 1000)), unknown("evidence-malformed"));
  });

  test("the accepted range starts right after the last second of the year 9999", () => {
    const lastSecond = Date.UTC(9999, 11, 31, 23, 59, 59) / 1000;
    const lastMs = Date.UTC(9999, 11, 31, 23, 59, 59, 999);
    assert.throws(() => evaluateQuoteValidity(clockLimit(lastSecond), clockAt(MS)), RangeError);
    assert.throws(() => evaluateQuoteValidity(clockLimit(lastMs + 1), clockAt(MS)), RangeError);
    assert.deepEqual(evaluateQuoteValidity(clockLimit(MS), clockAt(lastSecond)), unknown("evidence-malformed"));
    assert.deepEqual(evaluateQuoteValidity(clockLimit(MS), clockAt(lastMs + 1)), unknown("evidence-malformed"));
    assert.deepEqual(evaluateQuoteValidity(clockLimit(lastMs), clockAt(lastSecond + 1)),
      { status: "valid", reason: "within-limit", headroom: milliseconds(lastMs - lastSecond - 1) });
    assert.deepEqual(evaluateQuoteValidity(clockLimit(lastSecond + 1), clockAt(lastMs)),
      { status: "expired", reason: "deadline-reached", headroom: milliseconds(lastSecond + 1 - lastMs) });
  });
});

describe("a malformed limit throws a RangeError", () => {
  const badBlocks: readonly unknown[] = [undefined, null, "unknown", 0n, -1n, U64_MAX + 1n, 500, "500", {}, [500n]];
  const badTimes: readonly unknown[] = [undefined, null, "unknown", 0, -MS, MS + 0.5, NaN, Infinity, -Infinity, String(MS), BigInt(MS), {}];
  const badChainIds: readonly unknown[] = [undefined, null, "unknown", 0, -1, 1.5, NaN, Infinity, 2 ** 53, "8453", 8453n, "eip155:8453"];
  const badClusters: readonly unknown[] = [undefined, null, "unknown", "", "mainnet", "Devnet", "solana:devnet", 0, ["devnet"]];
  const [solana, evm, clock] = pairs.map(([, limit]) => limit);

  for (const [field, limit, values] of [
    ["lastValidBlockHeight", solana, badBlocks], ["cluster", solana, badClusters],
    ["lastValidBlockNumber", evm, badBlocks], ["chainId", evm, badChainIds],
    ["deadlineMs", clock, badTimes],
  ] as const) {
    test(field + " outside its contract", () => {
      for (const value of values) {
        const limitWithValue = badLimit({ ...limit, [field]: value });
        // The limit is judged first, so good, bad and missing evidence all give the same error.
        for (const evidence of [...pairs.map(([, , good]) => good), "unknown" as const, undefined, badEvidence(7)]) {
          assert.throws(() => evaluateQuoteValidity(limitWithValue, evidence),
            { name: "RangeError", message: new RegExp("limit " + field + " must") }, field + " = " + String(value));
        }
      }
    });
  }

  test("no limit, or a kind that is not known", () => {
    for (const limit of [
      undefined, null, "unknown", 500n, MS, [], {}, { lastValidBlockHeight: 500n }, () => clock,
      { ...solana, kind: "slot" }, { ...evm, kind: "EVM-BLOCK-NUMBER" }, { ...clock, kind: "unix-seconds" },
      { ...evm, kind: ["evm-block-number"] },
    ]) {
      assert.throws(() => evaluateQuoteValidity(badLimit(limit), solanaAt(1n)), { name: "RangeError", message: /limit kind must be/ });
    }
  });

  test("evidence passed as the limit, which would turn the verdict around", () => {
    for (const [, limit, evidence] of pairs) {
      // @ts-expect-error The two arguments are different types on purpose.
      assert.throws(() => evaluateQuoteValidity(evidence, limit), RangeError);
    }
  });
});

describe("missing or malformed evidence is unknown", () => {
  test("no evidence at all", () => {
    for (const [, limit] of pairs) {
      for (const none of ["unknown", undefined, null] as const) {
        assert.deepEqual(evaluateQuoteValidity(limit, none), unknown("evidence-missing"));
      }
    }
  });

  for (const [name, field, malformed] of [
    ["solana", "blockHeight", [0n, -1n, U64_MAX + 1n, 400, "400", {}, true]],
    ["evm", "blockNumber", [0n, -1n, U64_MAX + 1n, 400, "0x190", {}, true]],
    ["clock", "nowMs", [0, -MS, MS - 0.5, NaN, Infinity, -Infinity, String(MS - 1), BigInt(MS - 1), {}, true]],
  ] as const) {
    const [, limit, evidence] = pairs.find(([pair]) => pair === name)!;

    test(name + ": the right source without a value", () => {
      for (const absent of ["unknown", undefined, null]) {
        assert.deepEqual(evaluateQuoteValidity(limit, badEvidence({ ...evidence, [field]: absent })), unknown("evidence-missing"));
      }
      const { [field]: _dropped, ...rest } = evidence as unknown as Record<string, unknown>;
      assert.deepEqual(evaluateQuoteValidity(limit, badEvidence(rest)), unknown("evidence-missing"));
    });

    test(name + ": a value of the wrong type or range", () => {
      for (const value of malformed) {
        assert.deepEqual(evaluateQuoteValidity(limit, badEvidence({ ...evidence, [field]: value })),
          unknown("evidence-malformed"), field + " = " + String(value));
      }
    });
  }

  test("a chain tag that is absent or not usable", () => {
    for (const chainId of [undefined, null, "unknown", 0, -BASE, 1.5, NaN, "8453", 8453n]) {
      assert.deepEqual(evaluateQuoteValidity(evmLimit(500n), badEvidence({ ...evmAt(400n), chainId })),
        unknown("evidence-malformed"), "chainId = " + String(chainId));
    }
    for (const cluster of [undefined, null, "unknown", "", "mainnet", "DEVNET", ["devnet"]]) {
      assert.deepEqual(evaluateQuoteValidity(solanaLimit(500n), badEvidence({ ...solanaAt(400n), cluster })),
        unknown("evidence-malformed"), "cluster = " + String(cluster));
    }
  });

  test("something that is no evidence", () => {
    for (const [, limit, evidence] of pairs) {
      for (const value of [7, 400n, MS, "", "valid", true, [], {}, { ...evidence, kind: undefined }, { ...evidence, kind: "slot" }, () => evidence]) {
        assert.deepEqual(evaluateQuoteValidity(limit, badEvidence(value)), unknown("evidence-malformed"));
      }
    }
  });

  test("the first reason in the documented order wins", () => {
    const limit = evmLimit(500n);
    const cases: readonly (readonly [unknown, string])[] = [
      [{ kind: "slot", chainId: 0, blockNumber: 0n }, "evidence-malformed"],
      [{ kind: "unix-ms", nowMs: SECONDS }, "evidence-kind-mismatch"],
      [{ kind: "solana-block-height", cluster: "nowhere", blockHeight: 0n }, "chain-mismatch"],
      [{ kind: "evm-block-number", chainId: 0, blockNumber: "unknown" }, "evidence-malformed"],
      [{ kind: "evm-block-number", chainId: BNB, blockNumber: "unknown" }, "chain-mismatch"],
      [{ kind: "evm-block-number", chainId: BNB, blockNumber: 0n }, "chain-mismatch"],
      [{ kind: "evm-block-number", chainId: BASE, blockNumber: "unknown" }, "evidence-missing"],
      [{ kind: "evm-block-number", chainId: BASE, blockNumber: 0n }, "evidence-malformed"],
    ];
    for (const [evidence, reason] of cases) {
      assert.deepEqual(evaluateQuoteValidity(limit, badEvidence(evidence)), unknown(reason));
    }
  });
});

describe("the evaluation is pure", () => {
  test("results are frozen all the way down", () => {
    const results: readonly QuoteValidityResult[] = [
      ...pairs.map(([, limit, evidence]) => evaluateQuoteValidity(limit, evidence)),
      evaluateQuoteValidity(solanaLimit(500n), solanaAt(501n)),
      evaluateQuoteValidity(clockLimit(MS), clockAt(MS)),
      evaluateQuoteValidity(clockLimit(MS), "unknown"),
    ];
    assert.deepEqual(results.map(({ status }) => status), ["valid", "valid", "valid", "expired", "expired", "unknown"]);
    for (const result of results) {
      assert.ok(Object.isFrozen(result));
      assert.ok(Object.isFrozen(result.headroom));
    }
  });

  test("the system clock has no influence, and frozen inputs are enough", t => {
    t.mock.timers.enable({ apis: ["Date"], now: 0 });
    const evaluateAll = () => pairs.map(([, limit, evidence]) => evaluateQuoteValidity(Object.freeze(limit), Object.freeze(evidence)));
    const before = evaluateAll();
    t.mock.timers.setTime(MS * 2);
    assert.deepEqual(evaluateAll(), before);
  });

  test("each field is read once, so a changing getter gets a single steady verdict", () => {
    const reads: string[] = [];
    // Gives the listed value at the first read and a value with the opposite verdict later.
    const shifting = (side: string, first: Record<string, unknown>, later: Record<string, unknown>): unknown =>
      Object.defineProperties({}, Object.fromEntries(Object.keys(first).map(key => [key, {
        get() {
          const seen = reads.includes(side + "." + key);
          reads.push(side + "." + key);
          return seen ? later[key] : first[key];
        },
      }])));
    for (const [first, later, expected] of [
      [
        [{ ...evmLimit(500n) }, { ...evmAt(501n) }], [{ ...evmLimit(900n, BNB) }, { ...evmAt(1n, BNB) }],
        { status: "expired", reason: "block-limit-passed", headroom: blocks(-1n) },
      ],
      [
        [{ ...solanaLimit(500n) }, { ...solanaAt(501n) }], [{ ...solanaLimit(900n, "testnet") }, { ...solanaAt(1n, "testnet") }],
        { status: "expired", reason: "block-limit-passed", headroom: blocks(-1n) },
      ],
      [
        [{ ...clockLimit(MS) }, { ...clockAt(MS) }], [{ ...clockLimit(MS + 9) }, { ...clockAt(MS - 9) }],
        { status: "expired", reason: "deadline-reached", headroom: milliseconds(0) },
      ],
    ] as const) {
      reads.length = 0;
      const limit = badLimit(shifting("limit", first[0], later[0]));
      const evidence = badEvidence(shifting("evidence", first[1], later[1]));
      assert.deepEqual(evaluateQuoteValidity(limit, evidence), expected);
      assert.deepEqual([...reads].sort(), [
        ...Object.keys(first[0]).map(key => "limit." + key), ...Object.keys(first[1]).map(key => "evidence." + key),
      ].sort());
    }
  });
});

describe("property: agreement with an independent rule", () => {
  test("only matching evidence decides, and the headroom is exact", () => {
    // Each source builds its own limit and observation from a position. The oracle sees only the
    // sources and the two offsets. It shares no code with the evaluation.
    const chains = [
      { limit: (at: bigint) => solanaLimit(at, "mainnet-beta"), seen: (at: bigint) => solanaAt(at, "mainnet-beta") },
      { limit: (at: bigint) => solanaLimit(at, "devnet"), seen: (at: bigint) => solanaAt(at, "devnet") },
      { limit: (at: bigint) => evmLimit(at, BASE), seen: (at: bigint) => evmAt(at, BASE) },
      { limit: (at: bigint) => evmLimit(at, BNB), seen: (at: bigint) => evmAt(at, BNB) },
      { limit: (at: bigint) => clockLimit(Number(at)), seen: (at: bigint) => clockAt(Number(at)) },
    ];
    const CLOCK = chains.length - 1;
    const tally = { valid: 0, expired: 0, unknown: 0 };
    fc.assert(fc.property(
      fc.nat(CLOCK), fc.nat(CLOCK), fc.boolean(), fc.bigInt({ min: 0n, max: 3n }), fc.bigInt({ min: 0n, max: 3n }), fc.boolean(),
      (limitSource, otherSource, same, limitOffset, seenOffset, large) => {
        const seenSource = same ? limitSource : otherSource;
        // Block positions sit near 500 or 2^53. Clock positions sit near the present.
        const start = limitSource === CLOCK || seenSource === CLOCK ? BigInt(MS) : large ? TWO_53 : 500n;
        const result = evaluateQuoteValidity(
          chains[limitSource].limit(start + limitOffset), chains[seenSource].seen(start + seenOffset));
        tally[result.status] += 1;
        if (limitSource !== seenSource) {
          const kinds = limitSource === CLOCK || seenSource === CLOCK;
          assert.deepEqual(result, unknown(kinds ? "evidence-kind-mismatch" : "chain-mismatch"));
          return;
        }
        const left = limitOffset - seenOffset;
        const ended = limitSource === CLOCK ? left <= 0n : left < 0n;
        assert.deepEqual(result, {
          status: ended ? "expired" : "valid",
          reason: !ended ? "within-limit" : limitSource === CLOCK ? "deadline-reached" : "block-limit-passed",
          headroom: limitSource === CLOCK ? milliseconds(Number(left)) : blocks(left),
        });
      },
    ), { seed: 1809, numRuns: 2_000 });
    assert.ok(tally.valid > 300 && tally.expired > 300 && tally.unknown > 300, "all outcomes are covered: " + JSON.stringify(tally));
  });
});
