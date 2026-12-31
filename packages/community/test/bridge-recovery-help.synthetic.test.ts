/** Help for one bridge transfer.
 *
 * The timelines come from the real `bridgeTransferTimeline` of @bark/lifecycle. It is compiled here from
 * its source. So this suite needs no other build, and it notices when the timeline changes. All readings are
 * synthetic, the expected texts are written by hand, and no test uses a network or the time of the machine. */
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import ts from "typescript";
import {
  bridgeRecoveryHelp, validateHelpMarkdown, validateHelpTitle,
  type BridgeHelpNetwork, type BridgeHelpProblem, type BridgeHelpProvider, type BridgeHelpReading, type BridgeHelpTimeline,
  type BridgeHelpTransfer, type BridgeRecoveryHelp,
} from "../src/index.js";

// ---- The real timeline, compiled into a temporary directory ----

type Json = Record<string, unknown>;
const lifecycle = fileURLToPath(new URL("../../../lifecycle/src/", import.meta.url));
const built = mkdtempSync(join(tmpdir(), "bark-bridge-help-"));
after(() => { rmSync(built, { recursive: true, force: true }); });
writeFileSync(join(built, "package.json"), '{"type":"module"}');
for (const name of ["bridge-progress", "codec", "events", "states"]) {
  writeFileSync(join(built, name + ".js"), ts.transpileModule(readFileSync(join(lifecycle, name + ".ts"), "utf8"), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, verbatimModuleSyntax: true },
  }).outputText);
}
const { bridgeTransferTimeline } = await import(pathToFileURL(join(built, "bridge-progress.js")).href) as {
  bridgeTransferTimeline(transfer: object, observations: object): BridgeHelpTimeline & { readonly reason: string };
};

// ---- One order and its four readings ----

type Level = "processed" | "confirmed" | "finalized";
/** 2027-01-15 08:00:00 UTC, the last second in which the Mayan order can be filled. */
const DEADLINE = 1_800_000_000;
const BEFORE = DEADLINE - 600, PAST = DEADLINE + 600;
const iso = (second: number): string => new Date(second * 1_000).toISOString();

const ORDER = "synthetic-order-1";
const EVM_SENDER = "0x" + "b2".repeat(20), EVM_RECIPIENT = "0x" + "d4".repeat(20), SOLANA_ACCOUNT = "S".repeat(44);
const isEvm = (chain: string): boolean => chain.startsWith("eip155:");
const asset = (chain: string, byte: string) =>
  ({ kind: "chainAsset", assetId: isEvm(chain) ? "0x" + byte.repeat(20) : "M".repeat(44), chain, decimals: 6 });
const receipt = (chain: string, digit: string): string => isEvm(chain) ? "0x" + digit.repeat(64) : digit.repeat(80);

interface World {
  readonly provider?: BridgeHelpProvider;
  readonly from?: BridgeHelpNetwork;
  readonly to?: BridgeHelpNetwork;
  /** Left out, a Mayan order has a deadline and a DLN order does not. */
  readonly deadline?: bigint | null;
  /** The clock of the caller. */
  readonly now?: number;
  /** When all four readings were taken. */
  readonly readAt?: number;
  /** The second of the block that the reading of the time limit saw. */
  readonly chainTime?: number;
  readonly level?: Level;
  readonly paid?: Level | null;
  readonly delivered?: Level | null;
  readonly refunded?: Level | null;
  /** Readings that replace the usual ones. */
  readonly observed?: Json;
  readonly escrow?: BridgeHelpReading["escrow"];
}

function setting(world: World = {}) {
  const { provider = "mayan-swift", from = "eip155:97", to = "eip155:84532", now = BEFORE, escrow = "user-recoverable" } = world;
  const { deadline = provider === "mayan-swift" ? BigInt(DEADLINE) : null, readAt = now - 5, level = "confirmed" } = world;
  const { chainTime = readAt, paid = "confirmed", delivered = null, refunded = null } = world;
  const sent = { asset: asset(from, "a1"), units: 987_654_321n }, minimumReceived = { asset: asset(to, "c3"), units: 987_000_111n };
  const parties = { provider, transferId: ORDER,
    sender: isEvm(from) ? EVM_SENDER : SOLANA_ACCOUNT, recipient: isEvm(to) ? EVM_RECIPIENT : SOLANA_ACCOUNT };
  const identity = { ...parties, sourceAsset: sent.asset, destinationAsset: minimumReceived.asset };
  const seen = (id: string, value: object) => ({
    status: "observed", value: { transfer: identity, ...value }, evidence: { id, source: "synthetic-reader", observedAt: iso(readAt) },
  });
  const payment = (id: string, chain: string, digit: string, commitment: Level | null, accountId: string, amount: object) =>
    seen(id, { payment: commitment === null ? null : { receiptId: receipt(chain, digit), accountId, amount, commitment } });
  const timeline = bridgeTransferTimeline({ ...parties, sent, minimumReceived, deadline }, {
    source: payment("s", from, "1", paid, parties.sender, sent),
    destination: payment("d", to, "2", delivered, parties.recipient, minimumReceived),
    expiry: seen("e", { deadline, chainTime: BigInt(chainTime), commitment: level }),
    refund: payment("r", from, "3", refunded, parties.sender, sent),
    ...world.observed,
  });
  const transfer: BridgeHelpTransfer = { provider, transferId: ORDER, sourceNetwork: from, destinationNetwork: to };
  return { transfer, timeline, escrow, now };
}

