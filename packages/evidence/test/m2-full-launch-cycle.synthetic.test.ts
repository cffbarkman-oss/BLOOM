/** Synthetic rehearsal only. No wallet, network, signatures or funds. */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { isDeepStrictEqual } from "node:util";
import {
  createM2RehearsalBundle, replayM2Rehearsal, runM2Rehearsal, serializeBundle,
  type M2ClaimRead, type M2CycleInput, type M2CycleName, type M2CyclePlan, type M2CyclePorts,
  type M2CycleReceipt, type M2CycleRecording, type M2FullLaunchOptions,
} from "../src/index.js";

const RUN = "devnet-e2e-20261230T1000Z";
const START = Date.parse("2026-12-30T10:00:00.000Z");
const DEVNET = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";
const LOCAL = "1".repeat(31) + "2";
const MINT = "1".repeat(31) + "3";
const CURVE = "1".repeat(31) + "4";
const SUCCESSOR = "1".repeat(31) + "5";
const LARGE = 9_007_199_254_740_993n;
const NAMES: M2CycleName[] = ["create", "curve-trade", "graduate", "post-graduation-trade", "claim"];
const TX = NAMES.slice(0, 4);
const hash = (value: string) => createHash("sha256").update(value).digest("hex");
const stored = <T>(value: T): T => JSON.parse(JSON.stringify(value));
const scaled = { approved: true, disclosure: "devnet-scaled: not Config A", scaledQuoteTargetLamports: 500_000_000n };
const plan: M2CyclePlan = { approvedSha256: hash("synthetic plan"), barkFeeBps: 0, graduation: scaled };
const base = { cycle: "full-launch", runId: RUN, target: "devnet" } as const;

function binding({ cluster, genesis, inputsSha256 }: M2CycleInput) {
  return { cluster, genesis, inputsSha256 };
}

function receipt(input: M2CycleInput): M2CycleReceipt {
  const conditions = { finalized: "held", "receipt-matched": "held", "no-hard-stop": "held" } as const;
  const facts = {
    signatureSha256: hash(input.step), slot: LARGE + BigInt(NAMES.indexOf(input.step)),
    lamportsSpent: 375_000_000n, barkFeeLamports: 0n,
  };
  if (input.step === "create") return {
    ...binding(input),
    conditions: { ...conditions, "expected-signers": "held", "admitted-programs": "held", "accounts-read-back": "held" },
    facts: { ...facts, mint: MINT, pool: CURVE, lamportsBudget: 375_000_000n },
  };
  if (input.step === "graduate") return {
    ...binding(input), conditions: { ...conditions, "successor-owner": "held", "admitted-programs": "held" },
    facts: { ...facts, successorPool: SUCCESSOR, quoteRaisedLamports: 500_000_000n, lamportsBudget: 400_000_000n,
      depositLamports: 300_000_000n, expectedDepositLamports: 300_000_000n },
  };
  return {
    ...binding(input), conditions: { ...conditions, "one-use-consent": "held" },
    facts: { ...facts, tokensReceived: LARGE, tokensMinimum: LARGE, lamportsMaximum: 500_000_000n },
  };
}

function claim(input: M2CycleInput): M2ClaimRead {
  return { ...binding(input), conditions: { "receipts-matched": "held", "nothing-signed": "held", "no-hard-stop": "held" },
    facts: { slot: LARGE + 4n, claimableLamports: 0n } };
}

function rehearsal(initial: M2CycleRecording | null = null) {
  const calls: string[] = [], inputs: M2CycleInput[] = [], writes: M2CycleRecording[] = [];
  let durable = initial;
  const ports: M2CyclePorts = {
    genesisHash: async () => DEVNET,
    record: async (next, expected) => {
      if (!isDeepStrictEqual(expected, durable)) return false;
      durable = stored(next);
      writes.push(next);
      return true;
    },
    dispatch: async input => {
      calls.push(input.step);
      inputs.push(input);
      return receipt(input);
    },
    status: async input => {
      calls.push("status " + input.step);
      return receipt(input);
    },
    readClaim: async input => {
      calls.push("read claim");
      inputs.push(input);
      return claim(input);
    },
  };
  const run = (options: Partial<M2FullLaunchOptions> = {}, replace: Partial<M2CyclePorts> = {}) =>
    runM2Rehearsal({ ...base, plan, mode: "send", now: () => START, ...options, ports: { ...ports, ...replace } });
  return { run, ports, calls, inputs, writes, durable: () => durable! };
}

