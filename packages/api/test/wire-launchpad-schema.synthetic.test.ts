import assert from "node:assert/strict";
import { test } from "node:test";
import fc from "fast-check";
import { LAUNCHPAD_MODES, LAUNCHPAD_ROUTES, WIRE_ROUTES, WIRE_SCHEMAS } from "../src/index.js";
import { launchpadEvidence, launchpadSchemas, launchpadWire, mode } from "../src/wire-launchpad.js";
import { array, nonnegative, nullable, obj, ref, str, type WireSchema } from "../src/wire-schema.js";

// Synthetic and offline. Payloads are invented, and each property has a fixed seed.

const REF_PREFIX = "#/components/schemas/";
const MODES = ["paper", "demo", "live", "event"];
const COVERAGES = ["unknown", "observed", "partial", "truncated"];
type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
type Path = readonly (string | number)[];
type Component = keyof typeof launchpadSchemas;

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const isType: Readonly<Record<NonNullable<WireSchema["type"]>, (value: unknown) => boolean>> = {
  object: isObject, array: Array.isArray, null: value => value === null,
  string: value => typeof value === "string", boolean: value => typeof value === "boolean",
  integer: Number.isInteger, number: Number.isFinite,
};

/** Reads only the keywords this contract uses. Any other keyword throws, so no rule is skipped. */
function admits(schema: WireSchema, value: unknown): boolean {
  const { type, $ref, properties = {}, required = [], additionalProperties, items, oneOf, anyOf, enum: allowed,
    pattern, minimum, description: _, ...rest } = schema;
  const { const: fixed, ...unread } = rest;
  assert.deepEqual(unread, {}, "keyword without a reader");
  assert.notEqual(typeof additionalProperties, "object", "typed extra fields without a reader");
  if ($ref !== undefined && !admits(resolve($ref), value)) return false;
  if (type !== undefined && !isType[type](value)) return false;
  if (Object.hasOwn(schema, "const") && value !== fixed) return false;
  if (allowed !== undefined && !allowed.some(entry => entry === value)) return false;
  if (pattern !== undefined && typeof value === "string" && !new RegExp(pattern, "u").test(value)) return false;
  if (minimum !== undefined && typeof value === "number" && value < minimum) return false;
  if (items !== undefined && Array.isArray(value) && !value.every(item => admits(items, item))) return false;
  if (isObject(value)) {
    if (!required.every(key => Object.hasOwn(value, key))) return false;
    for (const [key, item] of Object.entries(value)) {
      if (Object.hasOwn(properties, key)) {
        if (!admits(properties[key]!, item)) return false;
      } else if (additionalProperties === false) {
        return false;
      }
    }
  }
  if (anyOf !== undefined && !anyOf.some(option => admits(option, value))) return false;
  return oneOf === undefined || oneOf.filter(option => admits(option, value)).length === 1;
}

function resolve(reference: string): WireSchema {
  const name = reference.slice(REF_PREFIX.length);
  assert.ok(reference.startsWith(REF_PREFIX) && Object.hasOwn(launchpadSchemas, name), "dangling " + reference);
  return launchpadSchemas[name as Component];
}

const show = (value: unknown) => typeof value === "bigint" ? value + "n" : JSON.stringify(value) ?? String(value);
function accepts(schema: WireSchema, values: readonly unknown[], label = "value"): void {
  for (const value of values) assert.equal(admits(schema, value), true, label + " must be accepted: " + show(value));
}
function rejects(schema: WireSchema, values: readonly unknown[], label = "value"): void {
  for (const value of values) assert.equal(admits(schema, value), false, label + " must be rejected: " + show(value));
}

const AT = "2026-01-01T00:00:00Z";
const UNKNOWN = { state: "unknown", value: null, source: null, observedAt: null, coverage: "unknown" };
const UNAVAILABLE = { ...UNKNOWN, state: "unavailable" };
/** The unavailable state may name the source that failed, the time of the attempt, both or neither. */
const MISSING = [UNKNOWN, UNAVAILABLE, { ...UNAVAILABLE, source: "synthetic-rpc" }, { ...UNAVAILABLE, observedAt: AT },
  { ...UNAVAILABLE, source: "synthetic-rpc", observedAt: AT }];
const seen = (value: Json, coverage = "observed") =>
  ({ state: "observed", value, source: "synthetic-rpc", observedAt: AT, coverage });

