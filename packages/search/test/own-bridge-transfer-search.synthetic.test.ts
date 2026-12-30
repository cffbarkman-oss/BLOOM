/** SYNTHETIC transfers only. The timelines come from the real `bridgeTransferTimeline` of @bark/lifecycle. A change
 * of that shape fails this suite. Offline: no bridge, wallet, key or network. */
import assert from "node:assert/strict";
import test from "node:test";
import type { CommunityIdentity } from "@bark/community";
import type { PrivacyVisibility } from "@bark/projection";
import {
  MAX_OWN_BRIDGE_TRANSFERS, MAX_PASTE_LENGTH, SearchIndex, SearchSources,
  type OwnBridgeTimeline, type OwnBridgeTransferHit, type OwnBridgeTransferList, type OwnBridgeTransferRecord,
  type OwnBridgeTransferResponse, type SearchSourcePorts,
} from "../src/index.js";

// Not a dependency of this package. Its build is part of this package's build, through @bark/messaging.
const { bridgeTransferTimeline } = await import(
  new URL("../../../lifecycle/dist/src/bridge-progress.js", import.meta.url).href
) as { bridgeTransferTimeline(transfer: object, observations: object | null): OwnBridgeTimeline & { readonly message: string } };

const NOW = 1_800_000_000;
const options = { now: NOW, freshnessLimitSeconds: 60 };
const iso = (second: number): string => new Date(second * 1000).toISOString();
const DIGITS = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
/** Distinct synthetic Solana addresses. 29 zero bytes, then a number of three bytes. */
const solana = (n: number): string => "1".repeat(29) + "M" + DIGITS[Math.floor(n / 58)]! + DIGITS[n % 58]!;
const evm = (byte: string): string => "0x" + byte.repeat(20);
const MINT = solana(1), CONTRACT = evm("a1"), PAYER = solana(2), PAYEE = evm("d4");
const RECEIPTS = { source: "5".repeat(88), destination: "0x" + "e7".repeat(32), refund: "4".repeat(88) };
/** 2^53 + 1 units, which a JavaScript number would round. */
const UNITS = 9_007_199_254_740_993n;

type Outcome = "absent" | "awaiting" | "in-transit" | "delivering" | "delivered" | "delivered-final" | "expired" |
  "refunding" | "refunded" | "refunded-final" | "conflict" | "no-refund-reading" | "failed";
interface Shape {
  readonly provider?: string; readonly from?: string; readonly to?: string; readonly mint?: string; readonly contract?: string;
  readonly outcome?: Outcome; readonly readAt?: number;
}

