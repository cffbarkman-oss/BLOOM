import assert from "node:assert/strict";
import { test } from "node:test";
import fc from "fast-check";
import { INTEL_ROUTES, MARKET_CANDLE_PATH, MARKET_ROUTES, ROUTES, WIRE_ROUTES, WIRE_SCHEMAS } from "../src/index.js";
import { marketIntelSchemas, marketIntelWire, researchEvidence } from "../src/wire-market.js";
import { array, nonnegative, nullable, num, obj, ref, str, unknown, type WireSchema } from "../src/wire-schema.js";

// Synthetic and offline. Every document is invented, and each property has a fixed seed.

const REF_PREFIX = "#/components/schemas/";
type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
type JsonObject = { [key: string]: Json };
type Path = readonly (string | number)[];

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const isType: Readonly<Record<NonNullable<WireSchema["type"]>, (value: unknown) => boolean>> = {
  object: isObject, array: Array.isArray, null: value => value === null,
  string: value => typeof value === "string", boolean: value => typeof value === "boolean",
  integer: Number.isInteger, number: Number.isFinite,
};

const KEYWORDS = new Set(["type", "$ref", "properties", "required", "additionalProperties", "items", "oneOf", "anyOf", "enum",
  "const", "pattern", "minimum", "maximum", "minLength", "maxLength", "description"]);
const readable = new WeakSet<WireSchema>();
const patterns = new Map<string, RegExp>();
/** Reads only the keywords this contract uses. Any other keyword throws, so no rule is skipped. */
function readRules(schema: WireSchema): void {
  if (readable.has(schema)) return;
  assert.deepEqual(Object.keys(schema).filter(key => !KEYWORDS.has(key)), [], "keyword without a reader");
  assert.notEqual(typeof schema.additionalProperties, "object", "typed extra fields without a reader");
  readable.add(schema);
}
function matches(pattern: string, value: string): boolean {
  const known = patterns.get(pattern) ?? new RegExp(pattern, "u");
  patterns.set(pattern, known);
  return known.test(value);
}

const verdicts = new WeakMap<object, Map<WireSchema, boolean>>();
/** Remembers a verdict per value object. Documents are never changed in place, and an edit rebuilds only its own path. */
function admits(schema: WireSchema, value: unknown): boolean {
  if (typeof value !== "object" || value === null) return judge(schema, value);
  const known = verdicts.get(value) ?? new Map<WireSchema, boolean>();
  verdicts.set(value, known);
  const verdict = known.get(schema) ?? judge(schema, value);
  known.set(schema, verdict);
  return verdict;
}

function judge(schema: WireSchema, value: unknown): boolean {
  readRules(schema);
  const { type, $ref, items, oneOf, anyOf, enum: allowed, pattern, minimum, maximum, minLength, maxLength } = schema;
  if ($ref !== undefined && !admits(resolve($ref), value)) return false;
  if (type !== undefined && !isType[type](value)) return false;
  if (Object.hasOwn(schema, "const") && value !== schema.const) return false;
  if (allowed !== undefined && !allowed.some(entry => entry === value)) return false;
  if (typeof value === "string") {
    if (pattern !== undefined && !matches(pattern, value)) return false;
    // JSON Schema counts characters, not UTF-16 units.
    if (minLength !== undefined && [...value].length < minLength) return false;
    if (maxLength !== undefined && [...value].length > maxLength) return false;
  }
  if (typeof value === "number") {
    if (minimum !== undefined && value < minimum) return false;
    if (maximum !== undefined && value > maximum) return false;
  }
  if (items !== undefined && Array.isArray(value) && !value.every(item => admits(items, item))) return false;
  if (isObject(value)) {
    const { properties = {}, required = [], additionalProperties } = schema;
    if (!required.every(key => Object.hasOwn(value, key))) return false;
    for (const key of Object.keys(value)) {
      if (Object.hasOwn(properties, key)) {
        if (!admits(properties[key]!, value[key])) return false;
      } else if (additionalProperties === false) {
        return false;
      }
    }
  }
  if (anyOf !== undefined && !anyOf.some(option => admits(option, value))) return false;
  return oneOf === undefined || oneOf.filter(option => admits(option, value)).length === 1;
}

/** Resolves inside this module only, so a reference to another module's component fails too. */
function resolve(reference: string): WireSchema {
  const name = reference.slice(REF_PREFIX.length);
  assert.ok(reference.startsWith(REF_PREFIX) && Object.hasOwn(marketIntelSchemas, name), "dangling " + reference);
  return marketIntelSchemas[name]!;
}

const show = (value: unknown) => (JSON.stringify(value) ?? String(value)).slice(0, 400);
function accepts(schema: WireSchema, values: readonly unknown[], label = "value"): void {
  for (const value of values) assert.equal(admits(schema, value), true, label + " must be accepted: " + show(value));
}
function rejects(schema: WireSchema, values: readonly unknown[], label = "value"): void {
  for (const value of values) assert.equal(admits(schema, value), false, label + " must be rejected: " + show(value));
}

const AT = 1_700_000_000;
const ISO = "2026-01-01T00:00:00Z";
const COUNTS = { examined: 3, total: 10 };
const FRESH = { ageSeconds: 5, limitSeconds: 60, state: "fresh" };
const REPORTED = { basis: "source-reported", score: 0.5 };
const HEURISTIC = { basis: "heuristic", level: "low" };
const METRIC = { value: 0.5, interval: { low: 0.25, high: 0.75 } };
const CARD = {
  detector: "synthetic-detector", labels: { total: 4, rug: 2, unclear: 1, survivor: 1 }, heldOutValidated: false,
  calibrationReference: null, holdoutReport: { date: "2026-01-01", reference: "synthetic-report" },
  holdoutResults: [{ split: "temporal", threshold: 0.5, thresholdStatus: "selected", metrics: {
    matrix: { truePositives: 1, falsePositives: 0, trueNegatives: 1, falseNegatives: 0 },
    precision: METRIC, recall: METRIC, specificity: METRIC, balancedAccuracy: METRIC,
  } }],
  caveats: ["Synthetic sample"],
};
const seen = (value: Json, extra: JsonObject = {}): JsonObject => ({
  kind: "fact", state: "observed", value, source: "synthetic-rpc", observedAt: AT, method: "synthetic.method",
  coverage: COUNTS, confidence: REPORTED, modelCard: null, freshness: FRESH, ...extra,
});
/** A failed read that still names its source and time. */
const ABSENT: JsonObject = { ...seen(null), state: "unavailable", confidence: null };
/** The barest missing record: nobody looked, so nothing is known about the read either. */
const { freshness: _fresh, ...UNSOURCED } = ABSENT;
const UNKNOWN: JsonObject = { ...UNSOURCED, state: "unknown", source: null, observedAt: null,
  coverage: { examined: null, total: null } };

