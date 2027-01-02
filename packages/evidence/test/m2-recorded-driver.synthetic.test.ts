/**
 * SYNTHETIC checks of the recorded M2 rehearsal. Every port here is made up, so a `passed` in this file
 * says nothing about devnet. Offline: no wallet, no network, no real transaction.
 */
import assert from "node:assert/strict";
import { createHash, generateKeyPairSync } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { createContext, runInContext } from "node:vm";
import fc from "fast-check";
import ts from "typescript";
import {
  createM2RehearsalBundle, renderPlain, replayM2Rehearsal, runM2Rehearsal, serializeBundle,
  type M2CyclePorts, type M2CycleRecording, type M2Recording, type M2RehearsalOptions, type M2RehearsalPorts, type M2StepName,
} from "../src/index.js";

const RUN = "devnet-e2e-20261230T0930Z";
const START = Date.parse("2026-12-30T09:30:00.000Z");
const DEVNET = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";
const TESTNET = "4uhcVJyU9pJkvQyS88uRDiswHXSCkY3zQawwpjk2NsNY";
const MAINNET = "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d";
const U64_MAX = 2n ** 64n - 1n;
const NAMES: readonly M2StepName[] = ["launch", "discover-listing", "buy", "sell", "recovery-drill"];
const PORT = { "launch": "launch", "discover-listing": "discoverListing", "buy": "buy", "sell": "sell", "recovery-drill": "recoveryDrill" } as const;

function base58(bytes: Uint8Array): string {
  let number = BigInt("0x" + Buffer.from(bytes).toString("hex")), text = "";
  for (; number > 0n; number /= 58n) text = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz"[Number(number % 58n)] + text;
  for (const byte of bytes) { if (byte !== 0) break; text = "1" + text; }
  return text;
}
const address = (label: string) => base58(createHash("sha256").update(label).digest());
const signature = (label: string) => base58(createHash("sha512").update(label).digest());
const MINT = address("mint"), POOL = address("pool"), LOCAL = address("local genesis");

type Reply = { conditions: Record<string, unknown>; facts: Record<string, unknown> };
/** Answers with which every step passes. */
const good = (): Record<M2StepName, Reply> => ({
  "launch": {
    conditions: { "finalized": "held", "expected-signers": "held", "admitted-programs": "held", "accounts-read-back": "held", "no-hard-stop": "held" },
    facts: { mint: MINT, pool: POOL, signature: signature("launch"), lamportsSpent: 40_000_000n, lamportsBudget: 50_000_000n, barkFeeLamports: 0n },
  },
  "discover-listing": { conditions: { "listed": "held", "nothing-signed": "held", "no-hard-stop": "held" }, facts: { listedMint: MINT } },
  "buy": {
    conditions: { "one-use-consent": "held", "finalized": "held", "no-hard-stop": "held" },
    facts: { signature: signature("buy"), tokensReceived: 9_007_199_254_740_993n, tokensMinimum: 9_007_199_254_740_992n,
      lamportsSpent: 10_005_000n, lamportsMaximum: 10_010_000n, barkFeeLamports: 0n },
  },
  "sell": {
    conditions: { "one-use-consent": "held", "finalized": "held", "no-hard-stop": "held" },
    facts: { signature: signature("sell"), tokensSold: 9_007_199_254_740_993n, tokensDebited: 9_007_199_254_740_993n,
      lamportsReceived: 9_900_000n, lamportsMinimum: 9_800_000n, barkFeeLamports: 0n },
  },
  "recovery-drill": {
    conditions: { "dont-retry-shown": "held", "expiry-proven": "held", "execution-proven": "held", "unsent-not-executed": "held",
      "lost-response-executed": "held", "no-resend": "held", "fresh-consent": "held", "no-hard-stop": "held" },
    facts: { signature: signature("drill B") },
  },
} satisfies { [Name in M2StepName]: Awaited<ReturnType<M2RehearsalPorts[typeof PORT[Name]]>> });

interface Rehearsal { recording: M2Recording; saved: boolean; calls: string[]; stored: M2Recording[]; inputs: Record<string, unknown> }
/** Runs a send with simulated ports. `answers` replaces what a step's port does, `ports` any port as a whole. */
async function rehearse({ answers = {}, ports = {}, ...options }: Partial<Omit<M2RehearsalOptions, "ports">> & {
  answers?: { [Name in M2StepName]?: (reply: Reply) => unknown }; ports?: Record<string, unknown>;
} = {}): Promise<Rehearsal> {
  const calls: string[] = [], stored: M2Recording[] = [], inputs: Record<string, unknown> = {};
  const replies = good();
  let time = START;
  const simulated: Record<string, unknown> = {
    genesisHash: async () => { calls.push("genesis"); return DEVNET; },
    record: async (recording: M2Recording) => { calls.push("record"); stored.push(recording); },
    ...Object.fromEntries(NAMES.map(name => [PORT[name], async (input: unknown) => {
      calls.push(name);
      inputs[name] = input;
      return answers[name] ? answers[name](replies[name]) : replies[name];
    }])),
    ...ports,
  };
  const run = await runM2Rehearsal({ runId: RUN, target: "devnet", mode: "send", now: () => time += 1000, ...options, ports: simulated as unknown as M2RehearsalPorts });
  return { ...run, calls, stored, inputs };
}
const results = (recording: M2Recording) => recording.steps.map(step => step.result);
const stepOf = (recording: M2Recording, name: M2StepName) => recording.steps[NAMES.indexOf(name)]!;
/** What a stored recording looks like after it was read back. */
const stored = (recording: M2Recording | M2CycleRecording): unknown => JSON.parse(JSON.stringify(recording));
const repoFile = (path: string) => readFileSync(new URL("../../../../" + path, import.meta.url), "utf8");
/** The steps up to `name` passed, `name` has `result`, and nothing after it ran. */
const stoppedAt = (name: M2StepName, result: string) =>
  NAMES.map((_, at) => at < NAMES.indexOf(name) ? "passed" : at === NAMES.indexOf(name) ? result : "not-run");

test("the default is a dry run that touches no port and no clock", async () => {
  const touched = () => { throw new Error("touched"); };
  const { recording, saved } = await runM2Rehearsal({
    runId: RUN, target: "devnet", now: touched, ports: new Proxy({}, { get: touched, ownKeys: touched }) as M2RehearsalPorts,
  });
  assert.equal(saved, false);
  assert.equal(recording.mode, "dry-run");
  for (const step of recording.steps) {
    assert.deepEqual([step.call, step.result, step.cluster, step.inputsSha256, step.observedAt], ["dry-run", "not-run", "unknown", null, null]);
    assert.ok(Object.values(step.conditions).every(outcome => outcome === "unknown"));
    assert.ok(Object.values(step.facts).every(fact => fact === null));
  }
  const report = replayM2Rehearsal(stored(recording));
  assert.equal(report.status, "dry-run");
  assert.equal(report.stoppedAt, null);
  assert.deepEqual(report.scenarioResults, []);
  assert.match(report.text, /^Result: dry run\. Nothing was contacted, signed or sent\.$/m);
});

