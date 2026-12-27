import assert from "node:assert/strict";
import { test } from "node:test";
import { inspect } from "node:util";
import fc from "fast-check";
import {
  RouteQuoteService, type PreviewNetwork, type RouteQuotePreview, type RouteQuoteRequest, type VenueQuoteObservation,
} from "../src/index.js";
import { synthetic as fixture, tools } from "./fixtures/domain.synthetic.js";

// Synthetic and offline. `routes.ts` exports no functions: every preview rule is reached through
// `RouteQuoteService.preview`. A preview never says a quote is usable. It reports each venue term as
// observed, unknown (not reported) or unavailable (reported but not publishable).
const NETWORKS: readonly PreviewNetwork[] = ["simulation", "devnet", "localnet"];
const FEE_FIELDS = ["feeBps", "feeMint", "signatureFeeLamports", "prioritizationFeeLamports", "rentFeeLamports"] as const;
const EXPIRY_FIELDS = ["expiresAt", "lastValidBlockHeight"] as const;
const FIELDS = [...FEE_FIELDS, ...EXPIRY_FIELDS];
type Field = typeof FIELDS[number];
type Terms = Partial<Record<Field, unknown>>;

const U64_MAX = 2n ** 64n - 1n;
const observedAt = fixture.context.observedAt;
const lamports = {
  valid: [0n, 5_000n, 9_007_199_254_740_993n, U64_MAX],
  malformed: [-1n, -U64_MAX, 0, 5_000, 1.5, "5000", true, {}, []],
};
/** `malformed` is plain data of the wrong type, sign or range for its field. */
const SAMPLES: Readonly<Record<Field, { readonly valid: readonly unknown[]; readonly malformed: readonly unknown[] }>> = {
  feeBps: { valid: [0, 1, 10_000], malformed: [-1, -0.5, 0.5, 10_001, 2 ** 53, "25", 25n, true, {}, []] },
  feeMint: {
    valid: ["F", "SyntheticFeeMint", "m".repeat(128)],
    malformed: ["Synthetic Fee", " SyntheticFeeMint", "SyntheticFeeMint ", "m".repeat(129), 7, 7n, true, {}, []],
  },
  signatureFeeLamports: lamports,
  prioritizationFeeLamports: lamports,
  rentFeeLamports: lamports,
  expiresAt: {
    valid: [0, observedAt - 1, observedAt + 60],
    malformed: [-1, -0.5, "1800000000", "2027-01-15T08:00:00.000Z", 1_800_000_000n, true, {}, []],
  },
  lastValidBlockHeight: lamports,
};
/** No field may publish these: not finite plain data, or blank text. */
const UNPUBLISHABLE: readonly unknown[] = [Number.NaN, Infinity, -Infinity, "", " \t", new Date(0), () => 1, new Number(3)];

const group = (terms: Terms, names: readonly Field[]): Terms =>
  Object.fromEntries(Object.entries(terms).filter(([name]) => names.includes(name as Field)));
const report = (terms: Terms, quote: object = { outAmount: 5n }, request: unknown = { ...fixture.request }): VenueQuoteObservation => ({
  state: "observed", context: fixture.context,
  value: { request, quote, fees: group(terms, FEE_FIELDS), expiry: group(terms, EXPIRY_FIELDS) },
}) as VenueQuoteObservation;
const previewOf = (observation: unknown, request: RouteQuoteRequest = fixture.request): Promise<RouteQuotePreview> =>
  new RouteQuoteService({ quote: async () => observation as VenueQuoteObservation }, tools).preview(request);

const termsOf = (preview: RouteQuotePreview) => ({ ...preview.fees, ...preview.expiry });
const shown = (preview: RouteQuotePreview, field: Field) => {
  const { state, value } = termsOf(preview)[field];
  return { state, value };
};
const allValid = (): Record<Field, unknown> =>
  Object.fromEntries(FIELDS.map(field => [field, SAMPLES[field].valid[1]])) as Record<Field, unknown>;

/** No reported value survives, and nothing missing reads as zero. */
function assertNothingObserved(preview: RouteQuotePreview, state: "unknown" | "unavailable", name: string): void {
  assert.equal(preview.state, state, name);
  assert.deepEqual(preview.request, fixture.request, name);
  for (const entry of [...Object.values(preview.quote), ...Object.values(termsOf(preview))])
    assert.deepEqual([entry.state, entry.value], [state, null], name);
}
function deepFreeze<T>(value: T): T {
  if (typeof value === "object" && value !== null) Object.values(Object.freeze(value)).forEach(deepFreeze);
  return value;
}