const SUBJECT = { kind: "token", mint: "synthetic-mint" };
const DEVELOPER = { kind: "developer", wallet: "synthetic-wallet" };
const BUNDLE = {
  subject: SUBJECT, asOf: AT, entries: [seen("measured", { modelCard: CARD }), ABSENT],
  grade: {
    dataQuality: { observed: 1, unknown: 0, unavailable: 1 },
    method: [{ index: 0, method: "synthetic.method", source: "synthetic-rpc" }],
    coverage: [{ index: 0, counts: COUNTS, extent: "partial" }],
    freshness: [{ index: 0, observedAt: AT, ageSeconds: 5 }],
  },
};
const THIRD = { numerator: "1", denominator: "3" };
const AGE = { observedAt: AT, asOf: AT + 5, ageSeconds: 5, freshness: "fresh", limitSeconds: 60 };
const ADMISSION = { state: "admitted", reason: "bark-origin-observed",
  evidenceReferences: [{ id: "origin-1", source: "synthetic-rpc", observedAt: ISO }] };
const AUDIT = { action: "delist", at: ISO, reason: "owner-request", status: "delisted" };
const LISTING = { status: "delisted", admission: ADMISSION, originState: "observed", delistReason: "owner-request",
  history: [AUDIT] };
const RECORD = { id: "record-1", status: "delisted", admission: ADMISSION, originState: "observed",
  delistReason: "owner-request", audit: { ...AUDIT, actorId: "synthetic-admin" }, synthetic: true };
const FOUND = {
  id: "synthetic-project", name: seen("Synthetic"), symbol: seen("SYN"),
  address: seen({ chain: "solana-localnet", address: "synthetic-mint" }),
  rankingInputs: { recency: seen(AT), volume: seen(12.5), holders: seen(7), graduationProgress: seen(0.25) },
  listing: seen(LISTING), commitment: "finalized", stage: seen("published"), group: "new",
  streamCoverage: seen({
    chain: "solana-localnet", commitment: "finalized", window: { from: 1, to: 9 }, coverage: "partial", missingSlots: 2,
    gaps: [{ from: 4, to: 5, status: "unknown", coverage: "unknown", source: null, observedAt: null, evidence: null,
      commitment: "finalized" }],
  }),
  projectionAge: AGE,
};
const FOUND_AGES = { name: AGE, symbol: AGE, address: AGE, stage: AGE,
  rankingInputs: { recency: AGE, volume: AGE, holders: AGE, graduationProgress: AGE } };
const STEP = { ammKey: "synthetic-venue", label: "Synthetic route", inputMint: "synthetic-quote", outputMint: "synthetic-mint",
  inAmount: "7", outAmount: "990", percent: 100, updateContextSlot: 5 };
const PREVIEW = {
  kind: "route-quote-preview", state: "observed", coverage: COUNTS,
  request: { inputMint: "synthetic-quote", outputMint: "synthetic-mint", amount: "7", network: "simulation" },
  quote: { inAmount: seen("7"), outAmount: seen("990"), otherAmountThreshold: seen("980"), slippageBps: seen(10),
    priceImpactPct: seen(0.1), swapUsdValue: seen(1), contextSlot: seen(5), timeTaken: seen(0.002), routePlan: seen([STEP]) },
  fees: { feeBps: seen(0), feeMint: seen("synthetic-mint"), signatureFeeLamports: seen("5000"),
    prioritizationFeeLamports: seen("0"), rentFeeLamports: seen("0") },
  expiry: { expiresAt: seen(AT + 30), lastValidBlockHeight: seen("250") },
};
const INTEL = { synthetic: true, chain: "solana-localnet", commitment: "confirmed", asOf: AT,
  page: { displayed: 1, nextCursor: "cursor-1" } };

/** Complete, valid documents. Optional and nullable fields are filled in, and a union gets one per member. */
const DOCUMENTS: Readonly<Record<string, readonly Json[]>> = {
  ResearchCoverage: [COUNTS],
  ResearchConfidence: [REPORTED, HEURISTIC],
  ResearchFreshness: [FRESH],
  ResearchModelCard: [CARD],
  ResearchEvidence: [seen("measured", { modelCard: CARD, confidence: HEURISTIC }), ABSENT],
  ResearchSubject: [SUBJECT, DEVELOPER],
  ResearchBundle: [BUNDLE],
  ExactFraction: [THIRD],
  MarketObservationAge: [AGE],
  PublicMarketListing: [LISTING],
  MarketSearch: [{ query: "syn", sort: "volume", ordering: ["exact-address", "prefix"], rankingInputs: ["volume"], total: 1,
    results: [{ ...FOUND, match: "prefix", fieldAges: FOUND_AGES }], state: "observed", coverage: COUNTS }],
  MarketProject: [{
    ...FOUND, priceUsd: seen(0.002), liquidityUsd: seen(1500.5),
    chart: seen({
      interval: "1m", candles: [{ time: AT, open: 1.5, high: 2.5, low: 0.5, close: 1.25, volumeBase: "9007199254740993",
        volumeQuote: "7", trades: 3, quoteMint: "synthetic-quote", quoteDecimals: 6 }],
      markers: [{ time: AT, kind: "launch", label: "Synthetic launch", amount: "1" }],
    }),
    history: seen([seen({ id: "trade-1", blockTime: AT, baseSize: "990", quoteSize: "7", price: seen(1.25),
      side: seen("buy"), pool: seen("synthetic-pool") })]),
    fieldAges: { ...FOUND_AGES, priceUsd: AGE, liquidityUsd: AGE, chart: AGE, history: AGE },
  }],
  MarketHolders: [{
    projectId: "synthetic-project", totalSupply: seen("1000"), supplyCoverage: seen(THIRD), holderCount: seen(7),
    snapshot: seen({ snapshotReference: "snapshot-1", population: "token-accounts", truncated: true, observedSupply: "500",
      accounts: [{ address: "synthetic-holder", owner: "synthetic-owner", amount: "500" }] }),
    listing: seen(LISTING), projectionAge: AGE,
    fieldAges: { snapshot: AGE, totalSupply: AGE, supplyCoverage: AGE, holderCount: AGE },
  }],
  MarketEvidence: [{ projectId: "synthetic-project", state: "observed", coverage: COUNTS, bundle: BUNDLE,
    listing: seen(LISTING), projectionAge: AGE }],
  MarketQuote: [{ projectId: "synthetic-project", listing: seen(LISTING), state: "observed", coverage: COUNTS,
    preview: PREVIEW }],
  MarketListingResult: [{ record: RECORD, history: [RECORD], state: "observed", coverage: COUNTS }],
  IntelTokenEvidence: [{ ...INTEL, bundle: BUNDLE }],
  IntelDeveloperHistory: [{ ...INTEL, subject: DEVELOPER, history: seen([{ projectId: "prior-1", mint: "synthetic-prior",
    createdAt: AT, launch: seen({ creatorAddress: "synthetic-wallet", createdAt: AT }), graduated: seen(false),
    abandoned: seen(true), lastObservedActivity: seen(AT) }]) }],
  IntelTokenHolders: [{ ...INTEL, subject: SUBJECT, holders: seen({
    snapshotReference: "snapshot-1", population: "token-accounts", truncated: false, observedSupply: "500",
    accounts: [{ address: "synthetic-holder", owner: "synthetic-owner", amount: "500", share: THIRD,
      exclusion: seen("curve") }],
    totalSupply: seen("1500"), observedShare: THIRD,
    exclusions: [{ classification: "pool", examined: 1, amount: "0", share: THIRD }],
    remainingObservedAmount: "500", remainingObservedShare: THIRD,
  }) }],
};
const COMPONENTS = Object.keys(DOCUMENTS);

