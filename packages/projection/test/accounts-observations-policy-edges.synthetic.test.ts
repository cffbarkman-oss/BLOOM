import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import type { Evidence } from "@bark/project";
import {
  createProgramRegistry, createVenueRegistry, decodePipelineEvent, decodeVenueInstruction, FixtureReplaySource,
  migrationDestination, observed, projectEvents, unavailable, unknown,
  type Commitment, type Coverage, type FieldObservationPolicy, type FixtureEvent, type InstructionPayload,
  type Observation, type ProjectionPolicy, type ProjectionReadStore, type ProjectTrack, type VenueDefinition,
  type VenueInstructionIdentity, type VenueInstructionInput, type VenueInstructionResult,
} from "../src/index.js";
import * as policyModule from "../src/policy.js";
import { fixture, key, PUMP, PUMP_SWAP } from "./fixtures/replay.synthetic.js";

// Synthetic, offline inputs only. Program ids are public addresses, written out here
// so that a changed constant in a decoder package cannot also change the expectation.
const DBC = "dbcij3LWUppWqq96dh6gJWwBifmcGfLSB5D4DuSMaqN";
const DAMM_V2 = "cpamdpZCGKUy5JxQXB4dcpGPiikHawvSWAd6mEn1sGG";
const LAUNCHLAB = "LanMV9sAd7wArD4vJFi2qDdfnVhFxYSUg6eADduJ3uj";
const CPMM = "CPMMoo8L3F4NbTegBCKVNunggL7H1ZpdTHKxQB5qKP1C";
const ROUTES = [[DBC, DAMM_V2], [LAUNCHLAB, CPMM]] as const;

const NO_DECODER = "No registered venue instruction decoder";
const WRONG_SOURCE = "Venue instruction source does not match program";
const WRONG_BINDING = "Decoded venue instruction does not match observation binding";
const SOURCES = ["pumpfun", "pumpswap", "bags", "raydium", "meteora", "bark"] as const;
const COMMITMENTS: readonly Commitment[] = ["confirmed", "finalized"];

/** A write to a frozen input throws in module code, so a passing call proves it was not mutated. */
function deepFreeze<T>(value: T): T {
  if (typeof value === "object" && value !== null) {
    for (const child of Object.values(value)) deepFreeze(child);
    Object.freeze(value);
  }
  return value;
}

interface PinnedRow {
  readonly programId: string;
  readonly slot: number;
  readonly signature: string;
  readonly dataHex: string;
  readonly accounts: readonly string[];
  readonly expected: {
    readonly curveId?: string;
    readonly poolId: string;
    readonly baseMint: string;
    readonly quoteMint: string;
  };
}
const readFixture = (path: string): unknown => JSON.parse(readFileSync(new URL(path, import.meta.url), "utf8"));
const meteoraRows = readFixture("../../../bags/test/fixtures/migration-initialization.synthetic.json") as
  {readonly synthetic: true; readonly cases: readonly (PinnedRow & {readonly name: string})[]};
const raydiumRows = readFixture("../../../venues/test/fixtures/raydium-migration-events.synthetic.json") as
  {readonly synthetic: true} & Readonly<Record<
    "migration" | "initialization" | "permissionInitialization" | "v2Initialization", PinnedRow>>;
assert.equal(meteoraRows.synthetic, true);
assert.equal(raydiumRows.synthetic, true);
function meteoraRow(name: string): PinnedRow {
  const row = meteoraRows.cases.find(candidate => candidate.name === name);
  assert.ok(row, "missing pinned Meteora case " + name);
  return row;
}

/** Every instruction variant the reference registry decodes. `minimum` is its shortest accepted account list. */
interface InstructionCase {
  readonly name: string;
  readonly source: "meteora" | "raydium";
  readonly programId: string;
  readonly kind: "migration" | "pool-initialization";
  readonly minimum: number;
  readonly row: PinnedRow;
  readonly extra: Readonly<Record<string, string>>;
}
const dammCase = (name: string, minimum: number): InstructionCase => ({
  name, source: "meteora", programId: DAMM_V2, kind: "pool-initialization", minimum, row: meteoraRow(name),
  extra: {mintOrder: "token-a-b", layoutVersion: "cp-amm-0.2.5:" + name},
});
const cpmmCase = (name: string, minimum: number, row: PinnedRow): InstructionCase => ({
  name, source: "raydium", programId: CPMM, kind: "pool-initialization", minimum, row,
  extra: {mintOrder: "token-0-1", layoutVersion: "raydium-cp-swap/2026-10-30/" + name},
});
const CASES: readonly InstructionCase[] = [
  {name: "migration_damm_v2", source: "meteora", programId: DBC, kind: "migration", minimum: 25,
    row: meteoraRow("migration_damm_v2"),
    extra: {mintOrder: "base-quote", layoutVersion: "dbc-0.2.2:migration_damm_v2"}},
  dammCase("initialize_customizable_pool", 19),
  dammCase("initialize_pool", 20),
  dammCase("initialize_pool_with_dynamic_config", 21),
  {name: "migrate_to_cpswap", source: "raydium", programId: LAUNCHLAB, kind: "migration", minimum: 28,
    row: raydiumRows.migration,
    extra: {mintOrder: "base-quote", layoutVersion: "raydium-launchpad/2026-09-09/migrate_to_cpswap",
      successorProgramId: CPMM}},
  cpmmCase("initialize", 20, raydiumRows.initialization),
  cpmmCase("initialize_v2", 19, raydiumRows.v2Initialization),
  cpmmCase("initialize_with_permission", 21, raydiumRows.permissionInitialization),
];
const payloadOf = (item: InstructionCase): InstructionPayload =>
  ({type: "venue-instruction", dataHex: item.row.dataHex, accounts: [...item.row.accounts]});
