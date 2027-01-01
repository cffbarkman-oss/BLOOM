/** SYNTHETIC transfers only. The timelines come from the real `bridgeTransferTimeline` of @bark/lifecycle. One test
 * compares all answers with the real bridge page that @bark/embed shows. Offline: no bridge, wallet, key or network. */
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { PrivacyVisibility } from "@bark/projection";
import ts from "typescript";
import {
  MAX_OWN_BRIDGE_TRANSFERS, SearchIndex, type OwnBridgeTimeline, type OwnBridgeTransferList,
} from "../src/index.js";
import {
  searchEscrowRecovery,
  type EscrowRecovery, type EscrowRecoveryHit, type EscrowRecoveryList, type EscrowRecoveryRecord, type EscrowRecoveryResponse,
} from "../src/escrow-recovery-search.js";

type Timeline = EscrowRecoveryRecord["timeline"];
// Not a dependency of this package. Its build is part of this package's build, through @bark/messaging.
const { bridgeTransferTimeline } = await import(
  new URL("../../../lifecycle/dist/src/bridge-progress.js", import.meta.url).href
) as { bridgeTransferTimeline(transfer: object, observations: object | null): Timeline };

const NOW = 1_800_000_000;
const options = { now: NOW, freshnessLimitSeconds: 60 };
const NOTICE = "Outcome unknown. Don't retry.";
const iso = (second: number): string => new Date(second * 1000).toISOString();
/** Distinct synthetic Solana addresses. */
const solana = (n: number): string => "1".repeat(30) + "M" + "23456789A"[n]!;
const evm = (byte: string): string => "0x" + byte.repeat(20);
const MINT = solana(1), OTHER_MINT = solana(2), CONTRACT = evm("a1"), PAYER = solana(3), PAYEE = evm("d4");
const RECEIPTS = { source: "5".repeat(88), destination: "0x" + "e7".repeat(32), refund: "4".repeat(88) };
/** 2^53 + 1 units, which a JavaScript number would round. */
const UNITS = 9_007_199_254_740_993n;

/** What each outcome means for proven escrow. Written by hand. */
const RECOVERY = {
  "absent": "unknown", "failed": "unknown", "no-refund-reading": "unknown", "conflict": "unknown",
  "not-seen": "unknown", "unconfirmed": "unknown", "in-transit": "recoverable", "expired": "recoverable",
  "delivering": "unknown", "delivered": "delivered", "delivered-final": "delivered",
  "refunding": "refunding", "refunded": "refunded", "refunded-final": "refunded",
} as const satisfies Readonly<Record<string, EscrowRecovery>>;
type Outcome = keyof typeof RECOVERY;
const OUTCOMES = Object.keys(RECOVERY) as Outcome[];

interface Shape { readonly provider?: string; readonly mint?: string; readonly outcome?: Outcome; readonly readAt?: number }