/** What the real timeline says about one transfer from Solana devnet to Base Sepolia. */
function timeline(transferId: string, shape: Shape = {}): OwnBridgeTimeline & { readonly message: string } {
  const { provider = "mayan-swift", from = "solana:devnet", to = "eip155:84532", mint = MINT, contract = CONTRACT,
    outcome = "in-transit", readAt = NOW - 5 } = shape;
  const sourceAsset = { kind: "chainAsset", chain: from, assetId: mint, decimals: 6 };
  const destinationAsset = { kind: "chainAsset", chain: to, assetId: contract, decimals: 18 };
  const sender = from.startsWith("eip155:") ? evm("b2") : PAYER, recipient = to.startsWith("eip155:") ? PAYEE : solana(3);
  const identity = { provider, transferId, sourceAsset, destinationAsset, sender, recipient };
  const deadline = BigInt(NOW - 100);
  const transfer = { provider, transferId, sender, recipient, sent: { asset: sourceAsset, units: UNITS },
    minimumReceived: { asset: destinationAsset, units: 5n }, deadline };
  if (outcome === "absent") return bridgeTransferTimeline(transfer, null);
  const seen = (value: object) => ({ status: "observed", value: { transfer: identity, ...value },
    evidence: { id: "evidence-id", source: "evidence-source", observedAt: iso(readAt) } });
  const paid = (step: keyof typeof RECEIPTS, commitment: string) => seen({ payment: {
    receiptId: step === "destination" || from.startsWith("eip155:") ? "0x" + { source: "c1", destination: "e7", refund: "f3" }[step].repeat(32)
      : RECEIPTS[step],
    accountId: step === "destination" ? recipient : sender,
    amount: step === "destination" ? { asset: destinationAsset, units: 7n } : { asset: sourceAsset, units: UNITS }, commitment } });
  const none = seen({ payment: null });
  const time = (chainTime: number) => seen({ deadline, chainTime: BigInt(chainTime), commitment: "finalized" });
  const failed = { status: "unavailable", reason: "synthetic outage" };
  const facts = { source: paid("source", "finalized"), destination: none, expiry: time(NOW - 200), refund: none };
  return bridgeTransferTimeline(transfer, {
    "awaiting": { ...facts, source: none },
    "in-transit": facts,
    "delivering": { ...facts, destination: paid("destination", "processed") },
    "delivered": { ...facts, destination: paid("destination", "confirmed") },
    "delivered-final": { ...facts, destination: paid("destination", "finalized") },
    "expired": { ...facts, expiry: time(NOW) },
    "refunding": { ...facts, expiry: time(NOW), refund: paid("refund", "processed") },
    "refunded": { ...facts, expiry: time(NOW), refund: paid("refund", "confirmed") },
    "refunded-final": { ...facts, expiry: time(NOW), refund: paid("refund", "finalized") },
    "conflict": { ...facts, source: none, destination: paid("destination", "finalized") },
    "no-refund-reading": { source: facts.source, destination: paid("destination", "finalized"), expiry: facts.expiry },
    "failed": { source: failed, destination: failed, expiry: failed, refund: failed },
  }[outcome]);
}
const record = (transferId: string, shape: Shape = {}, fields: Partial<OwnBridgeTransferRecord> = {}): OwnBridgeTransferRecord => ({
  ownerId: "alder", synthetic: true, startedAt: iso(NOW - 300), sentSymbol: "USDC", receivedSymbol: "WETH",
  timeline: timeline(transferId, shape), ...fields,
});
/** The same record with other values than the real timeline accepts or gives. */
const altered = (base: OwnBridgeTransferRecord, timelineFields: object, transferFields: object = {}): OwnBridgeTransferRecord => ({
  ...base, timeline: { ...base.timeline, ...timelineFields, transfer: { ...base.timeline.transfer, ...transferFields } } });
const listOf = (...transfers: OwnBridgeTransferRecord[]): OwnBridgeTransferList =>
  ({ state: "observed", observedAt: iso(NOW), complete: true, transfers });

const person = (principalId: string): CommunityIdentity =>
  ({ principalId, credential: { id: "credential-" + principalId, scopes: ["read"] }, chatProjects: [], roles: [] });
const alder = person("alder"), birch = person("birch");
function host(read: ((viewer: CommunityIdentity) => unknown) | undefined, privacy?: PrivacyVisibility) {
  const index = new SearchIndex();
  // No other source may be asked. A call to one of them would throw.
  const ports = { synthetic: true, privacy, ownBridgeTransfers: read } as unknown as SearchSourcePorts;
  return { index, sources: new SearchSources(index, ports) };
}
const search = (list: unknown, query: string, extra: object = {}, viewer: CommunityIdentity | null = alder): OwnBridgeTransferResponse =>
  host(() => list).sources.searchOwnBridgeTransfers(query, viewer, { ...options, ...extra });
const ids = (response: OwnBridgeTransferResponse): string[] => response.items.map(item => item.transferId);
function only(list: unknown, query = "solana", extra: object = {}): OwnBridgeTransferHit {
  const { items } = search(list, query, extra);
  assert.equal(items.length, 1);
  return items[0]!;
}

