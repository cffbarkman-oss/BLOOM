/** The refund deadline in the bridge recovery notice.
 *
 * The timelines come from the real `bridgeTransferTimeline` of @bark/lifecycle, which runs here from its own
 * source. So this suite needs no other build and notices when the timeline changes. The readings are
 * synthetic, the expected texts are written by hand, and no test uses a network or the time of the machine. */
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { OUTCOME_UNKNOWN, detectSecret } from "@bark/support";
import ts from "typescript";
import { assertNoSecrets, bridgeRecoveryNotice } from "../src/index.js";
import type {
  BridgeRecoveryControl, BridgeRecoveryNotice, BridgeRecoveryNoticeRequest, BridgeRecoveryReading, BridgeRecoveryTimeline,
  BridgeRefundDeadline,
} from "../src/index.js";

// ---- The real timeline, compiled into a temporary directory ----

const lifecycle = fileURLToPath(new URL("../../../lifecycle/src/", import.meta.url));
const built = mkdtempSync(join(tmpdir(), "bark-refund-deadline-"));
after(() => { rmSync(built, { recursive: true, force: true }); });
writeFileSync(join(built, "package.json"), '{"type":"module"}');
for (const name of ["bridge-progress", "codec", "events", "states"]) {
  writeFileSync(join(built, name + ".js"), ts.transpileModule(readFileSync(join(lifecycle, name + ".ts"), "utf8"), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, verbatimModuleSyntax: true },
  }).outputText);
}
const { bridgeTransferTimeline } = await import(pathToFileURL(join(built, "bridge-progress.js")).href) as {
  bridgeTransferTimeline(transfer: object, observations: object): BridgeRecoveryTimeline & { readonly steps: readonly Json[] };
};

// ---- One order and its four readings ----

type Json = Record<string, unknown>;
type Provider = BridgeRecoveryNoticeRequest["provider"];
type Level = "processed" | "confirmed" | "finalized";
const PROVIDERS: readonly Provider[] = ["mayan-swift", "debridge-dln"];
const OURS: BridgeRecoveryControl = { escrow: "provider", recipient: "user", refund: "user" };

/** 2027-01-15 08:00:00 UTC, the last second in which the Mayan order can be filled. */
const DEADLINE = 1_800_000_000n;
const LIMIT_MS = 1_800_000_000_000;
const MINUTE = 60_000;
const at = (ms: number): string => new Date(ms).toISOString();

const SENDER = "0x" + "b2".repeat(20), RECIPIENT = "0x" + "d4".repeat(20);
const asset = (chain: string, byte: string) =>
  ({ kind: "chainAsset", assetId: "0x" + byte.repeat(20), chain, decimals: 6 });
const SENT = { asset: asset("eip155:97", "a1"), units: 987_654_321n };
const LEAST = { asset: asset("eip155:84532", "c3"), units: 987_000_111n };

interface World {
  readonly provider?: Provider;
  /** Left out, a Mayan order has a deadline and a DLN order does not. */
  readonly deadline?: bigint | null;
  /** The clock of the caller. */
  readonly nowMs?: number;
  /** When all four readings were taken. */
  readonly readMs?: number;
  /** The second of the block that the reading of the time limit saw. */
  readonly chainTime?: bigint;
  readonly level?: Level;
  readonly paid?: Level | null;
  readonly delivered?: Level | null;
  readonly refunded?: Level | null;
  /** Readings that replace the usual ones. */
  readonly observed?: Json;
}