/** What the real timeline says about one transfer from Solana devnet to Base Sepolia. */
function timeline(transferId: string, { provider = "mayan-swift", mint = MINT, outcome = "expired", readAt = NOW - 5 }: Shape = {}): Timeline {
  const sourceAsset = { kind: "chainAsset", chain: "solana:devnet", assetId: mint, decimals: 6 };
  const destinationAsset = { kind: "chainAsset", chain: "eip155:84532", assetId: CONTRACT, decimals: 18 };
  const identity = { provider, transferId, sourceAsset, destinationAsset, sender: PAYER, recipient: PAYEE };
  const deadline = BigInt(NOW - 100);
  const seen = (value: object) => ({ status: "observed", value: { transfer: identity, ...value },
    evidence: { id: "evidence-id", source: "evidence-source", observedAt: iso(readAt) } });
  const paid = (step: keyof typeof RECEIPTS, commitment: string) => seen({ payment: {
    receiptId: RECEIPTS[step], accountId: step === "destination" ? PAYEE : PAYER, commitment,
    amount: step === "destination" ? { asset: destinationAsset, units: 7n } : { asset: sourceAsset, units: UNITS } } });
  const none = seen({ payment: null }), down = { status: "unavailable", reason: "synthetic outage" };
  const time = (chainTime: number) => seen({ deadline, chainTime: BigInt(chainTime), commitment: "finalized" });
  const facts = { source: paid("source", "finalized"), destination: none, expiry: time(NOW - 200), refund: none };
  const late = { ...facts, expiry: time(NOW) };
  return bridgeTransferTimeline({ provider, transferId, sender: PAYER, recipient: PAYEE, deadline,
    sent: { asset: sourceAsset, units: UNITS }, minimumReceived: { asset: destinationAsset, units: 5n } }, {
    "absent": null,
    "failed": { source: down, destination: down, expiry: down, refund: down },
    "no-refund-reading": { ...facts, destination: paid("destination", "finalized"), refund: down },
    "conflict": { ...facts, source: none, destination: paid("destination", "finalized") },
    "not-seen": { ...facts, source: none },
    "unconfirmed": { ...facts, source: paid("source", "processed") },
    "in-transit": facts,
    "expired": late,
    "delivering": { ...facts, destination: paid("destination", "processed") },
    "delivered": { ...facts, destination: paid("destination", "confirmed") },
    "delivered-final": { ...facts, destination: paid("destination", "finalized") },
    "refunding": { ...late, refund: paid("refund", "processed") },
    "refunded": { ...late, refund: paid("refund", "confirmed") },
    "refunded-final": { ...late, refund: paid("refund", "finalized") },
  }[outcome]);
}
const record = (transferId: string, shape: Shape = {}, fields: Partial<EscrowRecoveryRecord> = {}): EscrowRecoveryRecord => ({
  ownerId: "alder", synthetic: true, startedAt: iso(NOW - 300), sentSymbol: "USDC", receivedSymbol: "WETH",
  escrow: "user-recoverable", timeline: timeline(transferId, shape), ...fields,
});
/** The same record with other values than the real timeline accepts or gives. */
const altered = (base: EscrowRecoveryRecord, timelineFields: object, transferFields: object = {}): EscrowRecoveryRecord => ({
  ...base, timeline: { ...base.timeline, ...timelineFields, transfer: { ...base.timeline.transfer, ...transferFields } } });
const listOf = (...transfers: EscrowRecoveryRecord[]) => ({ state: "observed", observedAt: iso(NOW), complete: true, transfers }) as const;

const search = (list: unknown, query: string, extra: object = {}, viewer: string | null = "alder"): EscrowRecoveryResponse =>
  searchEscrowRecovery(new SearchIndex(), query, viewer, () => list as EscrowRecoveryList, { ...options, ...extra });
const ids = (response: EscrowRecoveryResponse): string[] => response.items.map(item => item.transferId);
function only(list: unknown, query = "solana", extra: object = {}): EscrowRecoveryHit {
  const { items } = search(list, query, extra);
  assert.equal(items.length, 1);
  return items[0]!;
}
const textOf = (value: unknown): string => JSON.stringify(value, (_, part: unknown) => typeof part === "bigint" ? String(part) : part);
/** A recoverable result. Found by that word, without a notice. */
const isRecoverable = (list: unknown): boolean => {
  const { recovery, notice } = only(list), named = search(list, "recoverable");
  assert.equal(notice, recovery === "unknown" ? NOTICE : null);
  assert.equal(named.total, recovery === "recoverable" ? 1 : 0);
  // An unknown one may be what the user means. So the empty answer is no all-clear.
  assert.equal(named.unknownExcluded, recovery === "unknown" ? 1 : 0);
  return recovery === "recoverable";
};