test("a send runs the five steps in order and proves the cluster before each", async () => {
  const { recording, saved, calls, inputs, stored: snapshots } = await rehearse();
  assert.deepEqual(calls, NAMES.flatMap(name => ["genesis", "record", name, "record"]));
  assert.deepEqual(results(recording), NAMES.map(() => "passed"));
  assert.ok(recording.steps.every(step => step.reasons.length === 0 && step.cluster === "devnet"));
  assert.equal(saved, true);
  assert.deepEqual(snapshots.at(-1), recording);

  const base = { runId: RUN, cluster: "devnet" }, token = { mint: MINT, pool: POOL };
  assert.deepEqual(inputs, {
    "launch": { ...base, step: "launch" },
    "discover-listing": { ...base, step: "discover-listing", ...token },
    "buy": { ...base, step: "buy", ...token },
    "sell": { ...base, step: "sell", ...token, tokensBought: 9_007_199_254_740_993n },
    "recovery-drill": { ...base, step: "recovery-drill", ...token },
  });
  assert.ok(Object.values(inputs).every(Object.isFrozen));
  // The digest is that of the exact input, with the amount as decimal text.
  assert.equal(stepOf(recording, "sell").inputsSha256, createHash("sha256")
    .update(JSON.stringify({ ...base, step: "sell", ...token, tokensBought: "9007199254740993" })).digest("hex"));

  const report = replayM2Rehearsal(stored(recording));
  assert.equal(report.status, "all-steps-passed");
  assert.equal(report.stoppedAt, null);
  assert.deepEqual(report.signOff, { by: "Charlie", status: "pending" });
  assert.equal(recording.signedOff, false);
});

test("a replay reports the same as the live run and says where it stopped", async () => {
  const { recording, calls } = await rehearse({ answers: { buy: reply => { delete reply.conditions.finalized; return reply; } } });
  assert.deepEqual(results(recording), stoppedAt("buy", "unknown"));
  assert.ok(!calls.includes("sell") && !calls.includes("recovery-drill"));

  const report = replayM2Rehearsal(recording);
  assert.deepEqual(replayM2Rehearsal(stored(recording)), report);
  // A store may hand the fields back in another order.
  const reversed = (value: unknown): unknown => Array.isArray(value) ? value.map(reversed)
    : value !== null && typeof value === "object" ? Object.fromEntries(Object.entries(value).reverse().map(([key, item]) => [key, reversed(item)])) : value;
  assert.deepEqual(replayM2Rehearsal(reversed(recording)), report);

  assert.equal(report.status, "stopped");
  assert.equal(report.stoppedAt?.name, "buy");
  assert.deepEqual(report.stoppedAt?.reasons, ["finalized: unknown"]);
  assert.equal(report.text, [
    "M2 rehearsal " + RUN,
    "Label: devnet rehearsal: not production, not qualification evidence",
    "Mode: send. Target: devnet.",
    "Result: stopped at step 3 of 5 (Buy the token): unknown.",
    "Next: Outcome unknown. Don't retry. Prove that it can no longer land, and whether it executed. A new attempt needs fresh consent.",
    "",
    "1. Launch the token and its pool: passed at 2026-12-30T09:30:02.000Z",
    "   Mint: " + MINT,
    "   Pool: " + POOL,
    "   Transaction: " + signature("launch"),
    "   Lamports spent: 40000000",
    "   Lamport budget: 50000000",
    "   Bark fee in lamports: 0",
    "",
    "2. Find the token in the marketplace: passed at 2026-12-30T09:30:04.000Z",
    "   Listed mint: " + MINT,
    "",
    "3. Buy the token: unknown at 2026-12-30T09:30:06.000Z",
    "   Unknown: The transaction is finalized without an error.",
    "   Transaction: " + signature("buy"),
    "   Token units received: 9007199254740993",
    "   Minimum token units: 9007199254740992",
    "   Lamports spent: 10005000",
    "   Maximum lamports: 10010000",
    "   Bark fee in lamports: 0",
    "",
    "4. Sell the token: not-run",
    "   An earlier step did not pass.",
    "",
    "5. Recover two lost outcomes: not-run",
    "   An earlier step did not pass.",
    "",
    "Sign-off: pending. Only Charlie signs off, and this report is no approval.",
  ].join("\n"));
});

test("every way a step can fall short ends the run without a second call", async () => {
  const ways: Record<string, [(reply: Reply) => unknown, string, string]> = {
    "a failed condition": [reply => { reply.conditions["no-hard-stop"] = "failed"; return reply; }, "received", "failed"],
    "an unknown condition": [reply => { reply.conditions["no-hard-stop"] = "unknown"; return reply; }, "received", "unknown"],
    "a condition left out": [reply => { delete reply.conditions["no-hard-stop"]; return reply; }, "received", "unknown"],
    "an error": [() => { throw new Error("lost"); }, "rejected", "unknown"],
    "no answer in time": [() => new Promise(() => {}), "timed-out", "unknown"],
    "an empty answer": [() => undefined, "malformed", "unknown"],
    "a bare pass": [() => "passed", "malformed", "unknown"],
    "an unlisted field": [reply => ({ ...reply, result: "passed" }), "malformed", "unknown"],
    "an unlisted condition": [reply => { reply.conditions.invented = "held"; return reply; }, "malformed", "unknown"],
    "an unlisted word": [reply => { reply.conditions["no-hard-stop"] = true; return reply; }, "malformed", "unknown"],
    "a failure in a bad answer": [reply => { reply.conditions["no-hard-stop"] = "failed"; return { ...reply, extra: 1 }; }, "malformed", "failed"],
  };
  for (const name of NAMES) {
    for (const [way, [answer, call, result]] of Object.entries(ways)) {
      const { recording, calls, saved } = await rehearse({ stepTimeoutMs: 1, answers: { [name]: answer } });
      assert.deepEqual(results(recording), stoppedAt(name, result), name + ": " + way);
      assert.equal(stepOf(recording, name).call, call, name + ": " + way);
      assert.deepEqual(calls.filter(called => (NAMES as string[]).includes(called)), NAMES.slice(0, NAMES.indexOf(name) + 1), name + ": " + way);
      assert.equal(saved, true);
      const report = replayM2Rehearsal(stored(recording));
      assert.equal(report.stoppedAt?.name, name);
      assert.ok(report.stoppedAt.reasons.length > 0);
      assert.ok(report.text.includes("Result: stopped at step " + (NAMES.indexOf(name) + 1) + " of 5"));
      // Without proof that the send settled, the reader must never think of a retry.
      if (call !== "received") assert.ok(report.text.includes("Outcome unknown. Don't retry."), name + ": " + way);
    }
  }
});