test("a user finds own transfers by provider, asset and status", () => {
  const list = listOf(
    record("m-transit"),
    record("m-done", { outcome: "delivered-final", mint: solana(9) }, { sentSymbol: "BARK", startedAt: iso(NOW - 200) }),
    record("d-back", { provider: "debridge-dln", outcome: "refunded-final", to: "eip155:97", contract: evm("c3") },
      { receivedSymbol: "CAKE", startedAt: iso(NOW - 100) }),
  );
  const cases: Readonly<Record<string, readonly string[]>> = {
    "Mayan Swift": ["m-done", "m-transit"], "mayan": ["m-done", "m-transit"], "deBridge DLN": ["d-back"], "dln": ["d-back"],
    "usdc": ["d-back", "m-transit"], "BARK": ["m-done"], "cake": ["d-back"], "weth": ["m-done", "m-transit"],
    "in-transit": ["m-transit"], "In Transit": ["m-transit"], "completed": ["m-done"], "refunded": ["d-back"],
    "mayan usdc in transit": ["m-transit"], "completed bark mayan": ["m-done"], "dln usdc refunded": ["d-back"],
    "mayan refunded": [], "debridge completed": [], "bark refunded": [],
    "base sepolia": ["m-done", "m-transit"], "bnb": ["d-back"], "may us tra": ["m-transit"],
    [MINT]: ["d-back", "m-transit"], ["https://pump.fun/coin/" + solana(9)]: ["m-done"],
    [CONTRACT]: ["m-done", "m-transit"], ["0x" + "C3".repeat(20)]: ["d-back"],
    [solana(40)]: [], [evm("99")]: [], "https://example.invalid/usdc": [],
  };
  for (const [query, expected] of Object.entries(cases)) {
    const found = search(list, query);
    assert.deepEqual([ids(found), found.total, found.unknownExcluded, found.coverage], [expected, expected.length, 0, "complete"], query);
  }
  assert.deepEqual(only(list, "mayan completed"), {
    synthetic: true, provider: { id: "mayan-swift", name: "Mayan Swift" }, transferId: "m-done", startedAt: NOW - 200,
    sent: { chain: "solana:devnet", network: "Solana devnet", assetId: solana(9), decimals: 6, units: UNITS, symbol: { state: "observed", value: "BARK" } },
    receives: { chain: "eip155:84532", network: "Base Sepolia", assetId: CONTRACT, decimals: 18, symbol: { state: "observed", value: "WETH" } },
    status: { value: "completed", reading: "final", lastObserved: "completed", notice: null,
      observedAt: NOW - 5, asOf: NOW, ageSeconds: 5, limitSeconds: 60, freshness: "fresh" },
    match: "words",
  });
});

test("every outcome of the lifecycle timeline keeps its status", () => {
  const expected: Readonly<Record<Outcome, readonly [string, string]>> = {
    "awaiting": ["awaiting-source", "current"], "in-transit": ["in-transit", "current"], "delivering": ["delivering", "current"],
    "delivered": ["completed", "current"], "delivered-final": ["completed", "final"], "expired": ["expired", "current"],
    "refunding": ["refunding", "current"], "refunded": ["refunded", "current"], "refunded-final": ["refunded", "final"],
    "conflict": ["unknown", "unknown"], "absent": ["unknown", "unknown"], "no-refund-reading": ["unknown", "partial"],
    "failed": ["unknown", "unavailable"],
  };
  for (const outcome of Object.keys(expected) as Outcome[]) {
    const own = record("one", { outcome }), [value, reading] = expected[outcome];
    assert.equal(own.timeline.status, value, outcome);
    const { status } = only(listOf(own), value);
    assert.deepEqual([status.value, status.reading, status.lastObserved, status.notice],
      value === "unknown" ? ["unknown", reading, null, "Outcome unknown. Don't retry."] : [value, reading, value, null], outcome);
  }
});

test("each test network carries its lifecycle name, and a mainnet is never shown", () => {
  const names = { "solana:devnet": "Solana devnet", "solana:testnet": "Solana testnet", "solana:localnet": "Solana localnet",
    "eip155:11155111": "Ethereum Sepolia", "eip155:97": "BNB Smart Chain testnet", "eip155:421614": "Arbitrum Sepolia",
    "eip155:84532": "Base Sepolia", "eip155:998": "HyperEVM testnet" };
  for (const [from, name] of Object.entries(names)) {
    const own = record("one", { from, mint: from.startsWith("eip155:") ? evm("a7") : MINT, outcome: "awaiting",
      ...(from === "eip155:84532" ? { to: "eip155:97" } : {}) });
    // The real timeline names the source network in this message.
    assert.ok((own.timeline as ReturnType<typeof timeline>).message.includes(" " + name + " "), name);
    assert.deepEqual([only(listOf(own), "mayan").sent.chain, only(listOf(own), "mayan").sent.network], [from, name]);
  }
  const base = record("main"), { sent } = base.timeline.transfer;
  for (const chain of ["solana:mainnet", "eip155:1", "eip155:8453", "toString"]) {
    const found = search(listOf(altered(base, {}, { sent: { ...sent, asset: { ...sent.asset, chain } } }), record("test")), "mayan");
    assert.deepEqual([ids(found), found.coverage], [["test"], "partial"], chain);
  }
});