test("the viewer's recoverable record is returned with exactly these fields", () => {
  const answer = search(listOf(record("mine")), "mayan usdc recoverable");
  const age = { observedAt: NOW - 5, asOf: NOW, ageSeconds: 5, limitSeconds: 60, freshness: "fresh" };
  assert.deepEqual(answer, {
    query: { kind: "text", text: "mayan usdc recoverable" }, coverage: "complete",
    age: { ...age, observedAt: NOW, ageSeconds: 0 }, total: 1, unknownExcluded: 0,
    items: [{
      synthetic: true, provider: { id: "mayan-swift", name: "Mayan Swift" }, transferId: "mine", startedAt: NOW - 300,
      sent: { chain: "solana:devnet", network: "Solana devnet", assetId: MINT, decimals: 6, units: UNITS, symbol: { state: "observed", value: "USDC" } },
      receives: { chain: "eip155:84532", network: "Base Sepolia", assetId: CONTRACT, decimals: 18, symbol: { state: "observed", value: "WETH" } },
      status: { value: "expired", reading: "current", lastObserved: "expired", notice: null, ...age },
      recovery: "recoverable", notice: null, match: "words",
    }],
  });
});

test("another viewer's record is never returned and changes nothing", () => {
  const mine = record("mine"), theirs = record("theirs", {}, { ownerId: "birch" });
  const reads: PropertyKey[] = [];
  const watched = new Proxy(theirs, { get: (target, key) => { reads.push(key); return Reflect.get(target, key); } });
  const broken = { ownerId: "birch" } as EscrowRecoveryRecord;
  for (const query of ["recoverable", "mayan", "usdc", "expired", MINT, CONTRACT]) {
    const alone = search(listOf(mine), query);
    assert.deepEqual(ids(alone), ["mine"], query);
    for (const other of [theirs, watched, broken]) assert.deepEqual(search(listOf(other, mine, other), query), alone, query);
    assert.deepEqual(ids(search(listOf(mine, theirs), query, {}, "birch")), ["theirs"], query);
    const none = search(listOf(theirs), query);
    assert.deepEqual([none.total, none.unknownExcluded, none.items, none.coverage], [0, 0, [], "complete"], query);
  }
  assert.deepEqual([...new Set(reads)], ["ownerId"]);
  // The same order id at the same provider does not merge two users, in either direction.
  const final = { outcome: "delivered-final" } as const;
  assert.equal(only(listOf(record("same", final, { ownerId: "birch" }), record("same"))).recovery, "recoverable");
  assert.equal(only(listOf(record("same", {}, { ownerId: "birch" }), record("same", {}, { escrow: "unknown" }))).recovery, "unknown");
  for (const ownerId of ["Alder", "alder ", "alder2", "ald"]) assert.equal(search(listOf(record("x", {}, { ownerId })), "mayan").total, 0, ownerId);
});

test("without a permitted viewer nothing is read", () => {
  let reads = 0;
  const read = () => { reads += 1; return listOf(record("mine")); };
  const privacyOf = (state: string) => {
    const index = new SearchIndex();
    index.bindPrivacy({ synthetic: true, state: () => state } as PrivacyVisibility);
    return index;
  };
  const denied: [SearchIndex, unknown][] = [
    [new SearchIndex(), null], [new SearchIndex(), undefined], [new SearchIndex(), ""], [new SearchIndex(), "not an id"], [new SearchIndex(), ["alder"]],
    [privacyOf("tombstoned"), "alder"], [privacyOf("unknown"), "alder"],
  ];
  for (const [index, viewer] of denied) {
    const answer = searchEscrowRecovery(index, "recoverable", viewer as string | null, read, options);
    assert.deepEqual([answer.coverage, answer.total, answer.unknownExcluded, answer.items], ["not-permitted", 0, 0, []]);
  }
  assert.equal(reads, 0);
  assert.equal(searchEscrowRecovery(privacyOf("active"), "recoverable", "alder", read, options).total, 1);
  assert.equal(reads, 1);
});

test("every outcome of the timeline has one recovery, and only proven escrow is recoverable", () => {
  for (const outcome of OUTCOMES) for (const escrow of ["user-recoverable", "bark", "unknown", undefined, "User-Recoverable", true]) {
    const own = record("one", { outcome }, { escrow } as Partial<EscrowRecoveryRecord>), hit = only(listOf(own));
    const expected = RECOVERY[outcome] === "recoverable" && escrow !== "user-recoverable" ? "unknown" : RECOVERY[outcome];
    assert.deepEqual([hit.recovery, hit.notice], [expected, expected === "unknown" ? NOTICE : null], outcome + String(escrow));
    // The escrow never changes the status, which stays the word of the timeline.
    assert.equal(hit.status.value, own.timeline.status, outcome);
    assert.deepEqual(ids(search(listOf(own), expected)), ["one"], outcome);
    assert.equal(isRecoverable(listOf(own)), expected === "recoverable", outcome);
  }
});