function setting(world: World = {}) {
  const { provider = "mayan-swift", deadline = provider === "mayan-swift" ? DEADLINE : null, nowMs = LIMIT_MS + MINUTE } = world;
  const { readMs = nowMs - 1_000, level = "confirmed", paid = "confirmed", delivered = null, refunded = null } = world;
  const { chainTime = BigInt(Math.floor(readMs / 1_000)) } = world;
  const parties = { provider, transferId: "synthetic-order-1", sender: SENDER, recipient: RECIPIENT };
  const transfer = { ...parties, sent: SENT, minimumReceived: LEAST, deadline };
  const identity = { ...parties, sourceAsset: SENT.asset, destinationAsset: LEAST.asset };
  const seen = (id: string, value: object) =>
    ({ status: "observed", value: { transfer: identity, ...value }, evidence: { id, source: "synthetic-reader", observedAt: at(readMs) } });
  const payment = (id: string, byte: string, commitment: Level | null, accountId: string, amount: object) =>
    seen(id, { payment: commitment === null ? null : { receiptId: "0x" + byte.repeat(32), accountId, amount, commitment } });
  return {
    request: { provider, transferId: "synthetic-order-1", nowMs, refundDeadline: true } satisfies BridgeRecoveryNoticeRequest,
    timeline: bridgeTransferTimeline(transfer, {
      source: payment("s", "1a", paid, SENDER, SENT), destination: payment("d", "2b", delivered, RECIPIENT, LEAST),
      expiry: seen("e", { deadline, chainTime, commitment: level }), refund: payment("r", "3c", refunded, SENDER, SENT),
      ...world.observed,
    }),
  };
}

type Shown = Extract<BridgeRecoveryNotice, { state: "notice" }>;
const shown = (result: BridgeRecoveryNotice): Shown => result.state === "notice" ? result : assert.fail(result.reason);
const draft = (request: unknown, timeline: unknown, control: unknown = OURS): BridgeRecoveryNotice =>
  bridgeRecoveryNotice(request as BridgeRecoveryNoticeRequest, { timeline, control } as BridgeRecoveryReading);
function notice(world: World = {}): Shown {
  const { request, timeline } = setting(world);
  return shown(draft(request, timeline));
}
/** The notice for a real timeline with some parts replaced, as a faulty host could pass it. */
function altered(world: World, change: { readonly transfer?: Json; readonly limit?: Json; readonly reason?: string }): Shown {
  const { request, timeline } = setting(world);
  return shown(draft(request, {
    ...timeline, reason: change.reason ?? timeline.reason, transfer: { ...timeline.transfer, ...change.transfer },
    steps: timeline.steps.map((step, index) => index === 2 ? { ...step, ...change.limit } : step),
  }));
}

// ---- Expected texts ----

const NAMES = { "mayan-swift": "Mayan Swift", "debridge-dln": "deBridge DLN" } as const;
const MAYAN_RULE = "Mayan Swift refunds an order only after its time limit, if nobody filled it.";
const DLN_RULE = "deBridge DLN refunds an order only after you cancel it.";
const CANCEL_FIRST = "For a refund, you must cancel the order first. Waiting does not start one.";
const PASSED = "The time limit has passed.", OPEN = "The time limit has not passed yet.";
const UNSURE = "It is unknown whether the time limit has passed.";
const CUSTODY = "Bark does not hold the escrow and cannot move these funds.";

const expected = (
  provider: Provider, recovery: string, refundDeadline: BridgeRefundDeadline, headline: string, ...lines: string[]
) => ({
  state: "notice", recovery, refundDeadline,
  text: [
    NAMES[provider] + " bridge transfer", "Route: BNB Smart Chain testnet to Base Sepolia",
    "Recovery state: " + headline + ".", ...lines,
  ].join("\n"),
});
const recoverable = (provider: Provider, refundDeadline: BridgeRefundDeadline, time: string, ...lines: string[]) =>
  expected(provider, "recoverable", refundDeadline, "a refund is still possible",
    "Your payment is confirmed on BNB Smart Chain testnet. No delivery was seen on Base Sepolia yet.", ...lines,
    "A refund is not certain. It also needs signatures from validators outside Bark.", "Don't send it again.", CUSTODY,
    "Oldest reading: " + time);
const unknown = (provider: Provider, refundDeadline: BridgeRefundDeadline, time: string, ...lines: string[]) =>
  expected(provider, "unknown", refundDeadline, "unknown", ...lines, "Outcome unknown. Don't retry.",
    "Unknown does not mean safe, and it does not mean lost.", CUSTODY, "Oldest reading: " + time);
const COSTS = "The refund costs come out of the refund, so it can be less than you sent.";
const NOWHERE = "The evidence does not show where the funds are.";