const token = { kind: "projectToken", chain: "solana-localnet", decimals: 6, projectId: "synthetic-project" };
const native = { kind: "chainAsset", chain: "solana-localnet", decimals: 9, assetId: "synthetic-native" };
const units = (value: string, asset: Json = native) => ({ units: value, asset });
const identity = { name: "Synthetic", symbol: "SYN", description: "Invented for this test" };
const fee = seen({ amount: units("0"), exactUnits: seen({ numerator: "0", denominator: "1" }) });
const fact = { id: "fact-1", kind: "claimReceipt", recordedAt: AT, amount: seen(units("25")), synthetic: true };
const location = { chain: "solana-localnet", address: "synthetic-address" };
const discoveryRow = {
  synthetic: true, id: "row-1", commitment: "finalized", interpretation: { group: "new" }, facts: {
    stage: seen("curve"), tokenId: seen(location), curveId: seen("curve-1"), curveProgramId: seen("program-1"),
    poolId: UNAVAILABLE, poolProgramId: UNKNOWN, migrationTime: UNKNOWN, lastObservedActivity: seen(AT, "partial"),
  },
};

/** Observed values for each enveloped component, optional fields included. */
const PAYLOADS = {
  LaunchpadDraft: {
    id: "synthetic-project", identity, chain: "solana-localnet", templateVersion: "1", path: { kind: "curve" },
    supply: { fixedSupply: units("1000000000000000", token), ecosystemBps: 0,
      team: { kind: "linear", allocationBps: 500, cliffMonths: 6, linearMonths: 24 } },
  },
  LaunchpadQuote: {
    id: "quote-1", action: "buy", route: { kind: "curve" }, asset: token,
    expiry: { expiresAt: 1_800_000_000, freshness: seen({ quotedAt: 1_799_999_990, lastValidBlockHeight: "250" }) },
    minimumReceipt: units("990", token), totalPotentialDebit: [units("1005000")],
    waterfall: { service: fee, creator: fee, restrictedSupport: fee, venueOrLp: fee, provider: fee, gas: fee,
      bridge: UNKNOWN, spreadOrImpact: fee, financing: UNAVAILABLE },
    costs: { actualCost: UNKNOWN, potentialCost: seen([units("5000")]), recoverableReserve: seen([]) },
  },
  LaunchpadLifecycle: {
    state: "curve-trading", step: { stepId: "step-1", actualStage: seen("curve"), confirmation: seen("confirmed"),
      finality: UNKNOWN, amountsSpent: seen([units("5000")]), unusedReserves: seen([]),
      permittedNextActions: seen(["read"]) },
  },
  LaunchpadDiscovery: { synthetic: true, items: [discoveryRow], nextCursor: "cursor-1" },
  LaunchpadClaimStatus: { facts: [fact] },
  LaunchpadReceipts: { items: [fact], nextCursor: "cursor-1" },
} satisfies Partial<Record<Component, Json>>;
type Enveloped = keyof typeof PAYLOADS;
const ENVELOPED = Object.keys(PAYLOADS) as Enveloped[];
const reply = (name: Enveloped, as = "paper") => ({ mode: as, synthetic: true, evidence: seen(PAYLOADS[name]) });

const REQUEST = { identity, chain: "solana-localnet", templateVersion: "1", path: "curve",
  fixedSupply: { units: "1000000000000000", decimals: 6 } };

/** One complete, valid document for each named component. */
const DOCUMENTS: Readonly<Record<Component, Json>> = {
  LaunchpadAsset: token,
  LaunchpadAmount: units("1"),
  LaunchpadDraftRequest: REQUEST,
  LaunchpadDraft: reply("LaunchpadDraft"),
  LaunchpadQuote: reply("LaunchpadQuote"),
  LaunchpadLifecycle: reply("LaunchpadLifecycle"),
  LaunchpadDiscovery: reply("LaunchpadDiscovery"),
  LaunchpadClaimStatus: reply("LaunchpadClaimStatus"),
  LaunchpadReceipts: reply("LaunchpadReceipts"),
};
const COMPONENTS = Object.keys(DOCUMENTS) as Component[];

