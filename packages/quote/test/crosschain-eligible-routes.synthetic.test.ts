import { describe, test } from "node:test";
import assert from "node:assert/strict";
import fc from "fast-check";
import type { ClockSampleLimits, QuoteAgeEvidence } from "../src/crosschain-clock-offset.js";
import { selectEligibleCrossChainRoutes } from "../src/crosschain-eligible-routes.js";
import type {
  CrossChainRouteOffer, CrossChainRoutePolicy, EligibleRoute, EligibleRouteSelection, IneligibleRoute,
} from "../src/crosschain-eligible-routes.js";
import { scoreCrossChainRoutes } from "../src/crosschain-route-score.js";
import type { CrossChainRouteCandidate } from "../src/crosschain-route-score.js";
import {
  SOLVER_COMMITMENT_DOMAIN, SOLVER_COMMITMENT_VERSION, solverCommitmentDigest,
} from "../src/crosschain-solver-commitment.js";
import type {
  SolverCommitment, SolverCommitmentTerms, SolverSignatureVerifier,
} from "../src/crosschain-solver-commitment.js";
import type { QuoteValidityEvidence, QuoteValidityLimit } from "../src/crosschain-validity.js";
import type { AssetAmount, AssetIdentity, FeeAmount, FeeWaterfall } from "../src/types.js";

// Synthetic routes, solvers and signatures only. No provider, network, real clock or key is used.
/** 2026-12-28T00:00:00Z in Unix milliseconds. */
const NOW = 1_798_416_000_000;
const MAX_AGE = 2_000;
const SAMPLE_LIMITS: ClockSampleLimits = { minSamples: 1, maxSampleAgeMs: 60_000 };
/** Odd and larger than 2^53. No float can hold it exactly. */
const PAID = 2n ** 53n + 1n;

const paid: AssetIdentity = { chain: "synthetic-base", assetId: "synthetic-usdc-base", decimals: 6 };
const wanted: AssetIdentity = { chain: "synthetic-solana", assetId: "synthetic-usdc-solana", decimals: 9 };
const gas: AssetIdentity = { chain: "synthetic-base", assetId: "synthetic-gas", decimals: 18 };

const of = (asset: AssetIdentity, units: bigint): AssetAmount => ({ asset, units });
const fee = (units: bigint): FeeAmount =>
  ({ amount: of(wanted, units), exactUnits: { numerator: units, denominator: 1n } });

function waterfall(overrides: Partial<FeeWaterfall> = {}): FeeWaterfall {
  return {
    service: fee(0n), creator: fee(0n), restrictedSupport: fee(0n), venueOrLp: fee(30n), provider: fee(20n),
    gas: fee(7n), bridge: fee(50n), spreadOrImpact: fee(4n), financing: fee(0n), ...overrides,
  };
}

function candidate(
  routeId: string, receipt: bigint, overrides: Partial<CrossChainRouteCandidate> = {},
): CrossChainRouteCandidate {
  return {
    routeId, request: { input: of(paid, PAID), outputAsset: wanted }, input: of(paid, PAID),
    minimumReceipt: of(wanted, receipt), waterfall: waterfall(), integratorFeeBps: 0, additionalDebits: [], ...overrides,
  };
}

function terms(
  routeId: string, output: bigint, overrides: Partial<SolverCommitmentTerms> = {},
): SolverCommitmentTerms {
  return {
    version: SOLVER_COMMITMENT_VERSION, domain: SOLVER_COMMITMENT_DOMAIN, solverId: "synthetic-solver",
    quoteHash: "0a".repeat(32), routeId, idempotencyKey: "synthetic-attempt-1", input: of(paid, PAID),
    output: of(wanted, output), recipient: "synthetic-recipient", expiryMs: NOW + 1, ...overrides,
  };
}

/** Stands in for a signature. It fits one solver and one digest. There is no key. */
const signatureOf = (solverId: string, digest: string) => ["synthetic-signature", solverId, digest].join("|");
const signed = (offered: SolverCommitmentTerms): SolverCommitment =>
  ({ terms: offered, signature: signatureOf(offered.solverId, solverCommitmentDigest(offered)) });
const verifySynthetic: SolverSignatureVerifier = ({ solverId, digest, signature }) =>
  signature === signatureOf(solverId, digest);

/**
 * Evidence for exactly this worst-case age at NOW. The one request took 30 ms out and 50 ms back.
 * The source runs 400 ms fast. The greatest possible offset is thus 430 ms.
 */
function aged(worstCaseAgeMs: number): QuoteAgeEvidence {
  return {
    samples: [{ sentAtMs: NOW - 300, sourceAtMs: NOW - 300 + 30 + 400, receivedAtMs: NOW - 220 }],
    quoteSourceAtMs: NOW + 430 - worstCaseAgeMs, nowMs: NOW,
  };
}

/** One fault for each check, in the documented order. Each one touches another part of the offer. */
const FAULTS = [
  ["bark-fee", { check: "route", reason: "bark-fee-nonzero", fields: ["integratorFeeBps"] }],
  ["other-clock", { check: "clock", reason: "clock-mismatch", fields: ["ageEvidence"] }],
  ["expired", { check: "validity", reason: "deadline-reached", fields: [] }],
  ["old", { check: "age", reason: "too-old", fields: [] }],
  ["forged", { check: "commitment", reason: "signature-invalid", fields: ["signature"] }],
  ["uncovered", { check: "binding", reason: "terms-mismatch", fields: ["output"] }],
] as const;
type Fault = typeof FAULTS[number][0];

/**
 * An offer that only just passes. It has 1 ms left and the greatest allowed age. Its solver signed
 * for exactly the minimum receipt. Each fault moves one of these over its limit.
 */