/** No text may claim a passed or an open deadline here. */
function assertUnsure(result: Shown, label: string): void {
  assert.equal(result.refundDeadline, "unknown", label);
  assert.ok(result.text.split("\n").includes(UNSURE), label + "\n" + result.text);
  assert.doesNotMatch(result.text.replace(UNSURE, ""), /passed|can start now|until then/, label);
}

test("a Mayan order says before its deadline to wait, and after it that a refund can start", () => {
  assert.deepEqual(notice({ nowMs: LIMIT_MS - MINUTE }), recoverable("mayan-swift", "open", "2027-01-15 07:58:59 UTC",
    MAYAN_RULE, OPEN, "The order can still be delivered until then. You only have to wait.", COSTS));
  assert.deepEqual(notice({ nowMs: LIMIT_MS + MINUTE }), recoverable("mayan-swift", "passed", "2027-01-15 08:00:59 UTC",
    MAYAN_RULE, PASSED, "A refund can start now. You do not have to request it.", COSTS));
});

test("a deBridge DLN order says that the user must cancel first, at any time", () => {
  for (const nowMs of [LIMIT_MS - MINUTE, LIMIT_MS + MINUTE, LIMIT_MS + 365 * 86_400_000]) {
    const time = at(nowMs - 1_000).slice(0, 19).replace("T", " ") + " UTC";
    assert.deepEqual(notice({ provider: "debridge-dln", nowMs }), recoverable("debridge-dln", "none", time,
      DLN_RULE, "The order has no time limit.", CANCEL_FIRST, "You cancel on Base Sepolia, and that costs a fee."));
  }
});

test("a deadline without evidence shows unknown, never passed", () => {
  // The deadline is a minute ago for the clock in all of these.
  for (const [name, expiry] of Object.entries({
    absent: undefined, unknown: { status: "unknown" }, unavailable: { status: "unavailable", reason: "synthetic outage" },
    malformed: { status: "observed", value: "passed" },
  })) {
    assert.deepEqual(notice({ observed: { expiry } }),
      unknown("mayan-swift", "unknown", "2027-01-15 08:00:59 UTC", NOWHERE, MAYAN_RULE, UNSURE), name);
    assert.deepEqual(notice({ provider: "debridge-dln", observed: { expiry } }),
      unknown("debridge-dln", "unknown", "2027-01-15 08:00:59 UTC", NOWHERE, DLN_RULE,
        "It is unknown whether the order has a time limit."), name);
  }
  // Every Mayan order has a deadline, so a record without one is incomplete.
  assert.deepEqual(notice({ deadline: null }), recoverable("mayan-swift", "unknown", "2027-01-15 08:00:59 UTC",
    MAYAN_RULE, UNSURE, "You do not have to request a refund.", COSTS));
  // The chain reached the deadline, but that block is not confirmed.
  assertUnsure(notice({ level: "processed" }), "processed");
  for (const deadline of [undefined, 0n, -1n, 1_800_000_000, "1800000000", Number.NaN, {}, [DEADLINE]]) {
    assertUnsure(altered({}, { transfer: { deadline } }), String(deadline));
  }
});

test("the chain and the clock both have to be past the deadline second", () => {
  const seconds = [-30, -2, -1, 0, 1, 2, 30];
  const counts = { open: 0, passed: 0, unknown: 0, none: 0 };
  for (const chain of seconds) for (const clock of seconds) for (const ms of [0, 999]) {
    const label = JSON.stringify([chain, clock, ms]);
    const nowMs = LIMIT_MS + clock * 1_000 + ms;
    const result = notice({ nowMs, readMs: nowMs, chainTime: DEADLINE + BigInt(chain) });
    const verdict = chain > 0 && clock > 0 ? "passed" : chain <= 0 && clock <= 0 ? "open" : "unknown";
    assert.equal(result.refundDeadline, verdict, label);
    assert.ok(result.text.includes("\n" + { passed: PASSED, open: OPEN, unknown: UNSURE }[verdict] + "\n"), label);
    // The money can still be refunded either way.
    assert.equal(result.recovery, "recoverable", label);
    counts[verdict] += 1;
  }
  assert.deepEqual(counts, { open: 32, passed: 18, unknown: 48, none: 0 });
});