test("another user's matching transfer is never returned", () => {
  const mine = record("mine"), theirs = record("theirs", {}, { ownerId: "birch" });
  const reads: PropertyKey[] = [];
  const watched = new Proxy(theirs, { get: (target, key) => { reads.push(key); return Reflect.get(target, key); } });
  for (const query of ["mayan", "usdc", "in transit", MINT, CONTRACT]) {
    const alone = search(listOf(mine), query);
    assert.deepEqual(ids(alone), ["mine"], query);
    // The other user's row changes nothing at all, also when it is broken.
    for (const other of [theirs, watched, { ownerId: "birch" } as OwnBridgeTransferRecord])
      assert.deepEqual(search(listOf(other, mine, other), query), alone, query);
    assert.deepEqual(ids(search(listOf(mine, theirs), query, {}, birch)), ["theirs"], query);
    const none = search(listOf(theirs), query);
    assert.deepEqual([none.total, none.unknownExcluded, none.items, none.coverage], [0, 0, [], "complete"], query);
  }
  assert.deepEqual([...new Set(reads)], ["ownerId"]);
  // The same order id at the same provider does not merge two users.
  assert.equal(only(listOf(record("same", { outcome: "delivered-final" }, { ownerId: "birch" }), record("same"))).status.value, "in-transit");
  for (const ownerId of ["Alder", "alder ", "alder2"]) assert.equal(search(listOf(record("x", {}, { ownerId })), "mayan").total, 0);
});

test("the host is asked for exactly the signed-in user, now and at each search", () => {
  const asked: CommunityIdentity[] = [];
  let list = listOf(record("first"));
  const { sources, index } = host(viewer => { asked.push(viewer); return list; });
  assert.deepEqual(ids(sources.searchOwnBridgeTransfers("mayan", alder, options)), ["first"]);
  list = listOf(record("second"));
  assert.deepEqual(ids(sources.searchOwnBridgeTransfers("mayan", alder, options)), ["second"]);
  assert.deepEqual(asked, [alder, alder]);
  assert.notEqual(asked[0], alder);
  // A host that changes its copy of the identity cannot change whose transfers count.
  const swapped = host(viewer => { (viewer as { principalId: string }).principalId = "birch"; return listOf(record("b", {}, { ownerId: "birch" })); });
  assert.equal(swapped.sources.searchOwnBridgeTransfers("mayan", alder, options).total, 0);
  // Nothing of the list entered the shared index.
  assert.equal(index.search("mayan", { viewerId: "alder", canView: () => true }).total, 0);
});

test("without a permitted user the list is not read", () => {
  let reads = 0;
  const read = () => { reads += 1; return listOf(record("mine")); };
  const privacyOf = (state: string): PrivacyVisibility => ({ synthetic: true, state: () => state }) as PrivacyVisibility;
  const denied: [CommunityIdentity | null, PrivacyVisibility | undefined][] = [
    [null, undefined], [undefined as unknown as null, undefined], [person(""), undefined], [person("not an id"), undefined],
    [alder, privacyOf("tombstoned")], [alder, privacyOf("unknown")],
  ];
  for (const [viewer, privacy] of denied) {
    const answer = host(read, privacy).sources.searchOwnBridgeTransfers("mayan", viewer, options);
    assert.deepEqual([answer.coverage, answer.total, answer.unknownExcluded, answer.items, answer.age.freshness], ["not-permitted", 0, 0, [], "unknown"]);
  }
  assert.equal(reads, 0);
  assert.equal(host(read, privacyOf("active")).sources.searchOwnBridgeTransfers("mayan", alder, options).total, 1);
  assert.equal(reads, 1);
});

test("an unknown provider or status stays labelled unknown", () => {
  const base = record("odd");
  for (const provider of ["wormhole-portal", "Mayan-Swift", "", "constructor", null, 7]) {
    const list = listOf(altered(base, {}, { provider }));
    const hit = only(list, "unknown provider");
    assert.deepEqual(hit.provider, { id: "unknown", name: "Unknown provider" });
    assert.equal(hit.status.value, "in-transit");
    assert.ok(!JSON.stringify(hit, (_, value) => typeof value === "bigint" ? String(value) : value).includes("wormhole"));
    // The user may mean this one, which the empty answer says.
    const named = search(list, "mayan");
    assert.deepEqual([named.total, named.unknownExcluded], [0, 1]);
  }
  for (const status of ["unknown", "bridging", "Completed", "live", "", undefined, true]) {
    const list = listOf(altered(base, { status, final: true }));
    const { status: shown } = only(list, "unknown");
    assert.deepEqual([shown.value, shown.reading, shown.lastObserved, shown.notice], ["unknown", "unknown", null, "Outcome unknown. Don't retry."]);
    for (const word of ["completed", "in transit"]) assert.deepEqual([search(list, word).total, search(list, word).unknownExcluded], [0, 1], word);
    assert.equal(search(list, "live").unknownExcluded, 0);
  }
});