const eventOf = (item: InstructionCase, overrides: Partial<Omit<FixtureEvent, "payload">> = {}): FixtureEvent =>
  fixture(item.row.signature, item.row.slot, payloadOf(item), {
    source: item.source, programId: item.programId, projectId: "project-" + item.name,
    mint: item.row.expected.baseMint, pool: item.row.expected.poolId,
    kind: item.kind === "migration" ? "graduation" : "launch", ...overrides,
  });
const reference = createVenueRegistry();
const decodeCase = (item: InstructionCase, payload: InstructionPayload = payloadOf(item)): VenueInstructionResult =>
  decodeVenueInstruction(eventOf(item), payload, reference.get(item.programId));
function assertRefused(result: VenueInstructionResult, label: string): void {
  assert.equal(result.status, "unsupported", label);
  assert.equal("value" in result, false, label);
  assert.ok(result.status === "unsupported" && result.reason.length > 0, label);
}

// ---------------------------------------------------------------------------
// migrationDestination
// ---------------------------------------------------------------------------

test("each documented curve program has exactly one successor and the route ends there", () => {
  for (const [curve, pool] of ROUTES) {
    assert.equal(migrationDestination(curve), pool);
    assert.equal(migrationDestination(curve), pool, "a repeated call gives the same answer");
    assert.equal(migrationDestination(pool), null, "a successor pool has no onward route");
  }
  // Pump.fun does graduate to PumpSwap, but no instruction route for that is documented.
  assert.equal(migrationDestination(PUMP), null);
  assert.equal(migrationDestination(PUMP_SWAP), null);
});

test("unknown, empty, padded and nearly right program ids have no destination", () => {
  for (const id of ["", " ", "\t\n", key(79), "11111111111111111111111111111111", "unknown",
    // Names that every plain object inherits: an unchecked lookup table would answer these.
    "constructor", "toString", "__proto__", "hasOwnProperty"]) {
    assert.equal(migrationDestination(id), null, JSON.stringify(id));
  }
  for (const [curve] of ROUTES) {
    for (const pad of [" ", "\t", "\n", "\r\n", "\0", "\u00a0", "\u200b", "\ufeff"]) {
      for (const padded of [pad + curve, curve + pad, pad + curve + pad]) {
        assert.equal(migrationDestination(padded), null, JSON.stringify(padded));
      }
    }
    assert.equal(migrationDestination(curve.toLowerCase()), null);
    assert.equal(migrationDestination(curve.toUpperCase()), null);
    for (let at = 0; at < curve.length; at += 1) {
      const head = curve.slice(0, at), tail = curve.slice(at + 1);
      const other = curve[at] === "2" ? "3" : "2";
      for (const near of [head + tail, head + other + tail, head + curve[at] + curve[at] + tail]) {
        assert.notEqual(near, curve);
        assert.equal(migrationDestination(near), null, near);
      }
    }
  }
});

test("a value that only coerces to a known program id has no migration destination", () => {
  for (const [curve] of ROUTES) {
    for (const value of [undefined, null, 0, true, [curve], new String(curve), {toString: () => curve}]) {
      assert.equal(migrationDestination(value as string), null);
    }
  }
});

// ---------------------------------------------------------------------------
// createVenueRegistry
// ---------------------------------------------------------------------------