function offer(
  routeId: string, receipt: bigint, faults: readonly Fault[] = [], parts: Partial<CrossChainRouteOffer> = {},
): CrossChainRouteOffer {
  const has = (fault: Fault) => faults.includes(fault);
  const quoteTerms = terms(routeId, has("uncovered") ? receipt - 1n : receipt);
  const commitment = signed(quoteTerms);
  const age = aged(has("old") ? MAX_AGE + 1 : MAX_AGE);
  return {
    candidate: candidate(routeId, receipt, has("bark-fee") ? { integratorFeeBps: 68 } : {}),
    validityLimit: { kind: "unix-ms", deadlineMs: has("expired") ? NOW : NOW + 1 },
    validityEvidence: { kind: "unix-ms", nowMs: NOW },
    ageEvidence: has("other-clock") ? { ...age, nowMs: NOW - 1 } : age,
    commitment: has("forged") ? { ...commitment, signature: "synthetic-forgery" } : commitment,
    quoteTerms, ...parts,
  };
}

/** The solver signed these terms. Bark's own quote states the same ones. */
const agreed = (both: SolverCommitmentTerms): Partial<CrossChainRouteOffer> =>
  ({ commitment: signed(both), quoteTerms: both });

const policy = (overrides: Partial<Record<keyof CrossChainRoutePolicy, unknown>> = {}): CrossChainRoutePolicy => ({
  nowMs: NOW, clockSampleLimits: SAMPLE_LIMITS, maxQuoteAgeMs: MAX_AGE, verifySignature: verifySynthetic, ...overrides,
} as CrossChainRoutePolicy);

const select = (offers: readonly unknown[], rules = policy()): EligibleRouteSelection =>
  selectEligibleCrossChainRoutes(offers as readonly CrossChainRouteOffer[], rules);

/** What a passing `offer(routeId, receipt)` becomes. */
function eligible(routeId: string, receipt: bigint, overrides: Partial<EligibleRoute> = {}): EligibleRoute {
  const both = terms(routeId, receipt);
  return {
    routeId, minimumReceipt: of(wanted, receipt), costComplete: true, unknownFees: [], additionalDebits: [],
    validityHeadroom: { unit: "milliseconds", remaining: 1 }, worstCaseAgeMs: MAX_AGE,
    commitment: {
      status: "verified", reason: "signature-valid", finality: "optimistic_prefunded",
      digest: solverCommitmentDigest(both), terms: both,
    },
    ...overrides,
  };
}

const ids = (routes: readonly { readonly routeId: string | null }[]) => routes.map(({ routeId }) => routeId);

/** The refusal of one offer named "x". The good offer beside it must not notice. */
function refusalOf(bad: unknown, rules = policy()): Omit<IneligibleRoute, "routeId"> {
  const { ranked, refused } = select([bad, offer("keep", 5n)], rules);
  assert.deepEqual(ids(ranked), ["keep"]);
  assert.equal(refused.length, 1);
  const { routeId, ...why } = refused[0];
  assert.equal(routeId, "x");
  return why;
}

/** The ranked form of the only offer. */
function rankedAlone(good: CrossChainRouteOffer, rules = policy()): EligibleRoute {
  const { ranked, refused } = select([good], rules);
  assert.deepEqual(refused, []);
  assert.equal(ranked.length, 1);
  return ranked[0];
}

function permutations<T>(items: readonly T[]): T[][] {
  if (items.length < 2) return [[...items]];
  return items.flatMap((item, at) =>
    permutations([...items.slice(0, at), ...items.slice(at + 1)]).map(rest => [item, ...rest]));
}

function assertDeepFrozen(value: unknown, path = "result"): void {
  if (value === null || typeof value !== "object") return;
  assert.ok(Object.isFrozen(value), path + " is frozen");
  for (const [key, child] of Object.entries(value)) assertDeepFrozen(child, path + "." + key);
}

/** A verifier that notes the route of every question. The digests come from the terms of the offers. */
function recorder(offers: readonly CrossChainRouteOffer[]) {
  const asked: string[] = [];
  const verifySignature: SolverSignatureVerifier = request => {
    asked.push(offers.find(({ quoteTerms }) => solverCommitmentDigest(quoteTerms) === request.digest)!.quoteTerms.routeId);
    return verifySynthetic(request);
  };
  return { asked, rules: policy({ verifySignature }) };
}

describe("an offer that passes every check", () => {
  test("is ranked with its scored route and the evidence that let it in", () => {
    assert.deepEqual(select([offer("a", 900n)]), { ranked: [eligible("a", 900n)], refused: [] });
  });

  test("no offers give an empty selection", () => {
    assert.deepEqual(select([]), { ranked: [], refused: [] });
  });
});

describe("each check alone refuses", () => {
  for (const [fault, expected] of FAULTS) {
    test(fault + " is enough, however good the receipt is", () => {
      assert.deepEqual(refusalOf(offer("x", 10n ** 30n, [fault])), expected);
    });
  }

  test("the first check in the documented order gives the reason", () => {
    // Every later fault is still there. Repairing the reported one reveals the next.
    FAULTS.forEach(([, expected], at) => {
      assert.deepEqual(refusalOf(offer("x", 900n, FAULTS.slice(at).map(([fault]) => fault))), expected);
    });
    assert.deepEqual(ids(select([offer("x", 900n)]).ranked), ["x"]);
  });
});

