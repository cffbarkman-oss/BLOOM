import assert from "node:assert/strict";
import { test } from "node:test";
import fc from "fast-check";
import {
  buildJupiterZeroFeePreview, buildTerminal, jupiterZeroFeePreviewSchemas, jupiterZeroFeeTerminalPreview,
  missingMarketObservation, WIRE_SCHEMAS,
  type JupiterZeroFeePreviewFields, type JupiterZeroFeePreviewReport, type JupiterZeroFeePreviewRequest,
  type MarketObservation, type MarketProjectSource, type PreviewRequest, type WireSchema,
} from "../src/index.js";

// Synthetic mints and amounts. No RPC, no Jupiter call and no wallet.
const input = "SynthFrom" + "1".repeat(34);
const output = "SynthDest" + "2".repeat(34);
const other = "SynthMore" + "3".repeat(34);
const U64_MAX = "18446744073709551615";
// Above 2^53, so any trip through a JS number would change the last digits.
const request: JupiterZeroFeePreviewRequest = { network: "devnet", inputMint: input, outputMint: output, amount: "9007199254740993" };
const fields: JupiterZeroFeePreviewFields = {
  network: "devnet", inputMint: input, outputMint: output, inAmount: "9007199254740993", outAmount: "9007199254740995",
  otherAmountThreshold: "9007199254740994", routeLabel: "Raydium CLMM > Whirlpool", barkFeeBps: 0,
};
const names = Object.keys(fields) as (keyof JupiterZeroFeePreviewFields)[];
const preview = (changes: Record<string, unknown> = {}, asked: unknown = request) =>
  buildJupiterZeroFeePreview(asked as JupiterZeroFeePreviewRequest, { ...fields, ...changes });
const without = (name: string) => Object.fromEntries(Object.entries(fields).filter(([key]) => key !== name));
const refused = (reason: string) => ({ kind: "jupiter-zero-fee-build-preview", status: "refused", reason, action: "blocked" });
const gap = (reason: string) => ({ kind: "jupiter-zero-fee-build-preview", status: "unavailable", reason, action: "blocked" });

/** Reads the keywords these contracts use. An unread keyword throws, so no rule is skipped. */
function admits(schema: WireSchema, value: unknown): boolean {
  const { type, $ref, properties, required = [], additionalProperties, items, oneOf, anyOf, pattern, minimum, description: _, ...rest } = schema;
  const { enum: allowed, const: fixed, ...unread } = rest;
  assert.deepEqual(unread, {}, "keyword without a reader");
  if ($ref !== undefined) return admits(WIRE_SCHEMAS[$ref.slice("#/components/schemas/".length)]!, value);
  const kind = value === null ? "null" : Array.isArray(value) ? "array" : typeof value;
  if (type !== undefined && (type === "integer" ? !Number.isInteger(value) : kind !== type)) return false;
  if (Object.hasOwn(schema, "const") && value !== fixed) return false;
  if (allowed !== undefined && !allowed.some(entry => entry === value)) return false;
  if (pattern !== undefined && !new RegExp(pattern, "u").test(value as string)) return false;
  if (minimum !== undefined && (value as number) < minimum) return false;
  if (items !== undefined && !(value as unknown[]).every(item => admits(items, item))) return false;
  if (properties !== undefined) {
    const record = value as Record<string, unknown>;
    assert.equal(additionalProperties, false);
    if (!required.every(name => Object.hasOwn(record, name))) return false;
    if (!Object.keys(record).every(name => Object.hasOwn(properties, name) && admits(properties[name]!, record[name]))) return false;
  }
  if (anyOf !== undefined && !anyOf.some(option => admits(option, value))) return false;
  return oneOf === undefined || oneOf.filter(option => admits(option, value)).length === 1;
}
const { JupiterZeroFeePreviewView: viewSchema, JupiterZeroFeePreviewFields: fieldSchema,
  JupiterZeroFeePreviewRequest: requestSchema } = jupiterZeroFeePreviewSchemas;