test("an old reading, a reading from the future or a broken clock leaves the deadline unknown", () => {
  for (const readMs of [LIMIT_MS + MINUTE - 60_001, LIMIT_MS + MINUTE + 2_001]) {
    const result = notice({ readMs, chainTime: DEADLINE + 1n });
    assert.equal(result.recovery, "unknown");
    assertUnsure(result, String(readMs));
  }
  for (const readMs of [LIMIT_MS + MINUTE - 60_000, LIMIT_MS + MINUTE + 2_000]) {
    assert.equal(notice({ readMs, chainTime: DEADLINE + 1n }).refundDeadline, "passed", String(readMs));
  }
  const { request, timeline } = setting();
  for (const nowMs of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, undefined, null, String(request.nowMs)]) {
    assertUnsure(shown(draft({ ...request, nowMs }, timeline)), String(nowMs));
  }
  // An old DLN reading does not count as proof that there is no deadline.
  assert.equal(notice({ provider: "debridge-dln", readMs: LIMIT_MS - MINUTE }).refundDeadline, "unknown");
  // For the deadline, only the age of its own step matters. The old refund reading makes the rest unknown.
  const steps = timeline.steps.map((step, index) =>
    index === 3 ? { ...step, evidence: { observedAt: at(LIMIT_MS - MINUTE) } } : step);
  assert.deepEqual(shown(draft(request, { ...timeline, steps })), unknown("mayan-swift", "passed", "2027-01-15 07:59:00 UTC",
    "The readings are too old. The funds may have moved since.", MAYAN_RULE, PASSED));
});

test("a timeline that contradicts itself does not settle the deadline", () => {
  const before = { nowMs: LIMIT_MS - MINUTE };
  // The status of the step and the reason of the timeline must fit together.
  assertUnsure(altered({}, { reason: "in-transit" }), "passed, but in transit");
  assertUnsure(altered(before, { reason: "time-limit-passed" }), "open, but passed");
  // A refund before the deadline: either the refund or the time is wrong.
  assertUnsure(notice({ ...before, refunded: "confirmed" }), "refund before the deadline");
  assertUnsure(notice({ delivered: "confirmed", refunded: "confirmed" }), "delivered and refunded");
  // Another step in its place, or a status that this version does not know.
  assertUnsure(altered({}, { limit: { step: "refund" } }), "another step");
  for (const status of ["confirmed", "finalized", "Passed", "no-deadline", "mismatched", "", "toString", null, undefined, true]) {
    assertUnsure(altered({}, { limit: { status } }), String(status));
  }
  // A deadline does not fit a DLN order, on either side of it.
  for (const nowMs of [LIMIT_MS - MINUTE, LIMIT_MS + MINUTE]) {
    const result = notice({ provider: "debridge-dln", deadline: DEADLINE, nowMs });
    assert.equal(result.refundDeadline, "unknown");
    assert.ok(result.text.includes("\nIt is unknown whether the order has a time limit.\n" + CANCEL_FIRST + "\n"));
  }
  assert.equal(altered({ provider: "debridge-dln" }, { transfer: { deadline: undefined } }).refundDeadline, "unknown");
  for (const status of ["open", "passed", "No-deadline", "", null, undefined]) {
    assert.equal(altered({ provider: "debridge-dln" }, { limit: { status } }).refundDeadline, "unknown", String(status));
  }
  assert.equal(altered({ provider: "debridge-dln" }, { reason: "time-limit-passed" }).refundDeadline, "unknown");
});

/** Every reachable mix of payments, times and levels, for one provider. */
function* worlds(provider: Provider): Generator<World> {
  const levels = [null, "processed", "confirmed", "finalized"] as const;
  for (const paid of levels) for (const delivered of levels) for (const refunded of levels) {
    for (const deadline of [DEADLINE, null]) for (const nowMs of [LIMIT_MS - MINUTE, LIMIT_MS + MINUTE]) {
      for (const readMs of [nowMs, nowMs - 2 * MINUTE]) yield { provider, paid, delivered, refunded, deadline, nowMs, readMs };
    }
  }
}