/** The help for inputs that may be broken, as decoded data can be. */
const ask = (transfer: unknown, reading: unknown, now: unknown): BridgeRecoveryHelp =>
  bridgeRecoveryHelp(transfer as BridgeHelpTransfer, reading as BridgeHelpReading, now as number);

function help(world: World = {}): BridgeRecoveryHelp {
  const { transfer, timeline, escrow, now } = setting(world);
  return bridgeRecoveryHelp(transfer, { timeline, escrow }, now);
}

/** The help for a real timeline with some parts replaced, as a faulty host could pass it. */
function altered(world: World, change: { readonly timeline?: Json; readonly order?: Json; readonly limit?: Json }): BridgeRecoveryHelp {
  const { transfer, timeline, escrow, now } = setting(world);
  const steps = timeline.steps.map((step, index) => index === 2 ? { ...step, ...change.limit } : step);
  return ask(transfer, {
    timeline: { ...timeline, steps, transfer: { ...timeline.transfer, ...change.order }, ...change.timeline }, escrow,
  }, now);
}

// ---- Expected texts ----

const NO_RESEND = "- Don't send this transfer again.";
const READ_ONLY = "This page only reads. It cannot cancel, refund or send anything. Test networks only, not real funds.";
const VALIDATORS = " A refund also needs signatures from validators outside Bark.";
const holder = (name: string): string => `The escrow is a contract of ${name}. Bark does not hold it and cannot spend it.`;
const NOT_VERIFIED = "It is not verified who can take funds from this escrow. This page cannot.";
const UNKNOWN_TITLE = "It is unknown whether you can recover this bridge escrow";
const UNKNOWN_ANSWER = "**Outcome unknown. Don't retry.** This is no all-clear and no proof of a loss.";
const UNKNOWN_TASKS = [NO_RESEND, "- Check this transfer again before you do anything else."];

interface Parts {
  readonly answer: string; readonly fact: string; readonly route: string; readonly deadline: string;
  readonly custody: string; readonly tasks: readonly string[];
}
const bodyOf = ({ answer, fact, route, deadline, custody, tasks }: Parts): string => [
  answer, "", fact, "", route, "", "## What the refund deadline means", "", deadline, "", "## Who holds the escrow", "", custody, "",
  "## What you must do", "", ...tasks, "", READ_ONLY,
].join("\n");

/** Words that promise the user something. Only the states that earned them may use them. */
const PROMISE = /recoverable|you can still recover|recovered|all funds are safe|\bsafe\b|refund is ready|completed/i;

test("a recoverable Mayan Swift order says so, names the deadline and explains it", () => {
  assert.deepEqual(help(), {
    problem: null, status: "in-transit", recovery: "recoverable", refundDeadline: "open",
    deadlineAt: DEADLINE, observedAt: BEFORE - 5, staleAt: BEFORE + 55,
    article: {
      kind: "article", locale: "en", status: "draft", title: "You can still recover this bridge escrow",
      body: bodyOf({
        answer: "**Yes, for now.** The escrow is still recoverable by you. A delivery would end that.",
        fact: "The payment is confirmed on BNB Smart Chain testnet. No delivery was seen on Base Sepolia yet.",
        route: "Bridge: Mayan Swift, from BNB Smart Chain testnet to Base Sepolia. Transfer status: `in-transit`. "
          + "Oldest reading: 2027-01-15 07:49:55 UTC.",
        deadline: "The refund deadline is 2027-01-15 08:00:00 UTC. The order can still be delivered until then. "
          + "Mayan Swift refunds an undelivered order only after its deadline. So a refund starts after it. "
          + "It is not the last day to ask for one.",
        custody: holder("Mayan Swift") + VALIDATORS,
        tasks: ["- You do not have to request the refund.",
          "- Wait for the deadline, and then check this transfer again.", NO_RESEND],
      }),
    },
  });
});