describe("validity", () => {
  const block = (limit: QuoteValidityLimit, evidence: unknown): Partial<CrossChainRouteOffer> =>
    ({ validityLimit: limit, validityEvidence: evidence as QuoteValidityEvidence });
  const solana = (last: bigint, blockHeight: unknown, cluster = "devnet") => block(
    { kind: "solana-block-height", cluster: "devnet", lastValidBlockHeight: last },
    { kind: "solana-block-height", cluster, blockHeight });
  const evm = (last: bigint, blockNumber: unknown, chainId = 84_532) => block(
    { kind: "evm-block-number", chainId: 84_532, lastValidBlockNumber: last },
    { kind: "evm-block-number", chainId, blockNumber });

  test("a block limit counts in its own unit, and its last block is valid", () => {
    for (const limited of [solana, evm]) {
      assert.deepEqual(rankedAlone(offer("a", 900n, [], limited(700n, 700n))),
        eligible("a", 900n, { validityHeadroom: { unit: "blocks", remaining: 0n } }));
      assert.deepEqual(refusalOf(offer("x", 900n, [], limited(700n, 701n))),
        { check: "validity", reason: "block-limit-passed", fields: [] });
    }
  });

  test("unknown validity refuses, with the reason of the validity module", () => {
    const limit: QuoteValidityLimit = { kind: "unix-ms", deadlineMs: NOW + 1 };
    const cases: readonly (readonly [Partial<CrossChainRouteOffer>, string])[] = [
      [solana(700n, 1n, "mainnet-beta"), "chain-mismatch"], [evm(700n, 1n, 8_453), "chain-mismatch"],
      [solana(700n, "unknown"), "evidence-missing"], [evm(700n, 5), "evidence-malformed"],
      [block(limit, evm(700n, 1n).validityEvidence), "evidence-kind-mismatch"],
      ...[undefined, null, "unknown"].map(none => [block(limit, none), "evidence-missing"] as const),
      ...[7, "valid", {}, { nowMs: NOW }].map(bad => [block(limit, bad), "evidence-malformed"] as const),
    ];
    for (const [parts, reason] of cases) {
      assert.deepEqual(refusalOf(offer("x", 900n, [], parts)), { check: "validity", reason, fields: [] });
    }
  });

  test("a malformed limit refuses its own offer and never throws", () => {
    for (const bad of [
      undefined, null, "unix-ms", {}, { kind: "slot", lastValidSlot: 5n }, { kind: "unix-ms" },
      { kind: "unix-ms", deadlineMs: Math.floor(NOW / 1_000) }, { kind: "unix-ms", deadlineMs: Infinity },
      { kind: "solana-block-height", cluster: "other", lastValidBlockHeight: 5n },
      { kind: "solana-block-height", cluster: "devnet", lastValidBlockHeight: 0n },
      { kind: "evm-block-number", chainId: 0, lastValidBlockNumber: 5n },
      { kind: "evm-block-number", chainId: 56, lastValidBlockNumber: 5 },
    ]) {
      assert.deepEqual(refusalOf(offer("x", 900n, [], { validityLimit: bad as QuoteValidityLimit })),
        { check: "validity", reason: "limit-malformed", fields: [] });
    }
  });
});

describe("quote age", () => {
  test("the limit is inclusive and applies to the worst case", () => {
    assert.equal(rankedAlone(offer("a", 900n, [], { ageEvidence: aged(MAX_AGE) })).worstCaseAgeMs, MAX_AGE);
    assert.equal(rankedAlone(offer("a", 900n, [], { ageEvidence: aged(0) })).worstCaseAgeMs, 0);
    const late = offer("x", 900n, [], { ageEvidence: aged(MAX_AGE + 1) });
    assert.deepEqual(refusalOf(late), { check: "age", reason: "too-old", fields: [] });
    // By its own timestamp this quote looks fresh enough. Its source runs 400 ms fast.
    assert.equal(NOW - (late.ageEvidence.quoteSourceAtMs as number), MAX_AGE + 1 - 430);
    assert.equal(rankedAlone(late, policy({ maxQuoteAgeMs: MAX_AGE + 1 })).worstCaseAgeMs, MAX_AGE + 1);
  });

  test("an unknown age refuses, with the reason of the age module", () => {
    const good = aged(500);
    const [sample] = good.samples;
    const cases: readonly (readonly [unknown, string])[] = [
      [{ ...good, quoteSourceAtMs: "unknown" }, "quote-time-unknown"],
      [{ ...good, samples: [] }, "too-few-samples"], [{ ...good, samples: [null, sample.sentAtMs] }, "too-few-samples"],
      [{ ...good, samples: [{ ...sample, sentAtMs: NOW - 60_001 }] }, "samples-too-old"],
      [{ ...good, samples: [{ ...sample, receivedAtMs: NOW + 1 }] }, "clock-step"],
      [aged(-1), "quote-time-after-current"],
      ...[undefined, null, "unknown", 7, []].map(none => [none, "quote-time-unknown"] as const),
    ];
    for (const [ageEvidence, reason] of cases) {
      assert.deepEqual(refusalOf(offer("x", 900n, [], { ageEvidence: ageEvidence as QuoteAgeEvidence })),
        { check: "age", reason, fields: [] });
    }
  });

  test("the sample limits of the policy apply", () => {
    const two = policy({ clockSampleLimits: { minSamples: 2, maxSampleAgeMs: 60_000 } });
    const short = policy({ clockSampleLimits: { minSamples: 1, maxSampleAgeMs: 299 } });
    assert.deepEqual(select([offer("x", 900n)], two).refused[0],
      { routeId: "x", check: "age", reason: "too-few-samples", fields: [] });
    assert.deepEqual(select([offer("x", 900n)], short).refused[0],
      { routeId: "x", check: "age", reason: "samples-too-old", fields: [] });
  });
});