test("neither bridge ever shows the rule of the other", () => {
  const seen: Record<string, number> = {};
  for (const provider of PROVIDERS) for (const world of worlds(provider)) {
    const { text, recovery, refundDeadline } = notice(world);
    const key = provider + " " + String(refundDeadline);
    seen[key] = (seen[key] ?? 0) + 1;
    if (provider === "mayan-swift") {
      assert.doesNotMatch(text, /cancel|deBridge|DLN|order has/i, text);
      assert.notEqual(refundDeadline, "none");
    } else {
      assert.doesNotMatch(text, /Mayan|Swift|has passed|not passed|request|after its time|until then|have to wait/i, text);
      assert.ok(refundDeadline === undefined || refundDeadline === "none" || refundDeadline === "unknown");
    }
    const open = recovery === "recoverable" || recovery === "unknown";
    assert.equal(refundDeadline !== undefined, open, text);
    assert.equal(text.includes(provider === "mayan-swift" ? MAYAN_RULE : DLN_RULE), open, text);
    // Only a user whose payment is known to wait is told what to do.
    assert.equal(/you must cancel|you only have to|you do not have to/i.test(text), recovery === "recoverable", text);
  }
  assert.deepEqual(Object.keys(seen).sort(), ["debridge-dln none", "debridge-dln undefined", "debridge-dln unknown",
    "mayan-swift open", "mayan-swift passed", "mayan-swift undefined", "mayan-swift unknown"]);
});

test("a delivery or a refund that was seen leaves no deadline to wait for", () => {
  for (const provider of PROVIDERS) for (const world of [
    { delivered: "confirmed" }, { paid: "finalized", delivered: "finalized" }, { refunded: "processed" }, { refunded: "confirmed" },
    { paid: "finalized", refunded: "finalized" },
  ] as const) {
    const { request, timeline } = setting({ provider, ...world });
    const asked = draft(request, timeline);
    assert.deepEqual(asked, draft({ ...request, refundDeadline: false }, timeline));
    assert.deepEqual(Object.keys(asked), ["state", "recovery", "text"]);
    assert.doesNotMatch(shown(asked).text, /time limit|cancel/, JSON.stringify(world));
  }
});

test("the deadline is only added when the request asks for it", () => {
  const { request, timeline } = setting();
  const { refundDeadline: _, ...plain } = request;
  const without = shown(draft(plain, timeline));
  assert.deepEqual(Object.keys(without), ["state", "recovery", "text"]);
  assert.deepEqual(draft({ ...request, refundDeadline: false }, timeline), without);
  assert.deepEqual(draft(Object.assign(Object.create({ refundDeadline: true }) as object, plain), timeline), without);
  assert.deepEqual(Object.keys(draft(request, timeline)), ["state", "recovery", "refundDeadline", "text"]);
});

test("an unknown provider is refused, and so is all else that the notice refuses", () => {
  const { request, timeline } = setting();
  const refused = (reason: string) => ({ state: "unavailable", reason });
  // Unchanged, the same order gets its deadline.
  assert.equal(shown(draft(request, timeline)).refundDeadline, "passed");
  for (const provider of ["wormhole", "Mayan Swift", "mayan-swift ", "", "toString", "__proto__", null, undefined, 1]) {
    const named = { ...timeline, transfer: { ...timeline.transfer, provider } };
    assert.deepEqual(draft({ ...request, provider }, named), refused("unsupported-transfer"), String(provider));
  }
  // The rule of one bridge is not applied to an order of the other.
  assert.deepEqual(draft({ ...request, provider: "debridge-dln" }, timeline), refused("transfer-mismatch"));
  const mainnet = { ...timeline.transfer, sent: { asset: { chain: "eip155:56" } } };
  assert.deepEqual(draft(request, { ...timeline, transfer: mainnet }), refused("unsupported-network"));
  assert.deepEqual(draft(request, { ...timeline, steps: timeline.steps.slice(1) }), refused("invalid-timeline"));
  assert.deepEqual(draft(request, timeline, { ...OURS, refund: "bark" }), refused("bark-controlled"));
  // With automatic cancelling, deBridge controls the account that can cancel. The user could not follow the text.
  const dln = setting({ provider: "debridge-dln" });
  assert.deepEqual(draft(dln.request, dln.timeline, { ...OURS, refund: "unknown" }), refused("unverified-control"));
});