test("a recoverable deBridge DLN order says that the user has to cancel it, at any time", () => {
  for (const now of [BEFORE, PAST, PAST + 365 * 86_400]) {
    assert.deepEqual(help({ provider: "debridge-dln", now }), {
      problem: null, status: "in-transit", recovery: "recoverable", refundDeadline: "none",
      deadlineAt: null, observedAt: now - 5, staleAt: now + 55,
      article: {
        kind: "article", locale: "en", status: "draft", title: "You can still recover this bridge escrow",
        body: bodyOf({
          answer: "**Yes, for now.** The escrow is still recoverable by you. A delivery would end that.",
          fact: "The payment is confirmed on BNB Smart Chain testnet. No delivery was seen on Base Sepolia yet.",
          route: "Bridge: deBridge DLN, from BNB Smart Chain testnet to Base Sepolia. Transfer status: `in-transit`. "
            + `Oldest reading: ${iso(now - 5).slice(0, 19).replace("T", " ")} UTC.`,
          deadline: "This order has no refund deadline. It stays open until it is delivered or cancelled. "
            + "deBridge DLN refunds only a cancelled order. Waiting does not start a refund.",
          custody: holder("deBridge DLN") + VALIDATORS,
          tasks: ["- To get the funds back, cancel the order at deBridge yourself.",
            "- You cancel on Base Sepolia, and that costs a fee.", "- Do nothing if you still want the delivery.", NO_RESEND],
        }),
      },
    });
  }
});

test("an order past its deadline is expired and never described as still recoverable", () => {
  const result = help({ now: PAST });
  assert.deepEqual(result, {
    problem: null, status: "expired", recovery: "expired", refundDeadline: "passed",
    deadlineAt: DEADLINE, observedAt: PAST - 5, staleAt: PAST + 55,
    article: {
      kind: "article", locale: "en", status: "draft", title: "The refund deadline of this bridge transfer has passed",
      body: bodyOf({
        answer: "**Not confirmed.** Do not count on the funds yet. This is no proof that they are lost.",
        fact: "No delivery was seen on Base Sepolia. No refund was seen on BNB Smart Chain testnet.",
        route: "Bridge: Mayan Swift, from BNB Smart Chain testnet to Base Sepolia. Transfer status: `expired`. "
          + "Oldest reading: 2027-01-15 08:09:55 UTC.",
        deadline: "The refund deadline was 2027-01-15 08:00:00 UTC. Nobody can fill the order any more. "
          + "A delivery from before it can still show up. Mayan Swift can now refund an order that was paid but not delivered.",
        custody: holder("Mayan Swift") + VALIDATORS,
        tasks: ["- You do not have to request the refund.",
          "- Check this transfer again until a delivery or refund is confirmed.", NO_RESEND],
      }),
    },
  });
  assert.doesNotMatch(result.article.title + result.article.body, PROMISE);
});

test("the answer changes one second after the deadline, when chain and clock agree", () => {
  const seconds = [-61, -30, -1, 0, 1, 2, 30, 61], counts = { recoverable: 0, expired: 0, unknown: 0 };
  for (const chain of seconds) for (const clock of seconds) {
    const label = JSON.stringify({ chain, clock }), now = DEADLINE + clock;
    const result = help({ now, readAt: now, chainTime: DEADLINE + chain });
    const expected = chain > 0 && clock > 0 ? "expired" : chain <= 0 && clock <= 0 ? "recoverable" : "unknown";
    assert.equal(result.recovery, expected, label);
    assert.equal(result.refundDeadline, { expired: "passed", recoverable: "open", unknown: "unknown" }[expected], label);
    // The label is the status of the timeline, also while the deadline itself is in doubt.
    assert.equal(result.status, chain > 0 ? "expired" : "in-transit", label);
    assert.equal(result.deadlineAt, DEADLINE, label);
    assert.ok(result.article.body.includes("2027-01-15 08:00:00 UTC"), label);
    if (expected !== "recoverable") assert.doesNotMatch(result.article.title + result.article.body, PROMISE, label);
    if (expected === "unknown") assert.ok(result.article.body.includes("It is not confirmed whether it has passed."), label);
    counts[expected] += 1;
  }
  assert.deepEqual(counts, { recoverable: 16, expired: 16, unknown: 32 });
  // The chain is past the deadline, but that block is unconfirmed.
  const unconfirmed = help({ now: PAST, level: "processed" });
  assert.deepEqual([unconfirmed.status, unconfirmed.recovery, unconfirmed.refundDeadline, unconfirmed.deadlineAt],
    ["in-transit", "unknown", "unknown", DEADLINE]);
});