interface Position { readonly label: string; readonly path: Path; readonly value: Json }

/** Names the shapes that repeat across documents, so one expected row covers every copy of a field. */
function family(value: Json): string | undefined {
  if (!isObject(value)) return undefined;
  const has = (...keys: string[]) => keys.every(key => Object.hasOwn(value, key));
  if (has("modelCard")) return value.state === "observed" ? "evidence" : "absent";
  if (has("limitSeconds")) return has("asOf") ? "age" : "freshness";
  if (has("detector")) return "card";
  if (has("examined", "total")) return "coverage";
  if (has("originState", "history")) return "listing";
  if (has("grade")) return "bundle";
  if (has("basis")) return has("score") ? "reported" : "heuristic";
  if (has("numerator")) return "fraction";
  return has("kind", "mint") ? "tokenSubject" : has("kind", "wallet") ? "developerSubject" : undefined;
}

/** Every position inside a document, parents first. An observed value keeps the label of its own field. */
function positions(value: Json, label: string, path: Path = []): Position[] {
  const own = family(value) ?? label;
  const children = Array.isArray(value)
    ? value.map((item, index): Position => ({ label: own + "[]", path: [...path, index], value: item }))
    : isObject(value) ? Object.entries(value).map(([key, item]): Position =>
      ({ label: (own === "evidence" && key === "value" ? label : own) + "." + key, path: [...path, key], value: item }))
    : [];
  return [{ label, path, value }, ...children.flatMap(child => positions(child.value, child.label, child.path))];
}

/** Rebuilds a document with one position changed. An undefined result removes the key. */
function edit(value: Json, path: Path, change: (old: Json) => Json | undefined): Json {
  if (path.length === 0) return change(value) as Json;
  const [head, ...tail] = path;
  if (Array.isArray(value)) return value.map((item, index) => index === head ? edit(item, tail, change) : item);
  return Object.fromEntries(Object.entries(value as JsonObject).flatMap(([key, item]) => {
    const next = key === head ? edit(item, tail, change) : item;
    return next === undefined ? [] : [[key, next]];
  }));
}

/** Visits every position of every document, with a check of what the schema makes of a replacement. */
function visit(each: (position: Position, takes: (change: (old: Json) => Json | undefined) => boolean, where: string) => void) {
  for (const name of COMPONENTS) {
    for (const document of DOCUMENTS[name]!) {
      for (const position of positions(document, name)) {
        each(position, change => admits(marketIntelSchemas[name]!, edit(document, position.path, change)),
          name + " " + position.path.join("."));
      }
    }
  }
}

/** Collects one outcome per label. Two copies of the same field that disagree are a failure, not a choice. */
class Outcomes {
  readonly found: Record<string, string> = {};
  add(label: string, outcome: string, where: string): void {
    assert.equal(this.found[label] ?? outcome, outcome, label + " differs at " + where);
    this.found[label] = outcome;
  }
  except(plain: string): Record<string, string> {
    return Object.fromEntries(Object.entries(this.found).filter(([, outcome]) => outcome !== plain));
  }
}
/** Expected outcomes, written as one row per outcome. */
const table = (rows: ReadonlyArray<readonly [string, readonly string[]]>): Record<string, string> => {
  const labels = rows.flatMap(([, names]) => names);
  assert.equal(new Set(labels).size, labels.length, "a label is listed twice");
  return Object.fromEntries(rows.flatMap(([outcome, names]) => names.map(name => [name, outcome])));
};
const under = (prefix: string, ...names: string[]) => names.map(name => prefix + name);

test("research evidence builds exactly the published two-member union", () => {
  const nullableOf = (schema: WireSchema) => ({ anyOf: [schema, { type: "null" }] });
  const component = (name: string) => ({ $ref: REF_PREFIX + name });
  const metadata = {
    kind: { type: "string", enum: ["fact", "interpretation", "risk"] }, source: nullableOf({ type: "string" }),
    observedAt: nullableOf({ type: "number" }), method: { type: "string" }, coverage: component("ResearchCoverage"),
    modelCard: nullableOf(component("ResearchModelCard")), freshness: component("ResearchFreshness"),
  };
  const required = ["kind", "source", "observedAt", "method", "coverage", "modelCard", "state", "value", "confidence"];
  const inners: WireSchema[] = [{ type: "string" }, {}, { type: "object", properties: {}, additionalProperties: false }];
  for (const inner of inners) {
    assert.deepEqual(researchEvidence(inner), { oneOf: [
      { type: "object", required, additionalProperties: false, properties: { ...metadata,
        state: { type: "string", enum: ["unknown", "unavailable"] }, value: { type: "null" }, confidence: { type: "null" } } },
      { type: "object", required, additionalProperties: false, properties: { ...metadata,
        state: { const: "observed" }, value: inner, confidence: nullableOf(component("ResearchConfidence")) } },
    ] });
  }
});