test("a complete zero-fee build becomes an exact, non-binding view", () => {
  const view = buildJupiterZeroFeePreview(request, fields);
  assert.deepEqual(view, {
    kind: "jupiter-zero-fee-build-preview", status: "preview", ...fields,
    provenance: "caller-supplied", label: "non-binding",
    venueFees: { status: "unavailable", reason: "venue, liquidity and network fees are not reported by this preview" },
    validity: { status: "unavailable", reason: "expiry and block-height validity are not reported by this preview" },
    action: "blocked",
  });
  assert.deepEqual(JSON.parse(JSON.stringify(view)), view);
  // A parsed wire body and a record without a prototype read the same.
  assert.deepEqual(buildJupiterZeroFeePreview(request, JSON.parse(JSON.stringify(fields))), view);
  assert.deepEqual(buildJupiterZeroFeePreview(request, Object.assign(Object.create(null), fields)), view);
});

test("only the number zero proves the Bark fee", () => {
  for (const fee of [1, 25, 10_000, -1, 0.5, -0, NaN, Infinity, "0", "", "25", 0n, false, null, undefined, [], [0], {}]) {
    assert.deepEqual(preview({ barkFeeBps: fee }), refused("bark-fee-not-zero"), String(fee));
  }
  assert.deepEqual(buildJupiterZeroFeePreview(request, without("barkFeeBps")), refused("bark-fee-not-zero"));
  assert.deepEqual(buildJupiterZeroFeePreview(request, {}), refused("bark-fee-not-zero"));
});

test("an inherited, hidden or computed fee is not read", () => {
  let reads = 0;
  const getter = Object.defineProperty(without("barkFeeBps"), "barkFeeBps", { enumerable: true, get() { reads++; return 0; } });
  assert.deepEqual(buildJupiterZeroFeePreview(request, getter), refused("bark-fee-not-zero"));
  assert.equal(reads, 0);
  const hidden = Object.defineProperty(without("barkFeeBps"), "barkFeeBps", { value: 0 });
  assert.deepEqual(buildJupiterZeroFeePreview(request, hidden), refused("bark-fee-not-zero"));
  // A polluted prototype offers a zero to a record without a fee, and to the descriptor of a getter.
  const polluted = Object.prototype as { barkFeeBps?: unknown; value?: unknown };
  const views: unknown[] = [];
  try {
    polluted.barkFeeBps = 0;
    views.push(buildJupiterZeroFeePreview(request, without("barkFeeBps")));
    delete polluted.barkFeeBps;
    polluted.value = 0;
    views.push(buildJupiterZeroFeePreview(request, getter));
  } finally {
    delete polluted.barkFeeBps;
    delete polluted.value;
  }
  assert.deepEqual(views, [refused("bark-fee-not-zero"), refused("bark-fee-not-zero")]);
});

test("a second fee, payer, transaction or signature is always refused", () => {
  for (const name of ["platformFeeBps", "platformFee", "feeBps", "feeAccount", "referralFee", "taker", "transaction", "signature"]) {
    for (const value of [0, 25, null, undefined]) assert.deepEqual(preview({ [name]: value }), refused("unexpected-field"), name);
  }
  assert.deepEqual(buildJupiterZeroFeePreview(request, { ...fields, [Symbol("fee")]: 25 }), refused("unexpected-field"));
  assert.deepEqual(buildJupiterZeroFeePreview(request, Object.defineProperty({ ...fields }, "platformFeeBps", { value: 25 })),
    refused("unexpected-field"));
  // The fee rule is reported first, so a renamed fee is never mistaken for a formatting problem.
  assert.deepEqual(buildJupiterZeroFeePreview(request, { ...without("barkFeeBps"), platformFeeBps: 25 }), refused("bark-fee-not-zero"));
});