test("a loaded answer names the second in which it stops counting", () => {
  // Ten seconds before the deadline, the deadline ends the answer and not the age of the reading.
  for (const [now, staleAt] of [[BEFORE, BEFORE + 55], [DEADLINE - 10, DEADLINE + 1], [DEADLINE, DEADLINE + 1]] as const) {
    const { transfer, timeline, escrow } = setting({ now });
    assert.equal(ask(transfer, { timeline, escrow }, now).staleAt, staleAt);
    for (let at = now; at < staleAt; at += 1) {
      const later = ask(transfer, { timeline, escrow }, at);
      assert.deepEqual([later.recovery, later.staleAt], ["recoverable", staleAt], String(at));
    }
    assert.equal(ask(transfer, { timeline, escrow }, staleAt).recovery, "unknown");
  }
});

/** An unknown answer has no promise, the fixed wording and nothing to act on. */
function assertUnknown(result: BridgeRecoveryHelp, label: string): void {
  const { title, body } = result.article;
  assert.equal(result.recovery, "unknown", label);
  assert.equal(title, UNKNOWN_TITLE, label);
  assert.ok(body.startsWith(UNKNOWN_ANSWER + "\n"), label + "\n" + body);
  assert.ok(body.includes(["## What you must do", "", ...UNKNOWN_TASKS, ""].join("\n")), label + "\n" + body);
  assert.doesNotMatch(body, PROMISE, label);
  assert.doesNotMatch(body, /you can cancel|cancel the order|nothing is left|funds went/i, label);
}

test("missing, contradictory or foreign evidence stays unknown", () => {
  const gaps = { absent: undefined, unknown: { status: "unknown" }, unavailable: { status: "unavailable", reason: "synthetic outage" },
    malformed: { status: "observed", value: "refunded" } };
  for (const provider of ["mayan-swift", "debridge-dln"] as const) {
    for (const step of ["source", "destination", "expiry", "refund"]) {
      for (const [name, reading] of Object.entries(gaps)) for (const refunded of [null, "finalized"] as const) {
        const label = [provider, step, name, refunded].join(" ");
        // Past the deadline, a refund is possible. So the timeline would settle it with all four readings.
        const result = help({ provider, now: PAST, refunded, observed: { [step]: reading } });
        assertUnknown(result, label);
        assert.deepEqual([result.status, result.observedAt, result.staleAt], ["unknown", null, null], label);
        assert.ok(result.article.body.includes("Transfer status: `unknown`. Oldest reading: not known."), label);
      }
    }
  }
  const conflict = help({ now: PAST, delivered: "finalized", refunded: "finalized" });
  assertUnknown(conflict, "delivered and refunded");
  assert.equal(conflict.status, "unknown");
  // Without a reading of the time limit, the deadline of Bark's own record is not confirmed.
  assert.equal(help({ observed: { expiry: undefined } }).deadlineAt, null);
});

test("payments and deliveries that are not confirmed leave the recovery unknown", () => {
  for (const [world, status, fact] of [
    [{ paid: null }, "awaiting-source", "No confirmed payment was seen on BNB Smart Chain testnet yet. It may still arrive."],
    [{ paid: "processed" }, "awaiting-source", "No confirmed payment was seen on BNB Smart Chain testnet yet. It may still arrive."],
    [{ delivered: "processed" }, "delivering", "A delivery was seen on Base Sepolia. It is not confirmed yet."],
  ] as const) {
    const result = help(world);
    assertUnknown(result, status);
    assert.equal(result.status, status);
    assert.equal(result.staleAt, BEFORE + 55);
    assert.ok(result.article.body.includes("\n" + fact + "\n"), status);
  }
});