test("research evidence leaves its input alone and hands out fresh containers", () => {
  const freeze = (node: unknown): void => {
    if (typeof node !== "object" || node === null) return;
    Object.freeze(node);
    Object.values(node).forEach(freeze);
  };
  const inputs: WireSchema[] = [{}, { type: "string", enum: ["a"] },
    { type: "object", properties: { a: { type: "array", items: { type: "number" } } }, required: ["a"],
      additionalProperties: false },
    structuredClone(researchEvidence(str))];
  for (const input of inputs) {
    const before = structuredClone(input);
    // A write to a frozen input would throw, and an unfrozen copy shows a silent one.
    const open = structuredClone(input);
    researchEvidence(open);
    assert.deepEqual(open, before);
    freeze(input);
    const first = researchEvidence(input);
    assert.deepEqual(input, before);
    assert.equal(first.oneOf![1]!.properties!.value, input, "the observed member carries the caller's own schema");
    assert.notEqual(first.oneOf![0]!.properties!.value, input, "the missing member never does");
    // Damage every container the call created. The next call must not notice that.
    const expected = structuredClone(first);
    for (const member of first.oneOf!) {
      Object.assign(member.properties!, { value: { type: "boolean" }, extra: {} });
      (member.required as string[]).length = 0;
      Object.assign(member, { additionalProperties: true });
    }
    (first.oneOf as WireSchema[]).length = 1;
    assert.deepEqual(researchEvidence(input), expected);
  }
});

const INNER: ReadonlyArray<readonly [string, WireSchema, readonly Json[], readonly Json[]]> = [
  ["text", str, ["", "text"], [null, 0, true, [], {}]],
  ["measure", num, [0, -1.5, AT], [null, "0", false, [], {}]],
  ["count", nonnegative, [0, 7], [null, -1, 0.5, "0", []]],
  ["list", array(str), [[], ["a"]], [null, "a", [1], [null], {}]],
  ["object", obj({ id: str }), [{ id: "a" }], [null, {}, { id: 1 }, { id: "a", extra: "b" }, []]],
  ["component", ref("ExactFraction"), [THIRD], [null, "1/3", { numerator: "1" }, { ...THIRD, value: 0.33 }]],
  ["nested evidence", researchEvidence(nonnegative), [seen(0), ABSENT, UNKNOWN], [null, 0, seen(-1), { ...ABSENT, value: 0 }]],
];

test("unknown, unavailable and observed evidence stay three separate states", () => {
  for (const [label, inner, good, bad] of INNER) {
    const schema = researchEvidence(inner);
    const missing = [UNKNOWN, ABSENT, { ...UNKNOWN, state: "unavailable" }, { ...ABSENT, state: "unknown" },
      { ...ABSENT, modelCard: CARD }];
    accepts(schema, missing, label);
    accepts(schema, good.map(value => seen(value)), label);
    rejects(schema, bad.map(value => seen(value)), label);
    for (const record of missing) {
      rejects(schema, [...good, 0, "", false, []].map(value => ({ ...record, value })), label + " value on a missing record");
      rejects(schema, [REPORTED, HEURISTIC, 0].map(confidence => ({ ...record, confidence })), label + " confidence");
      rejects(schema, ["observed", "safe", "checked", "Unknown", "", null].map(state => ({ ...record, state })), label);
    }
    for (const state of ["unknown", "unavailable", "Observed", "safe", null]) {
      rejects(schema, good.map(value => ({ ...seen(value), state })), label + " relabelled as " + state);
    }
    // A bare value has no method, coverage or source, so it is never evidence by itself.
    if (label !== "nested evidence") rejects(schema, good, label);
  }
  accepts(researchEvidence(nullable(num)), [seen(null), seen(0), UNKNOWN], "an observed null is not a missing record");
});

test("evidence metadata may be unknown on either side but must always be stated", () => {
  const schema = researchEvidence(num);
  // Current contract: an observed value may state that its source, time and confidence are not known.
  accepts(schema, [seen(1, { source: null, observedAt: null, confidence: null })]);
  accepts(schema, ["fact", "interpretation", "risk"].flatMap(kind => [seen(1, { kind }), { ...UNKNOWN, kind }]));
  // Forecasts have no published wire form.
  rejects(schema, ["prediction", "Fact", "", null].flatMap(kind => [seen(1, { kind }), { ...UNKNOWN, kind }]), "kind");
  // Research times are Unix seconds. Launchpad evidence uses ISO text instead.
  rejects(schema, [ISO, String(AT)].flatMap(observedAt => [seen(1, { observedAt }), { ...ABSENT, observedAt }]), "time");
  const { freshness: _, ...undecorated } = seen(1);
  accepts(schema, [undecorated, UNKNOWN], "freshness is added by a later step");
  rejects(schema, [seen(1, { freshness: null }), { ...ABSENT, freshness: null }], "null freshness");
});

test("the open evidence component carries any JSON value, a missing record carries none", () => {
  const schema = marketIntelSchemas.ResearchEvidence!;
  assert.deepEqual(schema, researchEvidence(unknown));
  fc.assert(fc.property(fc.jsonValue(), generated => {
    const value = generated as Json;
    accepts(schema, [seen(value)]);
    for (const record of [UNKNOWN, ABSENT]) assert.equal(admits(schema, { ...record, value }), value === null);
  }), { seed: 300601, numRuns: 300, examples: [[null], [0], [""], [false], [[]], [{}], [{ state: "unknown" }]] });
  const { value: _, ...valueless } = seen(1);
  rejects(schema, [valueless], "observed without a value");
});

test("every component has a valid document that fits no other component", () => {
  assert.deepEqual(COMPONENTS, Object.keys(marketIntelSchemas));
  for (const name of COMPONENTS) {
    for (const document of DOCUMENTS[name]!) {
      assert.deepEqual(COMPONENTS.filter(other => admits(marketIntelSchemas[other]!, document)), [name]);
    }
    rejects(marketIntelSchemas[name]!, [undefined, null, {}, [], "", 0, true, DOCUMENTS[name]], name);
  }
});

test("no object in any document accepts an extra field", () => {
  let checked = 0;
  visit(({ value }, takes, where) => {
    if (!isObject(value)) return;
    for (const [key, item] of [["safe", true], ["Value", null], ["actorId", "synthetic-admin"]] as const) {
      if (Object.hasOwn(value, key)) continue;
      assert.equal(takes(old => ({ ...(old as JsonObject), [key]: item })), false, where + " took " + key);
      checked += 1;
    }
  });
  assert.ok(checked > 1_000, "the walk reached the nested objects");
});