test("each preview network reaches the venue unchanged and needs an exact echo back", async () => {
  const echoes: readonly unknown[] = [...NETWORKS, "mainnet", "mainnet-beta", "Devnet", "", null, undefined, ["devnet"]];
  for (const network of NETWORKS) {
    const request = { ...fixture.request, network };
    for (const echoed of echoes) {
      const seen: RouteQuoteRequest[] = [];
      const service = new RouteQuoteService({ quote: async asked => {
        seen.push(asked);
        return report(allValid(), undefined, { ...asked, network: echoed });
      } }, tools);
      const preview = await service.preview(request);
      const name = `${network} echoed as ${inspect(echoed)}`;
      assert.deepEqual(seen, [request], name);
      assert.deepEqual(preview.request, request, name);
      assert.equal(preview.state, echoed === network ? "observed" : "unavailable", name);
      assert.equal(preview.quote.outAmount.value, echoed === network ? 5n : null, name);
      assert.equal(preview.fees.feeBps.value, echoed === network ? 1 : null, name);
    }
  }
});

test("any other network value is refused before the venue is asked", async () => {
  let calls = 0;
  const service = new RouteQuoteService({ quote: async () => { calls++; return report(allValid()); } }, tools);
  const refusal = { name: "MarketInputError", message: "Invalid route preview request" };
  const others: readonly unknown[] = [
    "mainnet", "mainnet-beta", "testnet", "solana", "solana-mainnet", "solana-devnet", "ethereum", "base", "base-sepolia",
    "bsc", "bsc-testnet", "DEVNET", "devnet\n", "\u200bdevnet", "\uff44\uff45\uff56\uff4e\uff45\uff54", "d\u0435vnet", "simulation,devnet",
    "0", "constructor", "__proto__",
    // Each of these reads as an accepted name once it is turned into text.
    ["devnet"], [["localnet"]], new String("simulation"), { toString: () => "devnet" },
    0, 1, true, false, Number.NaN, 0n, Symbol("devnet"), () => "devnet",
  ];
  for (const network of others)
    await assert.rejects(service.preview({ ...fixture.request, network } as RouteQuoteRequest), refusal, inspect(network));
  await fc.assert(fc.asyncProperty(fc.oneof(fc.string(), fc.anything()), async network => {
    fc.pre(!NETWORKS.includes(network as PreviewNetwork));
    await assert.rejects(service.preview({ ...fixture.request, network } as RouteQuoteRequest), refusal);
  }), { seed: 300101, numRuns: 200 });
  assert.equal(calls, 0);
});

test("a network that changes between reads cannot become mainnet", async () => {
  const flipping = (first: string, later: string) => {
    const reads = { count: 0 };
    const request = Object.defineProperty({ ...fixture.request }, "network", {
      enumerable: true, get: () => reads.count++ === 0 ? first : later,
    }) as RouteQuoteRequest;
    return { reads, request };
  };
  const seen: string[] = [];
  const service = new RouteQuoteService({ quote: async asked => {
    seen.push(asked.network);
    return report({}, undefined, asked);
  } }, tools);
  const accepted = flipping("devnet", "mainnet");
  const preview = await service.preview(accepted.request);
  assert.equal(preview.request.network, "devnet");
  assert.equal(preview.state, "observed");
  assert.equal(accepted.reads.count, 1);
  await assert.rejects(service.preview(flipping("mainnet", "devnet").request), { name: "MarketInputError" });
  assert.deepEqual(seen, ["devnet"]);
});

test("a venue that rewrites its copy of the request cannot move the preview", async () => {
  const previewWith = (echo: (asked: RouteQuoteRequest) => unknown) => new RouteQuoteService({ quote: async asked => {
    Object.assign(asked, { network: "mainnet", amount: 1n });
    return report(allValid(), undefined, echo(asked));
  } }, tools).preview(fixture.request);
  assertNothingObserved(await previewWith(asked => asked), "unavailable", "rewritten echo");
  const original = await previewWith(() => ({ ...fixture.request }));
  assert.equal(original.state, "observed");
  assert.deepEqual(original.request, fixture.request);
});