/** Every position inside a document, parents first. The root is the empty path. */
function positions(value: Json, path: Path = []): Array<[Path, Json]> {
  const children = typeof value !== "object" || value === null ? []
    : Array.isArray(value) ? value.map((item, index): [number, Json] => [index, item]) : Object.entries(value);
  return [[path, value], ...children.flatMap(([key, child]) => positions(child, [...path, key]))];
}
/** Rebuilds a document with one position changed. Returning undefined removes the key. */
function edit(value: Json, path: Path, change: (old: Json) => Json | undefined): Json {
  if (path.length === 0) return change(value) as Json;
  const [head, ...tail] = path;
  if (Array.isArray(value)) return value.map((item, index) => index === head ? edit(item, tail, change) : item);
  return Object.fromEntries(Object.entries(value as Record<string, Json>).flatMap(([key, item]) => {
    const next = key === head ? edit(item, tail, change) : item;
    return next === undefined ? [] : [[key, next]];
  }));
}
const withKey = (value: Json, key: string, item: Json): Json => ({ ...(value as Record<string, Json>), [key]: item });

test("mode accepts exactly the four published modes", () => {
  accepts(mode, MODES);
  assert.deepEqual(mode, { type: "string", enum: MODES });
  assert.deepEqual([...LAUNCHPAD_MODES], MODES, "the server reads modes from this list");
  rejects(mode, ["", "Paper", "PAPER", " paper", "paper ", "paper\n", "papеr", "mainnet", "devnet", "localnet", "test",
    "unknown", "paper,demo", "constructor", "__proto__"], "string");
  rejects(mode, [undefined, null, true, false, 0, 1, NaN, 1n, [], ["paper"], {}, { mode: "paper" }, new String("paper")],
  "non-string");
  fc.assert(fc.property(fc.oneof(fc.string(), fc.constantFrom(...MODES), fc.constantFrom(...MODES).map(name => name + "s")),
    text => assert.equal(admits(mode, text), MODES.includes(text))), { seed: 252001, numRuns: 400 });
});

const INNER: ReadonlyArray<readonly [string, WireSchema, readonly Json[], readonly unknown[]]> = [
  ["string", str, ["", "text"], [null, 0, true, [], {}]],
  ["count", nonnegative, [0, 7], [null, -1, 0.5, "0", []]],
  ["amount", ref("LaunchpadAmount"), [units("0"), units("-5", token)],
    [null, {}, "0", units("1.5"), { units: 0, asset: native }, { units: "0" }, units("0", null)]],
  ["list", array(str), [[], ["a", "b"]], [null, "a", [1], [null], {}]],
  ["object", obj({ id: str }), [{ id: "a" }], [null, {}, { id: 1 }, { id: "a", extra: "b" }, []]],
  ["nested evidence", launchpadEvidence(nonnegative), [seen(0), ...MISSING], [null, 0, seen(-1), { state: "unknown" }]],
];

test("evidence admits every missing state and coverage around any inner schema", () => {
  for (const [label, inner, good, bad] of INNER) {
    const schema = launchpadEvidence(inner);
    accepts(schema, MISSING, label);
    for (const coverage of COVERAGES) accepts(schema, good.map(value => seen(value, coverage)), label);
    rejects(schema, bad.map(value => ({ ...seen(null), value })), label);
    // A bare inner value carries no provenance, so it is never evidence by itself.
    if (label !== "nested evidence") rejects(schema, good, label);
  }
});

test("missing evidence can never carry a value, a coverage claim or another state", () => {
  for (const [label, inner, good] of INNER) {
    const schema = launchpadEvidence(inner);
    for (const missing of MISSING) {
      rejects(schema, good.map(value => ({ ...missing, value })), label);
      rejects(schema, ["observed", "partial", "truncated", "", null].map(coverage => ({ ...missing, coverage })), label);
      rejects(schema, ["safe", "checked", "observed", "Unknown", "", null, 0].map(state => ({ ...missing, state })), label);
    }
    // Unknown means nobody looked. Naming a source or a time would contradict that.
    rejects(schema, [{ ...UNKNOWN, source: "synthetic-rpc" }, { ...UNKNOWN, observedAt: AT }], label);
  }
  const nothing = launchpadEvidence(array(str));
  assert.notDeepEqual(seen([]), UNKNOWN);
  accepts(nothing, [seen([]), UNKNOWN], "observed empty and unknown stay separate states");
});