test("a preview for another mint, amount or network is refused", () => {
  for (const changes of [{ inputMint: other }, { outputMint: other }, { inputMint: output, outputMint: input },
    { inputMint: input.toLowerCase() }, { outputMint: output + " " }, { inputMint: 7 }]) {
    assert.deepEqual(preview(changes), refused("mint-mismatch"), JSON.stringify(changes));
  }
  // The first is one unit off, which a comparison as doubles would miss.
  for (const inAmount of ["9007199254740992", "9007199254740994", "900719925474099", "90071992547409930", "0", U64_MAX]) {
    assert.deepEqual(preview({ inAmount }), refused("amount-mismatch"), inAmount);
  }
  for (const network of ["mainnet-beta", "mainnet", "localnet", "simulation", "Devnet", "", 0]) {
    assert.deepEqual(preview({ network }), refused("network-not-devnet"), String(network));
  }
});

test("a mismatch outranks missing and unreadable fields", () => {
  const rest = { routeLabel: undefined, outAmount: "1.5", otherAmountThreshold: null };
  assert.deepEqual(preview({ ...rest, inputMint: other }), refused("mint-mismatch"));
  assert.deepEqual(preview({ ...rest, inputMint: undefined, outputMint: other }), refused("mint-mismatch"));
  assert.deepEqual(preview({ ...rest, inAmount: "1" }), refused("amount-mismatch"));
  assert.deepEqual(preview({ ...rest, network: "mainnet-beta" }), refused("network-not-devnet"));
});

test("an unknown or partial preview is unavailable and shows no amount", () => {
  assert.deepEqual(buildJupiterZeroFeePreview(request, null), gap("not-supplied"));
  assert.deepEqual(buildJupiterZeroFeePreview(request, undefined), gap("not-supplied"));
  for (const name of names.filter(name => name !== "barkFeeBps")) {
    assert.deepEqual(buildJupiterZeroFeePreview(request, without(name)), gap("partial"), name);
    assert.deepEqual(preview({ [name]: null }), gap("partial"), name);
    assert.deepEqual(preview({ [name]: undefined }), gap("partial"), name);
    const getter = Object.defineProperty({ ...fields }, name, { enumerable: true, get() { throw new Error("must not run"); } });
    assert.deepEqual(buildJupiterZeroFeePreview(request, getter), gap("partial"), name);
  }
  assert.deepEqual(preview({ routeLabel: "unknown" }), gap("partial"));
});

test("anything but a plain record is malformed and never throws", () => {
  class Build { constructor() { Object.assign(this, fields); } }
  const revoked = Proxy.revocable({ ...fields }, {});
  revoked.revoke();
  const hostile = new Proxy({ ...fields }, { getOwnPropertyDescriptor() { throw new Error("private detail"); } });
  for (const value of ["{}", 0, true, 1n, Symbol("x"), () => fields, [], [fields], new Map(), new Build(), Object.create(fields), revoked.proxy, hostile]) {
    assert.deepEqual(buildJupiterZeroFeePreview(request, value), gap("malformed"));
  }
});

test("amounts must be canonical u64 decimal strings", () => {
  const bad = ["", " 1", "1 ", "1\n", "01", "00", "+1", "-1", "-0", "1.0", "1e3", "0x1f", "1_000", "１", "NaN",
    "18446744073709551616", "99999999999999999999", "1".repeat(21), "1".repeat(1_000_000), 1, 1n, true, ["1"], {}];
  for (const name of ["inAmount", "outAmount", "otherAmountThreshold"]) {
    for (const value of bad) assert.deepEqual(preview({ [name]: value }), gap("malformed"), name);
  }
  const top = { inAmount: U64_MAX, outAmount: U64_MAX, otherAmountThreshold: U64_MAX };
  const view = preview(top, { ...request, amount: U64_MAX });
  assert.equal(view.status, "preview");
  assert.deepEqual({ ...view, ...top }, view);
});