test("old, undated and future readings are not used, but a final outcome lasts", () => {
  const outcomes = [{}, { now: PAST }, { delivered: "confirmed" }, { now: PAST, refunded: "confirmed" }] as const;
  for (const world of outcomes) {
    const now = "now" in world ? world.now : BEFORE;
    for (const readAt of [now - 59, now, now + 2]) {
      assert.notEqual(help({ ...world, now, readAt }).recovery, "unknown", JSON.stringify({ world, readAt }));
    }
    for (const readAt of [now - 60, now - 86_400, now + 3]) {
      const result = help({ ...world, now, readAt }), label = JSON.stringify({ world, readAt });
      assertUnknown(result, label);
      assert.deepEqual([result.status, result.refundDeadline, result.staleAt], ["unknown", "unknown", null], label);
      // The deadline is a fixed term of the order. An old reading still names it, without saying that it passed.
      assert.equal(result.deadlineAt, DEADLINE, label);
    }
  }
  for (const [world, recovery] of [[{ delivered: "finalized" }, "delivered"], [{ now: PAST, refunded: "finalized" }, "refunded"]] as const) {
    const { transfer, timeline, escrow } = setting({ ...world, paid: "finalized" });
    const result = ask(transfer, { timeline, escrow }, PAST + 365 * 86_400);
    assert.deepEqual([result.recovery, result.staleAt], [recovery, null]);
  }
  // One old reading out of four is enough. A time without a zone fits in no hour, whatever the zone of the machine is.
  const { transfer, timeline, escrow, now } = setting();
  const zoneless = Array.from({ length: 29 }, (_, hour) => iso(now - 5 + (hour - 14) * 3_600).slice(0, 19));
  for (let old = 0; old < 4; old += 1) {
    for (const observedAt of [iso(now - 60), iso(now + 3), ...zoneless, "yesterday", "", 5, null]) {
      const steps = timeline.steps.map((step, index) => index === old ? { ...step, evidence: { observedAt } } : step);
      assertUnknown(ask(transfer, { timeline: { ...timeline, steps }, escrow }, now), old + " " + String(observedAt));
    }
  }
});

test("a confirmed refund or delivery ends the recovery, and a refund that is not confirmed does not", () => {
  const cases = [
    [{ now: PAST, refunded: "processed" }, "refunding", "refunding", "A refund was seen, but it is not confirmed",
      "**Not yet.** Do not count on the refund before it is confirmed.", "A refund was seen on BNB Smart Chain testnet. It can still disappear.",
      "It matters again only if the refund disappears.", ["- Wait until BNB Smart Chain testnet confirms the refund.", NO_RESEND], PAST + 55],
    [{ now: PAST, refunded: "confirmed" }, "refunded", "refunded", "This bridge transfer was refunded",
      "**Nothing is left to recover.** The refund can be less than you sent.",
      "The refund on BNB Smart Chain testnet is confirmed, but not final yet.",
      "It no longer matters for this transfer.", ["- Wait until it is final.", NO_RESEND], PAST + 55],
    [{ now: PAST, paid: "finalized", refunded: "finalized" }, "refunded", "refunded", "This bridge transfer was refunded",
      "**Nothing is left to recover.** The refund can be less than you sent.", "The refund on BNB Smart Chain testnet is final.",
      "It no longer matters for this transfer.", ["- You do not have to do anything."], null],
    [{ delivered: "confirmed" }, "completed", "delivered", "This bridge transfer was delivered",
      "**Nothing is left to recover.** The funds went to the recipient.", "The delivery on Base Sepolia is confirmed, but not final yet.",
      "It no longer matters for this transfer.", ["- Wait until it is final.", NO_RESEND], BEFORE + 55],
    [{ paid: "finalized", delivered: "finalized" }, "completed", "delivered", "This bridge transfer was delivered",
      "**Nothing is left to recover.** The funds went to the recipient.", "The delivery on Base Sepolia is final.",
      "It no longer matters for this transfer.", ["- You do not have to do anything."], null],
  ] as const;
  for (const [world, status, recovery, title, answer, fact, deadline, tasks, staleAt] of cases) {
    for (const provider of ["mayan-swift", "debridge-dln"] as const) {
      const result = help({ ...world, provider }), name = provider === "mayan-swift" ? "Mayan Swift" : "deBridge DLN";
      const readAt = iso(("now" in world ? world.now : BEFORE) - 5).slice(0, 19).replace("T", " ");
      assert.deepEqual([result.status, result.recovery, result.staleAt, result.article.title], [status, recovery, staleAt, title], fact);
      assert.equal(result.article.body, bodyOf({
        answer, fact, deadline, tasks, custody: holder(name) + (recovery === "refunding" ? VALIDATORS : ""),
        route: `Bridge: ${name}, from BNB Smart Chain testnet to Base Sepolia. Transfer status: \`${status}\`. Oldest reading: ${readAt} UTC.`,
      }));
    }
  }
});

test("without a verified escrow, nothing is called recoverable and no custody is claimed", () => {
  for (const provider of ["mayan-swift", "debridge-dln"] as const) {
    for (const escrow of ["unknown", "User-recoverable", "", null, undefined, true, { escrow: "user-recoverable" }]) {
      const { transfer, timeline, now } = setting({ provider });
      const result = ask(transfer, { timeline, escrow }, now);
      assertUnknown(result, provider + " " + String(escrow));
      assert.equal(result.status, "in-transit");
      assert.ok(result.article.body.includes("\n" + NOT_VERIFIED + VALIDATORS + "\n"));
      assert.doesNotMatch(result.article.body, /Bark does not hold/);
    }
  }
});

