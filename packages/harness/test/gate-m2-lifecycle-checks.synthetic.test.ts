/** SYNTHETIC recorded facts only. No wallet, RPC or transaction bytes. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runM2Rehearsal, type M2Recording } from "@bark/evidence";
import * as harness from "../src/index.js";

const RUN = "devnet-e2e-20261230T0930Z";
const OTHER_RUN = "devnet-e2e-20261230T0931Z";
const GENESIS = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";
const script = readFileSync(new URL("../../../../scripts/frontier/devnet-e2e-rehearsal.mjs", import.meta.url), "utf8");
const wallet = /export const APPROVED_ADDRESS = "([^"]+)"/.exec(script)![1]!;
const mint = "3".repeat(44), pool = "4".repeat(44), successor = "5".repeat(44);
const signature = (suffix: string) => "3".repeat(86) + suffix;
const bought = 9_007_199_254_740_993n;
const held = "held" as const;
const consent = { "one-use-consent": held, finalized: held, "no-hard-stop": held };

async function recorded(target: "devnet" | "localnet" = "devnet", lamportsMaximum = 500_000_000n) {
  const localGenesis = "6".repeat(44);
  const saved: M2Recording[] = [];
  const run = await runM2Rehearsal({
    runId: RUN, target, localGenesis, mode: "send", now: () => Date.UTC(2026, 11, 30, 9, 30),
    ports: {
      genesisHash: async () => target === "devnet" ? GENESIS : localGenesis,
      record: async value => { saved.push(value); },
      launch: async () => ({
        conditions: { finalized: held, "expected-signers": held, "accounts-read-back": held,
          "admitted-programs": held, "no-hard-stop": held },
        facts: { mint, pool, signature: signature("A"), lamportsSpent: 20_000n, lamportsBudget: 25_000n, barkFeeLamports: 0n },
      }),
      discoverListing: async () => ({
        conditions: { listed: held, "nothing-signed": held, "no-hard-stop": held }, facts: { listedMint: mint },
      }),
      buy: async () => ({
        conditions: consent, facts: { signature: signature("B"), tokensReceived: bought, tokensMinimum: bought - 1n,
          lamportsSpent: 500_000_000n, lamportsMaximum, barkFeeLamports: 0n },
      }),
      sell: async () => ({
        conditions: consent, facts: { signature: signature("C"), tokensSold: 1n, tokensDebited: 1n,
          lamportsReceived: 10_000n, lamportsMinimum: 9_000n, barkFeeLamports: 0n },
      }),
      recoveryDrill: async () => ({
        conditions: { "dont-retry-shown": held, "expiry-proven": held, "execution-proven": held, "unsent-not-executed": held,
          "lost-response-executed": held, "no-resend": held, "fresh-consent": held, "no-hard-stop": held },
        facts: { signature: signature("F") },
      }),
    },
  });
  assert.equal(run.saved, true);
  return { recording: structuredClone(run.recording), interrupted: saved.at(-2)!,
    beforeBuy: saved[3], beforeRecovery: saved.at(-3)! };
}

function scenario(name: "preflight" | "receipt"): harness.DevnetRehearsalResult {
  const { exitCheck } = harness.DEVNET_REHEARSAL_SCENARIOS.find(row => row.name === name)!;
  return { scenario: name, runId: RUN, cluster: "devnet", mode: "send", exitCheck: exitCheck.id,
    conditions: Object.fromEntries(exitCheck.conditions.map(({ id }) => [id, held])) };
}

function evidence() {
  const planSha256 = "ab".repeat(32);
  const identity = { runId: RUN, cluster: "devnet", genesis: GENESIS, wallet, mint,
    mode: "send", planSha256, commitment: "finalized" } as const;
  const opening = 5_000_000_000n;
  let lamports = opening, tokens = 0n;
  function transaction(step: harness.M2Transaction["step"], suffix: string, slot: number, venue: string,
    debit: bigint, credit: bigint, delta: bigint, budget = debit) {
    const preLamports = String(lamports), preTokens = String(tokens);
    lamports += credit - debit;
    tokens += delta;
    return {
      ...identity, step, signature: signature(suffix), slot: String(slot), pool: venue, err: null, disposition: "matched" as const,
      preLamports, postLamports: String(lamports), preTokens, postTokens: String(tokens),
      debitLamports: String(debit), creditLamports: String(credit), tokenUnits: String(delta < 0n ? -delta : delta),
      budgetLamports: String(budget), priorityFeeLamports: "0", barkFeeLamports: "0",
    };
  }
  const transactions = [
    transaction("D5", "A", 10, pool, 20_000n, 0n, 0n, 25_000n),
    transaction("D6", "B", 11, pool, 500_000_000n, 0n, bought),
    transaction("D7", "C", 12, pool, 5_000n, 10_000n, -1n),
    transaction("D8", "D", 13, pool, 5_000n, 0n, 0n),
    transaction("post-graduation-trade", "E", 14, successor, 50_000n, 0n, 7n),
    transaction("D11", "F", 16, successor, 6_000n, 0n, 1n),
  ];
  return {
    preflight: scenario("preflight"), receipt: scenario("receipt"), planSha256, planApproved: true, barkFeeBps: 0,
    floorLamports: "2000000000", runTotalLamports: "1500000000",
    openingBalanceLamports: String(opening), closingBalanceLamports: String(lamports), transactions,
    graduation: {
      status: "verified", signature: signature("D"), label: "devnet-scaled: not Config A",
      scaledQuoteTargetLamports: "400000000", reachedLamports: "400000000", successorPool: successor,
      successorOwnerVerified: true, programAdmitted: true,
      expectedDepositLamports: "390000000", depositLamports: "390000000", expectedDepositTokens: "40", depositTokens: "40",
    },
    postGraduationTrade: { status: "verified", signature: signature("E"), side: "buy", oneUseConsent: true,
      amountIn: "50000", amountOut: "7", minimumOut: "7" },
    claim: { ...identity, step: "D10", slot: "15", pool: successor, status: "observed", source: "creator",
      amount: "0", action: "none", signature: null },
  } satisfies harness.M2LifecycleEvidence;
}

test("the public gate requires verified graduation and an observed claim", async () => {
  const { recording } = await recorded();
  const assess = (value?: harness.M2LifecycleEvidence) => harness.assessM2Lifecycle(RUN, recording, value);
  assert.equal(assess().status, "not-recorded");
  for (const field of ["graduation", "postGraduationTrade", "claim"] as const) {
    const missing = evidence();
    Reflect.deleteProperty(missing, field);
    assert.equal(assess(missing).allPassed, false, field);
    assert.equal(assess(missing).status, "not-recorded");
    for (const status of ["unknown", "unsupported", "failed", "unavailable", "stale", "partial", "not-run", "evicted"]) {
      const altered = evidence();
      Reflect.set(altered[field], "status", status);
      const report = assess(altered);
      assert.equal(report.allPassed, false, field + " " + status);
      assert.equal(report.status, status === "failed" ? "failed" : status === "not-run" ? "not-recorded" : "unknown");
      assert.ok(report.reason?.endsWith(" " + status));
    }
  }
  assert.equal(assess(evidence()).allPassed, true);
});

type Proof = ReturnType<typeof evidence>;
function refuses(recording: M2Recording, edit: (data: Proof) => void, label: string) {
  const data = evidence();
  edit(data);
  const result = harness.assessM2Lifecycle(RUN, recording, data);
  assert.equal(result.allPassed, false, label);
  assert.notEqual(result.status, "passed", label);
  assert.ok(result.reason, label);
  assert.equal(result.signOff.status, "pending");
  return result;
}

for (const later of ["not-run", null] as const) {
  test(`D8 failure survives truncated receipts and ${later} later stages`, async () => {
    const { recording } = await recorded();
    const result = refuses(recording, data => {
      data.transactions.length = 3; // Only D5 through D7 landed.
      Reflect.set(data.graduation, "status", "failed");
      for (const stage of ["postGraduationTrade", "claim"])
        Reflect.set(data, stage, later === null ? null : { status: later });
    }, "failed graduation");
    assert.equal(result.status, "failed");
    assert.equal(result.reason, "D8 graduation failed");
  });
}

test("unfinished recovery never masks a recorded stage failure", async () => {
  const { interrupted } = await recorded();
  for (const [stage, reason] of [
    ["graduation", "D8 graduation failed"],
    ["postGraduationTrade", "Post-graduation trade failed"],
    ["claim", "D10 claim failed"],
  ] as const) {
    const result = refuses(interrupted, data => { Reflect.set(data, stage, { status: "failed" }); }, stage);
    assert.equal(result.status, "failed", stage);
    assert.equal(result.reason, reason);
  }
});

test("a failed D9 takes precedence over an unknown D0", async () => {
  const { recording } = await recorded();
  const result = refuses(recording, data => {
    Reflect.set(data.preflight.conditions, "cluster", "unknown");
    Reflect.set(data.receipt.conditions, "all-matched", "failed");
  }, "receipt failure");
  assert.equal(result.status, "failed");
  assert.equal(result.reason, "D9 all-matched: failed");
});

test("a failed D0 survives a stop before the buy", async () => {
  const { beforeBuy } = await recorded();
  const result = refuses(beforeBuy, data => {
    Reflect.set(data.preflight.conditions, "balance-cap", "failed");
    Reflect.deleteProperty(data, "receipt");
  }, "preflight failure");
  assert.equal(result.status, "failed");
  assert.equal(result.reason, "D0 balance-cap: failed");
});

for (const [run, claim] of [["beforeRecovery", null], ["beforeRecovery", "not-run"], ["recording", null]] as const) {
  test(`D9 failure survives D10 ${claim} in ${run}`, async () => {
    const result = refuses((await recorded())[run], data => {
      Reflect.set(data.receipt.conditions, "all-matched", "failed");
      Reflect.set(data, "claim", claim === null ? null : { status: claim });
      if (run === "beforeRecovery") data.transactions.pop();
    }, "receipt failure");
    assert.equal(result.status, "failed");
    assert.equal(result.reason, "D9 all-matched: failed");
  });
}

test("D9 reports the failed condition after an unknown condition", async () => {
  const { recording } = await recorded();
  const result = refuses(recording, data => {
    Reflect.set(data.receipt.conditions, "all-fetched", "unknown");
    Reflect.set(data.receipt.conditions, "all-matched", "failed");
  }, "mixed receipt conditions");
  assert.equal(result.status, "failed");
  assert.equal(result.reason, "D9 all-matched: failed");
});

test("an unmatched D8 receipt outranks an unknown D5 receipt", async () => {
  const { recording } = await recorded();
  const result = refuses(recording, data => {
    Reflect.set(data.transactions[0], "disposition", "unknown");
    Reflect.set(data.transactions[3], "disposition", "unmatched");
  }, "unmatched receipt");
  assert.equal(result.status, "failed");
  assert.equal(result.reason, "D8 unmatched");
});

test("replay stays unsigned across a restart and a later partial read", async () => {
  const { recording, interrupted } = await recorded();
  const proof = evidence();
  const result = harness.assessM2Lifecycle(RUN, recording, proof);
  assert.deepEqual(result, {
    label: "devnet rehearsal: not production, not qualification evidence", runId: RUN,
    status: "passed", allPassed: true, reason: null, signOff: { by: "Charlie", status: "pending" },
  });
  assert.ok(Object.isFrozen(result) && Object.isFrozen(result.signOff));
  assert.equal(Reflect.set(result.signOff, "status", "approved"), false);
  assert.equal(harness.assessM2Lifecycle(RUN, interrupted, proof).status, "unknown");
  const persisted = JSON.parse(JSON.stringify({ recording, proof }));
  assert.deepEqual(harness.assessM2Lifecycle(RUN, persisted.recording, persisted.proof), result);
  proof.transactions.pop();
  assert.equal(harness.assessM2Lifecycle(RUN, recording, proof).allPassed, false);
  assert.equal(result.allPassed, true);
  assert.equal(JSON.stringify(result).includes(signature("D")), false);
});

test("v1 replay and both legacy exit checks remain mandatory", async () => {
  const { recording } = await recorded();
  const local = await recorded("localnet");
  const dry = await runM2Rehearsal({ runId: RUN, target: "devnet" });
  for (const other of [local.recording, dry.recording, null, {}, { ...recording, signedOff: true }])
    assert.equal(harness.assessM2Lifecycle(RUN, other, evidence()).allPassed, false);
  assert.equal(harness.assessM2Lifecycle(OTHER_RUN, recording, evidence()).allPassed, false);
  for (const step of recording.steps) {
    const changed = structuredClone(recording);
    Reflect.set(changed.steps.find(row => row.name === step.name)!, "result", "failed");
    assert.equal(harness.assessM2Lifecycle(RUN, changed, evidence()).allPassed, false, step.name);
  }
  for (const name of ["preflight", "receipt"] as const) {
    for (const condition of Object.keys(scenario(name).conditions)) {
      for (const outcome of ["failed", "unknown"] as const) {
        const status = refuses(recording, data => { Reflect.set(data[name].conditions, condition, outcome); }, condition);
        assert.equal(status.status, outcome);
      }
    }
    for (const change of [{ runId: OTHER_RUN }, { exitCheck: "unrelated" }, { cluster: "localnet" }, { mode: "dry-run" }])
      refuses(recording, data => { Object.assign(data[name], change); }, name);
  }
  refuses(recording, data => { [data.preflight, data.receipt] = [data.receipt, data.preflight]; }, "interchanged checks");
});

test("every signed operation and the claim bind to one devnet wallet and plan", async () => {
  const { recording } = await recorded();
  for (let i = 0; i <= 6; i++) {
    for (const change of [
      { runId: OTHER_RUN }, { cluster: "localnet" }, { mode: "dry-run" }, { genesis: pool },
      { wallet: mint }, { wallet: wallet.slice(0, 4) + "3".repeat(wallet.length - 6) + wallet.slice(-2) },
      { planSha256: "cd".repeat(32) }, { mint: wallet }, { pool: mint }, { commitment: "confirmed" }, { slot: "0" },
      { step: "D9" }, { signature: signature("G") }, { synthetic: true },
    ]) refuses(recording, data => { Object.assign(data.transactions[i] ?? data.claim, change); }, i + " " + Object.keys(change)[0]);
  }
  for (const i of [0, 1, 2, 3, 4, 5]) {
    for (const change of [{ disposition: "unknown" }, { err: "landed-failed" }, { barkFeeLamports: "1" }])
      refuses(recording, data => { Object.assign(data.transactions[i], change); }, i + " " + Object.keys(change)[0]);
  }
});

test("signature reuse, malformed identities and receipt reordering fail closed", async () => {
  const { recording } = await recorded();
  for (const field of ["graduation", "postGraduationTrade"] as const) {
    const i = field === "graduation" ? 3 : 4;
    for (const replacement of ["", "1".repeat(64), "z".repeat(88), "0".repeat(87), mint, "2".repeat(89),
      ...evidence().transactions.filter((_, n) => n !== i).map(row => row.signature)]) {
      refuses(recording, data => { data.transactions[i].signature = data[field].signature = replacement; }, field);
    }
  }
  for (let i = 1; i < 6; i++) {
    refuses(recording, ({ transactions: t }) => { [t[i - 1], t[i]] = [t[i], t[i - 1]]; }, "swapped operations");
    refuses(recording, ({ transactions: t }) => { t[i].slot = t[i - 1].slot; }, "reused slot");
  }
  refuses(recording, data => { data.claim.slot = "13"; }, "stale claim");
  refuses(recording, data => { data.claim.slot = "17"; }, "claim after recovery");
  refuses(recording, data => { data.transactions.push(structuredClone(data.transactions[2])); }, "additional receipt");
});

test("graduation requires the scaled target, exact deposits and a distinct successor", async () => {
  const { recording } = await recorded();
  for (const change of [
    { label: "Config A" }, { scaledQuoteTargetLamports: "0" }, { reachedLamports: "399999999" },
    { scaledQuoteTargetLamports: "500000001", reachedLamports: "500000001" }, { reachedLamports: "499995001" },
    { successorOwnerVerified: false }, { programAdmitted: false }, { depositLamports: "389999999" },
    { depositTokens: "41" }, { expectedDepositTokens: "0", depositTokens: "0" },
    { expectedDepositLamports: "400000001", depositLamports: "400000001" },
  ]) refuses(recording, data => { Object.assign(data.graduation, change); }, Object.keys(change)[0]);
  for (const address of [pool, mint, wallet, "1".repeat(32), "short"]) {
    refuses(recording, data => {
      data.graduation.successorPool = data.transactions[4].pool = data.transactions[5].pool = data.claim.pool = address;
    }, "invalid successor");
  }
  refuses(recording, data => { data.transactions[4].pool = pool; }, "trade on old curve");
  const exact = evidence();
  exact.graduation.reachedLamports = "499995000";
  assert.equal(harness.assessM2Lifecycle(RUN, recording, exact).allPassed, true);
});

test("post-graduation quotes and the zero Bark claim require observed facts", async () => {
  const { recording } = await recorded();
  for (const change of [{ amountIn: "49999" }, { amountOut: "6" }, { minimumOut: "8" }, { oneUseConsent: false },
    { side: "sell" }, { side: "other" }, { signature: signature("H") }])
    refuses(recording, data => { Object.assign(data.postGraduationTrade, change); }, Object.keys(change)[0]);
  for (const change of [{ source: "unknown" }, { amount: null }, { amount: "1" }, { amount: 0 }, { action: "send" },
    { signature: signature("H") }, { status: "verified" }, { amount: "-0" }, { amount: "00" }])
    refuses(recording, data => { Object.assign(data.claim, change); }, Object.keys(change)[0]);
  const sold = evidence();
  Object.assign(sold.postGraduationTrade, { side: "sell", amountIn: "7", amountOut: "70000" });
  const [, , , , trade, recovery] = sold.transactions;
  trade.creditLamports = "70000";
  trade.postTokens = recovery.preTokens = String(bought - 8n);
  recovery.postTokens = String(bought - 7n);
  trade.postLamports = recovery.preLamports = String(BigInt(trade.postLamports) + 70_000n);
  recovery.postLamports = sold.closingBalanceLamports = String(BigInt(recovery.postLamports) + 70_000n);
  Reflect.set(sold.claim, "source", "beneficiary");
  assert.equal(harness.assessM2Lifecycle(RUN, recording, sold).allPassed, true);
});

function shiftBalances(data: Proof, delta: bigint, from = 0) {
  for (const [i, row] of data.transactions.entries()) {
    if (i >= from) row.preLamports = String(BigInt(row.preLamports) + delta);
    if (i >= from - 1) row.postLamports = String(BigInt(row.postLamports) + delta);
  }
  if (from === 0) data.openingBalanceLamports = String(BigInt(data.openingBalanceLamports) + delta);
  data.closingBalanceLamports = String(BigInt(data.closingBalanceLamports) + delta);
}

test("D6 rejects a quote one lamport over budget", async () => {
  const { recording } = await recorded("devnet", 500_000_001n);
  const result = harness.assessM2Lifecycle(RUN, recording, evidence());
  assert.equal(result.status, "failed");
  assert.equal(result.reason, "D6 quote exceeds its budget");
  assert.equal(result.allPassed, false);
});

test("wallet limits apply to gross commitments before credits", async () => {
  const { recording } = await recorded();
  const boundary = evidence();
  shiftBalances(boundary, 5_000_000_000n);
  boundary.transactions[1].priorityFeeLamports = "10000000";
  boundary.floorLamports = "8500000000";
  assert.equal(harness.assessM2Lifecycle(RUN, recording, boundary).allPassed, true);
  shiftBalances(boundary, 1n);
  assert.equal(harness.assessM2Lifecycle(RUN, recording, boundary).allPassed, false);
  for (const change of [{ runTotalLamports: "1500000001" }, { floorLamports: "1999999999" },
    { floorLamports: "3500000001" }, { barkFeeBps: 1 }, { planApproved: false }])
    refuses(recording, data => { Object.assign(data, change); }, Object.keys(change)[0]);
  refuses(recording, data => { data.transactions[1].priorityFeeLamports = "10000001"; }, "priority cap");
  refuses(recording, data => { data.transactions[1].budgetLamports = "500000001"; }, "transaction cap");
  refuses(recording, data => { data.transactions[1].budgetLamports = "499999999"; }, "over budget");
  const tight = evidence();
  tight.runTotalLamports = "500091000";
  assert.equal(harness.assessM2Lifecycle(RUN, recording, tight).allPassed, true);
  tight.runTotalLamports = "500090999";
  assert.equal(harness.assessM2Lifecycle(RUN, recording, tight).allPassed, false);
});

test("one-unit discrepancies fail even above the safe integer range", async () => {
  const { recording } = await recorded();
  for (let i = 0; i < 6; i++) {
    for (const field of ["preLamports", "postLamports", "preTokens", "postTokens",
      "debitLamports", "creditLamports", "tokenUnits"] as const) {
      refuses(recording, data => {
        const row = data.transactions[i];
        row[field] = String(BigInt(row[field]) + 1n);
      }, i + " " + field);
    }
  }
  refuses(recording, data => { data.closingBalanceLamports = String(BigInt(data.closingBalanceLamports) + 1n); }, "closeout");
  // Even a perfectly balanced replacement must agree with the recorded driver.
  for (const i of [0, 1, 2]) {
    refuses(recording, data => {
      const row = data.transactions[i];
      if (i === 2) row.creditLamports = String(BigInt(row.creditLamports) + 1n);
      else row.debitLamports = String(BigInt(row.debitLamports) - 1n);
      shiftBalances(data, 1n, i + 1);
    }, "rewritten driver amount " + i);
  }
  refuses(recording, data => {
    data.transactions[1].tokenUnits = String(bought - 1n);
    for (const [i, row] of data.transactions.entries()) {
      if (i > 1) row.preTokens = String(BigInt(row.preTokens) - 1n);
      if (i >= 1) row.postTokens = String(BigInt(row.postTokens) - 1n);
    }
  }, "rewritten buy");
  for (const value of ["", null, 0, "0.0", "00", "-1", "+0", "0 ", "0e1", "18446744073709551616", "1".repeat(10000)]) {
    refuses(recording, data => { Reflect.set(data.transactions[2], "priorityFeeLamports", value); }, "invalid u64");
  }
});

test("no omitted field or unlisted attestation can pass", async () => {
  const { recording } = await recorded();
  const parts = (data: Proof) => [data, data.graduation, data.postGraduationTrade, data.claim, data.transactions[0]];
  for (const [i, object] of parts(evidence()).entries()) {
    for (const name of Object.keys(object))
      refuses(recording, data => { Reflect.deleteProperty(parts(data)[i], name); }, "missing " + name);
    refuses(recording, data => { Reflect.set(parts(data)[i], "signedOff", true); }, "unexpected field");
  }
});

test("malformed evidence cannot execute readers or substitute an array view", async () => {
  const { recording } = await recorded();
  let calls = 0;
  const unexpected = (): never => { calls++; throw new Error("SYNTHETIC private marker"); };
  for (const edit of [
    (data: Proof) => Object.defineProperty(data.claim, "amount", { get: unexpected }),
    (data: Proof) => Object.defineProperty(data.transactions, "0", { get: unexpected }),
    (data: Proof) => Object.defineProperty(data.transactions, Symbol.iterator, { value: unexpected }),
    (data: Proof) => Object.setPrototypeOf(data.transactions, { get length() { return unexpected(); } }),
    (data: Proof) => { data.transactions = new Proxy(data.transactions, { get: unexpected, ownKeys: unexpected }); },
    (data: Proof) => { data.transactions[0] = new Proxy(data.transactions[0], { getPrototypeOf: unexpected }); },
    (data: Proof) => { delete data.transactions[1]; },
    (data: Proof) => { data.transactions.length = 2 ** 32 - 1; },
    (data: Proof) => Object.defineProperty(data, "extra", { value: true }),
    (data: Proof) => Reflect.set(data, "cycle", data),
    (data: Proof) => { delete (data.graduation as Partial<Proof["graduation"]>).status;
      Object.setPrototypeOf(data.graduation, { status: "verified" }); },
  ]) {
    const result = refuses(recording, edit, "hostile proof");
    assert.ok(!JSON.stringify(result).includes("private marker"));
  }
  const proxy = new Proxy(recording.steps, { get: unexpected, ownKeys: unexpected });
  assert.equal(harness.assessM2Lifecycle(RUN, { ...recording, steps: proxy }, evidence()).allPassed, false);
  assert.equal(calls, 0);
});

test("a full-cycle recording is refused instead of judged by the v1 rules", async t => {
  const options = { cycle: "full-launch", runId: RUN, target: "devnet" } as const;
  const { recording } = await runM2Rehearsal(options);
  if (String(recording.schema) !== "bark.m2-full-launch-cycle.v1") return t.skip("the full-cycle API is not on this trunk");
  const result = harness.assessM2Lifecycle(RUN, recording);
  assert.equal(result.allPassed, false);
  assert.equal(result.status, "unknown");
  assert.equal(result.reason, "A full-cycle recording is not a v1 recording");
});