test("the reference registry has exactly the documented venues, roles and decoders", () => {
  const table = [...reference].map(([id, venue]) => [id, venue.programId, venue.name, venue.role,
    Object.keys(venue.accounts).sort().join(), venue.decodeTrade !== undefined, venue.decodeInstruction !== undefined]);
  assert.deepEqual(table, [
    [PUMP, PUMP, "pump.fun", "curve", "curve,global", true, false],
    [PUMP_SWAP, PUMP_SWAP, "PumpSwap", "pool", "pool", false, false],
    [DBC, DBC, "Meteora DBC", "curve", "curve", false, true],
    [DAMM_V2, DAMM_V2, "Meteora DAMM v2", "pool", "pool", false, true],
    [LAUNCHLAB, LAUNCHLAB, "Raydium LaunchLab", "curve", "curve", false, true],
    [CPMM, CPMM, "Raydium CPMM", "pool", "pool", false, true],
  ]);
  // A curve that decodes migrations without a route would have every one of them refused as unbound.
  for (const venue of reference.values()) {
    const destination = migrationDestination(venue.programId);
    assert.equal(destination !== null, venue.role === "curve" && venue.decodeInstruction !== undefined, venue.name);
    if (destination !== null) assert.equal(reference.get(destination)?.role, "pool", venue.name);
  }
});

test("registry lookup is by exact program id, and an explicit empty list registers nothing", () => {
  for (const id of ["", " ", " " + DBC, DBC + " ", DBC + "\n", DBC.toLowerCase(), key(79), "constructor", "__proto__"]) {
    assert.equal(reference.has(id), false, JSON.stringify(id));
    assert.equal(reference.get(id), undefined, JSON.stringify(id));
  }
  // An empty choice of venues must not silently fall back to the defaults.
  assert.equal(createVenueRegistry([]).size, 0);
  assert.equal(createVenueRegistry(undefined).size, 6);
});

const account = (): never => assert.fail("no account is decoded in this test");
const definition = (programId: string, name = "synthetic " + programId): VenueDefinition =>
  ({programId, name, role: "curve", accounts: {curve: account}});

test("a duplicate program id is refused wherever it appears and the input stays intact", () => {
  const [a, b, c] = [definition(key(81)), definition(key(82)), definition(key(83))];
  const duplicates: readonly (readonly VenueDefinition[])[] = [
    [a, a],
    [a, definition(a.programId, "impostor"), b],
    [a, b, c, definition(a.programId, "impostor")],
    // Adding a second definition cannot replace the reference decoder of a real venue.
    [...reference.values(), definition(DBC, "impostor")],
    [definition(DBC, "impostor"), ...reference.values()],
  ];
  for (const input of duplicates) {
    const before = input.map(venue => ({...venue}));
    deepFreeze(input);
    assert.throws(() => createVenueRegistry(input), {name: "Error", message: "Duplicate or empty venue program id"});
    assert.deepEqual(input, before);
  }
  // Control: the same definitions without a repeat register in input order.
  const registry = createVenueRegistry(deepFreeze([c, a, b]));
  assert.deepEqual([...registry.keys()], [c.programId, a.programId, b.programId]);
  assert.deepEqual([...registry.values()], [c, a, b]);
});

test("blank and malformed venue definitions are refused instead of skipped", () => {
  const valid = definition(key(81));
  for (const blank of ["", " ", "\t\r\n", "\u00a0", "\u2003", "\ufeff"]) {
    for (const input of [[definition(blank)], [valid, definition(blank)], [definition(blank), valid]]) {
      assert.throws(() => createVenueRegistry(deepFreeze(input)), /^Error: Duplicate or empty venue program id$/,
        JSON.stringify(blank));
    }
  }
  const hole: VenueDefinition[] = [valid];
  hole[2] = definition(key(82));
  for (const input of [null, 7, [null], [undefined], [{...valid, programId: undefined}], [{...valid, programId: 7}], hole]) {
    assert.throws(() => createVenueRegistry(input as unknown as VenueDefinition[]), TypeError);
  }
});

test("editing or emptying one returned registry never changes the module defaults", () => {
  const first = createVenueRegistry() as Map<string, VenueDefinition>;
  const entry = first.get(DBC) as {name: string; accounts: Record<string, unknown>; decodeInstruction?: unknown};
  assert.notEqual(entry, reference.get(DBC));
  assert.notEqual(entry.accounts, reference.get(DBC)?.accounts);
  entry.name = "edited";
  delete entry.accounts["curve"];
  delete entry.decodeInstruction;
  first.delete(LAUNCHLAB);
  const second = createVenueRegistry();
  assert.equal(second.size, 6);
  assert.deepEqual([...second], [...reference]);
  assert.equal(second.get(DBC)?.name, "Meteora DBC");
  assert.equal(typeof second.get(DBC)?.accounts.curve, "function");
  assert.equal(typeof second.get(DBC)?.decodeInstruction, "function");
});

// ---------------------------------------------------------------------------
// decodeVenueInstruction: pinned instructions
// ---------------------------------------------------------------------------