test("the text repeats no id, address, amount or deadline, and shows one time", () => {
  const networks = ["solana:devnet", "solana:testnet", "solana:localnet", "eip155:11155111", "eip155:97", "eip155:421614",
    "eip155:84532", "eip155:998"];
  const texts = new Set<string>();
  for (const provider of PROVIDERS) for (const world of worlds(provider)) {
    // The far deadline is on another day than every reading, so its date would stand out.
    for (const deadline of world.deadline === null ? [null] : [DEADLINE, DEADLINE + 86_400n * 40n]) {
      texts.add(notice({ ...world, deadline }).text);
    }
  }
  assert.ok(texts.size > 30, String(texts.size));
  for (const text of texts) {
    assert.equal(text.match(/\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2} UTC/g)?.length, 1, text);
    const rest = text.replace(/\nOldest reading: 2027-01-15 0[78]:\d{2}:\d{2} UTC$/, "");
    assert.doesNotMatch(rest, /\d|0x|synthetic|undefined|null|NaN/, text);
  }
  for (const provider of PROVIDERS) for (const nowMs of [LIMIT_MS - MINUTE, LIMIT_MS + MINUTE]) {
    for (const deadline of [DEADLINE, null]) for (const paid of ["confirmed", null] as const) {
      const { request, timeline } = setting({ provider, nowMs, deadline, paid });
      for (const from of networks) for (const to of networks) {
        const transfer = { ...timeline.transfer, sent: { asset: { chain: from } }, minimumReceived: { asset: { chain: to } } };
        const { text } = shown(draft(request, { ...timeline, transfer }));
        // A room and a support case both refuse text that is shaped like a seed phrase.
        assert.equal(detectSecret(text), false, text);
        assertNoSecrets(text);
        assert.equal(text.includes(OUTCOME_UNKNOWN), paid === null, text);
      }
    }
  }
});

test("no getter runs, each field is read once, and the input stays unchanged", () => {
  let calls = 0;
  const trapped = <T extends object>(value: T, name: string, answer: unknown): T =>
    Object.defineProperty({ ...value }, name, { enumerable: true, get: () => { calls += 1; return answer; } });
  const { request, timeline } = setting();
  const step = timeline.steps[2]!;
  const withLimit = (limit: Json) => ({ ...timeline, steps: timeline.steps.map((entry, index) => index === 2 ? limit : entry) });
  assertUnsure(shown(draft(request, { ...timeline, transfer: trapped(timeline.transfer, "deadline", DEADLINE) })), "deadline");
  assertUnsure(shown(draft(request, withLimit(trapped(step, "status", "passed")))), "status");
  assertUnsure(shown(draft(request, withLimit(trapped(step, "step", "expiry")))), "step");
  assert.equal(shown(draft(trapped(request, "refundDeadline", true), timeline)).refundDeadline, undefined);
  assert.equal(calls, 0);

  // Each field is read once, so an answer that changes between two reads cannot mix two states.
  const reads: string[] = [];
  const watched = <T extends object>(value: T, path: string): T => new Proxy(value, {
    getOwnPropertyDescriptor: (target, name) => {
      reads.push(path + String(name));
      return Reflect.getOwnPropertyDescriptor(target, name);
    },
  });
  const steps = timeline.steps.map((entry, index) => watched(entry, "step" + String(index) + "."));
  const watchedTimeline = watched({ ...timeline, transfer: watched(timeline.transfer, "transfer."), steps }, "timeline.");
  assert.deepEqual(draft(watched(request, "request."), watchedTimeline), draft(request, timeline));
  assert.deepEqual(reads.filter((name, index) => reads.indexOf(name) !== index), []);
  for (const name of ["request.refundDeadline", "transfer.deadline", "step2.step", "step2.status"]) assert.ok(reads.includes(name), name);

  const freeze = <T>(value: T): T => {
    if (typeof value === "object" && value !== null) Object.values(Object.freeze(value)).forEach(freeze);
    return value;
  };
  const frozen = freeze(setting());
  assert.deepEqual(draft(frozen.request, frozen.timeline), draft(request, timeline));
});