test("observed evidence needs provenance, a known coverage and a closed shape", () => {
  const schema = launchpadEvidence(nonnegative);
  const good = seen(3);
  rejects(schema, [null, 0, 1].map(source => ({ ...good, source })), "source");
  rejects(schema, [null, 1_800_000_000].map(observedAt => ({ ...good, observedAt })), "observedAt");
  rejects(schema, ["complete", "Partial", "", null, 1].map(coverage => ({ ...good, coverage })), "coverage");
  for (const variant of [good, ...MISSING]) {
    for (const key of Object.keys(variant)) rejects(schema, [edit(variant, [key], () => undefined)], "without " + key);
    rejects(schema, [{ ...variant, trusted: true }, { ...variant, reason: "provider text" }, [variant]], "open shape");
  }
  rejects(schema, [undefined, null, {}, [], "unknown", 0]);
  // A nullable inner schema still keeps an observed null apart from a missing observation.
  accepts(launchpadEvidence(nullable(nonnegative)), [seen(null), ...MISSING]);
});

test("each response admits every mode, with observed or missing evidence", () => {
  for (const name of ENVELOPED) {
    const schema = launchpadSchemas[name];
    for (const as of MODES) {
      accepts(schema, [reply(name, as)], name);
      for (const evidence of MISSING) accepts(schema, [{ mode: as, synthetic: true, evidence }, { mode: as, evidence }], name);
    }
    const good = reply(name);
    rejects(schema, ["mainnet", "Paper", "", null, 0, ["paper"]].map(as => ({ ...good, mode: as })), name + " mode");
    rejects(schema, [edit(good, ["mode"], () => undefined), edit(good, ["evidence"], () => undefined)], name);
    rejects(schema, [false, null, "true", 1].map(synthetic => ({ ...good, synthetic })), name + " synthetic");
    rejects(schema, [PAYLOADS[name], { ...good, evidence: PAYLOADS[name] }], name + " without provenance");
    for (const missing of MISSING) {
      rejects(schema, [{ ...good, evidence: { ...missing, value: PAYLOADS[name] } },
        { mode: "mainnet", evidence: missing }, { evidence: missing }], name + " missing evidence");
    }
  }
});

test("each payload belongs to its own response component only", () => {
  // LaunchpadClaimStatus and LaunchpadReceipts carry the same facts under different keys.
  for (const name of ENVELOPED) {
    const matching = ENVELOPED.filter(other => admits(launchpadSchemas[other], reply(name)));
    assert.deepEqual(matching, [name]);
  }
});

test("observed discovery needs the synthetic label, missing discovery may omit it", () => {
  const observed = reply("LaunchpadDiscovery");
  rejects(launchpadSchemas.LaunchpadDiscovery, [edit(observed, ["synthetic"], () => undefined)]);
  accepts(launchpadSchemas.LaunchpadDiscovery, MISSING.map(evidence => ({ mode: "live", evidence })));
  // The empty page is an observation too, so it needs the same label.
  const empty = { ...observed, evidence: seen({ synthetic: true, items: [] }) };
  accepts(launchpadSchemas.LaunchpadDiscovery, [empty]);
  rejects(launchpadSchemas.LaunchpadDiscovery, [edit(empty, ["synthetic"], () => undefined)]);
  for (const path of [["evidence", "value", "synthetic"], ["evidence", "value", "items", 0, "synthetic"]]) {
    rejects(launchpadSchemas.LaunchpadDiscovery, [edit(observed, path, () => false)], path.join("."));
  }
  for (const name of ENVELOPED.filter(other => other !== "LaunchpadDiscovery")) {
    accepts(launchpadSchemas[name], [edit(reply(name), ["synthetic"], () => undefined)], name);
  }
});

test("only the listed fields are optional, and no object accepts an extra field", () => {
  const optional: Record<string, string[]> = {};
  let removals = 0;
  for (const name of COMPONENTS) {
    const schema = launchpadSchemas[name];
    const document = DOCUMENTS[name];
    accepts(schema, [document], name);
    for (const [path, value] of positions(document)) {
      if (isObject(value)) {
        rejects(schema, [edit(document, path, old => withKey(old, "safe", true))], name + " " + path.join("."));
      }
      if (typeof path.at(-1) !== "string") continue;
      removals += 1;
      if (admits(schema, edit(document, path, () => undefined))) (optional[name] ??= []).push(path.join("."));
    }
  }
  assert.deepEqual(optional, {
    LaunchpadDraft: ["synthetic", "evidence.value.supply.team.cliffMonths", "evidence.value.supply.team.linearMonths"],
    LaunchpadQuote: ["synthetic"],
    LaunchpadLifecycle: ["synthetic"],
    LaunchpadDiscovery: ["evidence.value.synthetic", "evidence.value.items.0.synthetic", "evidence.value.nextCursor"],
    LaunchpadClaimStatus: ["synthetic", "evidence.value.facts.0.synthetic"],
    LaunchpadReceipts: ["synthetic", "evidence.value.items.0.synthetic", "evidence.value.nextCursor"],
  });
  assert.ok(removals > 200, "the walk reached the nested fields");
});