test("every pinned instruction variant decodes to its exact identity without changing its input", () => {
  for (const item of CASES) {
    const {poolId, baseMint, quoteMint, curveId} = item.row.expected;
    const event = deepFreeze(eventOf(item)), payload = deepFreeze(payloadOf(item));
    const venue = deepFreeze(createVenueRegistry().get(item.programId));
    const expected = {status: "decoded", value: {
      kind: item.kind, programId: item.programId, slot: item.row.slot, signature: item.row.signature,
      poolId, baseMint, quoteMint, ...(item.kind === "migration" ? {curveId} : {}), ...item.extra,
    }};
    if (item.kind === "migration") assert.ok(curveId, item.name);
    assert.deepEqual(decodeVenueInstruction(event, payload, venue), expected, item.name);
    assert.deepEqual(decodeVenueInstruction(event, payload, venue), expected, item.name + " repeated");
  }
});

test("a program without a registered instruction decoder is unsupported, never guessed", () => {
  const refusal = {status: "unsupported", reason: NO_DECODER};
  for (const item of CASES) {
    const event = eventOf(item), payload = payloadOf(item);
    const without = createVenueRegistry([...reference.values()].filter(venue => venue.programId !== item.programId));
    assert.deepEqual(decodeVenueInstruction(event, payload, without.get(item.programId)), refusal, item.name);
    assert.deepEqual(decodeVenueInstruction(event, payload, undefined), refusal, item.name);
    // Account decoders alone do not make an instruction readable.
    assert.deepEqual(decodeVenueInstruction(event, payload,
      {...reference.get(item.programId)!, decodeInstruction: undefined}), refusal, item.name);
  }
  // Registered venues without an instruction layout get the same answer as an unknown program.
  for (const [programId, source] of [[PUMP, "pumpfun"], [PUMP_SWAP, "pumpswap"], [key(79), "bark"]] as const) {
    const event = eventOf(CASES[0]!, {programId, source});
    assert.deepEqual(decodeVenueInstruction(event, payloadOf(CASES[0]!), reference.get(programId)), refusal, programId);
  }
});

test("an instruction is read only from its own venue source and the decoder is not asked otherwise", () => {
  const allowed: Readonly<Record<string, readonly string[]>> =
    {[DBC]: ["meteora", "bags"], [DAMM_V2]: ["meteora", "bags"], [LAUNCHLAB]: ["raydium"], [CPMM]: ["raydium"]};
  for (const item of CASES) {
    for (const source of SOURCES) {
      const event = eventOf(item, {source}), payload = payloadOf(item), label = item.name + " from " + source;
      const venue = reference.get(item.programId)!;
      if (allowed[item.programId]!.includes(source)) {
        assert.equal(decodeVenueInstruction(event, payload, venue).status, "decoded", label);
        continue;
      }
      const trap: VenueDefinition = {...venue, decodeInstruction: () => assert.fail("decoder consulted: " + label)};
      assert.deepEqual(decodeVenueInstruction(event, payload, trap), {status: "unsupported", reason: WRONG_SOURCE}, label);
    }
  }
});

test("a decoder registered for one program refuses the instructions of every other program", () => {
  for (const item of CASES) {
    for (const venue of reference.values()) {
      if (venue.decodeInstruction === undefined || venue.programId === item.programId) continue;
      assertRefused(decodeVenueInstruction(eventOf(item), payloadOf(item), venue), item.name + " by " + venue.name);
    }
  }
});

test("instruction data cut at any byte, extended or retagged is unsupported for every variant", () => {
  for (const item of CASES) {
    const {dataHex, accounts} = payloadOf(item);
    const refuse = (hex: string, label: string) =>
      assertRefused(decodeCase(item, {type: "venue-instruction", dataHex: hex, accounts}), item.name + " " + label);
    for (let length = 0; length < dataHex.length; length += 2) refuse(dataHex.slice(0, length), "cut to " + length / 2);
    for (const tail of ["00", "01", "ff", "00".repeat(8)]) refuse(dataHex + tail, "with tail " + tail);
    for (let at = 0; at < 8; at += 1) {
      const data = Buffer.from(dataHex, "hex");
      data[at]! ^= 1;
      refuse(data.toString("hex"), "with discriminator byte " + at + " changed");
    }
    assert.throws(() => decodeCase(item, {type: "venue-instruction", dataHex: "zz" + dataHex.slice(2), accounts}),
      {name: "VenueInstructionHexError", code: "not-hex"}, item.name + " with text that is not hex");
  }
});