test("unknown recovery stays unknown with old, undated or contradictory evidence", () => {
  const base = record("one");
  assert.equal(isRecoverable(listOf(base)), true);
  assert.equal(isRecoverable(listOf(record("one", { readAt: NOW - 60 }))), true);
  const steps = (at: number, fields: object) => base.timeline.steps.map((step, i) => i === at ? { ...step, ...fields } : step);
  const unproven: [string, unknown, object?][] = [
    ["old", record("one", { readAt: NOW - 61 })], ["from the future", record("one", { readAt: NOW + 1 })],
    ["no freshness limit", base, { freshnessLimitSeconds: null }],
    ["one old reading", altered(base, { steps: steps(3, { evidence: { observedAt: iso(NOW - 61) } }) })],
    ["one undated reading", altered(base, { steps: steps(1, { evidence: { observedAt: "2027-01-15 08:00" } }) })],
    ["one missing reading", altered(base, { steps: steps(2, { evidence: null }) })],
    ["three steps", altered(base, { steps: base.timeline.steps.slice(0, 3) })], ["no steps", altered(base, { steps: null })],
    ["unknown provider", altered(base, {}, { provider: "wormhole-portal" })], ["no provider", altered(base, {}, { provider: null })],
    ["missing reason", altered(base, { reason: undefined })], ["new reason", altered(base, { reason: "live" })],
    ["inherited reason", altered(base, { reason: "constructor" })], ["listed reason", altered(base, { reason: ["time-limit-passed"] })],
    ["conflict", altered(base, { reason: "evidence-conflicting" })], ["reason of a delivery", altered(base, { reason: "delivered" })],
    ["status of another reason", altered(base, { status: "in-transit" })], ["new status", altered(base, { status: "recoverable" })],
    ["a final claim", altered(base, { final: true })], ["no word on final", altered(base, { final: undefined })],
  ];
  for (const [name, own, extra] of unproven) {
    const hit = only(listOf(own as EscrowRecoveryRecord), "unknown", extra);
    assert.deepEqual([hit.recovery, hit.notice], ["unknown", NOTICE], name);
    const named = search(listOf(own as EscrowRecoveryRecord), "recoverable", extra);
    assert.deepEqual([named.total, named.unknownExcluded], [0, 1], name);
  }
  // A terminal word needs the same proof. Only two final chains cannot change any more.
  for (const [outcome, later] of [["delivered", "unknown"], ["refunded", "unknown"], ["refunding", "unknown"],
    ["delivered-final", "delivered"], ["refunded-final", "refunded"]] as const) {
    assert.equal(only(listOf(record("one", { outcome, readAt: NOW - 61 }))).recovery, later, outcome);
    assert.equal(only(listOf(altered(record("one", { outcome }), { reason: "in-transit" }))).recovery, "unknown", outcome);
  }
  // A claim to be final does not stop a reading that is not final from getting old.
  const claimed = only(listOf(altered(record("one", { outcome: "refunded", readAt: NOW - 61 }), { final: true })));
  assert.deepEqual([claimed.recovery, claimed.status.value], ["unknown", "unknown"]);
});