test("a wrong type at any single position refuses the whole document", () => {
  const wrong = (value: Json): Json[] => Array.isArray(value) ? [null, {}, "[]", 0]
    : value === null ? [0, false, {}, []]
    : typeof value === "object" ? [null, [], "{}", 0]
    : typeof value === "string" ? [0, true, [value], {}]
    : typeof value === "number" ? [String(value), 0.5, null, true] : ["true", 1, null, false];
  let checked = 0;
  for (const name of COMPONENTS) {
    for (const [path, value] of positions(DOCUMENTS[name])) {
      for (const bad of wrong(value)) {
        rejects(launchpadSchemas[name], [edit(DOCUMENTS[name], path, () => bad)], name + " " + path.join("."));
        checked += 1;
      }
    }
  }
  assert.ok(checked > 1_000, "the walk reached the nested positions");
});

test("assets name exactly one identity, matching their kind", () => {
  const schema = launchpadSchemas.LaunchpadAsset;
  accepts(schema, [token, native, { ...token, decimals: 0 }]);
  rejects(schema, [{ ...token, kind: "chainAsset" }, { ...native, kind: "projectToken" }, { ...token, kind: "nft" },
    { ...token, assetId: "both" }, { ...native, projectId: "both" }, { ...token, decimals: -1 }, { ...token, decimals: 6.5 }]);
});

test("amounts are exact integer strings at any size, never JSON numbers", () => {
  const schema = launchpadSchemas.LaunchpadAmount;
  fc.assert(fc.property(fc.bigInt({ min: -(1n << 160n), max: 1n << 160n }), value => {
    accepts(schema, [units(value.toString())]);
    rejects(schema, [units(value + ".0"), units("0" + value), units("+" + value), units(value + "e0"),
      { units: Number(value), asset: native }]);
  }), { seed: 252002, numRuns: 200, examples: [[0n], [9007199254740993n], [-1n]] });
  rejects(schema, ["", " ", "-", "1,000", "0x10", "NaN", "Infinity", "1\n"].map(text => units(text)));
});

test("every integer string inside a document refuses fractions, exponents and padding", () => {
  const fields: Record<string, number> = {};
  for (const name of COMPONENTS) {
    for (const [path, value] of positions(DOCUMENTS[name])) {
      const field = path.at(-1);
      if (typeof value !== "string" || !["units", "numerator", "denominator", "lastValidBlockHeight"].includes(String(field))) continue;
      fields[String(field)] = (fields[String(field)] ?? 0) + 1;
      accepts(launchpadSchemas[name], [edit(DOCUMENTS[name], path, () => "18446744073709551617")], name + " " + path.join("."));
      for (const bad of ["1.5", "1e3", "01", "", " 1", "unknown"]) {
        rejects(launchpadSchemas[name], [edit(DOCUMENTS[name], path, () => bad)], name + " " + path.join("."));
      }
    }
  }
  // Seven observed fee lines carry one exact fraction each.
  assert.deepEqual([fields.numerator, fields.denominator, fields.lastValidBlockHeight], [7, 7, 1]);
  assert.ok(fields.units! > 10);
});

test("draft requests take a positive supply, a known path and no caller authority", () => {
  const schema = launchpadSchemas.LaunchpadDraftRequest;
  accepts(schema, [REQUEST, { ...REQUEST, path: "directPool" }, { ...REQUEST, fixedSupply: { units: "1", decimals: 0 } }]);
  rejects(schema, ["Curve", "pool", "", null].map(path => ({ ...REQUEST, path })), "path");
  rejects(schema, ["0", "-1", "01", "1.5", "", 1].map(value => ({ ...REQUEST, fixedSupply: { units: value, decimals: 6 } })), "supply");
  rejects(schema, [-1, 0.5, "6", null].map(decimals => ({ ...REQUEST, fixedSupply: { units: "1", decimals } })), "decimals");
  for (const key of ["mode", "synthetic", "evidence", "account", "authority"]) {
    rejects(schema, [withKey(REQUEST, key, "caller")], key);
  }
});