test("an account list that is short, unresolved or not a list is unsupported for every variant", () => {
  for (const item of CASES) {
    const payload = payloadOf(item);
    const withAccounts = (accounts: unknown) => decodeCase(item, {...payload, accounts} as InstructionPayload);
    assert.equal(withAccounts(payload.accounts.slice(0, item.minimum)).status, "decoded", item.name + " control");
    assertRefused(withAccounts(payload.accounts.slice(0, item.minimum - 1)), item.name + " one account short");
    for (const accounts of [[], undefined, null, {length: 32}, payload.accounts.join()]) {
      assertRefused(withAccounts(accounts), item.name + " " + JSON.stringify(accounts));
    }
    // A bad extra account is refused too, because the list was not fully resolved.
    for (const bad of ["", " ", undefined, null, 0]) {
      assertRefused(withAccounts([...payload.accounts, bad]), item.name + " trailing " + JSON.stringify(bad));
    }
    // Even an account the identity does not use must be a resolved address.
    for (let at = 0; at < item.minimum; at += 1) {
      for (const bad of ["", " ", payload.accounts[at] + " ", " " + payload.accounts[at], undefined, null, at]) {
        const accounts: unknown[] = [...payload.accounts];
        accounts[at] = bad;
        assertRefused(withAccounts(accounts), item.name + " account " + at + " = " + JSON.stringify(bad));
      }
      const sparse = [...payload.accounts];
      delete sparse[at];
      assertRefused(withAccounts(sparse), item.name + " hole at " + at);
    }
  }
});

// Buffer.from(text, "hex") stops at the first bad digit, so a broken tail would leave a valid prefix.
// Payload admission is the first guard in both replay paths. decodeVenueInstruction has its own.
test("both replay paths refuse a malformed instruction payload at admission", () => {
  const programs = createProgramRegistry();
  for (const item of CASES) {
    const event = eventOf(item), payload = payloadOf(item);
    assert.equal(decodePipelineEvent("edges", event, programs).status, "decoded", item.name);
    assert.doesNotThrow(() => projectEvents(new FixtureReplaySource([event])), item.name);
    const malformed: unknown[] = [
      {...payload, dataHex: payload.dataHex + "zz"}, {...payload, dataHex: payload.dataHex + "0"},
      {...payload, dataHex: payload.dataHex + " "}, {...payload, dataHex: "0x" + payload.dataHex},
      {...payload, dataHex: ""}, {...payload, dataHex: [...Buffer.from(payload.dataHex, "hex")]},
      {...payload, accounts: undefined}, {...payload, accounts: payload.accounts.join()},
      {...payload, accounts: [...payload.accounts, " "]}, {type: "venue-instruction"},
    ];
    for (const candidate of malformed) {
      const bad = {...event, payload: candidate} as FixtureEvent;
      const label = item.name + " " + JSON.stringify(candidate);
      assert.throws(() => new FixtureReplaySource([bad]), /^Error: Invalid fixture payload for /, label);
      // A source that skips its own admission is still checked before the fold.
      assert.throws(() => projectEvents({synthetic: true, read: () => [bad]}), /^Error: Invalid fixture payload for /, label);
      assert.deepEqual(decodePipelineEvent("edges", bad, programs),
        {sourceId: "edges", event: bad, status: "quarantined", reason: "invalid-fixture-payload"}, label);
    }
  }
});

// ---------------------------------------------------------------------------
// decodeVenueInstruction: binding between the decoded fact and the observation
// ---------------------------------------------------------------------------

const migrationEvent = (programId = DBC, source: FixtureEvent["source"] = "meteora"): FixtureEvent =>
  fixture("synthetic-bound", 500, {type: "venue-instruction", dataHex: "00", accounts: []},
    {programId, source, mint: key(61), pool: key(63), kind: "graduation"});
const initializationEvent = (programId = DAMM_V2, source: FixtureEvent["source"] = "meteora"): FixtureEvent =>
  fixture("synthetic-bound", 500, {type: "venue-instruction", dataHex: "00", accounts: []},
    {programId, source, mint: key(61), pool: key(63), kind: "launch"});
/** A fact bound to the event in every field, so each row below breaks one guard. */
const migrationFact = (event: FixtureEvent): VenueInstructionIdentity => ({
  kind: "migration", programId: event.programId, slot: event.slot, signature: event.signature,
  curveId: key(62), poolId: key(63), baseMint: event.mint, quoteMint: key(64), layoutVersion: 1,
});
const initializationFact = (event: FixtureEvent): VenueInstructionIdentity => ({
  kind: "pool-initialization", programId: event.programId, slot: event.slot, signature: event.signature,
  poolId: key(63), baseMint: event.mint, quoteMint: key(64), layoutVersion: 1,
});
function decodeFact(event: FixtureEvent, role: VenueDefinition["role"], value: VenueInstructionIdentity) {
  const venue: VenueDefinition = {programId: event.programId, name: "synthetic", role, accounts: {},
    decodeInstruction: () => ({status: "decoded", value})};
  if (event.payload.type !== "venue-instruction") assert.fail("expected an instruction payload");
  return decodeVenueInstruction(event, event.payload, venue);
}
interface BindingBreak {
  readonly label: string;
  readonly fact?: Partial<Record<keyof VenueInstructionIdentity, unknown>>;
  readonly event?: Partial<FixtureEvent>;
  readonly role?: VenueDefinition["role"];
}
const sharedBreaks: readonly BindingBreak[] = [
  {label: "another signature", fact: {signature: "synthetic-other"}},
  {label: "another slot", fact: {slot: 501}},
  {label: "a slot given as text", fact: {slot: "500"}},
  {label: "no slot number on either side", fact: {slot: NaN}, event: {slot: NaN}},
  {label: "another pool", fact: {poolId: key(65)}},
  {label: "a blank observed pool", event: {pool: ""}},
  {label: "one mint in both positions", fact: {quoteMint: key(61)}},
  {label: "a kind that is not an identity", fact: {kind: "swap"}},
];