test("a transfer that is listed twice is recoverable only without a contrary record", () => {
  const at = (readAt: number, outcome: Outcome, escrow: EscrowRecoveryRecord["escrow"] = "user-recoverable") => record("one", { outcome, readAt }, { escrow });
  const cases: [string, EscrowRecoveryRecord[], EscrowRecovery][] = [
    ["progress", [at(NOW - 50, "in-transit"), at(NOW - 5, "expired")], "recoverable"],
    ["paid since", [at(NOW - 50, "not-seen"), at(NOW - 5, "in-transit")], "recoverable"],
    ["a failed read", [at(NOW - 5, "failed"), at(NOW - 50, "in-transit")], "recoverable"],
    ["delivered since", [at(NOW - 50, "in-transit"), at(NOW - 5, "delivered")], "delivered"],
    ["refunded long ago", [at(NOW - 900, "refunded-final"), at(NOW - 5, "expired")], "refunded"],
    // A reader that lags behind does not undo what was seen before, and not at the same second either.
    ["delivery seen before", [at(NOW - 50, "delivered"), at(NOW - 5, "in-transit")], "unknown"],
    ["old delivery", [at(NOW - 900, "delivering"), at(NOW - 5, "in-transit")], "unknown"],
    ["refund seen before", [at(NOW - 50, "refunding"), at(NOW - 5, "expired")], "unknown"],
    ["newer contradiction", [at(NOW - 50, "in-transit"), at(NOW - 5, "conflict")], "unknown"],
    ["older contradiction", [at(NOW - 50, "conflict"), at(NOW - 5, "in-transit")], "unknown"],
    ["delivery in partial evidence", [at(NOW - 5, "no-refund-reading"), at(NOW - 50, "in-transit")], "unknown"],
    ["escrow not proven", [at(NOW - 50, "in-transit", "unknown"), at(NOW - 5, "expired")], "unknown"],
    ["escrow of Bark", [at(NOW - 5, "expired"), at(NOW - 50, "in-transit", "bark")], "unknown"],
  ];
  for (const [name, rows, expected] of cases) for (const order of [rows, [...rows].reverse()]) {
    assert.equal(only(listOf(...order)).recovery, expected, name);
  }
  const tie = [at(NOW - 5, "in-transit"), at(NOW - 5, "delivered")];
  for (const order of [tie, [...tie].reverse()]) assert.notEqual(only(listOf(...order)).recovery, "recoverable");
  // One order id at two providers is two transfers, even when both are unknown. Neither changes the other.
  const twoProviders = search(listOf(record("one"), record("one", { provider: "debridge-dln", outcome: "delivered" })), "usdc");
  assert.deepEqual(twoProviders.items.map(item => [item.provider.id, item.recovery]).sort(), [["debridge-dln", "delivered"], ["mayan-swift", "recoverable"]]);
  const base = record("one");
  assert.equal(search(listOf(altered(base, {}, { provider: "a" }), altered(base, {}, { provider: "b" })), "usdc").total, 2);
});

test("a recovery word combines with every other word and keeps the order of results", () => {
  const list = listOf(
    record("old", { outcome: "in-transit" }, { startedAt: iso(NOW - 900) }), record("new"), record("undated", {}, { startedAt: null }),
    record("dln", { provider: "debridge-dln", outcome: "refunded", mint: OTHER_MINT }, { sentSymbol: "BARK" }),
    record("done", { outcome: "delivered-final" }), record("coming", { outcome: "refunding" }),
    record("open", {}, { escrow: "unknown", sentSymbol: "CAKE" }),
  );
  const cases: [query: string, found: string[], unknownExcluded: number, match?: string][] = [
    ["recoverable", ["new", "old", "undated"], 1, "words"], ["Recoverable USDC", ["new", "old", "undated"], 0, "words"],
    ["recov", ["new", "old", "undated"], 1, "prefix"], ["recoverable in transit", ["old"], 0, "words"],
    ["recoverable expired", ["new", "undated"], 1, "words"], ["delivered", ["done"], 1, "words"], ["completed", ["done"], 0, "words"],
    ["refunded dln", ["dln"], 0, "words"], ["refund", ["coming", "dln"], 1, "prefix"], ["refunding", ["coming"], 1, "words"],
    ["unknown", ["open"], 0, "words"], ["cake unknown", ["open"], 0, "words"], ["cake recoverable", [], 1], ["bark recoverable", [], 0],
    [OTHER_MINT, ["dln"], 0, "exact-asset"], ["https://pump.fun/coin/" + OTHER_MINT, ["dln"], 0, "exact-asset"],
    ["https://example.invalid/recoverable", [], 0], ["mainnet", [], 0],
  ];
  for (const [query, found, unknownExcluded, match] of cases) {
    const answer = search(list, query);
    assert.deepEqual([ids(answer), answer.total, answer.unknownExcluded, answer.coverage], [found, found.length, unknownExcluded, "complete"], query);
    for (const item of answer.items) assert.equal(item.match, match, query);
  }
  const page = search(list, "recoverable", { limit: 2 });
  assert.deepEqual([ids(page), page.total], [["new", "old"], 3]);
  // A token can call itself anything. Its name finds the transfer and does not change the label.
  const liar = listOf(record("liar", {}, { escrow: "unknown", sentSymbol: "RECOVERABLE" }));
  assert.deepEqual(search(liar, "recoverable").items.map(item => [item.recovery, item.notice]), [["unknown", NOTICE]]);
});