test("a stale or undated status is labelled, never shown as current", () => {
  const at = (readAt: number, outcome: Outcome = "delivered", extra: object = {}) => {
    const { value, reading, lastObserved, freshness, ageSeconds, notice } = only(listOf(record("one", { readAt, outcome })), "mayan", extra).status;
    return [value, reading, lastObserved, freshness, ageSeconds, notice !== null];
  };
  assert.deepEqual(at(NOW - 60), ["completed", "current", "completed", "fresh", 60, false]);
  assert.deepEqual(at(NOW - 61), ["unknown", "stale", "completed", "stale", 61, true]);
  assert.deepEqual(at(NOW - 5, "in-transit", { freshnessLimitSeconds: null }), ["unknown", "unknown", "in-transit", "unknown", 5, true]);
  // A reading from the future has no known age.
  assert.deepEqual(at(NOW + 1), ["unknown", "unknown", "completed", "unknown", null, true]);
  // Two final chains cannot change any more.
  assert.deepEqual(at(NOW - 9_000_000, "delivered-final"), ["completed", "final", "completed", "stale", 9_000_000, false]);
  assert.deepEqual(at(NOW - 61, "refunded-final"), ["refunded", "final", "refunded", "stale", 61, false]);
  assert.deepEqual(at(NOW + 1, "delivered-final"), ["completed", "final", "completed", "unknown", null, false]);
  // Only a delivery or a refund can be final.
  const claimed = only(listOf(altered(record("one", { readAt: NOW - 61 }), { final: true })), "mayan").status;
  assert.deepEqual([claimed.value, claimed.reading], ["unknown", "stale"]);
  // The oldest of the four readings counts.
  const mixed = record("one", { outcome: "delivered" });
  const steps = mixed.timeline.steps.map((step, i) => i === 2 ? { ...step, evidence: { observedAt: iso(NOW - 61) } } : step);
  assert.equal(only(listOf(altered(mixed, { steps }))).status.reading, "stale");
  // One reading from the future leaves the age unknown, whichever step it is. The older ones do not hide it.
  for (const outcome of ["delivered", "delivered-final"] as const) for (const late of [0, 1, 2, 3]) {
    const own = record("one", { outcome });
    const skewed = own.timeline.steps.map((step, i) => i === late ? { ...step, evidence: { observedAt: iso(NOW + 1) } } : step);
    const { value, reading, lastObserved, freshness, ageSeconds, notice } = only(listOf(altered(own, { steps: skewed })), "mayan").status;
    assert.deepEqual([value, reading, lastObserved, freshness, ageSeconds, notice !== null], outcome === "delivered"
      ? ["unknown", "unknown", "completed", "unknown", null, true] : ["completed", "final", "completed", "unknown", null, false], outcome + late);
  }
  // A stale transfer is found by its last status and by its label. Another status may be true by now.
  const old = listOf(record("old", { readAt: NOW - 500 }));
  for (const query of ["in transit", "stale", "unknown"]) assert.deepEqual(ids(search(old, query)), ["old"], query);
  assert.deepEqual([search(old, "completed").total, search(old, "completed").unknownExcluded], [0, 1]);
});

test("incomplete evidence is partial, whatever the status claims", () => {
  const done = record("one", { outcome: "delivered-final" }), { steps } = done.timeline;
  const missing: unknown[] = [
    steps.slice(0, 3), steps.map((step, i) => i === 3 ? { ...step, evidence: null } : step), [...steps].reverse().map((step, i) => i === 0 ? steps[0] : step),
    steps.map((step, i) => i === 0 ? { ...step, evidence: { observedAt: "2027-01-15 08:00" } } : step),
    steps.map((step, i) => i === 1 ? null : step), steps.map((step, i) => i === 1 ? { ...step, step: "source" } : step),
  ];
  for (const [i, value] of missing.entries()) {
    const { status } = only(listOf(altered(done, { steps: value })), "partial");
    assert.deepEqual([status.value, status.reading, status.lastObserved, status.freshness, status.notice !== null], ["unknown", "partial", null, "fresh", true], String(i));
    assert.deepEqual([search(listOf(altered(done, { steps: value })), "completed").total], [0], String(i));
  }
  for (const value of [[], null, "four", {}, { length: 4 }])
    assert.deepEqual([only(listOf(altered(done, { steps: value }))).status.reading, only(listOf(altered(done, { steps: value }))).status.value], ["unknown", "unknown"]);
  // Partial and stale at once keeps both labels.
  const both = only(listOf(record("one", { outcome: "no-refund-reading", readAt: NOW - 61 }))).status;
  assert.deepEqual([both.reading, both.freshness], ["partial", "stale"]);
});