test("amounts decide the money conditions exactly, to the last unit", async () => {
  const cases: [M2StepName, Record<string, unknown>, string, "held" | "failed" | "unknown"][] = [
    ["launch", { lamportsSpent: 500_000_000n, lamportsBudget: 500_000_000n }, "within-budget", "held"],
    ["launch", { lamportsBudget: 500_000_001n }, "within-budget", "failed"],
    ["launch", { lamportsSpent: 0n }, "within-budget", "failed"],
    ["launch", { lamportsSpent: null, lamportsBudget: 500_000_001n }, "within-budget", "unknown"],
    ["launch", { lamportsSpent: 50_000_000n }, "within-budget", "held"],
    ["launch", { lamportsSpent: 50_000_001n }, "within-budget", "failed"],
    ["launch", { lamportsBudget: null }, "within-budget", "unknown"],
    ["launch", { barkFeeLamports: 1n }, "zero-bark-fee", "failed"],
    ["launch", { barkFeeLamports: null }, "zero-bark-fee", "unknown"],
    // These two differ by one unit above 2^53, where a float would call them equal.
    ["buy", { tokensReceived: 9_007_199_254_740_992n, tokensMinimum: 9_007_199_254_740_993n }, "minimum-received", "failed"],
    ["buy", { tokensReceived: U64_MAX, tokensMinimum: U64_MAX }, "minimum-received", "held"],
    ["buy", { tokensReceived: U64_MAX - 1n, tokensMinimum: U64_MAX }, "minimum-received", "failed"],
    ["buy", { tokensMinimum: 0n }, "minimum-received", "failed"],
    ["buy", { tokensMinimum: 0n, tokensReceived: null }, "minimum-received", "unknown"],
    ["buy", { lamportsSpent: 500_000_000n, lamportsMaximum: 500_000_000n }, "within-quoted-maximum", "held"],
    ["buy", { lamportsMaximum: 500_000_001n }, "within-quoted-maximum", "failed"],
    ["buy", { lamportsSpent: 0n }, "within-quoted-maximum", "failed"],
    ["buy", { lamportsSpent: 0n, lamportsMaximum: null }, "within-quoted-maximum", "unknown"],
    ["buy", { lamportsSpent: 10_010_000n }, "within-quoted-maximum", "held"],
    ["buy", { lamportsSpent: 10_010_001n }, "within-quoted-maximum", "failed"],
    ["buy", { barkFeeLamports: 1n }, "zero-bark-fee", "failed"],
    ["sell", { tokensSold: 9_007_199_254_740_994n, tokensDebited: 9_007_199_254_740_994n }, "within-bought-amount", "failed"],
    ["sell", { tokensSold: 1n, tokensDebited: 1n }, "within-bought-amount", "held"],
    ["sell", { tokensSold: 0n, tokensDebited: 0n }, "within-bought-amount", "failed"],
    ["sell", { tokensSold: null }, "within-bought-amount", "unknown"],
    ["sell", { tokensDebited: 9_007_199_254_740_992n }, "exact-token-debit", "failed"],
    ["sell", { tokensSold: null }, "exact-token-debit", "unknown"],
    ["sell", { lamportsReceived: 9_800_000n }, "minimum-received", "held"],
    ["sell", { lamportsReceived: 9_799_999n }, "minimum-received", "failed"],
    ["sell", { lamportsMinimum: 0n }, "minimum-received", "failed"],
    ["sell", { lamportsMinimum: null, lamportsReceived: 0n }, "minimum-received", "unknown"],
    ["sell", { barkFeeLamports: 1n }, "zero-bark-fee", "failed"],
  ];
  for (const [name, facts, condition, outcome] of cases) {
    const { recording, calls } = await rehearse({ answers: { [name]: (reply: Reply) => { Object.assign(reply.facts, facts); return reply; } } });
    const step = stepOf(recording, name);
    assert.equal(step.conditions[condition], outcome, name + " " + condition + " " + Object.values(facts).join());
    assert.equal(step.result, outcome === "held" ? "passed" : outcome);
    const report = replayM2Rehearsal(stored(recording));
    if (outcome !== "held") {
      assert.ok(step.reasons.includes(condition + ": " + outcome));
      assert.deepEqual(results(recording), stoppedAt(name, outcome));
      assert.equal(report.stoppedAt?.conditions[condition], outcome);
      for (const later of NAMES.slice(NAMES.indexOf(name) + 1)) assert.ok(!calls.includes(later));
    } else assert.equal(report.status, "all-steps-passed");
  }
  for (const amount of [U64_MAX + 1n, -1n, 10, 1.5, "01", "1e3", " 1", "", true, {}]) {
    const { recording } = await rehearse({ answers: { buy: reply => { reply.facts.tokensReceived = amount; return reply; } } });
    const step = stepOf(recording, "buy");
    assert.deepEqual([step.call, step.result, step.facts.tokensReceived], ["malformed", "unknown", null], String(amount));
  }
});

test("one account cannot prove both mint and pool", async () => {
  const { recording, calls } = await rehearse({ answers: { launch: reply => { reply.facts.pool = MINT; return reply; } } });
  assert.deepEqual(results(recording), stoppedAt("launch", "unknown"));
  assert.deepEqual(replayM2Rehearsal(stored(recording)).stoppedAt?.reasons, ["accounts-read-back: unknown"]);
  assert.ok(!calls.includes("discover-listing"));
});