const PROJECT = "/launchpad/projects/:projectId";
interface Row { path: string; query: string[]; body?: "required" | "optional"; response?: Component }
/** Written out by hand, so any route change must be repeated here on purpose. */
const TABLE: readonly Row[] = [
  { path: "/launchpad/projects", query: ["mode!"], body: "required", response: "LaunchpadDraft" },
  { path: PROJECT, query: ["mode!"], response: "LaunchpadDraft" },
  { path: PROJECT + "/quote", query: ["mode!"], response: "LaunchpadQuote" },
  { path: PROJECT + "/lifecycle", query: ["mode!"], response: "LaunchpadLifecycle" },
  { path: PROJECT + "/claim-status", query: ["mode!"], response: "LaunchpadClaimStatus" },
  { path: PROJECT + "/receipts", query: ["mode!", "limit", "cursor"], response: "LaunchpadReceipts" },
  { path: "/launchpad/discovery", query: ["mode!", "limit", "cursor", "commitment!", "sort", "group", "programId", "chain"],
    response: "LaunchpadDiscovery" },
  { path: PROJECT + "/consent", query: ["mode!"], body: "optional" },
  { path: PROJECT + "/claims", query: ["mode!"], body: "optional" },
];

test("every wire route has the expected query, body and response metadata", () => {
  const actual = Object.entries(launchpadWire).map(([path, route]): Row => {
    const { query = {}, body, bodyOptional, response, ...rest } = route;
    assert.deepEqual(rest, {}, path);
    assert.ok(bodyOptional === undefined || (bodyOptional === true && body !== undefined), path);
    for (const [name, { schema, required, ...other }] of Object.entries(query)) {
      assert.deepEqual(other, {}, path + " ?" + name);
      assert.ok(required === undefined || required === true, path + " ?" + name);
      assert.ok(schema.type !== undefined, path + " ?" + name);
    }
    assert.equal(query.mode?.schema, mode, path);
    return { path, query: Object.entries(query).map(([name, def]) => name + (def.required ? "!" : "")),
      ...(body === undefined ? {} : { body: bodyOptional ? "optional" : "required" }),
      ...(response === undefined ? {} : { response: response.$ref?.slice(REF_PREFIX.length) as Component }) };
  });
  assert.deepEqual(actual, TABLE);
});

test("wire routes are unique, well formed and match the route table one to one", () => {
  const paths = Object.keys(launchpadWire);
  for (const path of paths) assert.match(path, /^\/launchpad(?:\/(?:[a-z]+(?:-[a-z]+)*|:[a-z][A-Za-z]*))+$/);
  // Two templates that differ only in a parameter name would match the same request.
  const shapes = paths.map(path => path.replace(/:[A-Za-z]+/g, ":"));
  assert.deepEqual(shapes.filter((shape, index) => shapes.indexOf(shape) !== index), []);
  const routed = LAUNCHPAD_ROUTES.map(route => route.path);
  assert.equal(new Set(routed).size, routed.length);
  assert.deepEqual([...paths].sort(), [...routed].sort());
  for (const { method, path } of LAUNCHPAD_ROUTES) assert.equal(launchpadWire[path]!.body !== undefined, method === "POST", path);
  for (const path of paths) assert.equal(WIRE_ROUTES[path], launchpadWire[path], path);
});

test("every reference resolves and no launchpad component is unused", () => {
  const found = new Set<string>();
  const visit = (node: unknown): void => {
    if (typeof node !== "object" || node === null) return;
    for (const [key, child] of Object.entries(node)) {
      if (key === "$ref") {
        resolve(child as string);
        found.add((child as string).slice(REF_PREFIX.length));
      } else visit(child);
    }
  };
  visit(launchpadSchemas);
  visit(launchpadWire);
  assert.deepEqual([...found].sort(), [...COMPONENTS].sort());
  assert.deepEqual(Object.keys(launchpadSchemas).sort(), [...COMPONENTS].sort());
  for (const name of COMPONENTS) assert.equal(WIRE_SCHEMAS[name], launchpadSchemas[name], name);
});

