/** Tests when a bridge transfer's owner is told that the funds may be recoverable.
 *
 * The timelines come from the real `bridgeTransferTimeline` of @bark/lifecycle. It is compiled here from its source,
 * so this suite needs no other build and notices when the timeline changes. All readings are synthetic, the
 * expected texts are written by hand, and no test uses a network or the time of the machine. */
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import ts from "typescript";
import {
  bridgeRecoveryNotice,
  type BridgeNoticeRecord, type BridgeNoticeRequest, type BridgeNoticeSilence, type BridgeNoticeTimeline,
  type BridgeRecoveryDecision, type BridgeRecoveryNotice,
} from "../src/bridge-recovery-notice.js";

// ---- The real timeline, compiled into a temporary directory ----

const lifecycle = fileURLToPath(new URL("../../../lifecycle/src/", import.meta.url));
const built = mkdtempSync(join(tmpdir(), "bark-bridge-notice-"));
after(() => { rmSync(built, { recursive: true, force: true }); });
writeFileSync(join(built, "package.json"), '{"type":"module"}');
for (const name of ["bridge-progress", "codec", "events", "states"]) {
  writeFileSync(join(built, name + ".js"), ts.transpileModule(readFileSync(join(lifecycle, name + ".ts"), "utf8"), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, verbatimModuleSyntax: true },
  }).outputText);
}
type Timeline = Omit<BridgeNoticeTimeline, "steps"> & {
  readonly steps: readonly (BridgeNoticeTimeline["steps"][number] & { readonly label: string })[];
};
const { bridgeTransferTimeline } = await import(pathToFileURL(join(built, "bridge-progress.js")).href) as {
  bridgeTransferTimeline(transfer: object, observations: object): Timeline;
};
/** Every network that the lifecycle source lists, so that a new one cannot be forgotten here. */
const NETWORKS = [...new Set([...readFileSync(join(lifecycle, "bridge-progress.ts"), "utf8")
  .matchAll(/^ {2}"((?:solana|eip155):\w+)": "/gm)].map(match => match[1]!))];

// ---- One order and its four readings ----

type Json = Record<string, unknown>;
type Level = "processed" | "confirmed" | "finalized";
const LEVELS: readonly Level[] = ["processed", "confirmed", "finalized"];
/** 2027-01-15 08:00:00 UTC, the last second in which the order can be filled. */
const DEADLINE = 1_800_000_000;
const NOW = DEADLINE + 600, READ_AT = NOW - 5;
const iso = (second: number): string => new Date(second * 1_000).toISOString();

const OWNER = "account-7", ORDER = "synthetic-order-1";
const isEvm = (chain: string): boolean => chain.startsWith("eip155:");
const account = (chain: string, byte: string): string => isEvm(chain) ? "0x" + byte.repeat(20) : "S".repeat(44);
const receipt = (chain: string, digit: string): string => isEvm(chain) ? "0x" + digit.repeat(64) : digit.repeat(80);
const asset = (chain: string, byte: string) =>
  ({ kind: "chainAsset", assetId: isEvm(chain) ? "0x" + byte.repeat(20) : "M".repeat(44), chain, decimals: 6 });

/** What the chains show. Left out, it is the proven case: paid for good, past the limit, and nothing else seen. */
interface World {
  readonly provider?: string;
  readonly from?: string;
  readonly to?: string;
  readonly deadline?: bigint | null;
  readonly readAt?: number;
  /** The second of the block that the reading of the time limit saw, and the level of that block. */
  readonly chainTime?: number;
  readonly level?: Level;
  readonly paid?: Level | null;
  readonly delivered?: Level | null;
  readonly refunded?: Level | null;
  /** Readings that replace the usual ones. */
  readonly observed?: Json;
}

function timelineOf(world: World = {}): Timeline {
  const { provider = "mayan-swift", from = "solana:devnet", to = "eip155:84532", deadline = BigInt(DEADLINE) } = world;
  const { readAt = READ_AT, chainTime = readAt, level = "confirmed" } = world;
  const { paid = "finalized", delivered = null, refunded = null } = world;
  const sent = { asset: asset(from, "a1"), units: 987_654_321n }, minimumReceived = { asset: asset(to, "c3"), units: 987_000_111n };
  const parties = { provider, transferId: ORDER, sender: account(from, "b2"), recipient: account(to, "d4") };
  const identity = { ...parties, sourceAsset: sent.asset, destinationAsset: minimumReceived.asset };
  const seen = (id: string, value: object) => ({
    status: "observed", value: { transfer: identity, ...value }, evidence: { id, source: "synthetic-reader", observedAt: iso(readAt) },
  });
  const payment = (id: string, chain: string, digit: string, commitment: Level | null, accountId: string, amount: object) =>
    seen(id, { payment: commitment === null ? null : { receiptId: receipt(chain, digit), accountId, amount, commitment } });
  return bridgeTransferTimeline({ ...parties, sent, minimumReceived, deadline }, {
    source: payment("s", from, "1", paid, parties.sender, sent),
    destination: payment("d", to, "2", delivered, parties.recipient, minimumReceived),
    expiry: seen("e", { deadline, chainTime: BigInt(chainTime), commitment: level }),
    refund: payment("r", from, "3", refunded, parties.sender, sent),
    ...world.observed,
  });
}

const recordOf = (timeline: unknown, change: Json = {}): BridgeNoticeRecord =>
  ({ ownerId: OWNER, provider: "mayan-swift", transferId: ORDER, escrow: "user-recoverable", timeline, ...change }) as BridgeNoticeRecord;
const decide = (timeline: unknown, now: unknown = NOW, change: Json = {}): BridgeRecoveryDecision =>
  bridgeRecoveryNotice({ ownerId: OWNER, now } as BridgeNoticeRequest, recordOf(timeline, change));

/** A changed copy of the proven timeline. The real code never returns one like it. */
function edited(change: (timeline: { transfer: Json; status: unknown; reason: unknown; steps: Json[] }) => void): unknown {
  const copy = structuredClone(timelineOf()) as unknown as Parameters<typeof change>[0];
  change(copy);
  return copy;
}
/** The proven timeline with its own reading time for one step, or for all of them. */
const readAt = (time: unknown, only?: number): unknown => edited(({ steps }) => {
  steps.forEach((step, position) => { if (only === undefined || only === position) step.evidence = { observedAt: time }; });
});

const silent = (reason: BridgeNoticeSilence) => ({ notify: false, reason });
const noticeOf = (decision: BridgeRecoveryDecision, label = ""): BridgeRecoveryNotice =>
  decision.notify ? decision.notice : assert.fail(label + " " + decision.reason);

const MESSAGE = `Mayan Swift transfer from Solana devnet to Base Sepolia: expired.
You may be able to recover these funds. No delivery and no refund was seen.
Mayan Swift refunds an undelivered order after its time limit. You do not have to request it.
A refund is not certain, and it can be less than you sent. It needs signatures from validators outside Bark.
A late delivery can still show up. Don't send it again.
Bark does not hold the escrow. Test networks only. Not real funds.`;
const PROVEN = { notify: true, notice: {
  ownerId: OWNER, noticeId: "bridge-recovery:mayan-swift:synthetic-order-1", status: "expired", message: MESSAGE,
  observedAt: READ_AT, expiresAt: READ_AT + 60,
} };

// ---- The proven case ----

test("a proven recoverable transfer gives its owner this exact notice", () => {
  for (const level of ["confirmed", "finalized"] as const) {
    const timeline = timelineOf({ level });
    assert.deepEqual(decide(timeline), PROVEN);
    assert.equal(noticeOf(decide(timeline)).status, timeline.status);
  }
});

test("the notice names both networks as the timeline does and fits a push message", () => {
  assert.equal(NETWORKS.length, 8);
  let pairs = 0;
  for (const from of NETWORKS) for (const to of NETWORKS) {
    if (from === to) continue; // The timeline refuses a move within one chain.
    pairs += 1;
    const timeline = timelineOf({ from, to });
    const [source, destination] = timeline.steps.map(({ label }) => / on (.+): /.exec(label)?.[1]);
    const { message } = noticeOf(decide(timeline), from + " " + to);
    assert.equal(message, MESSAGE.replace("Solana devnet to Base Sepolia", `${source} to ${destination}`));
    // Twelve plain words in a row look like a seed phrase, and a chat room refuses them.
    assert.doesNotMatch(message, /(?:\p{L}+\s+){11}\p{L}+/u);
    assert.doesNotMatch(message, /synthetic|account-7|0x|SSS|MMM|987/);
    assert.ok(message.length < 600);
  }
  assert.equal(pairs, 56);
});

// ---- Every other state ----

test("each reason of the timeline has one decision, and only a proven one is a notice", () => {
  const otherOrder = {
    status: "observed", evidence: { id: "r", source: "synthetic-reader", observedAt: iso(READ_AT) },
    value: { payment: null, transfer: {
      provider: "mayan-swift", transferId: "synthetic-order-2",
      sender: account("solana:devnet", "b2"), recipient: account("eip155:84532", "d4"),
      sourceAsset: asset("solana:devnet", "a1"), destinationAsset: asset("eip155:84532", "c3"),
    } },
  };
  const cases: readonly (readonly [string, World, BridgeNoticeSilence | null])[] = [
    ["source-not-seen", { paid: null }, "not-expired"],
    ["source-unconfirmed", { paid: "processed" }, "not-expired"],
    ["in-transit", { chainTime: DEADLINE }, "not-expired"],
    ["in-transit", { level: "processed" }, "not-expired"],
    ["in-transit", { deadline: null }, "not-expired"],
    ["delivery-unconfirmed", { delivered: "processed" }, "not-expired"],
    ["delivered", { delivered: "confirmed" }, "not-expired"],
    ["delivered-final", { delivered: "finalized" }, "not-expired"],
    ["refund-unconfirmed", { refunded: "processed" }, "not-expired"],
    ["refunded", { refunded: "confirmed" }, "not-expired"],
    ["refunded-final", { refunded: "finalized" }, "not-expired"],
    ["time-limit-passed", { paid: "confirmed" }, "payment-not-final"],
    ["time-limit-passed", {}, null],
    ["evidence-conflicting", { delivered: "confirmed", refunded: "confirmed" }, "unknown"],
    ["evidence-conflicting", { paid: null, delivered: "confirmed" }, "unknown"],
    ["evidence-missing", { observed: { destination: undefined } }, "unknown"],
    ["evidence-mismatched", { observed: { refund: otherOrder } }, "unknown"],
  ];
  for (const [reason, world, expected] of cases) {
    const timeline = timelineOf(world);
    assert.equal(timeline.reason, reason);
    assert.deepEqual(decide(timeline), expected === null ? PROVEN : silent(expected), reason);
  }
  assert.equal(new Set(cases.map(([reason]) => reason)).size, 13);
});

test("of all combinations of levels and chain times, only the proven ones notify", () => {
  const seen = { notice: 0, silent: 0 };
  for (const paid of [null, ...LEVELS]) for (const delivered of [null, ...LEVELS]) for (const refunded of [null, ...LEVELS]) {
    for (const level of LEVELS) for (const chainTime of [DEADLINE - 1, DEADLINE, DEADLINE + 1]) {
      const timeline = timelineOf({ paid, delivered, refunded, level, chainTime });
      const decision = decide(timeline), label = JSON.stringify([paid, delivered, refunded, level, chainTime, timeline.status]);
      const isProven = paid === "finalized" && delivered === null && refunded === null && level !== "processed" && chainTime > DEADLINE;
      assert.equal(decision.notify, isProven, label);
      if (decision.notify) assert.equal(timeline.status, "expired", label);
      else if (timeline.status === "unknown") assert.equal(decision.reason, "unknown", label);
      else assert.equal(decision.reason, timeline.status === "expired" ? "payment-not-final" : "not-expired", label);
      seen[decision.notify ? "notice" : "silent"] += 1;
    }
  }
  assert.deepEqual(seen, { notice: 2, silent: 574 });
});

test("unknown or partial evidence never gives a notice", () => {
  const gaps = [undefined, null, {}, { status: "unknown" }, { status: "unavailable", reason: "synthetic outage" }, "observed"];
  for (const step of ["source", "destination", "expiry", "refund"]) for (const gap of gaps) {
    const timeline = timelineOf({ observed: { [step]: gap } });
    assert.equal(timeline.status, "unknown");
    assert.deepEqual(decide(timeline), silent("unknown"), step + " " + JSON.stringify(gap));
  }
  for (const timeline of [undefined, null, "expired", {}, { status: "expired" }, [timelineOf()]]) {
    assert.deepEqual(decide(timeline), silent("unknown"));
  }
});

test("a timeline that contradicts itself is unknown, whatever its status says", () => {
  const words = ["not-seen", "unconfirmed", "confirmed", "finalized", "open", "reached-unconfirmed", "passed", "no-deadline",
    "mismatched", "absent", "unknown", "unavailable", "malformed", "", null, undefined, true];
  const proven = ["finalized", "not-seen", "passed", "not-seen"];
  proven.forEach((right, position) => {
    for (const word of words) {
      const expected = word === right ? PROVEN : silent(position === 0 && word === "confirmed" ? "payment-not-final" : "unknown");
      const timeline = edited(({ steps }) => { steps[position]!.status = word; });
      assert.deepEqual(decide(timeline), expected, position + " " + String(word));
    }
  });
  for (const word of ["Expired", "expired ", "", "recoverable", "unknown", "toString", "__proto__", null, undefined, ["expired"]]) {
    assert.deepEqual(decide(edited(timeline => { timeline.status = word; })), silent("unknown"), String(word));
  }
  for (const word of ["in-transit", "evidence-missing", "evidence-conflicting", "", undefined]) {
    assert.deepEqual(decide(edited(timeline => { timeline.reason = word; })), silent("unknown"), String(word));
  }
  for (const deadline of [null, undefined, DEADLINE, String(DEADLINE)]) {
    assert.deepEqual(decide(edited(({ transfer }) => { transfer.deadline = deadline; })), silent("unknown"), String(deadline));
  }
  const shapes: readonly ((steps: Json[]) => void)[] = [
    steps => { steps.pop(); }, steps => { steps.length = 0; }, steps => { steps.push(steps[3]!); }, steps => { steps.reverse(); },
    steps => { steps[1] = steps[3]!; }, steps => { delete steps[2]; }, steps => { steps[0]!.step = "payment"; },
  ];
  for (const change of shapes) {
    assert.deepEqual(decide(edited(({ steps }) => change(steps))), silent("unknown"), String(change));
  }
});

// ---- Time ----

test("one old reading, or one from the future, stops the notice", () => {
  for (const step of [0, 1, 2, 3]) {
    for (const [time, oldest] of [[NOW - 59, NOW - 59], [NOW, READ_AT], [NOW + 2, READ_AT]] as const) {
      const { observedAt, expiresAt } = noticeOf(decide(readAt(iso(time), step)), step + " " + time);
      assert.deepEqual([observedAt, expiresAt], [oldest, oldest + 60]);
    }
    for (const time of [NOW - 60, NOW - 86_400, NOW + 3, NOW + 86_400]) {
      assert.deepEqual(decide(readAt(iso(time), step)), silent("stale"), step + " " + time);
    }
    for (const time of ["", "now", "2027-01-15", "2027-01-15T08:09:55", "2027-13-15T08:09:55Z", READ_AT, null, undefined, [iso(READ_AT)]]) {
      assert.deepEqual(decide(readAt(time, step)), silent("unknown"), step + " " + String(time));
    }
  }
  // The same moment in another zone.
  assert.deepEqual(decide(readAt("2027-01-15T09:09:55.999+01:00")), PROVEN);
});

test("an old reading is stale whatever the status, even for a finished transfer", () => {
  const worlds: readonly World[] = [{}, { paid: null }, { chainTime: DEADLINE }, { delivered: "finalized" }, { refunded: "finalized" }];
  for (const world of worlds) assert.deepEqual(decide(timelineOf({ ...world, readAt: NOW - 61 })), silent("stale"));
});

test("a notice can be sent until it expires, and not from that second on", () => {
  const timeline = timelineOf(), { expiresAt } = noticeOf(decide(timeline));
  assert.deepEqual(decide(timeline, expiresAt - 1), PROVEN);
  assert.deepEqual(decide(timeline, expiresAt), silent("stale"));
});

test("a reading from before the time limit proves nothing about a delivery since", () => {
  // The chain is past the limit in every timeline here. Only the time of a reading or the clock differs.
  const now = DEADLINE + 10;
  for (const step of [0, 1, 2, 3]) {
    const withStep = (second: number) => edited(({ steps }) => {
      steps.forEach((entry, position) => { entry.evidence = { observedAt: iso(position === step ? second : now) }; });
    });
    assert.deepEqual(decide(withStep(DEADLINE - 1), now), silent("stale"));
    assert.deepEqual(decide(withStep(DEADLINE), now), silent("stale"));
    assert.equal(noticeOf(decide(withStep(DEADLINE + 1), now)).observedAt, DEADLINE + 1);
  }
  // The clock of the server still has to reach the limit, even when a reader runs ahead of it.
  assert.deepEqual(decide(readAt(iso(DEADLINE + 1)), DEADLINE), silent("stale"));
  assert.ok(decide(readAt(iso(DEADLINE + 1)), DEADLINE + 1).notify);
});

test("over the life of a transfer only the recoverable time notifies, and always under one id", () => {
  const told: (string | null)[] = [], ids: string[] = [];
  const at = (now: number, world: World): void => {
    const decision = decide(timelineOf({ readAt: now - 5, ...world }), now);
    told.push(decision.notify ? "notice" : decision.reason);
    if (decision.notify) ids.push(decision.notice.noticeId);
  };
  at(DEADLINE - 900, { paid: null });
  at(DEADLINE - 800, { paid: "confirmed" });
  at(DEADLINE - 700, {});
  at(DEADLINE + 2, {}); // The chain reading is from before the limit.
  at(DEADLINE + 60, { paid: "confirmed" });
  at(DEADLINE + 120, {});
  at(DEADLINE + 180, { observed: { destination: { status: "unavailable", reason: "synthetic outage" } } });
  at(DEADLINE + 240, {});
  at(DEADLINE + 300, { refunded: "processed" });
  at(DEADLINE + 360, { refunded: "finalized" });
  assert.deepEqual(told, ["not-expired", "not-expired", "not-expired", "not-expired", "payment-not-final", "notice", "unknown",
    "notice", "not-expired", "not-expired"]);
  assert.deepEqual(ids, [PROVEN.notice.noticeId, PROVEN.notice.noticeId]);
  // An old reading that arrives after the refund does not bring the notice back.
  assert.deepEqual(decide(timelineOf({ readAt: DEADLINE + 235 }), DEADLINE + 360), silent("stale"));
});

// ---- Whose transfer, and which one ----

test("the transfer of another owner is ignored, and nothing but its owner is read", () => {
  const others = ["account-8", "account-70", "Account-7", " account-7", "account-7 ", "", null, undefined, 7, ["account-7"], new String(OWNER)];
  for (const ownerId of others) for (const world of [{}, { paid: null }, { delivered: "finalized" }] as const) {
    assert.deepEqual(decide(timelineOf(world), NOW, { ownerId }), silent("other-owner"), String(ownerId));
  }
  // It also hides what is wrong with the record.
  assert.deepEqual(decide(null, NOW, { ownerId: "account-8", escrow: "bark", provider: "x" }), silent("other-owner"));

  const read: PropertyKey[] = [];
  const watched = new Proxy(recordOf(timelineOf(), { ownerId: "account-8" }), {
    get(target, key) { read.push(key); return Reflect.get(target, key) as unknown; },
    getOwnPropertyDescriptor(target, key) { read.push(key); return Reflect.getOwnPropertyDescriptor(target, key); },
  });
  assert.deepEqual(bridgeRecoveryNotice({ ownerId: OWNER, now: NOW }, watched), silent("other-owner"));
  assert.deepEqual(read, ["ownerId"]);
  // Its own owner does get a notice from the same record.
  assert.equal(noticeOf(bridgeRecoveryNotice({ ownerId: "account-8", now: NOW }, watched)).ownerId, "account-8");
});

test("a request without an owner or a usable clock is refused", () => {
  for (const ownerId of ["", "  ", null, undefined, 7]) {
    const request = { ownerId, now: NOW } as BridgeNoticeRequest;
    assert.deepEqual(bridgeRecoveryNotice(request, recordOf(timelineOf(), { ownerId })), silent("invalid-request"), String(ownerId));
  }
  for (const now of [0, -1, NOW * 1_000, NOW + 0.5, Number.NaN, Infinity, String(NOW), BigInt(NOW), null]) {
    assert.deepEqual(decide(timelineOf(), now), silent("invalid-request"), String(now));
  }
});

test("nobody is told unless the escrow is proven to be recoverable", () => {
  for (const escrow of ["bark", "unknown", "user", "User-recoverable", "", true, null, undefined]) {
    assert.deepEqual(decide(timelineOf(), NOW, { escrow }), silent("escrow-not-proven"), String(escrow));
  }
});

test("a timeline of another order gives no notice", () => {
  for (const transferId of ["synthetic-order-2", "SYNTHETIC-ORDER-1", "synthetic-order-1 ", "", null, undefined]) {
    assert.deepEqual(decide(timelineOf(), NOW, { transferId }), silent("other-transfer"), String(transferId));
  }
  // Equal but malformed ids are no order id either.
  for (const transferId of ["", "a b", "a\nb", "x".repeat(129), 7]) {
    const timeline = edited(({ transfer }) => { transfer.transferId = transferId; });
    assert.deepEqual(decide(timeline, NOW, { transferId }), silent("other-transfer"), String(transferId));
  }
  assert.deepEqual(decide(timelineOf({ provider: "debridge-dln" })), silent("other-transfer"));
});

test("a bridge without a time limit cannot prove that a refund is due", () => {
  const change = { provider: "debridge-dln" };
  const open = timelineOf({ ...change, deadline: null });
  assert.equal(open.status, "in-transit");
  // No DLN order has a time limit. So a record of one that passed proves nothing.
  const odd = timelineOf(change);
  assert.equal(odd.status, "expired");
  for (const timeline of [open, odd]) assert.deepEqual(decide(timeline, NOW, change), silent("unsupported-bridge"));
  for (const provider of ["other-bridge", "Mayan-Swift", "toString", "__proto__", "", null, undefined, ["mayan-swift"]]) {
    const timeline = edited(({ transfer }) => { transfer.provider = provider; });
    assert.deepEqual(decide(timeline, NOW, { provider }), silent("unsupported-bridge"), String(provider));
  }
});

test("only transfers between two different test networks give a notice", () => {
  const refused = ["solana:mainnet-beta", "solana:mainnet", "eip155:1", "eip155:56", "eip155:8453", "eip155:42161", "eip155:999",
    "SOLANA:DEVNET", "devnet", "toString", "__proto__", "", null, undefined, 97];
  for (const side of ["sent", "minimumReceived"]) for (const chain of refused) {
    const timeline = edited(({ transfer }) => { transfer[side] = { asset: { chain } }; });
    assert.deepEqual(decide(timeline), silent("unsupported-network"), side + " " + String(chain));
  }
  const same = edited(({ transfer }) => { transfer.minimumReceived = transfer.sent; });
  assert.deepEqual(decide(same), silent("unsupported-network"));
});

// ---- What the decision does not do ----

test("the decision has no way to send: it imports nothing and uses no network, clock or timer", t => {
  const path = fileURLToPath(new URL("../src/bridge-recovery-notice.js", import.meta.url)), code = readFileSync(path, "utf8");
  assert.deepEqual(ts.preProcessFile(code, true, true).importedFiles, []);
  const names = new Set<string>();
  const visit = (node: ts.Node): void => {
    if (ts.isIdentifier(node)) names.add(node.text);
    ts.forEachChild(node, visit);
  };
  visit(ts.createSourceFile(path, code, ts.ScriptTarget.ES2022));
  assert.ok(names.has("bridgeRecoveryNotice"));
  for (const name of ["fetch", "WebSocket", "EventSource", "XMLHttpRequest", "process", "globalThis", "require", "eval", "Function",
    "setTimeout", "setInterval"]) assert.ok(!names.has(name), name);

  const fetched = t.mock.method(globalThis, "fetch", () => { throw new Error("no network here"); });
  const clock = t.mock.method(Date, "now", () => { throw new Error("no clock here"); });
  const decision = decide(timelineOf());
  const calls = [fetched.mock.callCount(), clock.mock.callCount()];
  t.mock.restoreAll();
  assert.deepEqual(decision, PROVEN);
  assert.deepEqual(calls, [0, 0]);
});

test("the decision is frozen plain data and leaves its input alone", () => {
  const freeze = (value: unknown): void => {
    if (typeof value === "object" && value !== null) { Object.freeze(value); Object.values(value).forEach(freeze); }
  };
  const timeline = timelineOf(), before = structuredClone(timeline);
  freeze(timeline);
  const decision = decide(timeline);
  assert.deepEqual(JSON.parse(JSON.stringify(decision)), PROVEN);
  assert.ok(Object.isFrozen(decision) && Object.isFrozen(noticeOf(decision)));
  assert.ok(Object.isFrozen(decide(null)));
  assert.deepEqual(timeline, before);
});

test("hostile input stays silent: no getter runs and nothing is inherited or thrown", () => {
  const fail = (): never => { throw new Error("a caller's own code ran"); };
  const throwing = new Proxy({}, { get: fail, getOwnPropertyDescriptor: fail, ownKeys: fail, getPrototypeOf: fail });
  const { proxy: revoked, revoke } = Proxy.revocable({}, {});
  revoke();
  const request: BridgeNoticeRequest = { ownerId: OWNER, now: NOW }, record = recordOf(timelineOf());
  for (const odd of [throwing, revoked, null, undefined, 7, "text", [], () => OWNER]) {
    assert.deepEqual(bridgeRecoveryNotice(odd as BridgeNoticeRequest, record), silent("invalid-request"));
    assert.deepEqual(bridgeRecoveryNotice(request, odd as BridgeNoticeRecord), silent("other-owner"));
    assert.equal(decide(odd).notify, false);
    assert.deepEqual(decide(edited(timeline => { timeline.steps = odd as Json[]; })), silent("unknown"));
    assert.deepEqual(decide(edited(({ steps }) => { steps[1] = odd as Json; })), silent("unknown"));
  }
  // A getter does not count as a value, and an inherited field does not count as an own one.
  for (const key of ["ownerId", "escrow", "provider", "transferId", "timeline"] as const) {
    const withGetter = Object.defineProperty({ ...record }, key, { get: fail });
    assert.equal(bridgeRecoveryNotice(request, withGetter).notify, false, key);
  }
  assert.deepEqual(bridgeRecoveryNotice(request, Object.create(record) as BridgeNoticeRecord), silent("other-owner"));
  assert.deepEqual(bridgeRecoveryNotice(Object.create(request) as BridgeNoticeRequest, record), silent("invalid-request"));
});