test("legacy recording bytes and replay stay pinned while both modes default to dry", async () => {
  const classic = await runM2Rehearsal({ runId: RUN, target: "devnet" });
  // Digests from the unmodified driver at 0a928842a.
  assert.equal(hash(JSON.stringify(classic.recording)), "f63e20694e512f3c1f3d116781ce5c8f73c83e8b61e18731f3474f2b9eeb9be8");
  assert.equal(hash(JSON.stringify(replayM2Rehearsal(stored(classic.recording)))), "7735a352b2477f03266772352da05b8afa9f7a407605af827a61c36b2004b6db");
  const touched = () => assert.fail("dry run touched a port");
  const dry = await runM2Rehearsal({ ...base, now: touched, ports: new Proxy({} as M2CyclePorts, { ownKeys: touched, get: touched }) });
  assert.equal(dry.saved, false);
  assert.deepEqual(dry.recording.steps.map(s => [s.name, s.call]), NAMES.map(name => [name, "dry-run"]));
  assert.equal(replayM2Rehearsal(stored(dry.recording)).status, "dry-run");
  assert.equal(createM2RehearsalBundle(dry.recording, START / 1000), null);
  const sim = rehearsal();
  for (const resume of [dry.recording, classic.recording, null, undefined]) await assert.rejects(sim.run({ resume }), TypeError);
  assert.deepEqual(sim.calls, []);
});

test("full cycle binds the successor, exact amounts and zero claim through public evidence", async () => {
  const sim = rehearsal();
  const { recording, saved, stop } = await sim.run();
  assert.deepEqual([saved, stop, recording.signedOff, recording.plan?.barkFeeBps], [true, null, false, 0]);
  assert.deepEqual(sim.calls, [...TX, "read claim"]);
  assert.deepEqual(sim.inputs.map(i => [i.mint, i.pool]), [
    [null, null], [MINT, CURVE], [MINT, CURVE], [MINT, SUCCESSOR], [MINT, SUCCESSOR],
  ]);
  assert.deepEqual(sim.inputs.map(i => i.inputsSha256), recording.steps.map(s => s.inputsSha256));
  assert.equal(new Set(sim.inputs.map(i => i.inputsSha256)).size, 5);
  assert.ok(sim.inputs.every(i => Object.isFrozen(i) && Object.isFrozen(i.plan.graduation)));
  assert.equal(sim.writes.length, 10);
  assert.deepEqual(sim.durable(), recording);
  const report = replayM2Rehearsal(stored(recording));
  assert.equal(report.status, "all-steps-passed");
  assert.deepEqual(report.signOff, { by: "Charlie", status: "pending" });
  assert.deepEqual(report.steps.map(s => [s.name, s.result]), NAMES.map(name => [name, "passed"]));
  assert.match(report.text, /Nothing to claim\. No claim transaction was sent\./);
  assert.match(report.text, /devnet-scaled: not Config A/);
  const bundle = createM2RehearsalBundle(stored(recording), START / 1000)!;
  assert.equal(bundle.subject.kind, "token");
  assert.deepEqual(bundle.entries.map(e => e.method), NAMES.map(name => "m2-rehearsal." + name));
  assert.equal(bundle.grade.dataQuality.observed, 5);
  assert.ok(bundle.entries.every(e => e.source?.includes(scaled.disclosure)));
  const facts = JSON.parse(serializeBundle(bundle)).entries.map((e: { value: { facts: unknown } }) => e.value.facts);
  assert.equal(facts[3].tokensReceived, String(LARGE));
  assert.equal(facts[4].claimableLamports, "0");
  assert.ok(!("signatureSha256" in facts[4]));
});