test("route bodies and responses admit valid documents and refuse malformed ones", () => {
  for (const { path, response } of TABLE) {
    const schema = launchpadWire[path]!.response;
    if (response === undefined) {
      assert.equal(schema, undefined, path);
      continue;
    }
    accepts(schema!, MODES.map(as => reply(response as Enveloped, as)), path);
    accepts(schema!, MISSING.map(evidence => ({ mode: "demo", evidence })), path);
    rejects(schema!, [reply(response as Enveloped, "mainnet"), {}, null, [], { mode: "paper" }], path);
  }
  const draft = launchpadWire["/launchpad/projects"]!.body!;
  accepts(draft, [REQUEST]);
  rejects(draft, [{}, null, DOCUMENTS.LaunchpadDraft]);
  for (const [path, key] of [[PROJECT + "/consent", "quoteId"], [PROJECT + "/claims", "beneficiaryInstructionId"]] as const) {
    const body = launchpadWire[path]!.body!;
    accepts(body, [{}, { [key]: "synthetic-id" }], path);
    rejects(body, [null, [], "", { [key]: null }, { [key]: 1 }, { [key]: "synthetic-id", amount: "1" }, { signature: "x" }], path);
  }
});

test("listing and discovery filters admit only their published values", () => {
  const { query = {} } = launchpadWire["/launchpad/discovery"]!;
  const cases: Record<string, [readonly unknown[], readonly unknown[]]> = {
    mode: [MODES, ["mainnet", "", null, 1]],
    limit: [[0, 1, 200], [-1, 1.5, "10", null, NaN, Infinity]],
    cursor: [["", "cursor-1"], [null, 1]],
    commitment: [["confirmed", "finalized"], ["processed", "Finalized", "", null]],
    sort: [["lastObservedActivity", "migrationTime", "stageObservedAt", "projectId"], ["price", "volume", "", null]],
    group: [[[], ["new"], ["near-graduation", "graduated", "unknown"]], ["new", ["safe"], ["new", null], null]],
    programId: [[[], ["program-1", "program-2"]], ["program-1", [1], null]],
    chain: [["solana-localnet"], [null, ["solana-localnet"]]],
  };
  assert.deepEqual(Object.keys(query).sort(), Object.keys(cases).sort());
  for (const [name, [good, bad]] of Object.entries(cases)) {
    accepts(query[name]!.schema, good, name);
    rejects(query[name]!.schema, bad, name);
  }
  const receipts = launchpadWire[PROJECT + "/receipts"]!.query!;
  for (const name of ["mode", "limit", "cursor"]) assert.equal(receipts[name]!.schema, query[name]!.schema, name);
});

test("no consumer can rewrite the shared launchpad contract at runtime", () => {
  const open: string[] = [];
  const visit = (node: unknown, trail: string): void => {
    if (typeof node !== "object" || node === null) return;
    if (!Object.isFrozen(node)) open.push(trail);
    for (const [key, child] of Object.entries(node)) visit(child, trail + "." + key);
  };
  const evidence = launchpadEvidence(str);
  visit(mode, "mode");
  visit(launchpadSchemas, "launchpadSchemas");
  visit(launchpadWire, "launchpadWire");
  // The two missing states are shared by every evidence schema. The inner schema stays the caller's.
  visit(evidence.oneOf![0], "unknown evidence");
  visit(evidence.oneOf![1], "unavailable evidence");
  assert.deepEqual(open, []);

  const attempts: ReadonlyArray<readonly [string, () => unknown]> = [
    ["add a mode", () => (mode.enum as string[]).push("mainnet")],
    ["allow a value on unknown evidence", () => Object.assign(evidence.oneOf![0]!.properties!.value!, { type: "string" })],
    ["open a response", () => Object.assign(launchpadSchemas.LaunchpadDraft, { additionalProperties: true })],
    ["drop the mode requirement", () => delete (launchpadWire[PROJECT]!.query!.mode as { required?: true }).required],
    ["add a route", () => Object.assign(launchpadWire, { "/launchpad/injected": {} })],
    ["replace a component", () => Object.assign(launchpadSchemas, { LaunchpadAmount: {} })],
  ];
  for (const [label, attempt] of attempts) assert.throws(attempt, TypeError, label);
  // A shared node reaches other published views, so check one of those as well.
  assert.equal(WIRE_ROUTES["/v1/views/r1/project/:projectId"]!.query, launchpadWire[PROJECT]!.query);
  assert.deepEqual(WIRE_ROUTES["/v1/views/r1/project/:projectId"]!.query!.mode, { schema: { type: "string", enum: MODES }, required: true });
  rejects(mode, ["mainnet"]);
  rejects(evidence, [{ ...UNKNOWN, value: "guess" }]);
});