test("a minimum above the expected output, or no output, is contradictory", () => {
  // Text order would put "9" above "10"; numbers would call the 2^53 pair equal.
  for (const [outAmount, otherAmountThreshold] of [["9", "10"], ["9007199254740992", "9007199254740993"], ["0", "0"], ["0", "1"]]) {
    assert.deepEqual(preview({ outAmount, otherAmountThreshold }), gap("contradictory"), outAmount);
  }
  for (const [outAmount, otherAmountThreshold] of [["10", "9"], ["10", "10"], ["1", "0"]]) {
    const view = preview({ outAmount, otherAmountThreshold });
    assert.ok(view.status === "preview");
    assert.deepEqual([view.outAmount, view.otherAmountThreshold], [outAmount, otherAmountThreshold]);
  }
});

test("a route label is bounded plain wording without a verdict", () => {
  for (const routeLabel of ["", " ", " Raydium", "Raydium ", "Ray\ndium", "Ray\u200bdium", "\u202eRaydium", "R\u0430ydium", "\ud800",
    "x".repeat(129), "x".repeat(1_000_000), "SafeSwap", "Trusted route", "verified CLEAN", "not a scam", 7, ["Raydium"]]) {
    assert.deepEqual(preview({ routeLabel }), gap("malformed"), String(routeLabel).slice(0, 20));
  }
  for (const routeLabel of ["X", "x".repeat(128), "Meteora DAMM v2", "Pump.fun Amm > Raydium CP"]) {
    const view = preview({ routeLabel });
    assert.ok(view.status === "preview");
    assert.equal(view.routeLabel, routeLabel);
  }
});

test("an invalid request is refused before the preview is read", () => {
  const untouched = new Proxy({}, { getPrototypeOf() { throw new Error("must not be read"); } });
  const bad: unknown[] = [null, undefined, "devnet", [], { ...request, amount: "0" }, { ...request, amount: "01" }, { ...request, amount: 5 },
    { ...request, amount: 5n }, { ...request, amount: "18446744073709551616" }, { ...request, outputMint: input }, { ...request, inputMint: "short" },
    { ...request, inputMint: "0".repeat(44) }, { ...request, inputMint: "1".repeat(45) }, { ...request, outputMint: undefined },
    { ...request, taker: other }, { ...request, platformFeeBps: 0 }, Object.create(request)];
  for (const asked of bad) {
    assert.deepEqual(buildJupiterZeroFeePreview(asked as JupiterZeroFeePreviewRequest, untouched), refused("invalid-request"));
  }
  for (const network of ["mainnet-beta", "localnet", "simulation", undefined, null]) {
    const asked = { ...request, network } as unknown as JupiterZeroFeePreviewRequest;
    assert.deepEqual(buildJupiterZeroFeePreview(asked, untouched), refused("network-not-devnet"));
  }
});

test("the exported schemas admit every built view and nothing looser", () => {
  assert.equal(admits(requestSchema, request), true);
  assert.equal(admits(requestSchema, { ...request, network: "mainnet-beta" }), false);
  assert.equal(admits(requestSchema, { ...request, taker: other }), false);
  assert.equal(admits(fieldSchema, fields), true);
  for (const name of names) assert.equal(admits(fieldSchema, without(name)), false, name);
  for (const changes of [{ barkFeeBps: 1 }, { barkFeeBps: "0" }, { inAmount: 1 }, { outAmount: "0" }, { outAmount: "01" }, { platformFeeBps: 0 }]) {
    assert.equal(admits(fieldSchema, { ...fields, ...changes }), false, JSON.stringify(changes));
  }
  const good = preview();
  const views = [good, preview({ barkFeeBps: 1 }), preview({ taker: 1 }), preview({ network: "localnet" }), preview({ inputMint: other }), preview({ inAmount: "1" }),
    preview({}, null), preview({ outAmount: null }), preview({ outAmount: "x" }), preview({ outAmount: "1" }), buildJupiterZeroFeePreview(request, null)];
  assert.equal(new Set(views.map(view => view.status + ("reason" in view ? view.reason : ""))).size, 11);
  for (const view of views) assert.equal(admits(viewSchema, view), true, JSON.stringify(view));
  for (const changes of [{ barkFeeBps: 1 }, { status: "refused" }, { action: "sign" }, { transaction: "AQ==" }, { network: "mainnet-beta" }]) {
    assert.equal(admits(viewSchema, { ...good, ...changes }), false, JSON.stringify(changes));
  }
});