test("without a recovery word, a query finds the same as the transfer search", () => {
  const list = listOf(
    ...OUTCOMES.map((outcome, i) => record("m-" + outcome, { outcome }, { startedAt: iso(NOW - 10 * i) })),
    record("dln", { provider: "debridge-dln" }), record("stale", { readAt: NOW - 61 }), record("mint", { mint: OTHER_MINT }),
    record("nameless", {}, { sentSymbol: null }), record("withheld", {}, { receivedSymbol: "WE\nTH" }), record("lookalike", {}, { sentSymbol: "USD\u0421" }),
    altered(record("other"), {}, { provider: "wormhole-portal" }),
  );
  const queries = ["mayan", "swift usdc", "debridge", "dln weth", "usdc", "us", "w", "bark", "solana devnet", "base sep", "expired", "in transit",
    "awaiting", "completed", "stale", "partial", "current", "unavailable", "final usdc", "mayan weth completed", "zzz", MINT, OTHER_MINT, CONTRACT,
    CONTRACT.toUpperCase().replace("0X", "0x"), evm("99"), "https://pump.fun/coin/" + MINT, "https://example.invalid/usdc"];
  let found = 0;
  for (const query of queries) {
    const ours = search(list, query, { limit: 50 });
    const theirs = new SearchIndex().searchOwnBridgeTransfers(query, "alder", () => list satisfies OwnBridgeTransferList, { ...options, limit: 50 });
    assert.deepEqual({ ...ours, items: ours.items.map(({ recovery: _, notice: __, ...transfer }) => transfer) }, theirs, query);
    found += theirs.total + theirs.unknownExcluded;
  }
  assert.ok(found > 200, String(found));
});