test("a fee or expiry term the venue leaves out is unknown, never zero", async () => {
  for (const missing of FIELDS) {
    const { [missing]: _omitted, ...rest } = allValid();
    for (const terms of [rest, { ...rest, [missing]: undefined }, { ...rest, [missing]: null }] as Terms[]) {
      const preview = await previewOf(report(terms));
      assert.equal(preview.state, "observed", missing);
      for (const field of FIELDS)
        assert.deepEqual(shown(preview, field), field === missing ? { state: "unknown", value: null }
          : { state: "observed", value: terms[field] }, `${missing} missing: ${field}`);
    }
  }
  const base = report({}) as Extract<VenueQuoteObservation, { state: "observed" }>;
  for (const absent of [undefined, null, {}]) {
    const value = { ...base.value, fees: absent, expiry: absent };
    const preview = await previewOf({ ...base, value });
    assert.equal(preview.quote.outAmount.value, 5n);
    for (const field of FIELDS) assert.deepEqual(shown(preview, field), { state: "unknown", value: null }, field);
    assertNothingObserved(await previewOf({ ...base, value: { ...value, quote: {} } }), "unknown", "nothing reported");
  }
});

test("valid fee and expiry boundaries are published to the last unit", async () => {
  for (const field of FIELDS) {
    for (const value of SAMPLES[field].valid) {
      const preview = await previewOf(report({ [field]: value }, {}));
      const name = `${field} ${inspect(value)}`;
      assert.equal(preview.state, "observed", name);
      for (const other of FIELDS)
        assert.deepEqual(shown(preview, other), other === field ? { state: "observed", value } : { state: "unknown", value: null }, name);
      const { source, observedAt: at, coverage } = termsOf(preview)[field];
      assert.deepEqual({ source, observedAt: at, coverage },
        { source: fixture.context.source, observedAt, coverage: fixture.context.coverage }, name);
    }
  }
});

test("one negative or malformed term withdraws the whole report, output included", async () => {
  for (const field of FIELDS) {
    for (const value of SAMPLES[field].malformed) {
      const preview = await previewOf(report({ ...allValid(), [field]: value }));
      assertNothingObserved(preview, "unavailable", `${field} ${inspect(value)}`);
    }
  }
});

test("a non-finite or unpublishable term is itself unavailable, never a number", async () => {
  for (const field of FIELDS) {
    for (const value of UNPUBLISHABLE) {
      const name = `${field} ${inspect(value)}`;
      const terms: Terms = { ...allValid(), [field]: value };
      const preview = await previewOf(report(terms));
      for (const other of FIELDS)
        assert.deepEqual(shown(preview, other), other === field ? { state: "unavailable", value: null }
          : { state: "observed", value: terms[other] }, name);
      // With nothing else reported, the preview as a whole is unavailable, not unknown.
      const alone = await previewOf(report({ [field]: value }, {}));
      assert.equal(alone.state, "unavailable", name);
      assert.deepEqual(shown(alone, field), { state: "unavailable", value: null }, name);
    }
  }
});

test("an expired quote keeps its venue expiry at any host time", async t => {
  // The source documents an already past expiry as an observation. It adds no freshness conclusion.
  for (const expiresAt of [0, observedAt - 1, observedAt, observedAt + 60]) {
    const previews: RouteQuotePreview[] = [];
    for (const now of [0, (observedAt - 3_600) * 1_000, expiresAt * 1_000, (observedAt + 86_400) * 1_000]) {
      t.mock.timers.enable({ apis: ["Date"], now });
      previews.push(await previewOf(report({ expiresAt, lastValidBlockHeight: 0n })));
      t.mock.timers.reset();
    }
    for (const preview of previews) {
      assert.deepEqual(preview, previews[0], String(expiresAt));
      assert.deepEqual(shown(preview, "expiresAt"), { state: "observed", value: expiresAt });
      assert.deepEqual(shown(preview, "lastValidBlockHeight"), { state: "observed", value: 0n });
      assert.equal(preview.kind, "route-quote-preview");
      assert.deepEqual(Object.keys(preview).sort(), ["coverage", "expiry", "fees", "kind", "quote", "request", "state"]);
      assert.deepEqual(Object.keys(preview.expiry).sort(), [...EXPIRY_FIELDS].sort());
    }
  }
});