describe("one clock", () => {
  const unixAt = (nowMs: unknown) => ({ kind: "unix-ms", nowMs }) as QuoteValidityEvidence;
  const agedAt = (nowMs: unknown) => ({ ...aged(500), nowMs }) as QuoteAgeEvidence;
  const farLimit: QuoteValidityLimit = { kind: "unix-ms", deadlineMs: NOW + 60_000 };

  test("a reading taken one millisecond apart is another clock", () => {
    for (const nowMs of [NOW - 1, NOW + 1, NOW / 1_000, Number.NaN]) {
      for (const [parts, fields] of [
        [{ validityEvidence: unixAt(nowMs) }, ["validityEvidence"]], [{ ageEvidence: agedAt(nowMs) }, ["ageEvidence"]],
        [{ validityEvidence: unixAt(nowMs), ageEvidence: agedAt(nowMs) }, ["validityEvidence", "ageEvidence"]],
      ] as const) {
        assert.deepEqual(refusalOf(offer("x", 900n, [], { validityLimit: farLimit, ...parts })),
          { check: "clock", reason: "clock-mismatch", fields });
      }
    }
  });

  test("a clock set back cannot revive an expired quote", () => {
    // Both readings agree with each other. At that time the quote was still valid.
    const revived = offer("x", 900n, ["expired"], { validityEvidence: unixAt(NOW - 1), ageEvidence: agedAt(NOW - 1) });
    assert.equal(refusalOf(revived).check, "clock");
    const then = agreed(terms("x", 900n, { expiryMs: NOW }));
    assert.deepEqual(rankedAlone({ ...revived, ...then }, policy({ nowMs: NOW - 1 })).validityHeadroom,
      { unit: "milliseconds", remaining: 1 });
  });

  test("a missing reading is unknown and not a mismatch", () => {
    for (const none of [undefined, null, "unknown"]) {
      assert.deepEqual(refusalOf(offer("x", 900n, [], { validityEvidence: unixAt(none) })),
        { check: "validity", reason: "evidence-missing", fields: [] });
      assert.deepEqual(refusalOf(offer("x", 900n, [], { ageEvidence: agedAt(none) })),
        { check: "age", reason: "current-time-unknown", fields: [] });
    }
  });

  test("the solver's deadline is read on the policy's clock", () => {
    const ending = (expiryMs: number) => offer("x", 900n, [], agreed(terms("x", 900n, { expiryMs })));
    assert.equal(rankedAlone(ending(NOW + 1)).routeId, "x");
    assert.deepEqual(refusalOf(ending(NOW)), { check: "commitment", reason: "expired", fields: ["expiryMs"] });
  });

  test("the host clock is never asked", t => {
    const now = t.mock.method(Date, "now", () => 0);
    assert.deepEqual(select([offer("a", 900n)]).ranked, [eligible("a", 900n)]);
    assert.equal(now.mock.callCount(), 0);
  });
});

describe("solver commitment", () => {
  test("anything but verified refuses, with the reason of the commitment module", () => {
    const good = terms("x", 900n);
    const other = terms("x", 901n);
    const cases: readonly (readonly [Partial<Record<keyof CrossChainRouteOffer, unknown>>, string, readonly string[]])[] = [
      [{ commitment: undefined }, "malformed", ["terms", "signature"]],
      [{ commitment: { terms: good } }, "malformed", ["signature"]],
      [{ commitment: signed({ ...good, onlyIf: "price holds" } as SolverCommitmentTerms) }, "malformed", ["terms"]],
      [{ quoteTerms: undefined }, "quote-malformed", ["terms"]],
      [{ quoteTerms: { ...good, quoteHash: "0A" } }, "quote-malformed", ["quoteHash"]],
      [{ commitment: signed(other) }, "term-mismatch", ["output"]],
      [{ quoteTerms: other }, "term-mismatch", ["output"]],
      [{ commitment: { terms: good, signature: signed(other).signature } }, "signature-invalid", ["signature"]],
    ];
    for (const [parts, reason, fields] of cases) {
      const bad = offer("x", 900n, [], parts as Partial<CrossChainRouteOffer>);
      assert.deepEqual(refusalOf(bad), { check: "commitment", reason, fields });
    }
  });

  test("a verifier without a clear yes makes no route eligible", () => {
    const answers: readonly (readonly [() => unknown, string, readonly string[]])[] = [
      [() => false, "signature-invalid", ["signature"]],
      [() => { throw new Error("private detail"); }, "verifier-failed", []],
      ...[undefined, 1, "true", {}, Promise.resolve(true)].map(
        answer => [() => answer, "verifier-answer-malformed", []] as const),
    ];
    for (const [verifySignature, reason, fields] of answers) {
      assert.deepEqual(select([offer("b", 5n), offer("a", 9n)], policy({ verifySignature })), {
        ranked: [], refused: ["a", "b"].map(routeId => ({ routeId, check: "commitment", reason, fields })),
      });
    }
  });

  test("the verifier is asked in route order, and only about offers that passed every earlier check", () => {
    const early = FAULTS.map(([fault]) => fault).slice(0, 4);
    const offers = [
      offer("c", 5n), ...early.map(fault => offer("faulty-" + fault, 5n, [fault])), offer("a", 5n),
      offer("twin", 5n), offer("twin", 6n), offer("d", 5n, ["uncovered"]), offer("b", 5n, ["forged"]),
    ];
    for (const order of [offers, [...offers].reverse()]) {
      const { asked, rules } = recorder(offers);
      select(order, rules);
      assert.deepEqual(asked, ["a", "b", "c", "d"]);
    }
  });
});