test("only the listed fields are optional", () => {
  const outcomes = new Outcomes();
  visit(({ label, path }, takes, where) => {
    if (typeof path.at(-1) === "string") outcomes.add(label, takes(() => undefined) ? "optional" : "required", where);
  });
  assert.deepEqual(outcomes.except("required"), table([["optional", [
    "evidence.freshness", "absent.freshness", "MarketListingResult.record.synthetic", "MarketListingResult.history[].synthetic",
    ...under("MarketProject.chart.value.", "candles[].quoteMint", "candles[].quoteDecimals", "markers[].amount"),
  ]]]));
});

test("a wrong JSON type is refused everywhere except listed nullable and open fields", () => {
  const probes: Readonly<Record<string, Json>> = { null: null, boolean: true, number: 1, string: "1", array: [], object: {} };
  const typeOf = (value: Json) => value === null ? "null" : Array.isArray(value) ? "array" : typeof value;
  const outcomes = new Outcomes();
  visit(({ label, value }, takes, where) => {
    const taken = Object.keys(probes).filter(type => type !== typeOf(value) && takes(() => probes[type]!));
    // A field that this document leaves null says nothing about the types it takes when present.
    outcomes.add(label + (value === null ? " (null)" : ""), taken.join(" ") || "none", where);
  });
  const metrics = ["precision", "recall", "specificity", "balancedAccuracy"]
    .flatMap(name => [name + ".value", name + ".interval"]);
  assert.deepEqual(outcomes.except("none"), table([
    ["null", [
      ...under("age.", "observedAt", "asOf", "ageSeconds", "limitSeconds"),
      ...under("freshness.", "ageSeconds", "limitSeconds"), ...under("coverage.", "examined", "total"),
      ...under("absent.", "source", "observedAt"),
      ...under("evidence.", "source", "observedAt", "modelCard", "confidence"),
      ...under("card.", "holdoutReport", "holdoutResults", "holdoutResults[].threshold", "holdoutResults[].metrics"),
      ...under("card.holdoutResults[].metrics.", ...metrics),
      ...under("bundle.grade.", "method[].source", "freshness[].observedAt", "freshness[].ageSeconds"),
      "listing.delistReason", "MarketListingResult.record.delistReason", "MarketListingResult.history[].delistReason",
      "MarketEvidence.bundle", "MarketQuote.preview", "MarketQuote.preview.quote.routePlan.value[].updateContextSlot",
      "MarketProject.chart.value.candles[].quoteDecimals", "MarketHolders.snapshot.value.accounts[].owner",
      ...under("IntelTokenHolders.holders.value.", "accounts[].owner", "accounts[].share", "observedShare",
        "exclusions[].share", "remainingObservedShare"),
      ...["IntelTokenEvidence", "IntelDeveloperHistory", "IntelTokenHolders"].map(name => name + ".page.nextCursor"),
    ]],
    // Research methods differ in value type, so this field is open.
    ["null boolean number array object", ["ResearchEvidence.value", "bundle.entries[].value"]],
  ]));
});

test("every closed vocabulary admits exactly its published words", () => {
  const found = "MarketSearch.results[].";
  const stream = (prefix: string, ...names: string[]) => under(prefix + "streamCoverage.value.", ...names);
  const listings = ["listing.", "MarketListingResult.record.", "MarketListingResult.history[]."];
  const trails = ["listing.history[].", "MarketListingResult.record.audit.", "MarketListingResult.history[].audit."];
  const words = table([
    ["observed", ["evidence.state", "MarketListingResult.state"]],
    // The missing records above all sit in open fields. An open value may be null, so only there
    // can a missing record also read as an observed null. Typed fields refuse that relabelling.
    ["observed unknown unavailable", ["absent.state", ...listings.map(name => name + "originState"),
      "MarketSearch.state", "MarketEvidence.state", "MarketQuote.state", "MarketQuote.preview.state"]],
    ["fact interpretation risk", ["evidence.kind", "absent.kind"]],
    ["unknown fresh stale", ["age.freshness", "freshness.state"]],
    ["temporal stratified", ["card.holdoutResults[].split"]],
    ["selected disabled unavailable", ["card.holdoutResults[].thresholdStatus"]],
    ["source-reported", ["reported.basis"]],
    ["heuristic", ["heuristic.basis"]],
    ["low medium high", ["heuristic.level"]],
    ["complete partial unknown", ["bundle.grade.coverage[].extent"]],
    ["token", ["tokenSubject.kind"]],
    ["developer", ["developerSubject.kind"]],
    ["listed pending refused delisted", [...listings, ...trails].map(name => name + "status")],
    ["admitted pending refused", listings.map(name => name + "admission.state")],
    ["bark-origin-observed external-origin-observed origin-not-established configured-policy",
      listings.map(name => name + "admission.reason")],
    ["owner-request listing-policy source-unavailable administrative", listings.map(name => name + "delistReason")],
    ["admission delist", trails.map(name => name + "action")],
    ["bark-origin-observed external-origin-observed origin-not-established configured-policy " +
      "owner-request listing-policy source-unavailable administrative", trails.map(name => name + "reason")],
    ["recency volume holders graduationProgress", ["MarketSearch.sort", "MarketSearch.rankingInputs[]"]],
    ["exact-address selected-data-desc prefix approximate-prefix project-id-asc", ["MarketSearch.ordering[]"]],
    ["exact-address prefix approximate-prefix browse", [found + "match"]],
    ["new near-graduation graduated unknown", [found + "group", "MarketProject.group"]],
    ["confirmed finalized", [found, "MarketProject.", "IntelTokenEvidence.", "IntelDeveloperHistory.", "IntelTokenHolders."]
      .map(name => name + "commitment").concat(stream(found, "commitment", "gaps[].commitment"),
        stream("MarketProject.", "commitment", "gaps[].commitment"))],
    // The stream never claims complete coverage. A gap is reported as unknown, not as an outage.
    ["partial", [...stream(found, "coverage"), ...stream("MarketProject.", "coverage")]],
    ["unknown", [...stream(found, "gaps[].status", "gaps[].coverage"),
      ...stream("MarketProject.", "gaps[].status", "gaps[].coverage")]],
    ["1m 5m 15m 1h 4h 1d", ["MarketProject.chart.value.interval"]],
    ["launch graduation fee-change reserve-release", ["MarketProject.chart.value.markers[].kind"]],
    ["buy sell", ["MarketProject.history.value[].value.side.value"]],
    ["token-accounts", ["MarketHolders.snapshot.value.population", "IntelTokenHolders.holders.value.population"]],
    ["route-quote-preview", ["MarketQuote.preview.kind"]],
    ["simulation devnet localnet", ["MarketQuote.preview.request.network"]],
    ["curve pool burn team-vesting known-program-account",
      under("IntelTokenHolders.holders.value.", "accounts[].exclusion.value", "exclusions[].classification")],
  ]);
  const amounts = table([
    ["-7 0 7 18446744073709551617", [
      "fraction.numerator", "fraction.denominator",
      ...under("MarketProject.chart.value.", "candles[].volumeBase", "candles[].volumeQuote", "markers[].amount"),
      ...under("MarketProject.history.value[].value.", "baseSize", "quoteSize"),
      ...under("MarketHolders.", "totalSupply.value", "snapshot.value.observedSupply", "snapshot.value.accounts[].amount"),
      ...under("MarketQuote.preview.quote.", "inAmount.value", "outAmount.value", "otherAmountThreshold.value",
        "routePlan.value[].inAmount", "routePlan.value[].outAmount"),
      ...under("MarketQuote.preview.fees.", "signatureFeeLamports.value", "prioritizationFeeLamports.value",
        "rentFeeLamports.value"),
      "MarketQuote.preview.expiry.lastValidBlockHeight.value",
      ...under("IntelTokenHolders.holders.value.", "observedSupply", "totalSupply.value", "accounts[].amount",
        "exclusions[].amount", "remainingObservedAmount"),
    ]],
    // A preview request spends something, so zero and negative amounts are not requests.
    ["7 18446744073709551617", ["MarketQuote.preview.request.amount"]],
  ]);
  const sorted = (rows: Record<string, string>) =>
    Object.fromEntries(Object.entries(rows).map(([label, text]) => [label, text.split(" ").sort().join(" ")]));
  // Each field is offered every word of every other field, plus near misses that must never pass.
  const pool = [...new Set([...Object.values({ ...words, ...amounts }).flatMap(text => text.split(" ")),
    "", "safe", "verified", "Observed", "observed ", "prediction", "processed", "mainnet", "mainnet-beta",
    "1.5", "07", "+7", "7e3", "0x7", " 7", "7\n", "1s"])];
  const outcomes = new Outcomes();
  visit(({ label, value }, takes, where) => {
    if (typeof value !== "string") return;
    // No vocabulary or amount admits any of these three, so a field that takes them all is free text.
    const free = ["", "safe", "7\n"].every(word => takes(() => word));
    outcomes.add(label, free ? "free text" : pool.filter(word => takes(() => word)).sort().join(" "), where);
  });
  assert.deepEqual(outcomes.except("free text"), sorted({ ...words, ...amounts }));
});