test("terms attached to an unobserved report are never published", async () => {
  const carried = report(allValid());
  for (const state of ["unknown", "unavailable"] as const)
    assertNothingObserved(await previewOf({ ...carried, state }), state, state);
  for (const state of ["expired", "stale", "safe", "OBSERVED", "", null, undefined, ["observed"]])
    assertNothingObserved(await previewOf({ ...carried, state }), "unavailable", inspect(state));
  for (const response of [undefined, null, "observed", 7, [], { state: "observed", context: fixture.context }])
    assertNothingObserved(await previewOf(response), "unavailable", inspect(response));
});

test("terms under impossible provenance are unavailable", async () => {
  for (const context of [
    { observedAt: Number.NaN }, { observedAt: -1 }, { observedAt: Infinity }, { coverage: null },
    { coverage: { examined: 2, total: 1 } }, { coverage: { examined: -1, total: 1 } }, { coverage: { examined: 0.5, total: 1 } },
  ]) assertNothingObserved(await previewOf({ ...report(allValid()), context: { ...fixture.context, ...context } }),
    "unavailable", inspect(context));
});

test("mixed fee and expiry terms follow an independent state model", async () => {
  type Pick = readonly ["valid" | "malformed" | "unpublishable" | "missing", unknown];
  const pick = (field: Field): fc.Arbitrary<Pick> => fc.oneof(
    { weight: 6, arbitrary: fc.constantFrom(...SAMPLES[field].valid).map(value => ["valid", value] as const) },
    { weight: 1, arbitrary: fc.constantFrom(...SAMPLES[field].malformed).map(value => ["malformed", value] as const) },
    { weight: 3, arbitrary: fc.constantFrom(...UNPUBLISHABLE).map(value => ["unpublishable", value] as const) },
    { weight: 4, arbitrary: fc.constantFrom(null, undefined).map(value => ["missing", value] as const) },
  );
  const expected = { valid: "observed", unpublishable: "unavailable", missing: "unknown", malformed: "unavailable" } as const;
  const reached = new Set<string>();
  await fc.assert(fc.asyncProperty(fc.tuple(...FIELDS.map(pick)), fc.boolean(), async (picks, quoted) => {
    const terms = Object.fromEntries(FIELDS.map((field, i) => [field, picks[i]![1]])) as Terms;
    const preview = await previewOf(report(terms, quoted ? { outAmount: 5n } : {}));
    const kinds = picks.map(([kind]) => kind);
    if (kinds.includes("malformed")) {
      reached.add("withdrawn");
      return assertNothingObserved(preview, "unavailable", inspect(terms));
    }
    FIELDS.forEach((field, i) => {
      const [kind, value] = picks[i]!;
      assert.deepEqual(shown(preview, field), { state: expected[kind], value: kind === "valid" ? value : null }, field);
    });
    const overall = quoted || kinds.includes("valid") ? "observed" : kinds.includes("unpublishable") ? "unavailable" : "unknown";
    reached.add(overall);
    assert.equal(preview.state, overall);
  }), { seed: 300102, numRuns: 400, examples: [[FIELDS.map(() => ["missing", null] as const), false]] });
  assert.deepEqual([...reached].sort(), ["observed", "unavailable", "unknown", "withdrawn"]);
});

test("previews are repeatable, detached copies that leave request and report untouched", async () => {
  for (const terms of [allValid(), { ...allValid(), feeBps: -1 }, { ...allValid(), expiresAt: Number.NaN }, {}] as Terms[]) {
    const request = deepFreeze({ ...fixture.request });
    const observation = deepFreeze(report(terms));
    const before = structuredClone({ request, observation });
    const service = new RouteQuoteService({ quote: async () => observation }, tools);
    const first = await service.preview(request);
    const kept = structuredClone(first);
    assert.deepEqual(await service.preview(request), kept);
    assert.deepEqual(await previewOf(structuredClone(observation), { ...request }), kept);
    // Editing a returned preview changes neither the venue report nor the next preview.
    Object.assign(first.request, { network: "mainnet" });
    Object.assign(first.fees.feeBps, { state: "observed", value: 99 });
    Object.assign(first.expiry.expiresAt, { state: "observed", value: observedAt + 1 });
    assert.deepEqual(await service.preview(request), kept);
    assert.deepEqual({ request, observation }, before);
  }
});