test("the full cycle stops on zero debits or minimums across restarts", async () => {
  const digest = (label: string) => createHash("sha256").update(label).digest("hex");
  for (const [step, condition] of [
    ["create", "within-budget"], ["curve-trade", "minimum-received"],
    ["graduate", "within-caps"], ["post-graduation-trade", "minimum-received"],
  ] as const) {
    const dispatched: string[] = [];
    const receipt: M2CyclePorts["dispatch"] = async ({ step: name, cluster, genesis, inputsSha256 }) => {
      const binding = { cluster, genesis, inputsSha256 };
      const conditions = { finalized: "held", "receipt-matched": "held", "no-hard-stop": "held" } as const;
      const facts = { signatureSha256: digest(name), slot: 1n, barkFeeLamports: 0n, lamportsSpent: 1n };
      if (name === "create") return { ...binding,
        conditions: { ...conditions, "expected-signers": "held", "admitted-programs": "held", "accounts-read-back": "held" },
        facts: { ...facts, mint: MINT, pool: POOL, lamportsBudget: 1n, lamportsSpent: name === step ? 0n : 1n } };
      if (name === "graduate") return { ...binding,
        conditions: { ...conditions, "successor-owner": "held", "admitted-programs": "held" },
        facts: { ...facts, successorPool: address("successor"), quoteRaisedLamports: 1n, depositLamports: 1n,
          expectedDepositLamports: 1n, lamportsBudget: 1n, lamportsSpent: name === step ? 0n : 1n } };
      return { ...binding, conditions: { ...conditions, "one-use-consent": "held" },
        facts: { ...facts, tokensReceived: 1n, tokensMinimum: name === step ? 0n : 1n, lamportsMaximum: 1n } };
    };
    const ports: M2CyclePorts = {
      genesisHash: async () => DEVNET, record: async () => true,
      dispatch: async (input, signal) => { dispatched.push(input.step); return receipt(input, signal); },
      status: receipt, readClaim: async () => { dispatched.push("claim"); throw new Error("unexpected claim"); },
    };
    const options = { cycle: "full-launch", runId: RUN, target: "devnet", mode: "send", now: () => START, ports,
      plan: { approvedSha256: digest("synthetic"), barkFeeBps: 0,
        graduation: { approved: true, disclosure: "devnet-scaled: not Config A", scaledQuoteTargetLamports: 1n } } } as const;
    const { recording, stop } = await runM2Rehearsal(options);
    assert.equal(stop, "failed", step);
    const failed = replayM2Rehearsal(stored(recording)).stoppedAt;
    assert.equal(failed?.name, step);
    assert.equal(failed?.conditions[condition], "failed");
    assert.equal(dispatched.at(-1), step);
    dispatched.length = 0;
    assert.equal((await runM2Rehearsal({ ...options, resume: stored(recording) })).stop, "failed");
    assert.deepEqual(dispatched, []);
  }
});

test("a port cannot claim a condition that the driver works out", async () => {
  const { recording } = await rehearse({ answers: { buy: reply => {
    reply.conditions["zero-bark-fee"] = "held";
    reply.facts.barkFeeLamports = 1n;
    return reply;
  } } });
  assert.equal(stepOf(recording, "buy").conditions["zero-bark-fee"], "failed");
  assert.equal(stepOf(recording, "buy").call, "malformed");
});

test("held is no proof without the fact it speaks of", async () => {
  for (const [name, fact, condition] of [
    ["launch", "signature", "finalized"], ["launch", "mint", "accounts-read-back"], ["launch", "pool", "accounts-read-back"],
    ["buy", "signature", "finalized"], ["sell", "signature", "finalized"], ["recovery-drill", "signature", "lost-response-executed"],
  ] as const) {
    const { recording } = await rehearse({ answers: { [name]: (reply: Reply) => { delete reply.facts[fact]; return reply; } } });
    assert.deepEqual(stepOf(recording, name).reasons, [condition + ": unknown"], name + " " + fact);
    assert.deepEqual(results(recording), stoppedAt(name, "unknown"));
  }
});

test("the transaction of one step proves nothing for a later step", async () => {
  for (const [name, earlier] of [["buy", "launch"], ["sell", "buy"], ["recovery-drill", "launch"]] as const) {
    const { recording } = await rehearse({ answers: { [name]: (reply: Reply) => { reply.facts.signature = signature(earlier); return reply; } } });
    assert.deepEqual(stepOf(recording, name).reasons, [(name === "recovery-drill" ? "lost-response-executed" : "finalized") + ": unknown"]);
    assert.deepEqual(results(replayM2Rehearsal(stored(recording)) as unknown as M2Recording), stoppedAt(name, "unknown"));
  }
});

test("only 32-byte addresses and 64-byte signatures are recorded", async () => {
  const zeroFirst = base58(Buffer.concat([Buffer.alloc(2), createHash("sha256").update("short").digest().subarray(2)]));
  const mint = async (value: unknown) => {
    const { recording } = await rehearse({ answers: { launch: reply => { reply.facts.mint = value; return reply; } } });
    return stepOf(recording, "launch").facts.mint;
  };
  assert.match(zeroFirst, /^11[^1]/);
  for (const value of [zeroFirst, MAINNET]) assert.equal(await mint(value), value);
  // All-zero bytes are the System program, not a token. Thirty-one of them are no address at all.
  for (const value of ["1".repeat(32), "1".repeat(31), "1" + MINT, MINT.slice(4), MINT.slice(1) + "0", " " + MINT, "", signature("launch"), 5, [MINT]])
    assert.equal(await mint(value), null, String(value));
  for (const value of ["1".repeat(64), "1".repeat(63), MINT, signature("buy") + "1", "1" + signature("buy")]) {
    const { recording } = await rehearse({ answers: { buy: reply => { reply.facts.signature = value; return reply; } } });
    assert.deepEqual([stepOf(recording, "buy").facts.signature, stepOf(recording, "buy").result], [null, "unknown"], value);
  }
});

test("a listing of another mint stops the run before the buy", async () => {
  const { recording, calls } = await rehearse({ answers: { "discover-listing": reply => { reply.facts.listedMint = address("lookalike"); return reply; } } });
  assert.deepEqual(stepOf(recording, "discover-listing").reasons, ["launched-mint: failed"]);
  assert.ok(!calls.includes("buy"));
  assert.match(replayM2Rehearsal(recording).text, /^Next: This step only reads, so it sent nothing\./m);
});

test("no step runs without proof of the target cluster", async () => {
  const genesis: Record<string, () => unknown> = {
    mainnet: () => MAINNET, testnet: () => TESTNET, "a local validator": () => LOCAL, padded: () => DEVNET + " ",
    nothing: () => undefined, "an object": () => ({ toString: () => DEVNET }), "an error": () => { throw new Error("down"); },
  };
  for (const [what, genesisHash] of Object.entries(genesis)) {
    const { recording, calls } = await rehearse({ ports: { genesisHash } });
    assert.deepEqual(results(recording), NAMES.map(() => "not-run"), what);
    assert.deepEqual([stepOf(recording, "launch").call, stepOf(recording, "launch").cluster], ["cluster-not-verified", "unknown"], what);
    assert.deepEqual(calls, ["record"], what);
    assert.match(replayM2Rehearsal(stored(recording)).text, /The genesis hash did not prove the target cluster\./);
  }
});