test("counts are whole and non-negative, confidence stays between zero and one", () => {
  const outcomes = new Outcomes();
  const probes = [-1, 0, 0.5, 1, 1.5, 2];
  visit(({ label, value }, takes, where) => {
    if (typeof value === "number") outcomes.add(label, probes.filter(probe => takes(() => probe)).join(" "), where);
  });
  const stream = (prefix: string) =>
    under(prefix + "streamCoverage.value.", "window.from", "window.to", "gaps[].from", "gaps[].to", "missingSlots");
  assert.deepEqual(outcomes.except(probes.join(" ")), table([
    ["0 1 2", [
      "coverage.examined", "coverage.total", ...under("card.labels.", "total", "rug", "unclear", "survivor"),
      ...under("card.holdoutResults[].metrics.matrix.", "truePositives", "falsePositives", "trueNegatives", "falseNegatives"),
      ...under("bundle.grade.", "dataQuality.observed", "dataQuality.unknown", "dataQuality.unavailable", "method[].index",
        "coverage[].index", "freshness[].index"),
      "MarketSearch.total", ...stream("MarketSearch.results[]."), ...stream("MarketProject."),
      ...under("MarketProject.chart.value.candles[].", "trades", "quoteDecimals"),
      "IntelTokenHolders.holders.value.exclusions[].examined",
      ...["IntelTokenEvidence", "IntelDeveloperHistory", "IntelTokenHolders"].map(name => name + ".page.displayed"),
    ]],
    ["0 0.5 1", ["reported.score"]],
  ]));
  // JSON prints a non-finite number as null, so no number field may take one.
  const outside = [NaN, Infinity, 1.0000001, -0.0000001];
  rejects(marketIntelSchemas.ResearchConfidence!, outside.map(score => ({ ...REPORTED, score })));
});

test("fixed labels cannot be flipped, only measured flags take both values", () => {
  const outcomes = new Outcomes();
  visit(({ label, value }, takes, where) => {
    if (typeof value === "boolean") outcomes.add(label, [true, false].filter(probe => takes(() => probe)).join(" "), where);
  });
  assert.deepEqual(outcomes.found, table([
    ["false", ["card.heldOutValidated"]],
    ["true", ["IntelTokenEvidence.synthetic", "IntelDeveloperHistory.synthetic", "IntelTokenHolders.synthetic",
      "MarketListingResult.record.synthetic", "MarketListingResult.history[].synthetic",
      "MarketHolders.snapshot.value.truncated"]],
    ["true false", ["IntelTokenHolders.holders.value.truncated",
      ...under("IntelDeveloperHistory.history.value[].", "graduated.value", "abandoned.value")]],
  ]));
});

test("any observation can go missing, but never with a value attached", () => {
  let replaced = 0;
  visit(({ value }, takes, where) => {
    if (family(value) !== "evidence") return;
    replaced += 1;
    for (const missing of [UNKNOWN, ABSENT]) {
      assert.equal(takes(() => missing), true, where + " may be " + String(missing.state));
      assert.equal(takes(old => ({ ...missing, value: (old as JsonObject).value! })), false, where + " kept its value");
      assert.equal(takes(() => ({ ...missing, value: 0 })), false, where + " became zero");
    }
    assert.equal(takes(old => (old as JsonObject).value), false, where + " lost its envelope");
  });
  assert.ok(replaced > 50, "the walk reached the observations");
});