describe("binding: the signed terms must cover the candidate", () => {
  // The solver signed and Bark's quote agrees. Only the comparison with the candidate can refuse.
  const bound = (overrides: Partial<SolverCommitmentTerms>) => offer("x", 900n, [], agreed(terms("x", 900n, overrides)));
  const uncovered = (...fields: string[]) => ({ check: "binding", reason: "terms-mismatch", fields });

  test("a promise for another route does not count", () => {
    for (const routeId of ["y", "X", "x ", "keep"]) assert.deepEqual(refusalOf(bound({ routeId })), uncovered("routeId"));
  });

  test("the input must be the same to the last unit", () => {
    assert.equal(Number(PAID), Number(PAID - 1n), "a float comparison would call these equal");
    for (const units of [PAID - 1n, PAID + 1n, 1n]) {
      assert.deepEqual(refusalOf(bound({ input: of(paid, units) })), uncovered("input"));
    }
  });

  test("the output must reach the minimum receipt to the last unit", () => {
    const minimum = 2n ** 64n + 1n;
    const promising = (units: bigint) => offer("x", minimum, [], agreed(terms("x", units)));
    assert.equal(Number(minimum), Number(minimum - 1n), "a float comparison would call these equal");
    for (const units of [minimum - 1n, 1n]) assert.deepEqual(refusalOf(promising(units)), uncovered("output"));
    for (const units of [minimum, minimum + 1n, 2n ** 200n]) {
      const { minimumReceipt, commitment } = rankedAlone(promising(units));
      assert.deepEqual([minimumReceipt.units, commitment.terms.output.units], [minimum, units]);
    }
  });

  test("another chain, id or number of decimals is another asset", () => {
    for (const change of [{ chain: "synthetic-other" }, { assetId: "synthetic-usdt" }, { decimals: 7 }]) {
      assert.deepEqual(refusalOf(bound({ input: of({ ...paid, ...change }, PAID) })), uncovered("input"));
      assert.deepEqual(refusalOf(bound({ output: of({ ...wanted, ...change }, 900n) })), uncovered("output"));
    }
  });

  test("all terms at fault are named in a fixed order", () => {
    assert.deepEqual(refusalOf(bound({ routeId: "y", input: of(gas, PAID), output: of(gas, 900n) })),
      uncovered("routeId", "input", "output"));
  });
});

describe("duplicate route ids", () => {
  const duplicate = { routeId: "a", check: "route", reason: "duplicate-route", fields: ["routeId"] };

  test("an ineligible twin still refuses the eligible one, and nobody asks the verifier", () => {
    const twins: unknown[] = [
      ...FAULTS.map(([fault]) => offer("a", 900n, [fault])), offer("a", 900n), { candidate: { routeId: "a" } },
      offer("a", 900n, [], { validityLimit: undefined }),
    ];
    for (const twin of twins) {
      const fresh = offer("a", 900n);
      const { asked, rules } = recorder([fresh]);
      for (const order of permutations([fresh, twin])) {
        assert.deepEqual(select(order, rules), { ranked: [], refused: [duplicate, duplicate] });
      }
      assert.deepEqual(asked, []);
    }
  });

  test("every holder of the id is refused, and others stay ranked", () => {
    const result = select([offer("a", 9n), offer("b", 5n), offer("a", 8n), offer("A", 6n), offer("a", 7n)]);
    assert.deepEqual(result.refused, [duplicate, duplicate, duplicate]);
    assert.deepEqual(ids(result.ranked), ["A", "b"]);
  });
});

describe("ranking", () => {
  test("the order is that of the scorer over the eligible candidates", () => {
    const unknownBridge = { waterfall: waterfall({ bridge: "unknown" }), additionalDebits: [of(gas, 4n)] };
    const offers = [
      offer("tie-b", 50n), offer("low", 49n), offer("tie-a", 50n), offer("best", 2n ** 70n, ["old"]),
      offer("partial", 900n, [], { candidate: candidate("partial", 900n, unknownBridge) }),
    ];
    const result = select(offers);
    assert.deepEqual(ids(result.ranked), ["tie-a", "tie-b", "low", "partial"]);
    assert.deepEqual(ids(result.refused), ["best"]);
    const scored = scoreCrossChainRoutes(offers.filter(each => each.candidate.routeId !== "best").map(each => each.candidate));
    assert.deepEqual(result.ranked.map(({ validityHeadroom: _1, worstCaseAgeMs: _2, commitment: _3, ...route }) => route),
      scored.ranked);
    assert.deepEqual(result.ranked[3], eligible("partial", 900n, {
      costComplete: false, unknownFees: ["bridge"], additionalDebits: [of(gas, 4n)],
    }));
  });

  test("each route keeps its own evidence, and a larger promise does not lift it", () => {
    const result = select([
      offer("a", 5n, [], { ...agreed(terms("a", 10n ** 9n)), ageEvidence: aged(100) }),
      offer("b", 6n, [], { ageEvidence: aged(200) }), offer("c", 7n, [], { ageEvidence: aged(300) }),
    ]);
    assert.deepEqual(result.ranked.map(({ routeId, worstCaseAgeMs, commitment }) =>
      [routeId, worstCaseAgeMs, commitment.terms.routeId, commitment.terms.output.units]),
    [["c", 300, "c", 7n], ["b", 200, "b", 6n], ["a", 100, "a", 10n ** 9n]]);
  });

  /** The user pays one unit less here. The offer agrees with itself in every part. */
  const otherRequest = (routeId: string, faults: readonly Fault[] = []) => {
    const input = of(paid, PAID - 1n);
    return offer(routeId, 900n, faults, {
      candidate: candidate(routeId, 900n, { request: { input, outputAsset: wanted }, input }),
      ...agreed(terms(routeId, 900n, { input })),
    });
  };

  test("eligible offers for different requests are all refused", () => {
    assert.deepEqual(ids(select([otherRequest("odd")]).ranked), ["odd"], "it is fine on its own");
    for (const order of permutations([offer("a", 5n), otherRequest("odd"), offer("b", 6n), offer("late", 7n, ["old"])])) {
      assert.deepEqual(select(order), {
        ranked: [], refused: [
          ...["a", "b"].map(routeId => ({ routeId, check: "route", reason: "request-mismatch", fields: ["request"] })),
          { routeId: "late", check: "age", reason: "too-old", fields: [] },
          { routeId: "odd", check: "route", reason: "request-mismatch", fields: ["request"] },
        ],
      });
    }
  });

  test("an ineligible offer for another request does not disturb the rest", () => {
    const result = select([offer("a", 5n), otherRequest("odd", ["old"]), offer("b", 6n)]);
    assert.deepEqual([ids(result.ranked), ids(result.refused)], [["b", "a"], ["odd"]]);
  });
});