test("a deadline that does not fit the bridge settles nothing", () => {
  // Every Mayan order has a deadline, so a record without one is incomplete.
  const none = help({ deadline: null });
  assertUnknown(none, "Mayan without a deadline");
  assert.equal(none.deadlineAt, null);
  assert.ok(none.article.body.includes("The refund deadline of this order is not known. "
    + "Mayan Swift refunds an undelivered order only after its deadline."));
  // No DLN order has one, whether it is open or passed.
  for (const now of [BEFORE, PAST]) {
    const dln = help({ provider: "debridge-dln", deadline: BigInt(DEADLINE), now });
    assertUnknown(dln, "DLN with a deadline");
    assert.deepEqual([dln.refundDeadline, dln.deadlineAt], ["unknown", null]);
    assert.ok(dln.article.body.includes("The terms of this order are not confirmed. deBridge DLN refunds only a cancelled order."));
    assert.doesNotMatch(dln.article.body, /08:00:00/);
  }
  // Both the record and the reading have to say that there is no deadline.
  const dln = { provider: "debridge-dln" } as const;
  for (const deadline of [BigInt(DEADLINE), undefined, 0n]) assertUnknown(altered(dln, { order: { deadline } }), String(deadline));
  for (const status of ["open", "passed", "mismatched", "", null]) assertUnknown(altered(dln, { limit: { status } }), String(status));
  for (const deadline of [undefined, null, 0n, -1n, 253_402_300_800n, 2n ** 64n, DEADLINE, String(DEADLINE), Number.NaN, {}]) {
    const result = altered({}, { order: { deadline } });
    assertUnknown(result, String(deadline));
    assert.equal(result.deadlineAt, null, String(deadline));
  }
  // The status and the time limit of a real timeline always fit together.
  for (const status of ["passed", "reached-unconfirmed", "no-deadline", "mismatched", "confirmed", "", null, undefined]) {
    assertUnknown(altered({}, { limit: { status } }), "in transit, " + String(status));
  }
  assertUnknown(altered({ now: PAST }, { limit: { status: "open" } }), "expired, but open");
  assertUnknown(altered({}, { limit: { step: "refund" } }), "another step");
});

test("a new or malformed status stays unknown, and only an outcome can be final", () => {
  for (const status of ["recoverable", "In-transit", "constructor", "__proto__", "", null, undefined, 1, {}]) {
    const result = altered({}, { timeline: { status } });
    assertUnknown(result, String(status));
    assert.equal(result.status, "unknown", String(status));
  }
  // The word final on an open transfer does not make an old reading count.
  const open = altered({ readAt: BEFORE - 61 }, { timeline: { final: true } });
  assertUnknown(open, "final in transit");
  assert.deepEqual([open.status, open.staleAt], ["unknown", null]);
  assert.equal(altered({}, { timeline: { final: true } }).staleAt, BEFORE + 55);
  for (const final of ["true", 1, null, undefined]) {
    assertUnknown(altered({ delivered: "confirmed", readAt: BEFORE - 61 }, { timeline: { final } }), "final " + String(final));
  }
  for (const steps of [null, undefined, [], "steps", {}, setting().timeline.steps.slice(0, 3), [...setting().timeline.steps].reverse()]) {
    assertUnknown(altered({}, { timeline: { steps } }), "steps");
  }
});