test("every crash cut reconciles the entire dispatched prefix before resuming", async () => {
  const first = rehearsal();
  await first.run();
  assert.equal(first.writes.length, 10);
  for (const [index, checkpoint] of first.writes.entries()) {
    const at = Math.floor(index / 2);
    const started = index % 2 === 0;
    const replay = replayM2Rehearsal(stored(checkpoint));
    assert.equal(replay.steps[at]!.call, started ? "started" : "received");
    assert.equal(replay.steps[at]!.result, started ? "unknown" : "passed");
    const resume = stored(checkpoint);
    const sim = rehearsal(resume);
    const resumed = await sim.run({ resume });
    assert.equal(resumed.stop, null);
    assert.deepEqual(sim.calls, [
      ...TX.slice(0, at + 1).map(name => "status " + name), ...TX.slice(at + 1),
      ...(index === 9 ? [] : ["read claim"]),
    ]);
    if (at === 2) assert.deepEqual(sim.calls.slice(3), ["post-graduation-trade", "read claim"]);
    assert.equal(replayM2Rehearsal(stored(resumed.recording)).status, "all-steps-passed");
    assert.deepEqual(resumed.recording.steps.slice(0, at), checkpoint.steps.slice(0, at));
    assert.equal(resumed.recording.steps[at]!.call, started && at < 4 ? "reconciled" : "received");
  }
});