test("an answer says how much was searched, and a bad record hides no other", () => {
  const observed = listOf(record("one")), base = record("bad"), { sent } = base.timeline.transfer;
  const lists: [string, unknown, string, number, object?][] = [
    ["whole", observed, "complete", 1], ["empty", listOf(), "complete", 0], ["cut", { ...observed, complete: false }, "partial", 1],
    ["odd completeness", { ...observed, complete: 1 }, "partial", 1], ["old", { ...observed, observedAt: iso(NOW - 61) }, "stale", 1],
    ["future", { ...observed, observedAt: iso(NOW + 1) }, "unknown", 1], ["undated", { ...observed, observedAt: "yesterday" }, "unknown", 1],
    ["nobody looked", { state: "unknown" }, "unknown", 0], ["read failed", { state: "unavailable" }, "unavailable", 0],
    ["no list", { ...observed, transfers: { length: 1, 0: record("one") } }, "unavailable", 0], ["null", null, "unavailable", 0],
    ["promise", Promise.resolve(observed), "unavailable", 0], ["new state", { ...observed, state: "live" }, "unavailable", 0],
  ];
  for (const [name, list, coverage, total, extra] of lists) {
    const answer = search(list, "recoverable", extra);
    assert.deepEqual([answer.coverage, answer.total], [coverage, total], name);
  }
  const broken: unknown[] = [
    null, 7, undefined, {}, { ...base, ownerId: undefined }, { ...base, ownerId: "" }, { ...base, ownerId: ["alder"] }, { ...base, synthetic: undefined },
    { ...base, timeline: null }, altered(base, {}, { transferId: "a b" }), altered(base, {}, { transferId: 5 }), altered(base, {}, { sent: null }),
    altered(base, {}, { sent: { ...sent, units: 0n } }), altered(base, {}, { sent: { ...sent, units: 5 } }), altered(base, {}, { minimumReceived: null }),
    ...["solana:mainnet", "eip155:1", "toString"].map(chain => altered(base, {}, { sent: { ...sent, asset: { ...sent.asset, chain } } })),
    ...[CONTRACT, "", 7, "https://pump.fun/coin/" + MINT].map(assetId => altered(base, {}, { sent: { ...sent, asset: { ...sent.asset, assetId } } })),
    Object.defineProperty({ ...base }, "ownerId", { get() { throw new Error("synthetic"); } }),
    Object.defineProperty({ ...base }, "escrow", { get() { throw new Error("synthetic"); } }),
  ];
  for (const [i, bad] of broken.entries()) {
    const answer = search(listOf(bad as EscrowRecoveryRecord, record("good")), "recoverable");
    assert.deepEqual([ids(answer), answer.coverage], [["good"], "partial"], String(i));
  }
  // A list beyond the bound is cut, and says so.
  const foreign = { ownerId: "birch" } as EscrowRecoveryRecord, filler = Array.from({ length: MAX_OWN_BRIDGE_TRANSFERS - 1 }, () => foreign);
  assert.deepEqual([search(listOf(...filler, record("last")), "mayan").coverage, search(listOf(...filler, record("last")), "mayan").total], ["complete", 1]);
  const cut = search(listOf(...filler, foreign, record("beyond")), "mayan");
  assert.deepEqual([cut.coverage, cut.total], ["partial", 0]);
});

test("each field is read once, and no account or foreign text reaches a result", () => {
  const counts: Record<string, number> = {}, planted = "PLANTED";
  const counted = <T extends object>(value: T, path: string): T => new Proxy(value, { get(target, key) {
    const name = path + "." + String(key), found: unknown = Reflect.get(target, key);
    counts[name] = (counts[name] ?? 0) + 1;
    return typeof found === "object" && found !== null && !Array.isArray(found) ? counted(found, name) : found;
  } });
  const own = record("one", { outcome: "refunded" });
  const loaded = altered({ ...own, privateKey: planted } as EscrowRecoveryRecord,
    { message: planted, steps: own.timeline.steps.map((step, i) => counted(step, "step" + i)) }, { memo: planted });
  const list = listOf(counted(loaded, "record"));
  const answer = search(new Proxy(list, { get(target, key) {
    counts["list." + String(key)] = (counts["list." + String(key)] ?? 0) + 1;
    return Reflect.get(target, key) as unknown;
  } }), "refunded");
  assert.deepEqual([answer.coverage, answer.total], ["complete", 1]);
  assert.deepEqual(Object.entries(counts).filter(([, count]) => count !== 1), []);
  for (const name of ["list.transfers", "record.ownerId", "record.escrow", "record.timeline.reason", "record.timeline.transfer.sent.asset.assetId",
    "step3.evidence.observedAt"]) assert.equal(counts[name], 1, name);
  const shown = textOf(answer);
  for (const hidden of [planted, PAYER, PAYEE, RECEIPTS.source, RECEIPTS.refund, "evidence-id", "evidence-source", "alder", "user-recoverable"]) {
    assert.ok(!shown.includes(hidden), hidden.slice(0, 8));
    // The record held them all, so this check can fail.
    assert.ok(textOf(loaded).includes(hidden), hidden.slice(0, 8));
  }
});