test("a problem shows no evidence, and a timeline of another transfer is a problem", () => {
  const { transfer, timeline, escrow, now } = setting();
  const reading = { timeline, escrow };
  const assertProblem = (result: BridgeRecoveryHelp, problem: BridgeHelpProblem, label: string): void => {
    assert.deepEqual(result, {
      problem, status: "unknown", recovery: "unknown", refundDeadline: "unknown", deadlineAt: null, observedAt: null, staleAt: null,
      article: {
        kind: "article", locale: "en", status: "draft", title: UNKNOWN_TITLE,
        body: [UNKNOWN_ANSWER, "", "This page has no evidence to show for this transfer.", "",
          "## What you must do", "", ...UNKNOWN_TASKS, "", READ_ONLY].join("\n"),
      },
    }, label);
  };
  assert.equal(ask(transfer, reading, now).problem, null);
  // Custody comes first, whatever else is wrong. The text repeats nothing about it.
  assertProblem(ask(transfer, { timeline, escrow: "bark" }, now), "bark-holds-escrow", "Bark");
  assertProblem(ask(null, { escrow: "bark" }, Number.NaN), "bark-holds-escrow", "Bark and nothing else");
  for (const clock of [Number.NaN, Infinity, -1, 0, 1.5, now * 1_000_000, String(now), BigInt(now), null, undefined]) {
    assertProblem(ask(transfer, reading, clock), "invalid-clock", String(clock));
  }
  for (const provider of ["wormhole", "Mayan-swift", "toString", "", null, undefined, 1]) {
    assertProblem(ask({ ...transfer, provider }, reading, now), "unsupported-bridge", String(provider));
  }
  for (const network of ["solana:mainnet", "solana:mainnet-beta", "eip155:1", "eip155:56", "eip155:8453", "constructor", "", null, 97]) {
    assertProblem(ask({ ...transfer, sourceNetwork: network }, reading, now), "unsupported-network", String(network));
    assertProblem(ask({ ...transfer, destinationNetwork: network }, reading, now), "unsupported-network", String(network));
  }
  for (const change of [{ transferId: "" }, { transferId: undefined }, { transferId: 1 }, { sourceNetwork: transfer.destinationNetwork }]) {
    assertProblem(ask({ ...transfer, ...change }, reading, now), "invalid-transfer", JSON.stringify(change));
  }
  for (const change of [
    { transferId: "synthetic-order-2" }, { transferId: ORDER.toUpperCase() }, { provider: "debridge-dln" },
    { sourceNetwork: "eip155:998" }, { destinationNetwork: "eip155:998" },
    { sourceNetwork: transfer.destinationNetwork, destinationNetwork: transfer.sourceNetwork },
  ]) assertProblem(ask({ ...transfer, ...change }, reading, now), "other-transfer", JSON.stringify(change));
  for (const missing of [null, undefined, "timeline", {}, { ...timeline, transfer: null }]) {
    assertProblem(ask(transfer, { timeline: missing, escrow }, now), "other-transfer", "no timeline");
  }
});

/** Handwritten, to compare with the names in the module. */
const NAMES: Readonly<Record<BridgeHelpNetwork, string>> = {
  "solana:devnet": "Solana devnet", "solana:testnet": "Solana testnet", "solana:localnet": "Solana localnet",
  "eip155:11155111": "Ethereum Sepolia", "eip155:97": "BNB Smart Chain testnet", "eip155:421614": "Arbitrum Sepolia",
  "eip155:84532": "Base Sepolia", "eip155:998": "HyperEVM testnet",
};

test("every pair of test networks of the timeline is named correctly", () => {
  const networks = Object.keys(NAMES) as BridgeHelpNetwork[];
  for (const from of networks) for (const to of networks) {
    if (from === to) continue;
    const result = help({ provider: "debridge-dln", from, to });
    assert.equal(result.recovery, "recoverable", from + " " + to);
    assert.ok(result.article.body.includes(`from ${NAMES[from]} to ${NAMES[to]}. Transfer status`), from + " " + to);
    // The user cancels on the destination chain and not on the source chain.
    assert.ok(result.article.body.includes(`- You cancel on ${NAMES[to]}, and that costs a fee.`), from + " " + to);
  }
  // The lifecycle source has no test network that is missing here.
  const source = readFileSync(join(lifecycle, "bridge-progress.ts"), "utf8");
  const table = /const BRIDGE_NETWORKS = Object\.freeze\(\{([^}]*)\}/.exec(source)?.[1] ?? "";
  assert.deepEqual([...table.matchAll(/"([^"]+)": "([^"]+)"/g)].map(([, id, name]) => [id, name]), Object.entries(NAMES));
});

test("in every reachable state the label is the timeline's own, and no text claims custody or leaks an input", () => {
  const levels = [null, "processed", "confirmed", "finalized"] as const, seen: Json = {};
  const secrets = [ORDER, EVM_SENDER, EVM_RECIPIENT, "987654321", "987000111", "synthetic-reader", "0x"];
  for (const provider of ["mayan-swift", "debridge-dln"] as const) for (const escrow of ["user-recoverable", "unknown"] as const) {
    for (const paid of levels) for (const delivered of levels) for (const refunded of levels) {
      for (const now of [BEFORE, PAST]) for (const readAt of [now - 5, now - 120]) {
        const world = { provider, escrow, paid, delivered, refunded, now, readAt }, label = JSON.stringify(world);
        const { transfer, timeline } = setting(world), result = ask(transfer, { timeline, escrow }, now);
        const { title, body } = result.article;
        validateHelpTitle(title);
        validateHelpMarkdown(body);
        const counts = readAt === now - 5 || timeline.final;
        assert.equal(result.status, counts ? timeline.status : "unknown", label);
        assert.ok(body.includes("Transfer status: `" + result.status + "`."), label);
        // Every settled answer needs the status that stands for it. Only an open order can be recoverable.
        const allowed: Json = { recoverable: "in-transit", expired: "expired", refunding: "refunding", refunded: "refunded", delivered: "completed" };
        if (result.recovery === "unknown") assertUnknown(result, label);
        else assert.equal(result.status, allowed[result.recovery], label);
        if (result.recovery !== "recoverable") assert.doesNotMatch(title + body, /recoverable|can still recover/i, label);
        // Bark is only named to say what it does not do.
        const claims = body.split(/(?<=\.) |\n/).filter(sentence => sentence.includes("Bark"));
        assert.deepEqual(claims.filter(sentence => sentence !== "Bark does not hold it and cannot spend it."
          && sentence !== "A refund also needs signatures from validators outside Bark."), [], label);
        assert.equal(body.includes("Bark does not hold it and cannot spend it."), escrow === "user-recoverable", label);
        for (const secret of secrets) assert.ok(!(title + body).includes(secret), label + " " + secret);
        seen[provider + " " + result.recovery] = true;
      }
    }
  }
  assert.deepEqual(Object.keys(seen).sort(), [
    "debridge-dln delivered", "debridge-dln recoverable", "debridge-dln refunded", "debridge-dln refunding", "debridge-dln unknown",
    "mayan-swift delivered", "mayan-swift expired", "mayan-swift recoverable", "mayan-swift refunded", "mayan-swift refunding",
    "mayan-swift unknown",
  ]);
});