/** One offer for each kind of outcome, with a duplicated id and an offer without one. */
const mixedOffers = (): CrossChainRouteOffer[] => [
  offer("tie-b", 50n), offer("tie-a", 50n), offer("expired", 99n, ["expired"]), offer("twice", 70n),
  offer("twice", 71n, ["forged"]), offer("no-id", 9n, [], { candidate: candidate(" ", 9n) }),
];

describe("complete, independent of order and frozen", () => {
  test("every input order gives the same selection, with each offer in it once", () => {
    const expected = {
      ranked: [eligible("tie-a", 50n), eligible("tie-b", 50n)],
      refused: [
        { routeId: "expired", check: "validity", reason: "deadline-reached", fields: [] },
        { routeId: "twice", check: "route", reason: "duplicate-route", fields: ["routeId"] },
        { routeId: "twice", check: "route", reason: "duplicate-route", fields: ["routeId"] },
        { routeId: null, check: "route", reason: "malformed", fields: ["routeId"] },
      ],
    };
    const orders = permutations(mixedOffers());
    assert.equal(orders.length, 720);
    for (const order of orders) assert.deepEqual(select(order), expected);
  });

  test("refusals and questions follow the route id by code unit, not by locale", () => {
    // Code units: "B" 0042, "a" 0061, "\u00e4" 00e4, the emoji d83d, "\uff5e" ff5e.
    const expected = ["B", "a", "a1", "a10", "a2", "\u00e4", "\u{1f600}", "\uff5e"];
    assert.ok("a".localeCompare("B", "en") < 0, "a locale order would differ");
    const offers = [...expected].reverse().map(routeId => offer(routeId, 5n, ["forged"]));
    const { asked, rules } = recorder(offers);
    assert.deepEqual(ids(select(offers, rules).refused), expected);
    assert.deepEqual(asked, expected);
  });

  test("a verifier that changes its mind still gives one result for every order", () => {
    const results = permutations([offer("a", 5n), offer("b", 6n), offer("c", 7n)]).map(order => {
      let questions = 0;
      return select(order, policy({ verifySignature: () => ++questions !== 2 }));
    });
    for (const result of results) assert.deepEqual([ids(result.ranked), ids(result.refused)], [["c", "a"], ["b"]]);
  });

  test("the result is frozen at every level", () => {
    assertDeepFrozen(select(mixedOffers()));
    assertDeepFrozen(select(FAULTS.map(([fault]) => offer(fault, 5n, [fault]))));
    assertDeepFrozen(select([offer("x", 5n, [], { validityLimit: undefined })]));
    assertDeepFrozen(select([]));
  });

  test("the input is neither changed nor frozen, and a later change of it has no effect", () => {
    const offers = [offer("a", 900n), offer("b", 5n, ["old"])];
    const before = structuredClone(offers);
    const result = select(offers);
    assert.deepEqual(offers, before);
    const copy = structuredClone(result);
    const [first] = offers as unknown as [{ candidate: { minimumReceipt: { units: bigint } }; quoteTerms: { recipient: string } }];
    first.candidate.minimumReceipt.units = 0n;
    first.quoteTerms.recipient = "synthetic-thief";
    offers.length = 0;
    assert.deepEqual(result, copy);
  });
});

describe("data that does not fit the contract", () => {
  test("an offer without a usable route id is refused as nameless", () => {
    const bad = [undefined, null, 7, "a", [], {}, { candidate: null }, offer("x", 9n, [], { candidate: candidate("", 9n) })];
    const sparse = Object.assign(new Array(bad.length + 1), bad);
    const { ranked, refused } = select([offer("a", 9n), ...bad]);
    const nameless = { routeId: null, check: "route", reason: "malformed", fields: ["routeId"] };
    assert.deepEqual([ids(ranked), refused], [["a"], bad.map(() => nameless)]);
    assert.equal(select(sparse).refused.length, bad.length + 1, "a hole in the list counts as an offer");
  });

  test("a malformed candidate keeps the reason and fields of the scorer", () => {
    const broken = { ...candidate("x", 900n), minimumReceipt: 5n, additionalDebits: [undefined] };
    assert.deepEqual(refusalOf(offer("x", 900n, [], { candidate: broken as unknown as CrossChainRouteCandidate })),
      { check: "route", reason: "malformed", fields: ["minimumReceipt", "additionalDebits"] });
    assert.deepEqual(refusalOf(offer("x", 900n, [], { candidate: candidate("x", 0n) })),
      { check: "route", reason: "no-minimum-receipt", fields: ["minimumReceipt"] });
  });

  test("a field that nobody knows is refused, even when it is hard to see", () => {
    const hide = <T extends object>(value: T, key: PropertyKey, enumerable: boolean): T =>
      Object.defineProperty({ ...value }, key, { value: "unknown", enumerable });
    for (const [key, enumerable] of [
      ["solverTip", true], ["solverTip", false], [Symbol("tip"), true], ["__proto__", true],
    ] as const) {
      const priced = candidate("x", 900n, { waterfall: hide(waterfall(), key, enumerable) });
      assert.deepEqual(refusalOf(offer("x", 900n, [], { candidate: priced })),
        { check: "route", reason: "malformed", fields: ["waterfall"] });
      const commitment = { ...signed(terms("x", 900n)), terms: hide(terms("x", 900n), key, enumerable) };
      assert.deepEqual(refusalOf(offer("x", 900n, [], { commitment })),
        { check: "commitment", reason: "malformed", fields: ["terms"] });
    }
  });

  test("hostile depth refuses one offer or is ignored, and never exhausts the stack", () => {
    let deep: unknown = [];
    for (let level = 0; level < 100_000; level += 1) deep = level % 2 === 0 ? { deep } : [deep];
    assert.deepEqual(refusalOf(offer("x", 900n, [], { commitment: deep as SolverCommitment })),
      { check: "commitment", reason: "malformed", fields: ["terms", "signature"] });
    assert.deepEqual(rankedAlone({ ...offer("a", 900n), raw: deep } as CrossChainRouteOffer), eligible("a", 900n));
  });

  test("a list that is no array throws instead of looking empty", () => {
    for (const bad of [undefined, null, {}, "offers", { length: 0 }]) {
      assert.throws(() => select(bad as unknown as unknown[]), TypeError);
    }
  });
});