test("a preview appears exactly when an independent check of the numbers allows it", () => {
  const u64 = fc.bigInt({ min: 0n, max: (1n << 64n) - 1n });
  const near = fc.tuple(u64, fc.integer({ min: -2, max: 2 })).map(([base, step]) => [base, base + BigInt(step)] as const);
  const seen = { preview: 0, other: 0 };
  fc.assert(fc.property(fc.bigInt({ min: 1n, max: (1n << 64n) - 1n }), fc.integer({ min: -1, max: 1 }), near, fc.constantFrom(0, 0, 0, 1),
    (asked, drift, [expected, minimum], fee) => {
      const view = preview({ inAmount: String(asked + BigInt(drift)), outAmount: String(expected), otherAmountThreshold: String(minimum), barkFeeBps: fee },
        { ...request, amount: String(asked) });
      const allowed = fee === 0 && drift === 0 && expected > 0n && minimum >= 0n && minimum <= expected;
      seen[allowed ? "preview" : "other"]++;
      assert.equal(view.status === "preview", allowed);
      if (view.status === "preview") {
        assert.deepEqual([view.inAmount, view.outAmount, view.otherAmountThreshold].map(BigInt), [asked, expected, minimum]);
      }
      assert.equal(admits(viewSchema, view), true);
    }), { seed: 301201, numRuns: 1500, examples: [[1n, 0, [1n, 0n], 0], [(1n << 64n) - 1n, 0, [(1n << 64n) - 1n, (1n << 64n) - 1n], 0]] });
  assert.ok(seen.preview > 100 && seen.other > 100, JSON.stringify(seen));
});

// The same fields through the R2-02 terminal, the existing consumer of a route preview.
const time = 1_800_000_000;
const age = { observedAt: time, asOf: time + 5, ageSeconds: 5, limitSeconds: null, freshness: "unknown" as const };
const known = <T>(value: T): MarketObservation<T> => ({ kind: "fact", state: "observed", value, source: "synthetic-fixture", observedAt: time,
  method: "synthetic.measurement", coverage: { examined: 1, total: null }, confidence: null, modelCard: null });
const absent = <T>() => missingMarketObservation<T>("synthetic.measurement");
const origin = { id: "synthetic-origin", source: "synthetic-fixture", observedAt: "2027-01-15T08:00:00.000Z" };
const project: MarketProjectSource = {
  id: "synthetic-project", name: known("Synthetic Token"), symbol: known("SYN"), address: known({ chain: "solana-devnet", address: output }),
  rankingInputs: { recency: absent(), volume: absent(), holders: absent(), graduationProgress: absent() }, commitment: "confirmed",
  listing: known({ status: "listed", admission: { state: "admitted", reason: "bark-origin-observed", evidenceReferences: [origin] },
    originState: "observed", delistReason: null, history: [] } as const),
  stage: absent(), group: "new", streamCoverage: absent(), projectionAge: age,
  priceUsd: absent(), liquidityUsd: absent(), chart: absent(), history: absent(),
  fieldAges: { name: age, symbol: age, address: age, stage: age, priceUsd: age, liquidityUsd: age, chart: age, history: age,
    rankingInputs: { recency: age, volume: age, holders: age, graduationProgress: age } },
};
const asked: PreviewRequest = { inputMint: input, outputMint: output, amount: 9007199254740993n, network: "devnet" };
const report: JupiterZeroFeePreviewReport = { source: "synthetic-router-build", observedAt: time, preview: fields };
const terminal = (changes: { project?: MarketProjectSource; request?: PreviewRequest; report?: object; mode?: "demo" | "paper" } = {}) => {
  const about = changes.project ?? project, wanted = changes.request ?? asked;
  const view = buildTerminal(changes.mode ?? "demo", about, wanted,
    jupiterZeroFeeTerminalPreview(about, wanted, { ...report, ...changes.report } as JupiterZeroFeePreviewReport));
  assert.equal(admits(WIRE_SCHEMAS.R2Terminal!, view), true, "published terminal contract");
  assert.equal(view.action, "blocked");
  return view.data!;
};