test("neither bridge shows the rule of the other", () => {
  for (const now of [BEFORE, PAST]) for (const escrow of ["user-recoverable", "unknown"] as const) {
    assert.doesNotMatch(help({ now, escrow }).article.body, /deBridge|DLN|cancelled|costs a fee/);
    assert.doesNotMatch(help({ provider: "debridge-dln", now, escrow }).article.body, /Mayan|request the refund|Wait for the deadline/);
  }
});

test("no getter runs, a hostile object does not throw, and the result is frozen", () => {
  const { transfer, timeline, escrow, now } = setting();
  const trap = (): never => { throw new Error("synthetic getter ran"); };
  const accessor = (value: object, key: string): object => Object.defineProperty({ ...value }, key, { get: trap, enumerable: true });
  const refusing = new Proxy({}, { getOwnPropertyDescriptor: trap, get: trap, has: trap, ownKeys: trap });
  assert.equal(ask(accessor(transfer, "transferId"), { timeline, escrow }, now).problem, "invalid-transfer");
  assert.equal(ask(transfer, accessor({ timeline, escrow }, "timeline"), now).problem, "other-transfer");
  assertUnknown(ask(transfer, accessor({ timeline, escrow }, "escrow"), now), "escrow getter");
  assertUnknown(altered({}, { timeline: { steps: accessor(timeline.steps, "2") } }), "step getter");
  for (const key of ["status", "steps"]) assertUnknown(ask(transfer, { timeline: accessor(timeline, key), escrow }, now), key);
  // Inherited fields are no evidence.
  assertUnknown(ask(transfer, Object.create({ escrow }, { timeline: { value: timeline } }), now), "inherited escrow");
  assert.equal(ask(refusing, refusing, now).problem, "unsupported-bridge");
  assert.equal(ask(transfer, { timeline: refusing, escrow }, now).problem, "other-transfer");
  assertUnknown(altered({}, { timeline: { steps: refusing } }), "refusing steps");
  for (const value of [null, undefined, 0, "text", [], Symbol("synthetic")]) assert.equal(ask(value, value, now).problem, "unsupported-bridge");
  const result = ask(transfer, { timeline, escrow }, now);
  assert.ok(Object.isFrozen(result) && Object.isFrozen(result.article));
  assert.deepEqual(JSON.parse(JSON.stringify(result)), result);
});

test("each field is read once, so answers never mix two readings", () => {
  const { transfer, timeline, escrow, now } = setting(), reads: Record<string, number> = {};
  const counted = <T extends object>(target: T, path: string): T => new Proxy(target, {
    getOwnPropertyDescriptor(object, key) {
      const name = path + "." + String(key), field = Reflect.getOwnPropertyDescriptor(object, key);
      reads[name] = (reads[name] ?? 0) + 1;
      return field !== undefined && typeof field.value === "object" && field.value !== null
        ? { ...field, value: counted(field.value as object, name) } : field;
    },
  });
  // A proxy cannot wrap the parts of a frozen object. This copy is not frozen.
  const copy = structuredClone({ timeline, escrow });
  assert.equal(ask(counted({ ...transfer }, "transfer"), counted(copy, "reading"), now).recovery, "recoverable");
  assert.ok(Object.keys(reads).length > 20);
  assert.deepEqual(Object.entries(reads).filter(([, count]) => count !== 1), []);
});