test("the list says how much of it was searched, so an empty answer is no all-clear", () => {
  const observed = listOf(record("one")) as Extract<OwnBridgeTransferList, { state: "observed" }>;
  const secret = new Error("postgres://synthetic-host-detail");
  const cases: [string, unknown, string, number, object?][] = [
    ["whole", observed, "complete", 1], ["empty", listOf(), "complete", 0], ["cut", { ...observed, complete: false }, "partial", 1],
    ["no word on completeness", { ...observed, complete: undefined }, "partial", 1], ["odd completeness", { ...observed, complete: 1 }, "partial", 1],
    ["at the limit", { ...observed, observedAt: iso(NOW - 60) }, "complete", 1], ["old", { ...observed, observedAt: iso(NOW - 61) }, "stale", 1],
    ["old and cut", { ...observed, observedAt: iso(NOW - 61), complete: false }, "partial", 1],
    ["future", { ...observed, observedAt: iso(NOW + 1) }, "unknown", 1], ["undated", { ...observed, observedAt: "yesterday" }, "unknown", 1],
    ["no freshness limit", observed, "unknown", 1, { freshnessLimitSeconds: null }],
    ["nobody looked", { state: "unknown" }, "unknown", 0], ["read failed", { state: "unavailable" }, "unavailable", 0],
    ["no list", { ...observed, transfers: { length: 1, 0: record("one") } }, "unavailable", 0], ["null", null, "unavailable", 0],
    ["promise", Promise.resolve(observed), "unavailable", 0], ["new state", { ...observed, state: "live" }, "unavailable", 0],
  ];
  for (const [name, list, coverage, total, extra] of cases) {
    const answer = search(list, "mayan", extra);
    assert.deepEqual([answer.coverage, answer.total, answer.items.length], [coverage, total, total], name);
  }
  assert.equal(search({ ...observed, observedAt: iso(NOW - 61), complete: false }, "mayan").age.freshness, "stale");
  const failing = host(() => { throw secret; }).sources.searchOwnBridgeTransfers("mayan", alder, options);
  assert.deepEqual([failing.coverage, failing.total], ["unavailable", 0]);
  assert.ok(!JSON.stringify(failing).includes("postgres"));
  assert.equal(host(undefined).sources.searchOwnBridgeTransfers("mayan", alder, options).coverage, "unknown");
});

test("a record that cannot be read makes the answer partial and hides no other", () => {
  const base = record("bad"), { sent, minimumReceived } = base.timeline.transfer;
  const asset = (fields: object) => ({ sent: { ...sent, asset: { ...sent.asset, ...fields } } });
  const broken: unknown[] = [
    null, 7, undefined, {}, { ...base, ownerId: undefined }, { ...base, ownerId: "" }, { ...base, ownerId: ["alder"] }, { ...base, synthetic: undefined },
    { ...base, timeline: null }, altered(base, {}, { transferId: "" }), altered(base, {}, { transferId: "a b" }), altered(base, {}, { transferId: "x".repeat(129) }),
    altered(base, {}, { transferId: 5 }), altered(base, {}, { sent: { ...sent, units: 0n } }), altered(base, {}, { sent: { ...sent, units: -1n } }),
    altered(base, {}, { sent: { ...sent, units: 5 } }), altered(base, {}, { sent: { ...sent, units: 2n ** 256n } }), altered(base, {}, { sent: null }),
    altered(base, {}, asset({ assetId: CONTRACT })), altered(base, {}, asset({ assetId: MINT.slice(1) })), altered(base, {}, asset({ decimals: 1.5 })),
    altered(base, {}, asset({ decimals: "6" })), altered(base, {}, asset({ decimals: 256 })), altered(base, {}, asset({ decimals: -1 })),
    altered(base, {}, { minimumReceived: { asset: { ...minimumReceived.asset, assetId: MINT } } }),
    Object.defineProperty({ ...base }, "ownerId", { get() { throw new Error("synthetic"); } }),
    Object.defineProperty({ ...base }, "timeline", { get() { throw new Error("synthetic"); } }),
  ];
  for (const [i, bad] of broken.entries()) {
    const answer = search(listOf(bad as OwnBridgeTransferRecord, record("good")), "mayan");
    assert.deepEqual([ids(answer), answer.total, answer.coverage], [["good"], 1, "partial"], String(i));
  }
  assert.equal(only(listOf(altered(base, {}, { sent: { ...sent, units: 2n ** 256n - 1n } }))).sent.units, 2n ** 256n - 1n);
  for (const startedAt of [null, "soon", "2027-01-15T08:00:00"]) assert.equal(only(listOf({ ...base, startedAt })).startedAt, null);
});