describe("a malformed policy throws, even without offers", () => {
  const cases: Record<string, readonly unknown[]> = {
    nowMs: [undefined, null, "unknown", 0, Number.NaN, NOW / 1_000, NOW + 0.5, NOW * 1_000, BigInt(NOW), String(NOW)],
    maxQuoteAgeMs: [undefined, null, "unknown", 0, -1, 1.5, Number.NaN, Infinity, 2 ** 53, 5n, "5"],
    clockSampleLimits: [
      undefined, null, {}, { minSamples: 1 }, { maxSampleAgeMs: 5 }, { minSamples: 0, maxSampleAgeMs: 5 },
      { minSamples: 1, maxSampleAgeMs: Infinity },
    ],
  };
  for (const [name, values] of Object.entries(cases)) {
    test(name + " has no default", () => {
      for (const value of values) {
        for (const offers of [[], [offer("a", 5n)]]) {
          assert.throws(() => select(offers, policy({ [name]: value })), RangeError);
        }
      }
    });
  }

  test("verifySignature must be a function", () => {
    for (const verifySignature of [undefined, null, true, "verified", {}]) {
      assert.throws(() => select([], policy({ verifySignature })), TypeError);
    }
  });

  test("a policy that is missing altogether throws", () => {
    for (const none of [undefined, null, 7, "policy", []]) {
      assert.throws(() => selectEligibleCrossChainRoutes([], none as unknown as CrossChainRoutePolicy), RangeError);
    }
  });
});

describe("one reading of the caller's data", () => {
  /** Every field answers truthfully once. Any later read gets a value that no check accepts. */
  function fickle(value: unknown, path: string, reads: string[]): unknown {
    if (Array.isArray(value)) return value.map((item, at) => fickle(item, path + "." + at, reads));
    if (typeof value !== "object" || value === null) return value;
    return Object.defineProperties({}, Object.fromEntries(Object.entries(value).map(([name, child]) => {
      const at = path + "." + name;
      const first = fickle(child, at, reads);
      return [name, {
        enumerable: true,
        get() {
          reads.push(at);
          return reads.indexOf(at) === reads.length - 1 ? first : "changed";
        },
      }];
    })));
  }
  /** Values without children. An empty list counts as one. */
  function leaves(value: unknown): number {
    const children = typeof value === "object" && value !== null ? Object.values(value) : [];
    return children.length === 0 ? 1 : children.reduce<number>((sum, child) => sum + leaves(child), 0);
  }

  test("each field of the offers and the policy is read once", () => {
    const offers = [offer("a", 900n), offer("b", 5n), offer("c", 7n, ["uncovered"])];
    const reads: string[] = [];
    const result = select(fickle(offers, "offers", reads) as unknown[],
      fickle(policy(), "policy", reads) as CrossChainRoutePolicy);
    assert.deepEqual(result, select(offers));
    assert.equal(new Set(reads).size, reads.length, "a field was read twice");
    const parents = reads.filter(at => reads.some(other => other.startsWith(at + ".")));
    assert.equal(reads.length - parents.length, leaves(offers) + leaves(policy()), "a field was not read at all");
  });

  test("a verifier that rewrites the offers cannot change the result", () => {
    const offers = [offer("a", 5n), offer("b", 6n), offer("c", 7n, ["forged"])];
    const verifySignature: SolverSignatureVerifier = request => {
      for (const each of offers as unknown as { candidate: object; commitment: object; quoteTerms: object }[]) {
        Object.assign(each.candidate, { minimumReceipt: of(wanted, 10n ** 9n) });
        Object.assign(each.commitment, { signature: "synthetic-forgery" });
        Object.assign(each.quoteTerms, { recipient: "synthetic-thief" });
      }
      return verifySynthetic(request);
    };
    assert.deepEqual(select(offers, policy({ verifySignature })), select([
      offer("a", 5n), offer("b", 6n), offer("c", 7n, ["forged"]),
    ]));
  });

  test("an error from the caller's own getter comes through unchanged", () => {
    for (const failure of [new Error("synthetic getter failure"), new RangeError("synthetic range failure")]) {
      const throwing = Object.defineProperty({}, "kind", { enumerable: true, get() { throw failure; } });
      for (const part of ["validityLimit", "validityEvidence", "ageEvidence", "commitment"] as const) {
        const bad = offer("x", 5n, [], { [part]: throwing } as Partial<CrossChainRouteOffer>);
        assert.throws(() => select([bad]), error => error === failure);
      }
    }
  });
});