test("a decoded migration is refused when any one binding to its observation breaks", () => {
  const event = migrationEvent(), fact = migrationFact(event);
  assert.deepEqual(decodeFact(event, "curve", fact), {status: "decoded", value: fact});
  const breaks: readonly BindingBreak[] = [
    ...sharedBreaks,
    // LaunchLab has a documented route of its own, so only the program comparison can refuse this.
    {label: "another program", fact: {programId: LAUNCHLAB}},
    {label: "a pool venue", role: "pool"},
    {label: "a launch event", event: {kind: "launch"}},
    {label: "another base mint", fact: {baseMint: key(66)}},
    {label: "base and quote swapped", fact: {baseMint: key(64), quoteMint: key(61)}},
    {label: "no curve", fact: {curveId: undefined}},
    {label: "a blank curve", fact: {curveId: ""}},
    {label: "the curve as its own successor", fact: {curveId: key(63)}},
    {label: "a pool initialization from a curve venue", fact: {kind: "pool-initialization"}, event: {kind: "launch"}},
  ];
  for (const row of breaks) {
    assert.deepEqual(decodeFact({...event, ...row.event}, row.role ?? "curve",
      {...fact, ...row.fact} as VenueInstructionIdentity), {status: "unsupported", reason: WRONG_BINDING}, row.label);
  }
});

test("a decoded pool initialization is refused when any one binding to its observation breaks", () => {
  const event = initializationEvent(), fact = initializationFact(event);
  assert.deepEqual(decodeFact(event, "pool", fact), {status: "decoded", value: fact});
  // Native token order is not economic orientation, so the project mint may be on either side.
  const swapped = {...fact, baseMint: key(64), quoteMint: key(61)};
  assert.deepEqual(decodeFact(event, "pool", swapped), {status: "decoded", value: swapped});
  const breaks: readonly BindingBreak[] = [
    ...sharedBreaks,
    {label: "another program", fact: {programId: CPMM}},
    {label: "a curve venue", role: "curve"},
    {label: "a graduation event", event: {kind: "graduation"}},
    {label: "neither mint is the project mint", fact: {baseMint: key(66)}},
    {label: "a migration from a pool venue", fact: {kind: "migration", curveId: key(62)}, event: {kind: "graduation"}},
  ];
  for (const row of breaks) {
    assert.deepEqual(decodeFact({...event, ...row.event}, row.role ?? "pool",
      {...fact, ...row.fact} as VenueInstructionIdentity), {status: "unsupported", reason: WRONG_BINDING}, row.label);
  }
});

test("a fully bound migration from a program without a documented route is refused", () => {
  // Both documented curves accept the same fact shape, so the missing route is the only difference.
  for (const [programId, source] of [[DBC, "meteora"], [LAUNCHLAB, "raydium"]] as const) {
    const event = migrationEvent(programId, source);
    assert.equal(decodeFact(event, "curve", migrationFact(event)).status, "decoded", programId);
  }
  for (const [programId, source] of [[PUMP, "pumpfun"], [key(79), "bark"], [DAMM_V2, "meteora"], [CPMM, "raydium"]] as const) {
    const event = migrationEvent(programId, source);
    assert.deepEqual(decodeFact(event, "curve", migrationFact(event)),
      {status: "unsupported", reason: WRONG_BINDING}, programId);
  }
});

test("an observation without a pool decodes, and a new venue needs no source pairing", () => {
  const {pool: _pool, ...unpooled} = migrationEvent();
  assert.equal("pool" in unpooled, false);
  assert.equal(decodeFact(unpooled, "curve", migrationFact(unpooled)).status, "decoded");
  for (const source of SOURCES) {
    const event = initializationEvent(key(79), source);
    assert.equal(decodeFact(event, "pool", initializationFact(event)).status, "decoded", source);
  }
});

test("the decoder gets exactly the observed instruction and cannot write back into the payload", () => {
  const event = deepFreeze(migrationEvent());
  const payload: InstructionPayload = deepFreeze({type: "venue-instruction", dataHex: "00ff10Ab", accounts: [key(1), key(2)]});
  const seen: VenueInstructionInput[] = [];
  const venue: VenueDefinition = {programId: DBC, name: "synthetic", role: "curve", accounts: {},
    decodeInstruction: input => {
      seen.push({...input, data: Uint8Array.from(input.data)});
      input.data.fill(7);
      return {status: "decoded", value: migrationFact(event)};
    }};
  const first = decodeVenueInstruction(event, payload, venue);
  assert.deepEqual(decodeVenueInstruction(event, payload, venue), first);
  const expected = {programId: DBC, slot: 500, signature: "synthetic-bound",
    data: Uint8Array.of(0x00, 0xff, 0x10, 0xab), accounts: [key(1), key(2)]};
  assert.deepEqual(seen, [expected, expected]);
  assert.equal(payload.dataHex, "00ff10Ab");
});