test("lists may be empty, which stays apart from a missing list", () => {
  const lists = new Set<string>();
  visit(({ label, value }, takes, where) => {
    if (!Array.isArray(value)) return;
    lists.add(label);
    assert.equal(takes(() => []), true, where + " may be empty");
    assert.equal(takes(old => [...(old as Json[]), null]), false, where + " took a null row");
  });
  assert.deepEqual([...lists].sort(), [
    "card.holdoutResults", "card.caveats", "listing.history", "listing.admission.evidenceReferences",
    ...under("bundle.", "entries", "grade.method", "grade.coverage", "grade.freshness"),
    ...under("MarketSearch.", "ordering", "rankingInputs", "results", "results[].streamCoverage.value.gaps"),
    ...under("MarketProject.", "streamCoverage.value.gaps", "chart.value.candles", "chart.value.markers", "history.value"),
    "MarketHolders.snapshot.value.accounts", "MarketQuote.preview.quote.routePlan.value",
    ...under("MarketListingResult.", "history", "history[].admission.evidenceReferences",
      "record.admission.evidenceReferences"),
    "IntelDeveloperHistory.history.value", ...under("IntelTokenHolders.holders.value.", "accounts", "exclusions"),
  ].sort());
  const schema = marketIntelSchemas.IntelDeveloperHistory!;
  const document = DOCUMENTS.IntelDeveloperHistory![0]!;
  accepts(schema, [edit(document, ["history"], () => seen([])), edit(document, ["history"], () => UNKNOWN)]);
  rejects(schema, [edit(document, ["history"], () => ({ ...UNKNOWN, value: [] }))], "unknown history printed as empty");
});

test("subjects and confidence name exactly one kind", () => {
  rejects(marketIntelSchemas.ResearchSubject!, [{ ...SUBJECT, kind: "developer" }, { ...DEVELOPER, kind: "token" },
    { ...SUBJECT, wallet: "both" }, { ...DEVELOPER, mint: "both" }, { kind: "token" }, { mint: "synthetic-mint" }]);
  rejects(marketIntelSchemas.ResearchConfidence!, [{ ...REPORTED, level: "low" }, { ...HEURISTIC, score: 0.5 },
    { ...REPORTED, basis: "heuristic" }, { ...HEURISTIC, basis: "source-reported" }, { basis: "heuristic" }, { score: 0.5 }]);
  for (const [name, wrong] of [["IntelDeveloperHistory", SUBJECT], ["IntelTokenHolders", DEVELOPER]] as const) {
    rejects(marketIntelSchemas[name]!, [edit(DOCUMENTS[name]![0]!, ["subject"], () => wrong)], name);
  }
  // A bundle may describe either kind.
  accepts(marketIntelSchemas.ResearchBundle!, [{ ...BUNDLE, subject: DEVELOPER }]);
});

test("the public listing hides the reviewer that the admin record names", () => {
  const actor = { actorId: "synthetic-admin" };
  rejects(marketIntelSchemas.PublicMarketListing!, [{ ...LISTING, history: [{ ...AUDIT, ...actor }] }, { ...LISTING, ...actor },
    { ...LISTING, audit: RECORD.audit }, RECORD], "public listing");
  const result = DOCUMENTS.MarketListingResult![0]!;
  rejects(marketIntelSchemas.MarketListingResult!, [edit(result, ["record", "audit", "actorId"], () => undefined),
    edit(result, ["history", 0, "audit"], () => AUDIT)], "admin record");
});

test("a quote preview keeps zero fees, unknown fees and an absent preview apart", () => {
  const schema = marketIntelSchemas.MarketQuote!;
  const quote = DOCUMENTS.MarketQuote![0]!;
  const fee = (evidence: Json) => edit(quote, ["preview", "fees", "feeBps"], () => evidence);
  accepts(schema, [fee(seen(0)), fee(UNKNOWN), fee(ABSENT)], "venue fee");
  rejects(schema, [fee(0), fee(null), fee({ ...UNKNOWN, value: 0 }),
    edit(quote, ["preview", "fees", "feeBps"], () => undefined)], "venue fee");
  accepts(schema, ["unknown", "unavailable"].map(state => ({ ...(quote as JsonObject), state, preview: null })), "no preview");
  rejects(schema, [edit(quote, ["preview"], () => undefined), edit(quote, ["preview"], () => ({}))], "no preview");
});

test("exact amounts of any size survive as strings and never as JSON numbers", () => {
  const holders = DOCUMENTS.MarketHolders![0]!;
  const amount = ["snapshot", "value", "accounts", 0, "amount"];
  fc.assert(fc.property(fc.bigInt({ min: 0n, max: 1n << 200n }), units => {
    const text = units.toString();
    accepts(marketIntelSchemas.ExactFraction!, [{ numerator: text, denominator: (units + 1n).toString() }]);
    accepts(marketIntelSchemas.MarketHolders!, [edit(holders, amount, () => text)]);
    for (const bad of [Number(units), text + ".0", "0" + text, text + "e0", text + " "]) {
      rejects(marketIntelSchemas.ExactFraction!, [{ ...THIRD, numerator: bad }, { ...THIRD, denominator: bad }]);
      rejects(marketIntelSchemas.MarketHolders!, [edit(holders, amount, () => bad)]);
    }
  }), { seed: 300602, numRuns: 200, examples: [[0n], [9007199254740993n], [1n << 64n]] });
});

const PROJECT = "/market/projects/:projectId";
interface Row { method: string; path: string; query: string[]; body?: "required" | "optional"; response: string }
/** Written out by hand, so any route change must be repeated here on purpose. */
const TABLE: readonly Row[] = [
  { method: "GET", path: "/market/discovery", query: ["sort", "limit"], response: "MarketSearch" },
  { method: "GET", path: "/market/search", query: ["sort", "limit", "q"], response: "MarketSearch" },
  { method: "GET", path: PROJECT, query: [], response: "MarketProject" },
  { method: "GET", path: PROJECT + "/holders", query: [], response: "MarketHolders" },
  { method: "GET", path: PROJECT + "/evidence", query: [], response: "MarketEvidence" },
  { method: "GET", path: PROJECT + "/quote", query: ["inputMint!", "outputMint!", "amount!", "network"],
    response: "MarketQuote" },
  { method: "POST", path: PROJECT + "/admission", query: [], body: "optional", response: "MarketListingResult" },
  { method: "POST", path: PROJECT + "/delist", query: [], body: "required", response: "MarketListingResult" },
  { method: "GET", path: "/intel/tokens/:mint/evidence", query: ["limit", "cursor"], response: "IntelTokenEvidence" },
  { method: "GET", path: "/intel/creators/:address/history", query: ["limit", "cursor"], response: "IntelDeveloperHistory" },
  { method: "GET", path: "/intel/tokens/:mint/holders", query: ["limit", "cursor"], response: "IntelTokenHolders" },
];