test("a connection that moves to mainnet during the run stops the next step", async () => {
  let reads = 0;
  const { recording, calls } = await rehearse({ ports: { genesisHash: async () => ++reads <= 2 ? DEVNET : MAINNET } });
  assert.deepEqual(results(recording), stoppedAt("buy", "not-run"));
  assert.equal(stepOf(recording, "buy").call, "cluster-not-verified");
  assert.ok(!calls.includes("buy"));
});

test("localnet needs the genesis hash of the operator's own validator", async () => {
  const local = { target: "localnet", ports: { genesisHash: async () => LOCAL } } as const;
  const { recording } = await rehearse({ ...local, localGenesis: LOCAL });
  assert.deepEqual(results(recording), NAMES.map(() => "passed"));
  assert.equal(recording.label, "localnet rehearsal: synthetic");
  assert.equal(replayM2Rehearsal(stored(recording)).target, "localnet");

  const other = await rehearse({ ...local, localGenesis: address("another validator") });
  assert.equal(stepOf(other.recording, "launch").call, "cluster-not-verified");
  for (const localGenesis of [undefined, DEVNET, TESTNET, MAINNET, "", "not base58", LOCAL.slice(4), "1".repeat(32)])
    await assert.rejects(rehearse({ ...local, localGenesis }), /M2 rehearsal: localnet needs/, String(localGenesis));
});

test("unusable options are refused before any port is called", async () => {
  const refused: [Record<string, unknown>, RegExp][] = [
    [{ runId: "devnet-e2e-20261330T0930Z" }, /run id/], [{ runId: "devnet-e2e-20260230T0930Z" }, /run id/],
    [{ runId: RUN + "\n" }, /run id/], [{ runId: undefined }, /run id/],
    [{ target: "mainnet" }, /devnet or localnet/], [{ target: "testnet" }, /devnet or localnet/], [{ mode: "live" }, /dry-run or send/],
    [{ stepTimeoutMs: 0 }, /stepTimeoutMs/], [{ stepTimeoutMs: 3_600_001 }, /stepTimeoutMs/], [{ stepTimeoutMs: 1.5 }, /stepTimeoutMs/],
    [{ stepTimeoutMs: NaN }, /stepTimeoutMs/], [{ now: 5 }, /now is a function/],
  ];
  for (const [options, message] of refused) {
    let called = 0;
    const count = async () => { called++; };
    await assert.rejects(rehearse({ ...options, ports: { genesisHash: count, record: count } }), message);
    assert.equal(called, 0);
  }
  await assert.rejects(runM2Rehearsal({ runId: RUN, target: "devnet", mode: "send" }), /a send needs injected ports/);
  for (const port of ["genesisHash", "record", ...Object.values(PORT)])
    await assert.rejects(rehearse({ ports: { [port]: undefined } }), new RegExp("the port " + port + " is missing"));
});

test("recordings hold no secret, signed bytes, private URL or error message", async () => {
  const pair = generateKeyPairSync("ed25519");
  const secret = pair.privateKey.export({ format: "der", type: "pkcs8" }).subarray(-32);
  const keyPair = base58(Buffer.concat([secret, pair.publicKey.export({ format: "der", type: "spki" }).subarray(-32)]));
  assert.match(keyPair, /^[1-9A-HJ-NP-Za-km-z]{86,88}$/, "it looks like a signature");
  const url = "https://rpc.example.invalid/v1/private-value";
  const leaks: Record<string, (reply: Reply) => unknown> = {
    "an unlisted field": reply => ({ ...reply, signedTransaction: "AQID-signed-bytes", endpoint: url }),
    "an unlisted fact": reply => { reply.facts.endpoint = url; return reply; },
    "a URL as a signature": reply => { reply.facts.signature = url; return reply; },
    "a URL as an outcome": reply => { reply.conditions["no-hard-stop"] = url; return reply; },
    "a URL as a condition": reply => { reply.conditions[url] = "held"; return reply; },
    "a key pair as a signature": reply => { reply.facts.signature = keyPair; return reply; },
    "a getter": reply => Object.defineProperty(reply, "endpoint", { enumerable: true, get: () => assert.fail("a getter ran") }),
    "an error text": () => { throw new Error("POST " + url + " failed for " + keyPair); },
  };
  for (const [leak, answer] of Object.entries(leaks)) {
    for (const name of ["launch", "buy", "sell", "recovery-drill"] as const) {
      const { recording, stored: snapshots } = await rehearse({ answers: { [name]: answer } });
      const written = JSON.stringify([recording, snapshots]) + replayM2Rehearsal(recording).text;
      for (const text of [url, "private-value", "signed-bytes", keyPair]) assert.ok(!written.includes(text), name + ": " + leak);
      assert.equal(stepOf(recording, name).result, "unknown", name + ": " + leak);
    }
  }
});

