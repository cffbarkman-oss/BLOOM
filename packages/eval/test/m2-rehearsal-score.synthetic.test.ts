/** Synthetic v1 recordings. No ports, network, keys or transactions. */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { m2RehearsalScore } from "../src/m2-rehearsal-score.js";

const RUN = "devnet-e2e-20261230T0930Z";
const MINT = "1".repeat(31) + "2";
const POOL = "1".repeat(31) + "3";
const TOKENS = "9007199254740993";
const NAMES = ["launch", "discover-listing", "buy", "sell", "recovery-drill"];

function recording(runId = RUN) {
  const plan: { step: string | null; conditions: string[]; facts: Record<string, string | null> }[] = [
    { step: "D5", conditions: ["finalized", "expected-signers", "admitted-programs", "within-budget", "accounts-read-back", "zero-bark-fee"],
      facts: { mint: MINT, pool: POOL, lamportsSpent: "12", lamportsBudget: "12", barkFeeLamports: "0" } },
    { step: null, conditions: ["listed", "launched-mint", "nothing-signed"], facts: { listedMint: MINT } },
    { step: "D6", conditions: ["one-use-consent", "finalized", "minimum-received", "within-quoted-maximum", "zero-bark-fee"],
      facts: { tokensReceived: TOKENS, tokensMinimum: TOKENS, lamportsSpent: "9", lamportsMaximum: "10", barkFeeLamports: "0" } },
    { step: "D7", conditions: ["within-bought-amount", "one-use-consent", "finalized", "minimum-received", "exact-token-debit", "zero-bark-fee"],
      facts: { tokensSold: TOKENS, tokensDebited: TOKENS, lamportsReceived: "11", lamportsMinimum: "11", barkFeeLamports: "0" } },
    { step: "D11", conditions: ["dont-retry-shown", "expiry-proven", "execution-proven", "unsent-not-executed",
      "lost-response-executed", "no-resend", "fresh-consent"], facts: {} },
  ];
  const steps = plan.map(({ step, conditions, facts }, i) => {
    const name = NAMES[i]!;
    const inputs = { runId, cluster: "devnet", step: name, ...(i ? { mint: MINT, pool: POOL } : {}),
      ...(name === "sell" ? { tokensBought: TOKENS } : {}) };
    const recorded: Record<string, string | null> = { ...facts };
    if (step !== null) recorded.signature = "1".repeat(63) + String(i + 2);
    return {
      step, name, cluster: "devnet", call: "received", result: "passed", reasons: [] as string[],
      observedAt: `2026-12-30T09:30:0${i}.000Z`,
      inputsSha256: createHash("sha256").update(JSON.stringify(inputs)).digest("hex"),
      conditions: Object.fromEntries([...conditions, "no-hard-stop"].map(id => [id, "held"])), facts: recorded,
    };
  });
  return {
    schema: "bark.m2-rehearsal-recording.v1", label: "devnet rehearsal: not production, not qualification evidence",
    runId, target: "devnet", mode: "send", signedOff: false, steps,
  };
}

test("all five recorded devnet passes score passed without sign-off", () => {
  const run = recording();
  const saved = JSON.stringify(run);
  const score = m2RehearsalScore(run);
  assert.deepEqual(score, {
    status: "passed", runId: RUN, requiredSteps: 5, passedSteps: 5, stoppedAt: null, reason: null, signedOff: false,
  });
  assert.equal(JSON.stringify(run), saved);
  assert.deepEqual(m2RehearsalScore(JSON.parse(saved)), score);
  assert.ok(Object.isFrozen(score));
});

test("each missing step makes the recording incomplete", () => {
  for (const [i, name] of NAMES.entries()) {
    const run = recording();
    run.steps.splice(i, 1);
    const score = m2RehearsalScore(run);
    assert.equal(score.status, "incomplete", name);
    assert.equal(score.reason, "missing");
    assert.equal(score.passedSteps, i);
    assert.equal(score.stoppedAt, name);
  }
  const empty = m2RehearsalScore({ ...recording(), steps: [] });
  assert.equal(empty.status, "incomplete");
  assert.equal(empty.reason, "missing");
  assert.equal(empty.passedSteps, 0);
});