describe("property: agreement with an independent rule", () => {
  // The oracle reads this plain recipe instead of the offer. It shares no code with the selection.
  interface Recipe {
    readonly id: string; readonly receipt: bigint; readonly surplus: bigint; readonly faults: readonly Fault[];
    readonly complete: boolean; readonly otherRequest: boolean; readonly blocksLeft: bigint | null; readonly age: number;
  }
  const recipe: fc.Arbitrary<Recipe> = fc.record({
    id: fc.constantFrom("a", "b", "B", "c", "d", "e", "f", "g"),
    // A narrow band just above the safe integer range. Ties are common, and floats see even more.
    receipt: fc.bigInt({ min: 2n ** 53n, max: 2n ** 53n + 3n }),
    surplus: fc.bigInt({ min: 0n, max: 2n }),
    faults: fc.oneof(
      { weight: 6, arbitrary: fc.constant([]) },
      { weight: 3, arbitrary: fc.constantFrom(...FAULTS).map(([name]) => [name]) },
      { weight: 1, arbitrary: fc.subarray(FAULTS.map(([name]) => name)) },
    ),
    complete: fc.boolean(),
    otherRequest: fc.integer({ min: 0, max: 11 }).map(roll => roll === 0),
    blocksLeft: fc.option(fc.bigInt({ min: 0n, max: 3n }), { nil: null }),
    age: fc.integer({ min: 0, max: MAX_AGE }),
  });

  function build(from: Recipe): CrossChainRouteOffer {
    const base = offer(from.id, from.receipt, from.faults);
    const input = of(paid, from.otherRequest ? 7n : PAID);
    const covering = from.faults.includes("uncovered") ? from.receipt - 1n : from.receipt + from.surplus;
    const both = terms(from.id, covering, { input });
    const { ageEvidence } = from.faults.includes("old") ? base : { ageEvidence: { ...aged(from.age), nowMs: base.ageEvidence.nowMs } };
    // An expired offer keeps its deadline. The others may have a block limit instead.
    const byBlock = from.blocksLeft === null || from.faults.includes("expired") ? {} : {
      validityLimit: { kind: "evm-block-number", chainId: 84_532, lastValidBlockNumber: 700n + from.blocksLeft },
      validityEvidence: { kind: "evm-block-number", chainId: 84_532, blockNumber: 700n },
    } as const;
    return {
      ...base, ...byBlock, ageEvidence, quoteTerms: both,
      candidate: {
        ...base.candidate, request: { input, outputAsset: wanted }, input,
        waterfall: waterfall(from.complete ? {} : { provider: "unknown" }),
      },
      commitment: from.faults.includes("forged") ? { ...signed(both), signature: "synthetic-forgery" } : signed(both),
    };
  }

  test("ranks, evidence and reasons match for shuffled offers", () => {
    const tally: Record<string, number> = {};
    fc.assert(fc.property(
      fc.array(recipe, { maxLength: 7 }).chain(recipes =>
        fc.tuple(fc.constant(recipes), fc.shuffledSubarray(recipes, { minLength: recipes.length }))),
      ([recipes, shuffled]) => {
        const result = select(recipes.map(build));
        assert.deepEqual(select(shuffled.map(build)), result);
        assert.deepEqual([...ids(result.ranked), ...ids(result.refused)].sort(), recipes.map(({ id }) => id).sort());

        const isTwin = ({ id }: Recipe) => recipes.filter(other => other.id === id).length > 1;
        const good = recipes.filter(each => !isTwin(each) && each.faults.length === 0);
        const mixed = good.some(each => each.otherRequest) && good.some(each => !each.otherRequest);
        const expected = (each: Recipe) => {
          if (isTwin(each)) return { check: "route", reason: "duplicate-route", fields: ["routeId"] };
          const first = FAULTS.find(([name]) => each.faults.includes(name));
          if (first !== undefined) return first[1];
          return mixed ? { check: "route", reason: "request-mismatch", fields: ["request"] } : null;
        };
        const beats = (a: Recipe, b: Recipe): boolean => a.complete !== b.complete ? a.complete
          : a.receipt !== b.receipt ? a.receipt > b.receipt : a.id < b.id;
        // Place each route by counting the routes that beat it, instead of sorting.
        assert.equal(result.ranked.length, mixed ? 0 : good.length);
        for (const each of mixed ? [] : good) {
          const route = result.ranked[good.filter(other => beats(other, each)).length];
          assert.deepEqual([route.routeId, route.minimumReceipt.units, route.costComplete, route.worstCaseAgeMs],
            [each.id, each.receipt, each.complete, each.age]);
          assert.deepEqual(route.validityHeadroom, each.blocksLeft === null
            ? { unit: "milliseconds", remaining: 1 } : { unit: "blocks", remaining: each.blocksLeft });
          assert.deepEqual([route.commitment.terms.routeId, route.commitment.terms.output.units],
            [each.id, each.receipt + each.surplus]);
          tally.ranked = (tally.ranked ?? 0) + 1;
        }
        for (const { routeId, ...why } of result.refused) {
          assert.deepEqual(why, expected(recipes.find(({ id }) => id === routeId)!));
          tally[why.reason] = (tally[why.reason] ?? 0) + 1;
        }
      },
    ), { seed: 3709, numRuns: 500 });
    for (const outcome of ["ranked", "duplicate-route", "request-mismatch", ...FAULTS.map(([, { reason }]) => reason)]) {
      assert.ok(tally[outcome] >= 30, "too few cases of " + outcome + ": " + JSON.stringify(tally));
    }
  });
});