test("the list is read once per search, and a failed read or bad input gives nothing away", () => {
  let reads = 0;
  const read = (list: EscrowRecoveryList) => () => { reads += 1; return list; };
  const index = new SearchIndex();
  assert.deepEqual(ids(searchEscrowRecovery(index, "recoverable", "alder", read(listOf(record("first"))), options)), ["first"]);
  assert.deepEqual(ids(searchEscrowRecovery(index, "recoverable", "alder", read(listOf(record("second"))), options)), ["second"]);
  assert.equal(reads, 2);
  // Nothing of the list entered the shared index.
  assert.equal(index.search("recoverable", { viewerId: "alder", canView: () => true }).total, 0);
  const failing = () => { throw new Error("postgres://synthetic-host-detail"); };
  const failed = searchEscrowRecovery(index, "recoverable", "alder", failing, options);
  assert.deepEqual([failed.coverage, failed.total, textOf(failed).includes("postgres")], ["unavailable", 0, false]);
  const refuse = (query: unknown, extra: object = {}) =>
    assert.throws(() => searchEscrowRecovery(index, query as string, "alder", read(listOf()), { ...options, ...extra }), RangeError);
  for (const query of ["", "   ", "\u{1F332}", "a".repeat(257), "usdc\uD800", null, 7]) refuse(query);
  for (const extra of [{ now: 1.5 }, { now: -1 }, { freshnessLimitSeconds: undefined }, { limit: 0 }, { limit: 51 }]) refuse("mayan", extra);
  assert.equal(reads, 2);
});

test("a search opens no connection", t => {
  const connect = t.mock.method(Socket.prototype, "connect", () => { throw new Error("no network in this test"); });
  const request = t.mock.method(globalThis, "fetch", () => { throw new Error("no network in this test"); });
  // The answer is there at once, so nothing can arrive later.
  assert.equal(search(listOf(record("mine"), record("dln", { provider: "debridge-dln" })), "recoverable").total, 2);
  assert.deepEqual([connect.mock.callCount(), request.mock.callCount()], [0, 0]);
  const source = readFileSync(fileURLToPath(new URL("../../src/escrow-recovery-search.ts", import.meta.url)), "utf8");
  const imported = [...source.matchAll(/from "([^"]+)"/g)].map(([, from]) => from!);
  assert.ok(imported.length > 0 && imported.every(from => from.startsWith("./")), imported.join());
});

test("a result says the same word as the bridge page of the embed package", async t => {
  // This package does not depend on it, so it is compiled from source. Every file here imports only the others.
  const built = mkdtempSync(join(tmpdir(), "bark-escrow-search-"));
  t.after(() => { rmSync(built, { recursive: true, force: true }); });
  writeFileSync(join(built, "package.json"), '{"type":"module"}');
  for (const name of ["bridge-status-embed", "market-ticket-embed", "embed"]) {
    const source = readFileSync(fileURLToPath(new URL("../../../embed/src/" + name + ".ts", import.meta.url)), "utf8");
    writeFileSync(join(built, name + ".js"), ts.transpileModule(source, {
      compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, verbatimModuleSyntax: true } }).outputText);
  }
  const { bridgeStatusEmbedView } = await import(pathToFileURL(join(built, "bridge-status-embed.js")).href) as {
    bridgeStatusEmbedView(reading: { timeline: OwnBridgeTimeline; escrow: string }, transfer: object, now: number): { state: string; recovery?: string };
  };
  const words: string[] = [];
  for (const provider of ["mayan-swift", "debridge-dln"]) for (const outcome of OUTCOMES) for (const readAt of [NOW - 5, NOW - 61])
    for (const escrow of ["user-recoverable", "unknown"] as const) {
      const own = record("one", { provider, outcome, readAt }, { escrow });
      const page = bridgeStatusEmbedView({ timeline: own.timeline, escrow },
        { provider, transferId: "one", sourceNetwork: "solana:devnet", destinationNetwork: "eip155:84532" }, NOW);
      const { recovery } = only(listOf(own));
      assert.deepEqual([page.state, recovery], ["status", page.recovery], [provider, outcome, readAt - NOW, escrow].join());
      words.push(recovery);
    }
  assert.deepEqual([...new Set(words)].sort(), ["delivered", "recoverable", "refunded", "refunding", "unknown"]);
});