test("unknown and failed results stop scoring even among claimed passes", () => {
  for (const result of ["unknown", "failed"]) {
    const stopped = recording();
    const drill = stopped.steps[4]!;
    drill.conditions["no-resend"] = drill.result = result;
    drill.reasons.push("no-resend: " + result);
    assert.equal(m2RehearsalScore(stopped).reason, result);

    // Even changing just the result must prevent a pass.
    for (const [i, name] of NAMES.entries()) {
      const run = recording();
      run.steps[i]!.result = result;
      assert.deepEqual(m2RehearsalScore(run), {
        status: "incomplete", runId: RUN, requiredSteps: 5, passedSteps: i, stoppedAt: name, reason: result, signedOff: false,
      });
    }
  }
});

test("restarting from an interrupted recording cannot borrow a later pass", () => {
  const run = recording();
  const saved = JSON.stringify(run);
  for (const step of run.steps.slice(2)) {
    for (const id of Object.keys(step.conditions)) step.conditions[id] = "unknown";
    for (const key of Object.keys(step.facts)) step.facts[key] = null;
    if (step.name !== "buy") Object.assign(step, {
      call: "earlier-step-not-passed", reasons: ["earlier-step-not-passed"], cluster: "unknown",
      result: "not-run", observedAt: null, inputsSha256: null,
    });
  }
  const buy = run.steps[2]!;
  Object.assign(buy, { call: "started", result: "unknown", reasons: ["started"] });
  const interrupted = JSON.stringify(run);
  const before = m2RehearsalScore(run);
  assert.equal(before.reason, "unknown");
  assert.equal(before.passedSteps, 2);
  assert.equal(m2RehearsalScore(JSON.parse(saved)).status, "passed");
  assert.deepEqual(m2RehearsalScore(JSON.parse(interrupted)), before);

  Object.assign(buy, {
    call: "not-reached", reasons: ["not-reached"], cluster: "unknown", result: "not-run", observedAt: null, inputsSha256: null,
  });
  const stopped = m2RehearsalScore(run);
  assert.equal(stopped.status, "incomplete");
  assert.equal(stopped.reason, "not-run");
  assert.equal(stopped.stoppedAt, "buy");
  assert.equal(stopped.passedSteps, 2);
});

test("only unsigned v1 devnet recordings from a real run mode qualify", () => {
  const run = recording();
  for (const changes of [
    { target: "localnet" }, { target: "mainnet" }, { target: undefined }, { mode: "dry-run" },
    { schema: "bark.m2-rehearsal-recording.v2" }, { label: "synthetic" }, { signedOff: true },
    { runId: "devnet-e2e-20260230T0930Z" }, { runId: null }, { status: "passed" },
  ]) {
    const score = m2RehearsalScore({ ...run, ...changes });
    assert.equal(score.status, "incomplete");
    assert.equal(score.reason, "invalid-recording");
    assert.equal(score.passedSteps, 0);
    assert.equal(score.runId, null);
    assert.equal(score.signedOff, false);
  }
  for (const value of [undefined, null, "passed", {}, [run], { ...run, steps: null }]) {
    assert.equal(m2RehearsalScore(value).status, "incomplete");
  }
});

type SyntheticStep = ReturnType<typeof recording>["steps"][number];
function invalidStep(index: number, patch: (step: SyntheticStep) => void) {
  const run = recording();
  patch(run.steps[index]!);
  const score = m2RehearsalScore(run);
  assert.equal(score.status, "incomplete");
  assert.equal(score.stoppedAt, NAMES[index]);
  assert.equal(score.reason, "invalid-step");
  assert.equal(score.passedSteps, index);
}

test("the step identity, observed time and run digest must agree", () => {
  const other = recording("devnet-e2e-20261230T0929Z");
  for (const i of NAMES.keys()) {
    invalidStep(i, step => { step.inputsSha256 = other.steps[i]!.inputsSha256; });
    invalidStep(i, step => { step.cluster = "localnet"; });
    invalidStep(i, step => { step.cluster = "unknown"; });
    invalidStep(i, step => { step.name = "unexpected"; });
    invalidStep(i, step => { step.step = "D12"; });
  }
  invalidStep(0, step => { step.observedAt = "2026-12-30T09:29:59.999Z"; });
  invalidStep(4, step => { step.observedAt = "2026-12-30T09:30:02.999Z"; });
  invalidStep(4, step => { step.observedAt = "2026-12-31T12:61:00.000Z"; });
  invalidStep(2, step => { step.observedAt = "2026-12-30"; });
  const tied = recording();
  tied.steps[4]!.observedAt = tied.steps[3]!.observedAt;
  assert.equal(m2RehearsalScore(tied).status, "passed");
});

test("duplicate, reordered and extra results cannot complete the plan", () => {
  const run = recording();
  const [a, b, c, d, e] = run.steps;
  for (const steps of [[a, b, c, c, e], [a, b, d, c, e], [a, b, c, d, e, e]]) {
    assert.equal(m2RehearsalScore({ ...run, steps }).status, "incomplete");
  }
});