test("each field of a record is read once", () => {
  const counts: Record<string, number> = {};
  const counted = <T extends object>(value: T, path: string): T => new Proxy(value, { get(target, key) {
    const name = path + "." + String(key), found: unknown = Reflect.get(target, key);
    counts[name] = (counts[name] ?? 0) + 1;
    return typeof found === "object" && found !== null && !Array.isArray(found) ? counted(found, name) : found;
  } });
  const own = record("one"), steps = own.timeline.steps.map((step, i) => counted(step, "step" + i));
  assert.equal(search(listOf(counted(altered(own, { steps }), "record")), "mayan").coverage, "complete");
  assert.deepEqual(Object.entries(counts).filter(([, count]) => count !== 1), []);
  assert.equal(counts["record.ownerId"], 1);
  assert.equal(counts["step3.evidence.observedAt"], 1);
});

test("results hold no wallet, transaction, evidence text or extra field", () => {
  const planted = "PLANTED";
  const own = record("one", { outcome: "refunded" });
  const loaded = altered({ ...own, privateKey: planted, wallet: { seed: planted } } as OwnBridgeTransferRecord,
    { message: planted, signedPayload: planted }, { mnemonic: planted });
  const hit = only(listOf(loaded), "refunded");
  const shown = JSON.stringify(hit, (_, value) => typeof value === "bigint" ? String(value) : value);
  for (const hidden of [planted, PAYER, PAYEE, ...Object.values(RECEIPTS), "evidence-id", "evidence-source", "alder"])
    assert.ok(!shown.includes(hidden), hidden.slice(0, 8));
  assert.deepEqual(Object.keys(hit).sort(), ["match", "provider", "receives", "sent", "startedAt", "status", "synthetic", "transferId"]);
  // The record held those values, so the check above can fail.
  assert.ok(JSON.stringify(loaded, (_, value) => typeof value === "bigint" ? String(value) : value).includes(PAYER));
});

test("a transfer that is listed twice shows its best evidence once", () => {
  const older = record("one", { readAt: NOW - 50 }), newer = record("one", { outcome: "delivered", readAt: NOW - 5 });
  const failed = record("one", { outcome: "failed" }), final = record("one", { outcome: "delivered-final", readAt: NOW - 900 });
  const cases: [OwnBridgeTransferRecord[], string, number | null][] = [
    [[older, newer], "completed", NOW - 5], [[failed, older], "in-transit", NOW - 50], [[final, older, failed], "completed", NOW - 900],
    [[record("one", { outcome: "no-refund-reading" }), older], "in-transit", NOW - 50],
    // A newer contradiction ends the older status. A finalized one stays.
    [[record("one", { outcome: "conflict" }), older], "unknown", NOW - 5], [[record("one", { outcome: "conflict" }), final], "completed", NOW - 900],
  ];
  for (const [rows, value, observedAt] of cases) for (const list of [rows, [...rows].reverse()]) {
    const hit = only(listOf(...list), "mayan");
    assert.deepEqual([hit.status.value, hit.status.observedAt], [value, observedAt]);
  }
  // One order id at two providers is two transfers, even when both are unknown.
  assert.equal(search(listOf(record("one"), record("one", { provider: "debridge-dln" })), "usdc").total, 2);
  assert.equal(search(listOf(altered(older, {}, { provider: "a" }), altered(older, {}, { provider: "b" })), "usdc").total, 2);
});