test("a decoder refusal keeps its own reason and a decoder crash is never read as evidence", () => {
  const item = CASES[0]!, event = eventOf(item), venue = reference.get(item.programId)!;
  const refusal = deepFreeze({status: "unsupported" as const, reason: " venue's own reason \n"});
  assert.deepEqual(decodeVenueInstruction(event, payloadOf(item), {...venue, decodeInstruction: () => refusal}), refusal);
  const crash: VenueDefinition = {...venue, decodeInstruction: () => { throw new RangeError("synthetic crash"); }};
  assert.throws(() => decodeVenueInstruction(event, payloadOf(item), crash), {name: "RangeError", message: "synthetic crash"});
  // The pipeline keeps the two apart: a refusal is unsupported, a crash is a failed decode.
  const outcome = (definitionInUse: VenueDefinition) =>
    decodePipelineEvent("edges", event, createProgramRegistry(), definitionInUse);
  assert.deepEqual(outcome({...venue, decodeInstruction: () => refusal}),
    {sourceId: "edges", event, status: "quarantined", reason: "unsupported-venue-instruction"});
  assert.deepEqual(outcome(crash),
    {sourceId: "edges", event, status: "quarantined", reason: "venue-instruction-decode-failed"});
});

// ---------------------------------------------------------------------------
// unknown, observed, unavailable
// ---------------------------------------------------------------------------

// Every metadata field has its own value, so a field read from the wrong place cannot pass.
const evidenceEvent = (commitment: Commitment, source: FixtureEvent["source"] = "raydium"): FixtureEvent => ({
  ...fixture("observation-signature", 4_242, {type: "stage", stage: "published"}, {
    id: "observation-id", source, programId: key(71), mint: key(72), pool: key(73), projectId: "observation-project",
    commitment, observedAt: "2031-02-03T04:05:06.789Z", blockTime: 1_900_000_000,
  }),
});
const metadataOf = (commitment: Commitment, source: FixtureEvent["source"] = "raydium") => ({
  source, programId: key(71), observedAt: "2031-02-03T04:05:06.789Z", slot: 4_242, commitment,
  evidence: {id: "observation-id", source, observedAt: "2031-02-03T04:05:06.789Z"},
});

test("unknown carries its commitment and null provenance, with no value and no reason", () => {
  for (const commitment of COMMITMENTS) {
    const fact = unknown<bigint>(commitment);
    assert.deepEqual(fact, {status: "unknown", coverage: "unknown", commitment, source: null, observedAt: null,
      programId: null, evidence: null, slot: null});
    // Null, not an absent key: a serialized gap still says that nothing was observed.
    assert.deepEqual(JSON.parse(JSON.stringify(fact)), fact);
    assert.deepEqual(unknown<bigint>(commitment), fact);
    assert.notEqual(unknown<bigint>(commitment), fact, "each gap is its own object");
  }
});

test("observed keeps the exact coverage, commitment and evidence of its event", () => {
  const coverages: Readonly<Record<Coverage, true>> = {observed: true, partial: true, truncated: true, unknown: true};
  for (const commitment of COMMITMENTS) {
    for (const source of SOURCES) {
      const event = deepFreeze(evidenceEvent(commitment, source));
      for (const coverage of Object.keys(coverages) as Coverage[]) {
        const expected = {...metadataOf(commitment, source), status: "observed", value: "fact", coverage};
        assert.deepEqual(observed(event, "fact", coverage), expected);
        assert.deepEqual(observed(event, "fact", coverage), expected, "the same input gives the same observation");
      }
      assert.deepEqual(observed(event, "fact"),
        {...metadataOf(commitment, source), status: "observed", value: "fact", coverage: "observed"});
    }
  }
});

test("an observed zero, false, empty or null value stays observed and keeps its identity", () => {
  const event = deepFreeze(evidenceEvent("finalized"));
  const list = Object.freeze([1n]);
  for (const value of [0n, 0, -0, NaN, false, "", null, undefined, 2n ** 64n - 1n, 9_007_199_254_740_993n, list]) {
    const fact = observed(event, value);
    assert.equal(fact.status, "observed");
    assert.equal(fact.coverage, "observed");
    assert.equal(Object.hasOwn(fact, "value"), true);
    assert.ok(Object.is(fact.value, value), String(value));
    assert.equal("reason" in fact, false);
  }
});