test("the terminal shows the checked amounts with their source, as a non-binding preview", () => {
  const { preview: panel, executableQuote, execution } = terminal();
  assert.equal(panel.state, "observed");
  assert.equal(panel.label, "non-binding");
  assert.equal(panel.validity.status, "unavailable");
  assert.deepEqual(panel.data?.request, { inputMint: input, outputMint: output, amount: "9007199254740993", network: "devnet" });
  const { inAmount, outAmount, otherAmountThreshold, ...rest } = panel.data!.quote;
  assert.deepEqual([inAmount.value, outAmount.value, otherAmountThreshold.value], ["9007199254740993", "9007199254740995", "9007199254740994"]);
  for (const entry of [inAmount, outAmount, otherAmountThreshold]) {
    assert.deepEqual([entry.state, entry.source, entry.observedAt], ["observed", "synthetic-router-build", time]);
  }
  for (const [name, entry] of Object.entries({ ...rest, ...panel.data!.fees, ...panel.data!.expiry })) {
    assert.deepEqual([entry.state, entry.value], ["unknown", null], name);
  }
  assert.deepEqual([executableQuote.status, execution.status], ["frontier-pending", "frontier-pending"]);
});

test("the terminal never reports the Bark fee of zero as the venue fee", () => {
  const fee = terminal().preview.data!.fees.feeBps;
  assert.deepEqual([fee.state, fee.value, fee.source], ["unknown", null, null]);
});

test("a refused, incomplete or unsourced report leaves the terminal without amounts", () => {
  const reports: object[] = [{ preview: null }, { preview: { ...fields, barkFeeBps: 1 } }, { preview: without("barkFeeBps") },
    { preview: { ...fields, inputMint: other } }, { preview: { ...fields, inAmount: "9007199254740992" } }, { preview: without("routeLabel") },
    { preview: { ...fields, network: "mainnet-beta" } }, { preview: { ...fields, otherAmountThreshold: "9007199254740996" } },
    { source: undefined }, { source: null }, { source: " " }, { source: "trusted feed" }, { observedAt: undefined }, { observedAt: null }, { observedAt: NaN }, { observedAt: -1 }];
  for (const changed of reports) {
    const panel = terminal({ report: changed }).preview;
    assert.deepEqual([panel.state, panel.data], ["unavailable", null], JSON.stringify(changed));
  }
});

test("another network, token, listing or mode leaves the terminal without amounts", () => {
  const onChain = (chain: string) => ({ ...project, address: known({ chain, address: output }) });
  const cases: Parameters<typeof terminal>[0][] = [
    { request: { ...asked, network: "simulation" } }, { request: { ...asked, network: "localnet" }, project: onChain("solana-localnet") },
    { project: onChain("solana") }, { project: { ...project, address: known({ chain: "solana-devnet", address: other }) } },
    { project: { ...project, listing: absent() } }, { request: { ...asked, amount: 9007199254740992n } }, { mode: "paper" }];
  for (const changes of cases) {
    const panel = terminal(changes).preview;
    assert.deepEqual([panel.state, panel.data], ["unavailable", null]);
  }
});