test("unknown dispatch stays blocked across restarts until read-only confirmation", async () => {
  const sim = rehearsal();
  const lost = await sim.run({}, { dispatch: async input => {
    const reply = await sim.ports.dispatch(input, new AbortController().signal);
    if (input.step === "graduate") throw new Error("private diagnostic");
    return reply;
  } });
  assert.equal(lost.stop, "unknown");
  assert.equal(lost.recording.steps[2]!.call, "rejected");
  assert.doesNotMatch(JSON.stringify(lost.recording), /private diagnostic/);
  assert.match(replayM2Rehearsal(stored(lost.recording)).text, /Outcome unknown\. Don't retry\./);
  const bundle = createM2RehearsalBundle(lost.recording, START / 1000)!;
  assert.deepEqual(bundle.entries.map(e => e.state), ["observed", "observed", "unknown", "unavailable", "unavailable"]);
  const resume = sim.durable();
  const read = rehearsal(resume);
  for (const outcome of ["missing", "reject", "partial", "wrong-cluster", "wrong-genesis", "wrong-input", "unfinalized"]) {
    read.calls.length = 0;
    const held = await read.run({ resume }, { status: async (input, signal) => {
      const answer = await read.ports.status(input, signal);
      if (input.step !== "graduate") return answer;
      switch (outcome) {
        case "reject": throw new Error("offline");
        case "partial": return { ...answer, facts: { signatureSha256: hash(input.step) } };
        case "wrong-cluster": return { ...answer, cluster: "localnet" };
        case "wrong-genesis": return { ...answer, genesis: LOCAL };
        case "wrong-input": return { ...answer, inputsSha256: hash("unrelated") };
        case "unfinalized": return { ...answer, conditions: { ...answer.conditions, finalized: "unknown" } };
        default: return undefined as never;
      }
    } });
    assert.equal(held.stop, "reconciliation-unknown", outcome);
    assert.deepEqual(held.recording, resume);
    assert.deepEqual(read.calls, TX.slice(0, 3).map(name => "status " + name));
    assert.equal(read.writes.length, 0);
  }
  read.calls.length = 0;
  const resolved = await read.run({ resume });
  assert.equal(resolved.recording.steps[2]!.call, "reconciled");
  assert.deepEqual(read.calls, ["status create", "status curve-trade", "status graduate", "post-graduation-trade", "read claim"]);
});

test("a failed fee check still requires read-only finality confirmation", async () => {
  const sim = rehearsal();
  const withFee = (answer: M2CycleReceipt, finalized: "unknown" | "held"): M2CycleReceipt => ({
    ...answer, conditions: { ...answer.conditions, finalized }, facts: { ...answer.facts, barkFeeLamports: 1n },
  });
  const first = await sim.run({}, { dispatch: async (input, signal) => {
    const answer = await sim.ports.dispatch(input, signal);
    return input.step === "curve-trade" ? withFee(answer, "unknown") : answer;
  } });
  assert.deepEqual(sim.calls, ["create", "curve-trade"]);
  assert.equal(first.stop, "unknown");
  const report = replayM2Rehearsal(sim.durable());
  assert.match(report.text, /Outcome unknown\. Don't retry\./);
  assert.deepEqual(report.stoppedAt?.reasons, ["finalized: unknown", "zero-bark-fee: failed"]);
  const bundle = createM2RehearsalBundle(first.recording, START / 1000)!;
  assert.equal(bundle.grade.coverage[1]!.extent, "partial");
  assert.deepEqual(bundle.entries.map(e => e.state), ["observed", "observed", "unavailable", "unavailable", "unavailable"]);

  for (const finalized of ["unknown", "held"] as const) {
    sim.calls.length = 0;
    const resumed = await sim.run({ resume: sim.durable() }, { status: async (input, signal) => {
      const answer = await sim.ports.status(input, signal);
      return input.step === "curve-trade" ? withFee(answer, finalized) : answer;
    } });
    assert.deepEqual(sim.calls, ["status create", "status curve-trade"]);
    assert.equal(resumed.stop, finalized === "unknown" ? "reconciliation-unknown" : "failed");
    const replay = replayM2Rehearsal(sim.durable());
    assert.equal(replay.stoppedAt?.conditions.finalized, finalized);
    assert.equal(replay.stoppedAt?.result, "failed");
    assert.equal(replay.text.includes("Outcome unknown. Don't retry."), finalized === "unknown");
  }
});

test("localnet cannot supply devnet evidence or cross a validator reset", async () => {
  const sim = rehearsal();
  const local = { target: "localnet", localGenesis: LOCAL } as const;
  const { recording } = await sim.run(local, { genesisHash: async () => LOCAL });
  const report = replayM2Rehearsal(stored(recording));
  assert.equal(report.status, "all-steps-passed");
  assert.ok(report.steps.every(s => s.cluster === "localnet"));
  assert.match(report.label, /localnet rehearsal: synthetic/);
  assert.deepEqual(report.scenarioResults, []);
  const bundle = createM2RehearsalBundle(recording, START / 1000)!;
  assert.ok(bundle.entries.every(e => e.source?.startsWith("localnet rehearsal: synthetic")));
  const resume = stored(sim.writes[5]!);
  const retry = rehearsal(resume);
  await assert.rejects(retry.run({ resume }), TypeError);
  await assert.rejects(retry.run({ resume, ...local, localGenesis: MINT }), TypeError);
  await assert.rejects(retry.run({ ...local, localGenesis: DEVNET }), TypeError);
  await assert.rejects(retry.run({ ...local, localGenesis: undefined }), TypeError);
  const mismatch = await retry.run({ resume, ...local });
  assert.equal(mismatch.stop, "cluster-not-verified");
  assert.deepEqual(retry.calls, []);
  assert.throws(() => replayM2Rehearsal({ ...resume, target: "devnet", genesis: DEVNET }), TypeError);
  const drift = rehearsal();
  let reads = 0;
  const stopped = await drift.run({}, { genesisHash: async () => ++reads === 3 ? LOCAL : DEVNET });
  assert.equal(stopped.stop, "cluster-not-verified");
  assert.deepEqual(drift.calls, ["create", "curve-trade"]);
  assert.equal(stopped.recording.steps[2]!.cluster, "unknown");
});

test("graduation requires both approval and exact disclosure within the scaled limit", async () => {
  for (const graduation of [
    null, undefined, { ...scaled, approved: false }, { ...scaled, approved: 1 as never },
    { ...scaled, disclosure: "Config A" }, { ...scaled, scaledQuoteTargetLamports: 0n },
    { ...scaled, scaledQuoteTargetLamports: 500_000_001n }, { ...scaled, scaledQuoteTargetLamports: 1 as never },
  ]) {
    const sim = rehearsal();
    const result = await sim.run({ plan: { ...plan, graduation } });
    assert.equal(result.stop, "unsupported");
    const report = replayM2Rehearsal(stored(result.recording));
    assert.equal(report.status, "stopped");
    assert.equal(report.stoppedAt?.result, "unsupported");
    assert.equal(report.stoppedAt?.name, "graduate");
    assert.deepEqual(sim.calls, ["create", "curve-trade", "read claim"]);
    assert.equal(report.steps[3]!.result, "not-run");
    assert.equal(report.steps[4]!.result, "passed");
    assert.equal(sim.inputs[2]!.pool, CURVE);
    const interrupted = rehearsal(sim.writes[4]!);
    const resumed = await interrupted.run({ resume: interrupted.durable(), plan: { ...plan, graduation } });
    assert.equal(resumed.stop, "unsupported");
    assert.deepEqual(interrupted.calls, ["status create", "status curve-trade", "read claim"]);
    assert.equal(createM2RehearsalBundle(result.recording, START / 1000)!.entries[2]!.state, "unavailable");
    await assert.rejects(sim.run({ resume: sim.durable() }), TypeError);
  }
  const bad = rehearsal();
  for (const value of [undefined, { ...plan, approvedSha256: "" }, { ...plan, barkFeeBps: 1 as never }]) {
    await assert.rejects(bad.run({ plan: value }), TypeError);
  }
  assert.deepEqual(bad.calls, []);
});

test("one unit breaks quote, deposit, fee and cumulative caps", async () => {
  for (const [at, patch, condition] of [
    [0, { lamportsSpent: 375_000_001n }, "within-budget"],
    [0, { lamportsBudget: 500_000_001n }, "within-caps"],
    [0, { pool: MINT }, "distinct-accounts"],
    [1, { tokensReceived: LARGE - 1n }, "minimum-received"],
    [1, { barkFeeLamports: 1n }, "zero-bark-fee"],
    [2, { quoteRaisedLamports: 499_999_999n }, "scaled-target"],
    [2, { depositLamports: 300_000_001n }, "planned-deposit"],
    [2, { successorPool: CURVE }, "new-pool"],
    [2, { barkFeeLamports: 1n }, "zero-bark-fee"],
    [2, { slot: LARGE }, "ordered-slot"],
    [3, { lamportsSpent: 375_000_001n }, "within-caps"],
    [3, { lamportsMaximum: 374_999_999n }, "within-quoted-maximum"],
    [3, { tokensReceived: LARGE - 1n }, "minimum-received"],
    [3, { barkFeeLamports: 1n }, "zero-bark-fee"],
  ] as const) {
    const sim = rehearsal();
    const { recording, stop } = await sim.run({}, { dispatch: async (input, signal) => {
      const answer = await sim.ports.dispatch(input, signal);
      return input.step === NAMES[at] ? { ...answer, facts: { ...answer.facts, ...patch } } : answer;
    } });
    assert.equal(stop, "failed", condition);
    assert.deepEqual(sim.calls, TX.slice(0, at + 1));
    const failed = replayM2Rehearsal(stored(recording)).stoppedAt!;
    assert.equal(failed.conditions[condition], "failed", condition);
    assert.equal(failed.result, "failed");
    const bundle = createM2RehearsalBundle(recording, START / 1000);
    assert.ok(bundle);
    assert.equal(bundle.entries[at]!.state, "observed");
    assert.deepEqual(bundle.entries[at]!.value, {
      result: "failed", reasons: failed.reasons, cluster: failed.cluster, facts: failed.facts,
    });
    assert.equal(bundle.grade.coverage[at]!.extent, "complete");
    const again = rehearsal(sim.durable());
    assert.equal((await again.run({ resume: sim.durable() })).stop, "failed");
    assert.ok(again.calls.every(c => c.startsWith("status ")));
  }
});

test("missing and malformed observations never turn into zero claims", async () => {
  for (const amount of [undefined, null, 0, "00", -1n, 2n ** 64n, 1n]) {
    const sim = rehearsal();
    const { recording, stop } = await sim.run({}, { readClaim: async (input, signal) => {
      const answer = await sim.ports.readClaim(input, signal);
      return { ...answer, facts: { ...answer.facts, claimableLamports: amount as bigint } };
    } });
    assert.deepEqual(sim.calls, [...TX, "read claim"]);
    assert.equal(stop, amount === 1n ? "failed" : "unknown");
    const report = replayM2Rehearsal(stored(recording));
    assert.equal(report.status, "stopped");
    assert.equal(report.stoppedAt?.facts.claimableLamports, amount === 1n ? "1" : null);
    assert.doesNotMatch(report.text, /Nothing to claim/);
    const entry = createM2RehearsalBundle(recording, START / 1000)!.entries[4]!;
    assert.equal(entry.state, amount === 1n ? "observed" : "unknown");
    if (amount !== 1n) assert.equal(entry.value, null);
  }
  for (const condition of ["receipts-matched", "nothing-signed", "no-hard-stop"]) {
    const sim = rehearsal();
    const result = await sim.run({}, { readClaim: async input => {
      const answer = claim(input);
      return { ...answer, conditions: { ...answer.conditions, [condition]: "unknown" } };
    } });
    assert.equal(result.stop, "unknown");
    assert.equal(result.recording.steps[4]!.conditions[condition], "unknown");
  }
});

test("conflicting status cannot replace settled facts or a known signature", async () => {
  const first = rehearsal();
  const lost = await first.run({}, { dispatch: async input => {
    const answer = receipt(input);
    return input.step === "graduate" ? { ...answer, conditions: { ...answer.conditions, finalized: "unknown" } } : answer;
  } });
  assert.equal(lost.stop, "unknown");
  const resume = first.durable();
  for (const [name, patch] of [
    ["create", { slot: LARGE - 1n }], ["curve-trade", { tokensReceived: LARGE + 1n }],
    ["graduate", { signatureSha256: hash("other") }], ["graduate", { successorPool: LOCAL }],
  ] as const) {
    const sim = rehearsal(resume);
    const signatures: (string | null)[] = [];
    const conflict = await sim.run({ resume }, { status: async (input, signal) => {
      signatures.push(input.signatureSha256);
      const answer = await sim.ports.status(input, signal);
      return input.step === name ? { ...answer, facts: { ...answer.facts, ...patch } } : answer;
    } });
    assert.deepEqual(signatures, TX.slice(0, TX.indexOf(name) + 1).map(hash));
    assert.equal(conflict.stop, "reconciliation-conflict");
    assert.deepEqual(conflict.recording, resume);
    assert.equal(sim.writes.length, 0);
    assert.deepEqual(sim.calls, TX.slice(0, TX.indexOf(name) + 1).map(n => "status " + n));
  }
  const repeated = rehearsal();
  const unknown = await repeated.run({}, { dispatch: async input => {
    const answer = receipt(input);
    return { ...answer, facts: { ...answer.facts, signatureSha256: hash("same") } };
  } });
  assert.equal(unknown.stop, "unknown");
  assert.equal(unknown.recording.steps[1]!.conditions.finalized, "unknown");
});

test("exclusive create and compare-and-swap fence old, evicted and racing resumes", async () => {
  const sim = rehearsal();
  await sim.run();
  const before = sim.writes[5]!;
  const head = sim.durable();
  sim.calls.length = 0;
  assert.equal((await sim.run()).stop, "recorder-unavailable");
  assert.equal((await sim.run({ resume: before })).stop, "recorder-unavailable");
  assert.deepEqual(sim.durable(), head);
  assert.deepEqual(sim.calls, ["status create", "status curve-trade", "status graduate"]);
  const evicted = rehearsal();
  assert.equal((await evicted.run({ resume: before })).stop, "recorder-unavailable");
  assert.deepEqual(evicted.calls, sim.calls);
  const race = rehearsal(before);
  const attempts = await Promise.all([race.run({ resume: before }), race.run({ resume: before })]);
  assert.equal(attempts.filter(r => r.stop === null).length, 1);
  assert.equal(attempts.filter(r => r.stop === "recorder-unavailable").length, 1);
  assert.deepEqual(race.calls.filter(c => !c.startsWith("status ")), ["post-graduation-trade", "read claim"]);
});

test("write failures preserve the last durable attempt and block new dispatches", async () => {
  for (const failAt of [1, 5, 6, 7, 10]) {
    const sim = rehearsal();
    let writes = 0;
    const run = await sim.run({}, { record: async (...args) => {
      if (++writes === failAt) throw new Error("private diagnostic");
      return sim.ports.record(...args);
    } });
    assert.equal(run.saved, false);
    assert.equal(run.stop, "recorder-unavailable");
    assert.equal(writes, failAt);
    assert.deepEqual(sim.calls, [...TX, "read claim"].slice(0, Math.floor(failAt / 2)));
    if (failAt === 1) continue;
    const resume = sim.durable();
    assert.deepEqual(run.recording, resume);
    const next = rehearsal(resume);
    const continued = await next.run({ resume });
    assert.equal(continued.stop, null);
    assert.deepEqual([...sim.calls, ...next.calls].filter(c => TX.includes(c as M2CycleName)), TX);
  }
  const refused = rehearsal();
  assert.equal((await refused.run({}, { record: async () => "yes" as never })).stop, "recorder-unavailable");
  assert.deepEqual(refused.calls, []);
});

test("failed or older claim reads cannot displace fresher partial evidence", async () => {
  const sim = rehearsal();
  const partial = await sim.run({}, { readClaim: async input => ({ ...claim(input), facts: { slot: LARGE + 6n } }) });
  assert.equal(partial.stop, "unknown");
  const resume = sim.durable();
  for (const [slot, expected] of [[LARGE + 5n, "reconciliation-conflict"], [null, "reconciliation-unknown"]] as const) {
    const next = rehearsal(resume);
    const held = await next.run({ resume }, { readClaim: async input => {
      if (slot === null) throw new Error("unavailable");
      return { ...claim(input), facts: { slot, claimableLamports: 0n } };
    } });
    assert.equal(held.stop, expected);
    assert.deepEqual(held.recording, resume);
    assert.equal(next.writes.length, 0);
  }
  const fresh = rehearsal(resume);
  const updated = await fresh.run({ resume }, { readClaim: async input => ({
    ...claim(input), facts: { slot: LARGE + 7n, claimableLamports: 0n },
  }) });
  assert.equal(updated.recording.steps[4]!.facts.slot, String(LARGE + 7n));
  assert.equal(updated.recording.steps[4]!.result, "passed");
  assert.deepEqual(fresh.calls, TX.map(name => "status " + name));
});

test("replay and resume reject altered order, provenance, approvals and hostile data", async () => {
  const sim = rehearsal();
  await sim.run();
  const resume = stored(sim.writes[5]!);
  const next = rehearsal(resume);
  let touches = 0;
  const touch = (): never => { touches++; throw new Error("private diagnostic"); };
  for (const edit of [
    (r: M2CycleRecording) => ({ ...r, signedOff: true }),
    (r: M2CycleRecording) => ({ ...r, runId: "devnet-e2e-20261230T0959Z" }),
    (r: M2CycleRecording) => ({ ...r, label: "other" }),
    (r: M2CycleRecording) => ({ ...r, plan: { ...r.plan, graduation: null } }),
    (r: M2CycleRecording) => ({ ...r, steps: [...r.steps].reverse() }),
    (r: M2CycleRecording) => ({ ...r, steps: r.steps.slice(0, 3) }),
    (r: M2CycleRecording) => ({ ...r, steps: Object.assign([...r.steps], { length: 1_000_000_000 }) }),
    (r: M2CycleRecording) => ({ ...r, steps: new Proxy(r.steps, { get: touch, ownKeys: touch }) }),
    (r: M2CycleRecording) => ({ ...r, steps: Object.assign([...r.steps], { [Symbol.iterator]: touch }) }),
    (r: M2CycleRecording) => ({ ...r, steps: Object.defineProperty([...r.steps], 2, { get: touch }) }),
    (r: M2CycleRecording) => Object.defineProperty(r, "schema", { get: touch }),
    (r: M2CycleRecording) => Object.setPrototypeOf(r, { cycle: "full-launch" }),
    (r: M2CycleRecording) => { Object.assign(r.steps[1]!, { observedAt: "2026-12-30T09:59:59.999Z" }); return r; },
    (r: M2CycleRecording) => { Object.assign(r.steps[2]!, { cluster: "localnet" }); return r; },
    (r: M2CycleRecording) => { Object.assign(r.steps[2]!.facts, { depositLamports: "299999999" }); return r; },
    (r: M2CycleRecording) => { Object.assign(r.steps[2]!, { inputsSha256: hash("other") }); return r; },
    (r: M2CycleRecording) => { Object.assign(r.steps[3]!, { result: "passed" }); return r; },
    (r: M2CycleRecording) => { Object.assign(r.steps[0]!.facts, { unrelated: r }); return r; },
  ]) {
    const bad = edit(stored(resume));
    assert.throws(() => replayM2Rehearsal(bad), TypeError);
    await assert.rejects(next.run({ resume: bad }), TypeError);
  }
  await assert.rejects(next.run({ resume, plan: { ...plan, approvedSha256: hash("different") } }), TypeError);
  await assert.rejects(next.run({ resume, runId: "devnet-e2e-20261230T0959Z" }), TypeError);
  await assert.rejects(next.run({ resume, stepTimeoutMs: 0 }), TypeError);
  await assert.rejects(next.run({ resume, target: "mainnet" as never }), TypeError);
  assert.deepEqual(next.calls, []);
  assert.equal(touches, 0);
});

test("port replies cannot smuggle secrets or run getters", async () => {
  let touches = 0;
  const touch = () => { touches++; return "held"; };
  for (const change of [
    (answer: M2CycleReceipt) => ({ ...answer, extra: "private diagnostic" }),
    (answer: M2CycleReceipt) => Object.defineProperty(answer, "facts", { get: touch }),
    (answer: M2CycleReceipt) => ({ ...answer, facts: new Proxy(answer.facts, { get: touch }) }),
    (answer: M2CycleReceipt) => ({ ...answer, conditions: Object.create(answer.conditions) }),
    (answer: M2CycleReceipt) => ({ ...answer, facts: { ...answer.facts, barkFeeLamports: null } }),
    (answer: M2CycleReceipt) => ({ ...answer, facts: { ...answer.facts, slot: "01" as never } }),
    (answer: M2CycleReceipt) => ({ ...answer, facts: { ...answer.facts, slot: 2n ** 64n } }),
    (answer: M2CycleReceipt) => ({ ...answer, facts: { ...answer.facts, signatureSha256: "private diagnostic" } }),
    (answer: M2CycleReceipt) => ({ ...answer, genesis: LOCAL }),
  ]) {
    const sim = rehearsal();
    const run = await sim.run({}, { dispatch: async (input, signal) => change(await sim.ports.dispatch(input, signal)) });
    assert.deepEqual(sim.calls, ["create"]);
    assert.equal(run.stop, "unknown");
    const report = replayM2Rehearsal(stored(run.recording));
    assert.doesNotMatch(JSON.stringify([report, sim.writes]), /private diagnostic/);
    assert.equal(createM2RehearsalBundle(run.recording, START / 1000), null);
  }
  assert.equal(touches, 0);
});

test("deadline aborts a hung status and ignores its late answer", async t => {
  const first = rehearsal();
  await first.run();
  const resume = first.writes[4]!;
  const sim = rehearsal(resume);
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let aborted = false, finish: (() => void) | undefined;
  const pending = sim.run({ resume, stepTimeoutMs: 100 }, { status: (input, signal) => new Promise(resolve => {
    signal.addEventListener("abort", () => { aborted = true; });
    finish = () => resolve(receipt(input));
  }) });
  await new Promise(resolve => setImmediate(resolve));
  t.mock.timers.tick(100);
  const stopped = await pending;
  assert.equal(stopped.stop, "reconciliation-unknown");
  assert.equal(aborted, true);
  assert.ok(finish);
  finish();
  await Promise.resolve();
  assert.deepEqual(stopped.recording, resume);
  assert.deepEqual(sim.calls, []);
  assert.equal(sim.writes.length, 0);
});

test("resume requires explicit send and refuses a regressing clock or stale receipt", async () => {
  const first = rehearsal();
  await first.run({ now: () => START + 10 });
  const resume = first.writes[4]!;
  const sim = rehearsal(resume);
  const dry = await runM2Rehearsal({ ...base, resume, ports: sim.ports, plan });
  assert.equal(dry.recording.mode, "dry-run");
  assert.deepEqual(sim.calls, []);
  const back = await sim.run({ resume });
  assert.equal(back.stop, "clock-unusable");
  assert.deepEqual(back.recording, resume);
  assert.deepEqual(sim.calls, ["status create", "status curve-trade", "status graduate"]);
  sim.calls.length = 0;
  const stale = await sim.run({ resume, now: () => START + 20 }, { status: async (input, signal) => {
    const reply = await sim.ports.status(input, signal);
    return input.step === "graduate" ? { ...reply, facts: { ...reply.facts, slot: LARGE } } : reply;
  } });
  assert.equal(stale.stop, "reconciliation-conflict");
  assert.deepEqual(stale.recording, resume);
  assert.deepEqual(sim.calls, ["status create", "status curve-trade", "status graduate"]);
  assert.equal(sim.writes.length, 0);
});

test("reconciliation persists a proven failure without dispatching dependent steps", async () => {
  const first = rehearsal();
  await first.run();
  const resume = first.writes[4]!;
  const sim = rehearsal(resume);
  const failed = await sim.run({ resume }, { status: async (input, signal) => {
    const reply = await sim.ports.status(input, signal);
    return input.step === "graduate" ? { ...reply, conditions: { ...reply.conditions, "successor-owner": "failed" } } : reply;
  } });
  assert.equal(failed.stop, "failed");
  assert.deepEqual(sim.calls, ["status create", "status curve-trade", "status graduate"]);
  const report = replayM2Rehearsal(sim.durable());
  assert.equal(report.stoppedAt?.result, "failed");
  assert.equal(report.stoppedAt?.call, "reconciled");
  assert.equal(report.steps[3]!.result, "not-run");
});