test("the report says what to do next, by what is proven about the transaction", async () => {
  const next = async (name: M2StepName, conditions: Record<string, unknown>) => {
    const { recording } = await rehearse({ answers: { [name]: (reply: Reply) => { Object.assign(reply.conditions, conditions); return reply; } } });
    return /^Next: (.*)$/m.exec(replayM2Rehearsal(recording).text)?.[1];
  };
  assert.match((await next("buy", { "no-hard-stop": "failed" }))!, /^The transaction is final\. Don't send it again\./);
  assert.match((await next("buy", { finalized: "failed" }))!, /^Don't retry\. Prove what happened/);
  // Another check failed, but nothing proves how the transaction ended.
  assert.match((await next("buy", { "no-hard-stop": "failed", finalized: "unknown" }))!, /^Outcome unknown\. Don't retry\./);
  assert.match((await next("recovery-drill", { "no-resend": "failed" }))!, /^Don't retry\. Prove what happened/);
  assert.match((await next("recovery-drill", { "expiry-proven": "unknown" }))!, /^Outcome unknown\. Don't retry\./);
  assert.match((await next("discover-listing", { listed: "unknown" }))!, /^This step only reads/);
});

test("the report never says that a listing sent nothing unless it proved that nothing was signed", async () => {
  const cases: [string, (reply: Reply) => unknown, string, RegExp][] = [
    ["a recorded signature", reply => { reply.conditions["nothing-signed"] = "failed"; return reply; }, "failed", /^Next: Don't retry\. Prove what happened/m],
    ["no word about signing", reply => { delete reply.conditions["nothing-signed"]; return reply; }, "unknown", /^Next: Outcome unknown\. Don't retry\./m],
    ["an error", () => { throw new Error("lost"); }, "unknown", /^Next: Outcome unknown\. Don't retry\./m],
    ["a bad answer", reply => ({ ...reply, extra: 1 }), "unknown", /^Next: Outcome unknown\. Don't retry\./m],
  ];
  for (const [what, answer, outcome, next] of cases) {
    const { recording } = await rehearse({ answers: { "discover-listing": answer } });
    assert.equal(stepOf(recording, "discover-listing").conditions["nothing-signed"], outcome, what);
    const { text } = replayM2Rehearsal(stored(recording));
    assert.match(text, next, what);
    assert.doesNotMatch(text, /sent nothing|start a new run id/, what);
  }
});

test("the signature of a sent transaction survives a bad answer", async () => {
  class Answer { constructor(readonly conditions: object, readonly facts: object) {} }
  for (const answer of [(reply: Reply) => ({ ...reply, extra: 1 }), (reply: Reply) => new Answer(reply.conditions, reply.facts)]) {
    const { recording } = await rehearse({ answers: { buy: answer } });
    const step = stepOf(recording, "buy");
    assert.deepEqual([step.call, step.result, step.facts.signature], ["malformed", "unknown", signature("buy")]);
    assert.ok(Object.values(step.conditions).every(outcome => outcome !== "held"), "nothing in a bad answer is proof");
    assert.ok(replayM2Rehearsal(recording).text.includes("Transaction: " + signature("buy")));
  }
});

test("a crash during a step leaves a recording that says so", async () => {
  const { stored: snapshots } = await rehearse();
  assert.equal(snapshots.length, NAMES.length * 2);
  for (const [at, snapshot] of snapshots.entries()) {
    const name = NAMES[Math.floor(at / 2)]!, during = at % 2 === 0;
    const report = replayM2Rehearsal(stored(snapshot));
    if (during) {
      assert.equal(report.stoppedAt?.name, name);
      assert.deepEqual([report.stoppedAt?.call, report.stoppedAt?.result], ["started", "unknown"]);
      assert.ok(report.text.includes("Outcome unknown. Don't retry."), name);
    } else if (at < snapshots.length - 1) {
      assert.deepEqual([report.stoppedAt?.name, report.stoppedAt?.call], [NAMES[Math.floor(at / 2) + 1], "not-reached"]);
    } else assert.equal(report.status, "all-steps-passed");
  }
});

test("no step runs when the recorder fails", async () => {
  // Each case breaks one save. Saves alternate: before a step, then after it.
  for (const [broken, name] of [[1, "launch"], [2, "discover-listing"], [3, "discover-listing"], [5, "buy"], [9, "recovery-drill"]] as const) {
    let saves = 0;
    const firsts: unknown[] = [];
    const { recording, calls, saved } = await rehearse({ ports: { record: async (_recording: unknown, first: unknown) => {
      firsts.push(first);
      if (++saves === broken) throw new Error("disk full");
    } } });
    // Only a save that worked ends the first one, so a failed first save is still a first save when it is repeated.
    assert.deepEqual(firsts, firsts.map((_, at) => at === 0 || at === 1 && broken === 1), "save " + broken);
    assert.deepEqual(results(recording), stoppedAt(name, "not-run"), "save " + broken);
    assert.equal(stepOf(recording, name).call, "recorder-unavailable");
    assert.ok(!calls.includes(name));
    assert.equal(saved, true, "the later save worked");
    assert.match(replayM2Rehearsal(recording).text, /No step runs unrecorded/);
  }
  let saves = 0;
  const last = await rehearse({ ports: { record: async () => { if (++saves === 10) throw new Error("disk full"); } } });
  assert.deepEqual(results(last.recording), NAMES.map(() => "passed"));
  assert.equal(last.saved, false, "the caller learns that the final recording is not stored");
});

test("a reused run id runs no step and keeps the first recording intact", async () => {
  // A store that keeps the contract: a first save creates, and only a later one replaces.
  const kept = new Map<string, string>();
  let crashed = false;
  const record = async (recording: M2Recording, first: boolean) => {
    if (crashed) throw new Error("the process is gone");
    if (first && kept.has(recording.runId)) throw new Error("EEXIST");
    kept.set(recording.runId, JSON.stringify(recording));
  };
  await rehearse({ ports: { record }, answers: { buy: reply => { crashed = true; return reply; } } });
  crashed = false;
  const evidence = kept.get(RUN)!;
  assert.deepEqual([replayM2Rehearsal(JSON.parse(evidence)).stoppedAt?.name, replayM2Rehearsal(JSON.parse(evidence)).stoppedAt?.call], ["buy", "started"]);

  let time = START + 86_400_000;
  const again: [string, Parameters<typeof rehearse>[0], string][] = [
    ["a day later", { now: () => time += 1000, ports: { record } }, "recorder-unavailable"],
    ["on another cluster", { ports: { record, genesisHash: async () => MAINNET } }, "cluster-not-verified"],
    ["with a broken clock", { now: () => NaN, ports: { record } }, "clock-unusable"],
  ];
  for (const [what, options, call] of again) {
    const { recording, calls, saved } = await rehearse(options);
    assert.deepEqual(calls.filter(called => called !== "genesis"), [], what + ": no step is called");
    assert.deepEqual([results(recording), stepOf(recording, "launch").call, saved], [NAMES.map(() => "not-run"), call, false], what);
    assert.equal(kept.get(RUN), evidence, what + ": the first recording is unchanged");
  }
  // Another run id is not affected.
  assert.equal((await rehearse({ runId: "devnet-e2e-20261230T0929Z", ports: { record } })).saved, true);
});

test("a clock that breaks costs no record, and an unusable one starts no step", async () => {
  // It works before the buy and throws right after it.
  let reads = 0;
  const broken = await rehearse({ now: () => { if (++reads === 6) throw new Error("clock"); return START + reads * 1000; } });
  assert.deepEqual(results(broken.recording), NAMES.map(() => "passed"));
  assert.equal(stepOf(broken.recording, "buy").observedAt, "2026-12-30T09:30:05.000Z", "the time before the step stands in");

  // A clock that steps back repeats the latest time, so the order of the steps stays true.
  const times = [9000, 8000, 1000, 9500, 2000, 9600];
  const back = await rehearse({ now: () => START + (times.shift() ?? 9700) });
  assert.deepEqual(back.recording.steps.map(step => step.observedAt?.slice(17, 23)), ["09.000", "09.500", "09.600", "09.700", "09.700"]);
  assert.equal(replayM2Rehearsal(stored(back.recording)).status, "all-steps-passed");

  for (const now of [() => NaN, () => START - 1, () => Infinity, () => START + 0.5, () => 8.64e15, () => { throw new Error("clock"); }]) {
    const { recording, calls } = await rehearse({ now });
    assert.equal(stepOf(recording, "launch").call, "clock-unusable");
    assert.deepEqual(calls, ["record"]);
    assert.equal(replayM2Rehearsal(stored(recording)).stoppedAt?.name, "launch");
  }
});

test("a step that times out is aborted, and its late answer is ignored", async () => {
  let signal: AbortSignal | undefined, answer: ((reply: unknown) => void) | undefined;
  const { recording } = await rehearse({ stepTimeoutMs: 1, ports: {
    launch: (_input: unknown, given: AbortSignal) => { signal = given; return new Promise(resolve => { answer = resolve; }); },
  } });
  assert.equal(signal?.aborted, true);
  const before = JSON.stringify(recording);
  answer?.(good().launch);
  await Promise.resolve();
  assert.equal(JSON.stringify(recording), before);
  assert.deepEqual([stepOf(recording, "launch").call, stepOf(recording, "launch").result], ["timed-out", "unknown"]);
});

test("a genesis read or a save that hangs is given up", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  for (const [port, call] of [["genesisHash", "cluster-not-verified"], ["record", "recorder-unavailable"]] as const) {
    const signals: AbortSignal[] = [];
    let finished: Rehearsal | undefined;
    const running = rehearse({ ports: { [port]: (...given: unknown[]) => {
      signals.push(given.at(-1) as AbortSignal);
      return new Promise(() => {});
    } } }).then(run => { finished = run; });
    // There are at most two hung saves: before the step, and at the end of the run.
    for (let round = 0; round < 3 && finished === undefined; round++) {
      await new Promise(resolve => setImmediate(resolve));
      t.mock.timers.tick(30_000);
      await new Promise(resolve => setImmediate(resolve));
    }
    assert.ok(finished, port + " no longer blocks the run");
    await running;
    assert.equal(stepOf(finished.recording, "launch").call, call);
    assert.ok(!finished.calls.includes("launch"));
    assert.equal(finished.saved, port !== "record");
    assert.ok(signals.length > 0 && signals.every(signal => signal.aborted));
  }
});

test("ports keep their receiver, and later changes to an answer have no effect", async () => {
  const replies = good();
  class Ports {
    calls = 0;
    async genesisHash() { this.calls++; return DEVNET; }
    async record() { this.calls++; }
    async launch() { this.calls++; return replies.launch; }
    async discoverListing() { this.calls++; replies.launch.facts.mint = address("changed"); return replies["discover-listing"]; }
    async buy() { this.calls++; return replies.buy; }
    async sell() { this.calls++; return replies.sell; }
    async recoveryDrill() { this.calls++; return replies["recovery-drill"]; }
  }
  const ports = new Ports();
  const { recording } = await runM2Rehearsal({ runId: RUN, target: "devnet", mode: "send", now: () => START, ports: ports as unknown as M2RehearsalPorts });
  assert.deepEqual(results(recording), NAMES.map(() => "passed"));
  assert.equal(stepOf(recording, "launch").facts.mint, MINT);
  assert.equal(ports.calls, NAMES.length * 4);
});

test("a replay refuses an edited recording and never repeats its content", async () => {
  type Editable = { -readonly [Key in keyof M2Recording]: M2Recording[Key] extends readonly unknown[] ? any[] : any };
  const passed = (await rehearse()).recording;
  const stopped = (await rehearse({ answers: { buy: reply => { reply.facts.barkFeeLamports = 1n; return reply; } } })).recording;
  const edits: [M2Recording, string, (copy: Editable) => void][] = [
    [passed, "signed off", copy => { copy.signedOff = true; }],
    [passed, "sign-off removed", copy => { delete copy.signedOff; }],
    [passed, "mainnet", copy => { copy.target = "mainnet"; }],
    [passed, "relabelled", copy => { copy.label = "production"; }],
    [passed, "another schema", copy => { copy.schema = "bark.m2-rehearsal-recording.v2"; }],
    [passed, "another run", copy => { copy.runId = "devnet-e2e-20261230T0929Z"; }],
    [passed, "a dry run", copy => { copy.mode = "dry-run"; }],
    [passed, "a missing step", copy => { copy.steps.pop(); }],
    [passed, "no steps", copy => { copy.steps = null as never; }],
    [passed, "swapped steps", copy => { copy.steps.reverse(); }],
    [passed, "an extra field", copy => { copy.steps[0].endpoint = "private-value"; }],
    [passed, "an extra top field", copy => { (copy as unknown as Record<string, unknown>).endpoint = "private-value"; }],
    [passed, "a smaller amount received", copy => { copy.steps[2].facts.tokensReceived = "1"; }],
    [passed, "another mint", copy => { copy.steps[0].facts.mint = address("private-value"); }],
    [passed, "a cleared signature", copy => { copy.steps[3].facts.signature = null; }],
    [passed, "another digest", copy => { copy.steps[1].inputsSha256 = "0".repeat(64); }],
    [passed, "an unproven cluster", copy => { copy.steps[1].cluster = "unknown"; }],
    [passed, "time out of order", copy => { copy.steps[1].observedAt = "2026-12-30T09:30:00.000Z"; }],
    [passed, "time before the run", copy => { copy.steps[0].observedAt = "2026-12-30T09:29:59.999Z"; }],
    [passed, "an impossible time", copy => { copy.steps[4].observedAt = "2026-13-30T09:30:00.000Z"; }],
    [passed, "an unlisted call", copy => { copy.steps[4].call = "private-value"; }],
    [stopped, "a rewritten result", copy => { copy.steps[2].result = "passed"; copy.steps[2].reasons = []; }],
    [stopped, "a rewritten condition", copy => { copy.steps[2].conditions["zero-bark-fee"] = "held"; }],
    [stopped, "a rewritten fee", copy => { copy.steps[2].facts.barkFeeLamports = "0"; }],
    [stopped, "a step after the stop", copy => { copy.steps[3] = JSON.parse(JSON.stringify(passed.steps[3])); }],
    [stopped, "a hidden reason", copy => { copy.steps[2].reasons = []; }],
  ];
  for (const [recording, edit, change] of edits) {
    const copy = stored(recording) as Editable;
    assert.doesNotThrow(() => replayM2Rehearsal(copy));
    change(copy);
    assert.throws(() => replayM2Rehearsal(copy), (error: unknown) =>
      error instanceof TypeError && error.message.startsWith("M2 rehearsal: ") && !/private-value|mainnet|production/.test(error.message), edit);
  }
  for (const junk of [undefined, null, 1, "text", [], {}, () => {}, new Proxy(passed, {})]) assert.throws(() => replayM2Rehearsal(junk), TypeError);
});

test("the harness judge reaches the same verdict on every recorded scenario", async () => {
  // The real module, compiled here because this package does not depend on the harness. It imports nothing.
  const compiled = ts.transpileModule(repoFile("packages/harness/src/devnet-rehearsal-scenarios.ts"),
    { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText;
  const context = createContext({});
  runInContext(compiled.replace(/^export (?=const |function )/gm, ""), context);
  const judge = (given: unknown) => JSON.parse(runInContext(
    "JSON.stringify(assessDevnetRehearsal(" + JSON.stringify(RUN) + ", " + JSON.stringify(given) + "))", context)) as
    { label: string; verdicts: { scenario: string; step: string; exitCheck: string; status: string; reasons: string[] }[] };
  const listed = JSON.parse(runInContext("JSON.stringify(DEVNET_REHEARSAL_SCENARIOS)", context)) as
    { name: string; step: string; stepName: string; sends: boolean; exitCheck: { id: string; conditions: { id: string }[] } }[];

  const { recording } = await rehearse();
  const report = replayM2Rehearsal(recording);
  assert.deepEqual(report.scenarioResults.map(result => result.scenario), ["launch", "buy", "sell", "outcome-unknown-recovery"]);
  for (const result of report.scenarioResults) {
    const scenario = listed.find(row => row.name === result.scenario)!;
    const step = recording.steps.find(row => row.step === scenario.step)!;
    assert.equal(step.name, scenario.stepName);
    assert.equal(scenario.sends, true);
    assert.equal(result.exitCheck, scenario.exitCheck.id);
    assert.deepEqual(Object.keys(step.conditions), scenario.exitCheck.conditions.map(condition => condition.id));
  }
  assert.equal(judge(report.scenarioResults).label, report.label);
  // Only the listing is missing from the spec.
  assert.deepEqual(recording.steps.filter(step => step.step === null).map(step => step.name), ["discover-listing"]);

  let compared = 0;
  const outcome = fc.constantFrom("held", "held", "held", "failed", "unknown");
  await fc.assert(fc.asyncProperty(fc.constantFrom(...NAMES), fc.array(outcome, { minLength: 8, maxLength: 8 }), fc.boolean(), async (name, outcomes, whole) => {
    const run = await rehearse({ answers: { [name]: (reply: Reply) => {
      Object.keys(reply.conditions).forEach((id, at) => { reply.conditions[id] = outcomes[at]; });
      return whole ? reply : { ...reply, extra: 1 };
    } } });
    const replayed = replayM2Rehearsal(stored(run.recording));
    const verdicts = judge(replayed.scenarioResults).verdicts;
    for (const { scenario } of replayed.scenarioResults) {
      const verdict = verdicts.find(row => row.scenario === scenario)!;
      const step = run.recording.steps.find(row => row.step === verdict.step)!;
      assert.equal(verdict.status, step.result);
      if (step.call === "received") assert.deepEqual(verdict.reasons, step.reasons);
      compared++;
    }
  }), { numRuns: 60, seed: 20261230 });
  assert.ok(compared > 60);
});

test("shared steps keep the ids and names of the rehearsal script", async () => {
  const script = repoFile("scripts/frontier/devnet-e2e-rehearsal.mjs");
  const { recording } = await runM2Rehearsal({ runId: RUN, target: "devnet" });
  for (const { step, name } of recording.steps)
    if (step !== null) assert.ok(script.includes("{ id: \"" + step + "\", name: \"" + name + "\", target: \"devnet\", kind: \"send\""), name);
  const labels = [recording.label, (await runM2Rehearsal({ runId: RUN, target: "localnet" })).recording.label];
  assert.deepEqual(labels.map(label => script.includes("\"" + label + "\"")), [true, true]);
});

test("a rehearsal becomes an evidence bundle about the launched token", async () => {
  const { recording } = await rehearse({ answers: { sell: () => { throw new Error("lost"); } } });
  const asOf = START / 1000 + 60;
  const bundle = createM2RehearsalBundle(stored(recording), asOf)!;
  assert.deepEqual(bundle.subject, { kind: "token", mint: MINT });
  assert.deepEqual(bundle.entries.map(entry => [entry.method, entry.state]), [
    ["m2-rehearsal.launch", "observed"], ["m2-rehearsal.discover-listing", "observed"], ["m2-rehearsal.buy", "observed"],
    ["m2-rehearsal.sell", "unknown"], ["m2-rehearsal.recovery-drill", "unavailable"],
  ]);
  assert.deepEqual(bundle.grade.dataQuality, { observed: 3, unknown: 1, unavailable: 1 });
  assert.deepEqual(bundle.grade.coverage.map(row => row.extent), ["complete", "complete", "complete", "partial", "partial"]);
  assert.deepEqual(bundle.grade.freshness.map(row => row.ageSeconds), [58, 56, 54, 52, null]);
  assert.ok(bundle.entries.every(entry => entry.source === recording.label && entry.kind === "fact"));

  const saved = JSON.parse(serializeBundle(bundle));
  assert.equal(saved.entries[2].value.facts.tokensReceived, "9007199254740993");
  assert.equal(saved.entries[2].value.facts.signature, signature("buy"));
  assert.match(renderPlain(bundle), /^fact \| m2-rehearsal\.sell \| unknown$/m);

  // A failed step is an observation: it is known that a condition does not hold.
  const failed = await rehearse({ answers: { buy: reply => { reply.facts.barkFeeLamports = 1n; return reply; } } });
  const entry = createM2RehearsalBundle(failed.recording, asOf)!.entries[2]!;
  assert.deepEqual([entry.state, (entry.value as { result: string }).result], ["observed", "failed"]);

  const dry = await runM2Rehearsal({ runId: RUN, target: "devnet" });
  assert.equal(createM2RehearsalBundle(dry.recording, asOf), null, "no launched token, no bundle");
  assert.throws(() => createM2RehearsalBundle({ ...recording, signedOff: true }, asOf), /no recording is signed off/);
});

test("recordings and reports are frozen all the way down", async () => {
  const { recording } = await rehearse();
  let visited = 0;
  const visit = (value: unknown): void => {
    if (value === null || typeof value !== "object") return;
    visited++;
    assert.ok(Object.isFrozen(value));
    Object.values(value).forEach(visit);
  };
  visit(recording);
  visit(replayM2Rehearsal(recording));
  assert.ok(visited > 40);
});