test("only an exact pass with all required evidence counts", () => {
  for (const result of ["pass", "Passed", "passed ", "stale", "partial", "evicted", "skipped", true, null, undefined]) {
    invalidStep(2, step => { Object.assign(step, { result }); });
  }
  invalidStep(2, step => { step.call = "started"; });
  invalidStep(2, step => { step.reasons = ["timed-out"]; });
  invalidStep(2, step => { Reflect.deleteProperty(step, "result"); });
  invalidStep(2, step => { Object.assign(step, { stale: true }); });
  for (const [i, step] of recording().steps.entries()) {
    for (const id of Object.keys(step.conditions)) {
      invalidStep(i, row => { delete row.conditions[id]; });
      invalidStep(i, row => { row.conditions[id] = "unknown"; });
      invalidStep(i, row => { row.conditions[id] = "failed"; });
    }
    for (const key of Object.keys(step.facts)) {
      invalidStep(i, row => { delete row.facts[key]; });
      invalidStep(i, row => { row.facts[key] = null; });
    }
  }
});

test("a claimed pass cannot cover conflicting facts or a single extra unit", () => {
  const change = (i: number, facts: Record<string, unknown>) => invalidStep(i, step => Object.assign(step.facts, facts));
  for (const i of [0, 2, 3]) change(i, { barkFeeLamports: "1" });
  change(0, { lamportsSpent: "13" });
  change(0, { lamportsSpent: TOKENS, lamportsBudget: "9007199254740992" });
  change(1, { listedMint: POOL });
  change(2, { lamportsSpent: "11" });
  change(2, { tokensMinimum: "9007199254740994" });
  change(3, { tokensDebited: "9007199254740992" });
  change(3, { tokensSold: "9007199254740994", tokensDebited: "9007199254740994" });
  change(3, { lamportsReceived: "10" });
  change(4, { signature: recording().steps[0]!.facts.signature });
  change(4, { signature: "1".repeat(64) });
  change(4, { signature: "1".repeat(63) + "0" });
  change(0, { pool: "1".repeat(32) + "2" });
  for (const amount of ["01", "-1", "1.5", "1e2", "18446744073709551616", 12, 12n]) {
    change(0, { lamportsBudget: amount });
  }
  const max = recording();
  max.steps[0]!.facts.lamportsBudget = "18446744073709551615";
  assert.equal(m2RehearsalScore(max).status, "passed");
});

test("accessors and proxies cannot supply results or execute code", () => {
  let touched = 0;
  const trap = (): never => { touched++; throw new Error("unexpected read"); };
  const run = recording();
  const proxy = new Proxy(run.steps, { get: trap, getOwnPropertyDescriptor: trap, ownKeys: trap, getPrototypeOf: trap });
  assert.equal(m2RehearsalScore({ ...run, steps: proxy }).status, "incomplete");
  assert.equal(m2RehearsalScore(new Proxy(run, { get: trap, ownKeys: trap })).status, "incomplete");
  invalidStep(2, step => { Object.defineProperty(step, "result", { get: trap }); });
  invalidStep(2, step => { Object.defineProperty(step.conditions, "finalized", { get: trap }); });
  invalidStep(2, step => { Object.defineProperty(step.facts, "tokensReceived", { get: trap }); });
  Object.defineProperty(run.steps, 2, { get: trap });
  assert.equal(m2RehearsalScore(run).status, "incomplete");
  Object.defineProperty(run, "steps", { get: trap });
  assert.equal(m2RehearsalScore(run).status, "incomplete");
  assert.equal(touched, 0);
});

test("sparse arrays, inherited passes and custom iterators are refused", () => {
  const run = recording();
  const hole = run.steps.slice();
  delete hole[1];
  const spoofed = Object.create(run.steps);
  const huge = run.steps.slice();
  huge.length = 0xffff_ffff;
  const inherited = run.steps.slice();
  inherited[2] = Object.create(run.steps[2]!);
  const custom = run.steps.slice();
  Object.defineProperty(custom, Symbol.iterator, { value() { throw new Error("unexpected iteration"); } });
  for (const steps of [hole, spoofed, huge, inherited, custom]) {
    assert.equal(m2RehearsalScore({ ...run, steps }).status, "incomplete");
  }
  invalidStep(2, step => {
    Object.setPrototypeOf(step, { result: step.result });
    Reflect.deleteProperty(step, "result");
  });
});