test("every wire route has the expected method, query, body and response", () => {
  const actual = Object.entries(marketIntelWire).map(([path, route]): Row => {
    const { query = {}, body, bodyOptional, response, ...rest } = route;
    assert.deepEqual(rest, {}, path);
    assert.ok(bodyOptional === undefined || (bodyOptional === true && body !== undefined), path);
    // The wire map has no method of its own. The route table owns it.
    const routed = ROUTES.filter(entry => entry.path === path);
    assert.equal(routed.length, 1, path + " must be routed exactly once");
    assert.deepEqual(Object.keys(response!), ["$ref"], path);
    return { method: routed[0]!.method, path,
      query: Object.entries(query).map(([name, def]) => name + (def.required ? "!" : "")),
      ...(body === undefined ? {} : { body: bodyOptional ? "optional" : "required" }),
      response: response!.$ref!.slice(REF_PREFIX.length) };
  });
  assert.deepEqual(actual, TABLE);
});

test("route methods and paths are unique and match the route table both ways", () => {
  const paths = Object.keys(marketIntelWire);
  for (const path of paths) assert.match(path, /^\/(?:market|intel)(?:\/(?:[a-z]+|:[a-z][A-Za-z]*))+$/);
  const routed = [...MARKET_ROUTES, ...INTEL_ROUTES].filter(route => route.path !== MARKET_CANDLE_PATH);
  assert.deepEqual(routed.map(route => route.path).sort(), [...paths].sort());
  // Two templates that differ only in a parameter name would match the same request.
  const shape = (method: string, path: string) => method + " " + path.replace(/:[A-Za-z]+/g, ":");
  const everywhere = ROUTES.map(route => shape(route.method, route.path));
  for (const { method, path } of TABLE) {
    assert.equal(everywhere.filter(entry => entry === shape(method, path)).length, 1, method + " " + path);
    assert.equal(WIRE_ROUTES[path], marketIntelWire[path], path);
  }
});

test("every reference resolves inside this module and no component is unused", () => {
  const collect = (root: unknown, names = new Set<string>()): Set<string> => {
    if (typeof root !== "object" || root === null) return names;
    for (const [key, child] of Object.entries(root)) {
      if (key !== "$ref") {
        collect(child, names);
        continue;
      }
      const name = (child as string).slice(REF_PREFIX.length);
      const target = resolve(child as string);
      if (names.has(name)) continue;
      names.add(name);
      collect(target, names);
    }
    return names;
  };
  // Starting from the routes alone must reach every published component.
  assert.deepEqual([...collect(marketIntelWire)].sort(), [...COMPONENTS].sort());
  collect(marketIntelSchemas);
  for (const name of COMPONENTS) assert.equal(WIRE_SCHEMAS[name], marketIntelSchemas[name], name);
});

test("each route response takes its own documents and refuses all others", () => {
  for (const { path, response } of TABLE) {
    const schema = marketIntelWire[path]!.response!;
    accepts(schema, DOCUMENTS[response]!, path);
    rejects(schema, [null, {}, [], ...COMPONENTS.filter(name => name !== response).flatMap(name => DOCUMENTS[name]!)], path);
  }
});

test("query filters admit only their published values", () => {
  const listing: Record<string, readonly [readonly unknown[], readonly unknown[]]> = {
    sort: [["recency", "volume", "holders", "graduationProgress"], ["price", "Volume", "", null, ["volume"]]],
    limit: [[1, 50, 200], [0, 201, -1, 1.5, "10", null, NaN, Infinity]],
  };
  const mint = [["m", "x".repeat(128), "\u{1F436}".repeat(128)], ["", "x".repeat(129), null, 1, ["m"]]] as const;
  const page = { limit: listing.limit!, cursor: [["", "cursor-1"], [null, 1, []]] } as const;
  const cases: Record<string, Record<string, readonly [readonly unknown[], readonly unknown[]]>> = {
    "/market/discovery": listing,
    "/market/search": { ...listing, q: [["", "syn", "x".repeat(128)], ["x".repeat(129), null, 1]] },
    [PROJECT + "/quote"]: {
      inputMint: mint, outputMint: mint,
      amount: [["1", "18446744073709551617", "9".repeat(128)],
        ["0", "-1", "01", "1.5", "1e3", "", " 1", "1\n", "9".repeat(129), 1, null]],
      network: [["simulation", "devnet", "localnet"], ["mainnet", "mainnet-beta", "testnet", "Devnet", "", null]],
    },
    "/intel/tokens/:mint/evidence": page, "/intel/creators/:address/history": page, "/intel/tokens/:mint/holders": page,
  };
  for (const { path } of TABLE) {
    const query = marketIntelWire[path]!.query ?? {};
    const expected = cases[path] ?? {};
    assert.deepEqual(Object.keys(query).sort(), Object.keys(expected).sort(), path);
    for (const [name, [good, bad]] of Object.entries(expected)) {
      accepts(query[name]!.schema, good, path + " ?" + name);
      rejects(query[name]!.schema, bad, path + " ?" + name);
    }
  }
});

test("listing bodies carry a reason at most and never an actor or a status", () => {
  const admission = marketIntelWire[PROJECT + "/admission"]!.body!;
  const delist = marketIntelWire[PROJECT + "/delist"]!.body!;
  accepts(admission, [{}]);
  accepts(delist, ["owner-request", "listing-policy", "source-unavailable", "administrative"].map(reason => ({ reason })));
  // An admission reason explains why a token was listed. It cannot justify a removal.
  const wrong = ["bark-origin-observed", "configured-policy", "", "other", null, 1, ["administrative"]];
  rejects(delist, wrong.map(reason => ({ reason })));
  rejects(delist, [{}, null, [], "administrative"]);
  rejects(admission, [null, [], "", { reason: "configured-policy" }]);
  for (const extra of [{ actorId: "caller" }, { status: "listed" }, { synthetic: false }, { at: ISO }]) {
    rejects(admission, [extra], "admission");
    rejects(delist, [{ reason: "administrative", ...extra }], "delist");
  }
});

test("the local reader throws on rules it cannot read", () => {
  assert.throws(() => admits({ type: "array", uniqueItems: true }, []), /keyword without a reader/);
  assert.throws(() => admits(obj({}, [], str), {}), /typed extra fields without a reader/);
  assert.throws(() => admits(ref("LaunchpadDraft"), {}), /dangling/);
  assert.throws(() => admits({ $ref: "ResearchCoverage" }, COUNTS), /dangling/);
});