test("exact words come before prefixes, then the newest start, and the total covers all", () => {
  const list = listOf(
    record("b", {}, { sentSymbol: "CED", startedAt: iso(NOW - 900) }), record("a", {}, { sentSymbol: "CED", startedAt: iso(NOW - 900) }),
    record("undated", {}, { sentSymbol: "CED", startedAt: null }), record("prefix", {}, { sentSymbol: "CEDAR", startedAt: iso(NOW) }),
    record("new", {}, { sentSymbol: "CED", startedAt: iso(NOW - 10) }),
  );
  const all = search(list, "ced");
  assert.deepEqual([ids(all), all.items.map(item => item.match)], [["new", "a", "b", "undated", "prefix"], ["words", "words", "words", "words", "prefix"]]);
  const page = search(list, "ced", { limit: 2 });
  assert.deepEqual([ids(page), page.total], [["new", "a"], 5]);
  assert.equal(only(listOf(record("one")), MINT).match, "exact-asset");
});

test("a copied or hostile symbol never replaces the asset", () => {
  const symbols: [string | null, string, string | null][] = [
    [null, "unknown", null], [undefined as unknown as null, "unknown", null], ["\0\0", "unknown", null], ["  ", "unknown", null], ["USDC\0\0", "observed", "USDC"], ["US\u202EDC", "withheld", null],
    ["US\nDC", "withheld", null], ["\u200B", "withheld", null], ["U".repeat(65), "withheld", null], ["USDC\uD800", "withheld", null],
    [MINT, "withheld", null], [CONTRACT, "withheld", null], [7 as unknown as string, "withheld", null],
  ];
  for (const [sentSymbol, state, value] of symbols) {
    const list = listOf(record("one", { mint: solana(9) }, { sentSymbol }));
    assert.deepEqual(only(list, "mayan").sent.symbol, { state, value }, String(sentSymbol).slice(0, 12));
    // An address finds the asset by its id alone.
    if (sentSymbol === MINT) assert.deepEqual([search(list, MINT).total, search(list, MINT).unknownExcluded], [0, 0]);
    const named = search(list, "usdc");
    assert.deepEqual([named.total, named.unknownExcluded], value === "USDC" ? [1, 0] : [0, 1], String(sentSymbol).slice(0, 12));
  }
  // The last letter is Cyrillic. The user still finds the transfer, after the real symbol.
  const lookalike = listOf(record("fake", {}, { sentSymbol: "USD\u0421", startedAt: iso(NOW) }), record("real"));
  assert.deepEqual(search(lookalike, "usdc").items.map(item => [item.transferId, item.match]), [["real", "words"], ["fake", "prefix"]]);
  // A symbol cannot give a transfer another status or provider.
  const liar = only(listOf(record("one", {}, { sentSymbol: "completed deBridge" })), "completed debridge");
  assert.deepEqual([liar.status.value, liar.provider.id], ["in-transit", "mayan-swift"]);
});

test("a list beyond the bound is cut and labelled partial", () => {
  const one = record("one"), foreign = { ownerId: "birch" } as OwnBridgeTransferRecord;
  const filled = (length: number) => listOf(one, ...Array.from({ length: length - 1 }, () => foreign));
  assert.deepEqual([search(filled(MAX_OWN_BRIDGE_TRANSFERS), "mayan").coverage, search(filled(MAX_OWN_BRIDGE_TRANSFERS + 1), "mayan").coverage], ["complete", "partial"]);
  const last = search(listOf(...Array.from({ length: MAX_OWN_BRIDGE_TRANSFERS }, () => foreign), one), "mayan");
  assert.deepEqual([last.total, last.coverage], [0, "partial"]);
});

test("a bad query or option is refused before any read", () => {
  const { sources } = host(() => { throw new Error("read too early"); });
  const refuse = (query: unknown, extra: object = {}) =>
    assert.throws(() => sources.searchOwnBridgeTransfers(query as string, alder, { ...options, ...extra }), RangeError);
  for (const query of ["", "   ", "\u{1F332}", "a".repeat(257), "a".repeat(MAX_PASTE_LENGTH + 1), "usdc\uD800", null, 7]) refuse(query);
  for (const extra of [{ now: 1.5 }, { now: -1 }, { freshnessLimitSeconds: -1 }, { freshnessLimitSeconds: undefined }, { limit: 0 }, { limit: 51 }]) refuse("mayan", extra);
  assert.equal(sources.searchOwnBridgeTransfers("mayan", alder, options).coverage, "unavailable");
});