test("unavailable keeps its reason verbatim, has no value and always has unknown coverage", () => {
  for (const commitment of COMMITMENTS) {
    const event = deepFreeze(evidenceEvent(commitment));
    for (const reason of ["Token amounts not established", "", "  padded \n", "Preis unbekannt \u{1f43e}", "x".repeat(10_000)]) {
      const fact = unavailable<bigint>(event, reason);
      assert.deepEqual(fact, {...metadataOf(commitment), status: "unavailable", coverage: "unknown", reason});
      assert.deepEqual(unavailable<bigint>(event, reason), fact);
      assert.equal("value" in fact, false);
    }
  }
});

test("an observation is detached from its event and shares no evidence object with another", () => {
  const event = evidenceEvent("confirmed") as {-readonly [K in keyof FixtureEvent]: FixtureEvent[K]};
  const first = observed(event, 1n), second = observed(event, 1n), gap = unavailable<bigint>(event, "not decoded");
  assert.notEqual(first.evidence, second.evidence);
  assert.notEqual(first.evidence, gap.evidence);
  Object.assign(event, {id: "later", source: "bark", programId: key(99), slot: 1, commitment: "finalized",
    observedAt: "2040-01-01T00:00:00.000Z"});
  assert.deepEqual(first, {...metadataOf("confirmed"), status: "observed", value: 1n, coverage: "observed"});
  assert.deepEqual(gap, {...metadataOf("confirmed"), status: "unavailable", coverage: "unknown", reason: "not decoded"});
  // The event now differs in every field, so a new observation of it must differ as well.
  assert.deepEqual(observed(event, 1n).evidence, {id: "later", source: "bark", observedAt: "2040-01-01T00:00:00.000Z"});
});

test("a refused instruction reaches the read model as unavailable evidence on one track", () => {
  for (const item of CASES) {
    const others = [...reference.values()].filter(venue => venue.programId !== item.programId);
    const accountsOnly = createVenueRegistry([...others, {...reference.get(item.programId)!, decodeInstruction: undefined}]);
    for (const commitment of COMMITMENTS) {
      for (const [event, registry, reason] of [
        // The read model tells an unregistered program from a registered one without this decoder.
        [eventOf(item, {commitment}), createVenueRegistry(others), "Program id not in venue registry"],
        [eventOf(item, {commitment}), accountsOnly, NO_DECODER],
        [eventOf(item, {commitment, source: "bark"}), reference, WRONG_SOURCE],
        [eventOf(item, {commitment, pool: key(65)}), reference, WRONG_BINDING],
      ] as const) {
        const project = projectEvents(new FixtureReplaySource([event]), registry).projects.get(event.projectId)!;
        const label = item.name + " " + commitment + " " + reason;
        assert.deepEqual(project[commitment].unavailableEvents, [unavailable(event, reason)], label);
        assert.deepEqual(project[commitment].migrationObservations, [], label);
        assert.deepEqual(project[commitment].poolLinks, [], label);
        assert.deepEqual(project[commitment].stage, unknown(commitment), label);
        const other = commitment === "confirmed" ? "finalized" : "confirmed";
        assert.deepEqual(project[other].unavailableEvents, [], label);
        assert.deepEqual(project[other].tokenId, unknown(other), label);
      }
    }
  }
});

// ---------------------------------------------------------------------------
// policy
// ---------------------------------------------------------------------------

/** Compile-time pins: `tsc -b` fails if a declaration below becomes looser or tighter. */
type Exact<A, B> = (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false;
type Pin<T extends true> = T;
export type ContractPins = [
  Pin<Exact<Coverage, "observed" | "partial" | "truncated" | "unknown">>,
  // Only an observed fact has a value or a coverage claim. The other states cannot express either.
  Pin<Exact<Exclude<Observation<bigint>, {status: "observed"}>["coverage"], "unknown">>,
  Pin<Exact<Extract<Observation<bigint>, {value: unknown}>["status"], "observed">>,
  Pin<Exact<Extract<Observation<bigint>, {reason: unknown}>["status"], "unavailable">>,
  // Each undecided policy value is evidence with a state, never a bare number.
  Pin<Exact<FieldObservationPolicy, {
    readonly provider: Evidence<string>;
    readonly freshnessLimitSeconds: Evidence<number>;
    readonly confidencePolicyReference: Evidence<string>;
  }>>,
  Pin<Exact<ProjectionPolicy["fields"], Readonly<Partial<Record<keyof ProjectTrack, FieldObservationPolicy>>>>>,
  Pin<Exact<ProjectionPolicy["barkLaunchVenueProgramId"], Evidence<string>>>,
  Pin<Exact<keyof ProjectionReadStore, "read">>,
];

test("the policy module declares open questions and ships no default answer at runtime", () => {
  // Q01, Q08 and Q09 are open. A constant here would be an unapproved default.
  assert.deepEqual(Object.keys(policyModule), []);
});
