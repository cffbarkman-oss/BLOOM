/**
 * SYNTHETIC checks of `bark-recon replay m2-rehearsal`. The real M2 driver makes the recordings, but its ports are
 * made up. So a `passed` in this file says nothing about devnet. Offline: no wallet, no network, no real transaction.
 *
 * The CLI does not depend on the driver's package. So the driver and the harness are loaded by path here, and
 * every rule that the CLI restates is compared with theirs.
 */
import assert from "node:assert/strict";
import { createHash, generateKeyPairSync } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { encodeBase58 } from "@bark/solana";
import { MAX_RECORDING_BYTES, REHEARSAL_STEPS, verifyRehearsalRecording } from "../src/gate-rehearsal-replay-cli.js";
import { main } from "../src/entry.js";
import { spawnCli } from "./cli-invoke.js";

interface Step { [field: string]: unknown; name: string; call: string; result: string; conditions: Record<string, string>; facts: Record<string, string | null> }
interface Recording { [field: string]: unknown; steps: Step[] }
interface Driver {
  runM2Rehearsal(options: object): Promise<{ recording: Recording }>;
  replayM2Rehearsal(recording: unknown): { status: string; stoppedAt: Step | null; text: string };
}
interface Harness { DEVNET_REHEARSAL_SCENARIOS: readonly { step: string; stepName: string; exitCheck: { conditions: readonly { id: string }[] } }[] }
const load = async (path: string): Promise<unknown> => import(new URL("../../../" + path, import.meta.url).href);
const driver = await load("evidence/dist/src/m2-recorded-driver.js") as Driver;
const harness = await load("harness/dist/src/devnet-rehearsal-scenarios.js") as Harness;

const RUN = "devnet-e2e-20261230T0930Z";
const START = Date.parse("2026-12-30T09:30:00.000Z");
const NAMES = ["launch", "discover-listing", "buy", "sell", "recovery-drill"];
const PORTS = ["launch", "discoverListing", "buy", "sell", "recoveryDrill"];
const address = (label: string) => encodeBase58(createHash("sha256").update(label).digest());
const signature = (label: string) => encodeBase58(createHash("sha512").update(label).digest());
const LOCAL = address("local genesis");

type Reply = { conditions: Record<string, unknown>; facts: Record<string, unknown> };
const held = (...ids: string[]) => Object.fromEntries([...ids, "no-hard-stop"].map(id => [id, "held"]));
/** Answers with which every step passes. The amounts are above the exact range of a JavaScript number. */
const good = (): Reply[] => [
  { conditions: held("finalized", "expected-signers", "admitted-programs", "accounts-read-back"),
    facts: { mint: address("mint"), pool: address("pool"), signature: signature("launch"), lamportsSpent: 40_000_000n, lamportsBudget: 50_000_000n, barkFeeLamports: 0n } },
  { conditions: held("listed", "nothing-signed"), facts: { listedMint: address("mint") } },
  { conditions: held("one-use-consent", "finalized"),
    facts: { signature: signature("buy"), tokensReceived: 9_007_199_254_740_993n, tokensMinimum: 9_007_199_254_740_992n, lamportsSpent: 10_005_000n, lamportsMaximum: 10_010_000n, barkFeeLamports: 0n } },
  { conditions: held("one-use-consent", "finalized"),
    facts: { signature: signature("sell"), tokensSold: 9_007_199_254_740_993n, tokensDebited: 9_007_199_254_740_993n, lamportsReceived: 9_900_000n, lamportsMinimum: 9_800_000n, barkFeeLamports: 0n } },
  { conditions: held("dont-retry-shown", "expiry-proven", "execution-proven", "unsent-not-executed", "lost-response-executed", "no-resend", "fresh-consent"),
    facts: { signature: signature("drill B") } },
];

/** Runs the real driver on localnet. Returns the final recording and every snapshot that its recorder got. */
async function rehearse(change: (reply: Reply, at: number) => unknown = reply => reply, ports: object = {}, options: object = {}) {
  const saved: Recording[] = [], replies = good();
  let time = START;
  const { recording } = await driver.runM2Rehearsal({
    runId: RUN, target: "localnet", localGenesis: LOCAL, mode: "send", now: () => time += 1000, ...options,
    ports: {
      genesisHash: async () => LOCAL,
      record: async (snapshot: Recording) => { saved.push(snapshot); },
      ...Object.fromEntries(PORTS.map((port, at) => [port, async () => change(replies[at]!, at)])),
      ...ports,
    },
  });
  return { recording, saved };
}
/** A recording as a file holds it. */
const textOf = (recording: unknown) => JSON.stringify(recording, null, 2) + "\n";
const copyOf = (recording: Recording) => JSON.parse(JSON.stringify(recording)) as Recording;
const PASSED = (await rehearse()).recording;

function directory(t: TestContext): string {
  const dir = mkdtempSync(join(tmpdir(), "bark-m2-recording-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}
/**
 * Runs the public CLI entry in this process and keeps what it prints.
 * The test runner sends its own reports through the same stream as bytes. They pass through.
 */
async function cli(...argv: string[]) {
  const printed = { stdout: "", stderr: "" }, real = { stdout: process.stdout.write, stderr: process.stderr.write };
  for (const name of ["stdout", "stderr"] as const) {
    process[name].write = ((...given: unknown[]) => {
      if (typeof given[0] !== "string") return Reflect.apply(real[name], process[name], given) as boolean;
      printed[name] += given[0];
      return true;
    }) as typeof process.stdout.write;
  }
  try { return { status: await main(argv), ...printed }; }
  finally { process.stdout.write = real.stdout; process.stderr.write = real.stderr; }
}
/** Saves the text and checks it with the public CLI entry, as plain text and as JSON. */
async function verify(dir: string, text: string | Uint8Array) {
  const path = join(dir, "recording.synthetic.json");
  writeFileSync(path, text);
  const plain = await cli("replay", "m2-rehearsal", path), json = await cli("replay", "m2-rehearsal", "--json", path);
  assert.equal(plain.stderr + json.stderr, "");
  assert.equal(plain.status, json.status);
  return { code: plain.status, text: plain.stdout, report: JSON.parse(json.stdout), printed: plain.stdout + json.stdout };
}
/** Whether the driver itself accepts the recording. */
function accepted(recording: unknown): boolean {
  try { driver.replayM2Rehearsal(recording); return true; } catch (error) { assert.ok(error instanceof TypeError); return false; }
}

test("five passed steps exit 0, and the file stays untouched with only read access", async t => {
  const dir = directory(t), path = join(dir, "recording.synthetic.json"), text = textOf(PASSED);
  const { code, report, text: plain, printed } = await verify(dir, text);
  assert.equal(code, 0);
  const digest = createHash("sha256").update(text).digest("hex");
  assert.deepEqual(report, {
    version: 1, check: "m2-rehearsal-recording", status: "passed", failingStep: null, problem: null, next: null,
    run: { runId: RUN, target: "localnet", mode: "send", label: "localnet rehearsal: synthetic" },
    steps: ["D5", null, "D6", "D7", "D11"].map((step, at) => ({ number: at + 1, name: NAMES[at], step,
      call: "received", result: "passed", observedAt: "2026-12-30T09:30:" + String(at * 2 + 2).padStart(2, "0") + ".000Z", reasons: [] })),
    sha256: digest, signOff: "pending", networkReads: 0,
  });
  assert.equal(plain, [
    "M2 rehearsal recording: all 5 steps passed",
    "Run: " + RUN + ". Target: localnet. Mode: send.",
    "Label: localnet rehearsal: synthetic",
    "File SHA-256: " + digest,
    "1. launch: passed at 2026-12-30T09:30:02.000Z",
    "2. discover-listing: passed at 2026-12-30T09:30:04.000Z",
    "3. buy: passed at 2026-12-30T09:30:06.000Z",
    "4. sell: passed at 2026-12-30T09:30:08.000Z",
    "5. recovery-drill: passed at 2026-12-30T09:30:10.000Z",
    "Sign-off: pending. The recording is unsigned, and this check is no approval.",
    "",
  ].join("\n"));
  // A secret can have the form of an address, so no address or signature is shown.
  for (const step of PASSED.steps) for (const [name, fact] of Object.entries(step.facts))
    if (/mint|pool|signature/i.test(name)) assert.ok(!printed.includes(fact!), name);
  assert.ok(!printed.includes(dir));

  // The real binary, with every write, child process and worker denied by Node.
  const before = statSync(path, { bigint: true });
  const locked = spawnCli(["replay", "m2-rehearsal", path], { execArgv: ["--permission", "--allow-fs-read=*"] });
  assert.deepEqual([locked.status, locked.stdout], [0, plain], locked.stderr);
  const after = statSync(path, { bigint: true });
  assert.deepEqual([after.mtimeNs, after.ctimeNs, after.size], [before.mtimeNs, before.ctimeNs, before.size]);
  assert.equal(readFileSync(path, "utf8"), text);
  assert.deepEqual(readdirSync(dir), ["recording.synthetic.json"]);
});

test("the steps and conditions are those of the driver and of the harness", () => {
  for (const [at, rule] of REHEARSAL_STEPS.entries()) {
    const recorded = PASSED.steps[at]!, ids = rule.conditions.map(({ id }) => id);
    assert.deepEqual([rule.name, rule.step, ids, Object.keys(rule.facts)],
      [recorded.name, recorded.step, Object.keys(recorded.conditions), Object.keys(recorded.facts)]);
    const scenario = harness.DEVNET_REHEARSAL_SCENARIOS.find(({ step }) => step === rule.step);
    assert.equal(scenario === undefined, rule.name === "discover-listing");
    if (scenario) assert.deepEqual([scenario.stepName, scenario.exitCheck.conditions.map(({ id }) => id)], [rule.name, ids]);
  }
  assert.equal(PASSED.steps.length, REHEARSAL_STEPS.length);
});

test("a stopped run exits 1, names the step and gives the driver's own advice", async t => {
  const dir = directory(t), stopped: [recording: Recording, at: number][] = [];
  for (const at of NAMES.keys()) {
    const at1 = (change: (reply: Reply) => unknown) => rehearse((reply, now) => now === at ? change(reply) : reply);
    // A missing outcome, a failed one, a bad answer, a raised error and a measured amount or mint that does not hold.
    for (const id of Object.keys(good()[at]!.conditions)) {
      stopped.push([(await at1(reply => { delete reply.conditions[id]; return reply; })).recording, at]);
      stopped.push([(await at1(reply => { reply.conditions[id] = "failed"; return reply; })).recording, at]);
    }
    for (const name of Object.keys(good()[at]!.facts))
      stopped.push([(await at1(reply => { delete reply.facts[name]; return reply; })).recording, at]);
    stopped.push([(await at1(reply => ({ ...reply, url: "https://rpc.synthetic.invalid/?api-key=synthetic" }))).recording, at]);
    stopped.push([(await at1(() => { throw new Error("synthetic"); })).recording, at]);
    if (at !== 1) stopped.push([(await at1(reply => { reply.facts[at === 4 ? "signature" : "barkFeeLamports"] = at === 4 ? signature("buy") : 1n; return reply; })).recording, at]);
    // The process died during the step: the last saved recording says only that the step started.
    const { saved } = await rehearse();
    stopped.push([saved[at * 2]!, at]);
    // It died between two steps, so the recording ends early although nothing failed.
    if (at > 0) stopped.push([saved[at * 2 - 1]!, at]);
  }
  // One unit more than was bought is sold, and exactly that much is debited.
  stopped.push([(await rehearse((reply, at) => {
    if (at === 3) reply.facts.tokensSold = reply.facts.tokensDebited = 9_007_199_254_740_994n;
    return reply;
  })).recording, 3]);
  assert.deepEqual(stopped.at(-1)![0].steps[3]!.reasons, ["within-bought-amount: failed"]);
  stopped.push([(await rehearse(undefined, { genesisHash: async () => address("another cluster") })).recording, 0]);
  stopped.push([(await rehearse(undefined, { record: async () => { throw new Error("synthetic"); } })).recording, 0]);
  stopped.push([(await rehearse(undefined, {}, { now: () => Number.NaN })).recording, 0]);
  stopped.push([(await rehearse(reply => new Promise(() => reply), {}, { stepTimeoutMs: 1 })).recording, 0]);

  const calls: string[] = [], advice: string[] = [];
  for (const [recording, at] of stopped) {
    const own = driver.replayM2Rehearsal(copyOf(recording)), verdict = verifyRehearsalRecording(textOf(recording));
    assert.equal(own.stoppedAt?.name, NAMES[at]);
    assert.deepEqual([verdict.status, verdict.failingStep?.name], [own.status, NAMES[at]]);
    assert.deepEqual(verdict.steps.map(step => [step.call, step.result, step.observedAt, step.reasons]),
      recording.steps.map(step => [step.call, step.result, step.observedAt, step.reasons]));
    assert.ok(own.text.includes("\nNext: " + verdict.next + "\n"), String(verdict.next));
    calls.push(recording.steps[at]!.call);
    advice.push(verdict.next!);
  }
  assert.deepEqual([...new Set(calls)].sort(), ["clock-unusable", "cluster-not-verified", "malformed", "not-reached", "received", "recorder-unavailable", "rejected", "started", "timed-out"]);
  assert.equal(new Set(advice).size, 5);

  const crashed = (await rehearse()).saved[4]!;
  const { code, report, text } = await verify(dir, textOf(crashed));
  assert.equal(code, 1);
  assert.deepEqual([report.status, report.failingStep], ["stopped", { number: 3, name: "buy", step: "D6" }]);
  assert.match(text, /^M2 rehearsal recording: INCOMPLETE, the run stopped early\nStep 3 of 5 \(buy\): the run stopped here\. The result is unknown\.\nNext: Outcome unknown\. Don't retry\. /);
  assert.match(text, /^3\. buy: unknown at 2026-12-30T09:30:05\.000Z \(started\)\n4\. sell: not-run \(earlier-step-not-passed\)$/m);
});

test("driver and CLI agree on capped and stopped recordings", async t => {
  const dir = directory(t);
  const capped = await rehearse((reply, at) => {
    if (at === 0) reply.facts.lamportsSpent = reply.facts.lamportsBudget = 500_000_000n;
    if (at === 2) reply.facts.lamportsSpent = reply.facts.lamportsMaximum = 500_000_000n;
    return reply;
  });
  assert.equal(driver.replayM2Rehearsal(copyOf(capped.recording)).status, "all-steps-passed");
  const passed = await verify(dir, textOf(capped.recording));
  assert.deepEqual([passed.code, passed.report.status], [0, "passed"]);

  for (const [at, patch, reason] of [
    [0, { lamportsBudget: 500_000_001n }, "within-budget: failed"],
    [0, { lamportsSpent: 0n }, "within-budget: failed"],
    [0, { lamportsBudget: null }, "within-budget: unknown"],
    [0, { pool: address("mint") }, "accounts-read-back: unknown"],
    [2, { lamportsMaximum: 500_000_001n }, "within-quoted-maximum: failed"],
    [2, { lamportsSpent: 0n }, "within-quoted-maximum: failed"],
    [2, { tokensMinimum: 0n }, "minimum-received: failed"],
    [3, { tokensSold: 0n, tokensDebited: 0n }, "within-bought-amount: failed"],
    [3, { lamportsMinimum: 0n }, "minimum-received: failed"],
  ] as const) {
    const { recording } = await rehearse((reply, index) => {
      if (index === at) Object.assign(reply.facts, patch);
      return reply;
    });
    const own = driver.replayM2Rehearsal(copyOf(recording));
    assert.deepEqual(own.stoppedAt?.reasons, [reason]);
    const { code, report } = await verify(dir, textOf(recording));
    assert.deepEqual([code, report.status, report.failingStep?.name], [1, "stopped", NAMES[at]]);
    assert.deepEqual(report.steps[at].reasons, [reason]);
    assert.equal(report.steps[at].result, own.stoppedAt?.result);
    for (let later = at + 1; later < NAMES.length; later++) assert.equal(report.steps[later].result, "not-run");
  }
});

test("saved passes with 5 SOL debits or identical accounts are refused", async t => {
  const dir = directory(t);
  for (const [at, patch] of [
    [0, { lamportsSpent: "5000000000", lamportsBudget: "5000000000" }],
    [2, { lamportsSpent: "5000000000", lamportsMaximum: "5000000000" }],
    [0, { pool: address("mint") }],
  ] as const) {
    const recording = copyOf(PASSED);
    Object.assign(recording.steps[at]!.facts, patch);
    const { code, report } = await verify(dir, textOf(recording));
    assert.deepEqual([code, report.status, report.failingStep?.name, report.steps], [1, "invalid", NAMES[at], []]);
    assert.match(report.problem, /the recorded conditions cannot follow/);
    assert.equal(accepted(recording), false);
  }
});

test("a dry run exits 1, because it proves nothing", async t => {
  const { recording } = await driver.runM2Rehearsal({ runId: RUN, target: "devnet" });
  const { code, report, text } = await verify(directory(t), textOf(recording));
  assert.equal(code, 1);
  assert.deepEqual([report.status, report.failingStep, report.run.label], ["dry-run", null, "devnet rehearsal: not production, not qualification evidence"]);
  assert.match(text, /^M2 rehearsal recording: INCOMPLETE, a dry run\nThis was a dry run\. No step ran, so nothing is proven\.$/m);
  assert.ok(!/passed/.test(text));
});

test("a file that is cut off anywhere is refused and the step is named", async t => {
  const dir = directory(t);
  for (const text of [textOf(PASSED), JSON.stringify(PASSED)]) {
    // Where the first field of each step begins.
    const starts = NAMES.map((_, at) => text.indexOf(text.includes("\n") ? '      "step": ' + JSON.stringify(PASSED.steps[at]!.step) : '"step":' + JSON.stringify(PASSED.steps[at]!.step)));
    assert.ok(starts.every((start, at) => start > (starts[at - 1] ?? 0)));
    let latest = 1;
    for (let end = 0; end < text.trimEnd().length; end++) {
      const verdict = verifyRehearsalRecording(text.slice(0, end)), number = verdict.failingStep?.number ?? 0;
      assert.deepEqual([verdict.status, verdict.run, verdict.steps], ["invalid", null, []], "cut at " + end);
      assert.ok(number >= latest && verdict.problem!.startsWith("Step " + number + " of 5 (" + NAMES[number - 1] + "): the file is cut off or damaged "), "cut at " + end);
      const inside = starts.filter(start => start < end).length;
      assert.ok(number === Math.max(inside, 1) || number === inside + 1, "cut at " + end);
      latest = number;
    }
    assert.equal(latest, 5);
    const { code, report, text: plain } = await verify(dir, text.slice(0, starts[3]! + 200));
    assert.equal(code, 1);
    assert.deepEqual(report.failingStep, { number: 4, name: "sell", step: "D7" });
    assert.match(plain, /^M2 rehearsal recording: REFUSED, nothing in it counts as proof\nStep 4 of 5 \(sell\): the file is cut off or damaged here\.\nFile SHA-256: [0-9a-f]{64}\nSign-off: pending\./);
  }
  // Valid JSON with fewer steps, down to none, and then with a sixth.
  for (let kept = 0; kept < 5; kept++) {
    const short = await verify(dir, textOf({ ...PASSED, steps: PASSED.steps.slice(0, kept) }));
    assert.deepEqual([short.code, short.report.status, short.report.failingStep.name], [1, "invalid", NAMES[kept]]);
    assert.match(short.text, new RegExp("^Step " + (kept + 1) + " of 5 \\(" + NAMES[kept] + "\\): the recording ends before this step\\.$", "m"));
  }
  assert.match(verifyRehearsalRecording(textOf({ ...PASSED, steps: [...PASSED.steps, PASSED.steps[4]] })).problem!, /lists more than the 5 steps/);
  // Damage in the middle is found where it is, not where the file ends.
  const broken = textOf(PASSED).replace('"name": "buy",', '"name": "buy"');
  assert.equal(verifyRehearsalRecording(broken).failingStep?.name, "buy");
  assert.match(verifyRehearsalRecording(textOf(PASSED).replace('"runId": ', '"runId" ')).problem!, /damaged in the run header/);
});

test("every changed, added or removed value is refused exactly when the driver refuses it", async () => {
  const values: unknown[] = [null, "0", "01", "18446744073709551615", "18446744073709551616", 0, [], {}, "devnet",
    address("mint"), address("other"), "1".repeat(32), "1".repeat(64), signature("buy"), signature("other"), "2026-12-30T09:30:06.000Z", "2026-12-30T09:30:06Z",
    "held", "failed", "unknown", "passed", "not-run", "received", "malformed", "started", "earlier-step-not-passed", "dry-run"];
  const without = async (step: number) => (await rehearse((reply, at) => { if (at === step) delete reply.conditions.finalized; return reply; })).recording;
  let refused = 0, kept = 0;
  const compare = (changed: Recording, at: number | null, what: string) => {
    const verdict = verifyRehearsalRecording(textOf(changed)), fine = accepted(copyOf(changed));
    assert.equal(verdict.status !== "invalid", fine, what);
    if (fine) { kept++; return; }
    refused++;
    assert.deepEqual([verdict.run, verdict.steps, verdict.next], [null, [], null], what);
    // The steps before the change are intact. The first step that no longer fits can come later.
    if (at === null) return;
    assert.ok(verdict.failingStep !== null && verdict.failingStep.number > at, what + ": " + verdict.problem);
    assert.ok(verdict.problem!.startsWith("Step " + verdict.failingStep.number + " of 5 (" + verdict.failingStep.name + "): "), what);
  };
  /** Changes every field below `pick`, one at a time. */
  const sweep = (recording: Recording, at: number | null, pick: (copy: Recording) => Record<string, unknown>, what: string) => {
    for (const field of Object.keys(pick(recording))) {
      for (const value of values) { const copy = copyOf(recording); pick(copy)[field] = value; compare(copy, at, what + "." + field + " = " + JSON.stringify(value)); }
      const copy = copyOf(recording);
      delete pick(copy)[field];
      compare(copy, at, what + "." + field + " removed");
    }
    const copy = copyOf(recording);
    pick(copy).note = "synthetic";
    compare(copy, at, what + ".note added");
  };
  // In a run that stopped, no later step depends on the changed one, so its own checks have to notice.
  const cases: [label: string, recording: Recording, first: number, end: number][] = [
    ["passed", PASSED, 0, 5], ["stopped at buy", await without(2), 2, 5], ["stopped at launch", await without(0), 0, 1],
    ["ended after the listing", (await rehearse()).saved[3]!, 2, 3], ["dry run", (await driver.runM2Rehearsal({ runId: RUN, target: "devnet" })).recording, 0, 1],
  ];
  for (const [label, recording, first, end] of cases) {
    sweep(recording, null, copy => copy, label);
    for (let at = first; at < end; at++) {
      sweep(recording, at, copy => copy.steps[at]!, label + " step " + (at + 1));
      sweep(recording, at, copy => copy.steps[at]!.conditions, label + " conditions " + (at + 1));
      sweep(recording, at, copy => copy.steps[at]!.facts, label + " facts " + (at + 1));
      // Another reason for not running, changed in both places. Only the order of the steps can tell.
      for (const call of ["dry-run", "not-reached", "earlier-step-not-passed", "clock-unusable"]) {
        const relabelled = copyOf(recording);
        Object.assign(relabelled.steps[at]!, { call, reasons: [call] });
        compare(relabelled, at, label + " step " + (at + 1) + " relabelled " + call);
      }
      if (at === 0) continue;
      const swapped = copyOf(recording);
      [swapped.steps[at - 1], swapped.steps[at]] = [swapped.steps[at]!, swapped.steps[at - 1]!];
      compare(swapped, at - 1, label + " steps swapped at " + at);
    }
  }
  // Both ways occur: an unproven outcome can be edited into another consistent recording, because nothing is signed.
  assert.ok(refused > 2000 && kept > 50, refused + " refused, " + kept + " kept");
});

test("a tampered recording exits 1 and names the step that no longer fits", async t => {
  const dir = directory(t);
  const tampered = async (change: (steps: Step[], recording: Recording) => void) => {
    const recording = copyOf(PASSED);
    change(recording.steps, recording);
    const { code, report, text } = await verify(dir, textOf(recording));
    assert.equal(code, 1);
    assert.equal(report.status, "invalid");
    assert.ok(text.includes("\n" + report.problem + "\n"));
    return report.problem as string;
  };
  assert.equal(await tampered(([, , buy]) => { buy!.facts.tokensReceived = "9007199254740991"; }), "Step 3 of 5 (buy): the recorded conditions cannot follow from the recorded evidence.");
  assert.equal(await tampered(([, , buy]) => { buy!.facts.barkFeeLamports = "1"; }), "Step 3 of 5 (buy): the recorded conditions cannot follow from the recorded evidence.");
  assert.equal(await tampered(([, , , sell]) => { sell!.result = "failed"; }), "Step 4 of 5 (sell): the recorded result cannot follow from the recorded evidence.");
  // The launch itself still looks right, so the first step that used the old mint is the one that no longer fits.
  assert.match(await tampered(([launch, listing]) => { launch!.facts.mint = listing!.facts.listedMint = address("other"); }), /^Step 2 of 5 \(discover-listing\): the recorded inputsSha256 /);
  assert.match(await tampered(([, , , sell]) => { sell!.facts.signature = signature("buy"); }), /^Step 4 of 5 \(sell\): the recorded conditions /);
  assert.match(await tampered(([, , buy]) => { buy!.observedAt = "2026-12-30T09:30:03.999Z"; }), /^Step 3 of 5 \(buy\): its time is unusable or earlier than the step before it\.$/);
  assert.match(await tampered(steps => { steps.splice(1, 1); }), /^Step 2 of 5 \(discover-listing\): another step is recorded here\.$/);
  assert.match(await tampered((_, recording) => { recording.signedOff = true; }), /^The recording claims a sign-off\. Only Charlie signs off/);
  assert.match(await tampered((_, recording) => { recording.schema = "bark.m2-rehearsal-recording.v2"; }), /^The file is not a recording of the format bark\.m2-rehearsal-recording\.v1\.$/);
  assert.match(await tampered((_, recording) => { recording.target = "mainnet-beta"; }), /^The target is not devnet or localnet\.$/);
});

test("a repeated field is refused, because readers could disagree about it", async t => {
  const dir = directory(t), text = textOf(PASSED);
  const sell = text.indexOf('"name": "sell"'), result = text.indexOf('"result": "passed"', sell);
  const step = await verify(dir, text.slice(0, result) + '"result": "failed",\n' + text.slice(result));
  assert.deepEqual([step.code, step.report.problem], [1, "Step 4 of 5 (sell): a field is repeated or has unusual text."]);
  const header = await verify(dir, text.replace('"mode": "send"', '"mode": "dry-run", "mode": "send"'));
  assert.deepEqual([header.code, header.report.problem], [1, "The run header has a field that is repeated or has unusual text."]);
  // The order of the fields and the space between them carry no meaning.
  const reversed = (value: unknown): unknown => Array.isArray(value) ? value.map(reversed)
    : value !== null && typeof value === "object" ? Object.fromEntries(Object.entries(value).reverse().map(([key, item]) => [key, reversed(item)])) : value;
  for (const same of [JSON.stringify(PASSED), JSON.stringify(reversed(PASSED), null, "\t"), text.replaceAll("\n", "\r\n")])
    assert.equal((await verify(dir, same)).code, 0);
});

test("nothing private in a file is printed, and a leaked key is called out", async t => {
  const dir = directory(t);
  const { d, x } = generateKeyPairSync("ed25519").privateKey.export({ format: "jwk" });
  const pair = encodeBase58(Buffer.concat([Buffer.from(d!, "base64url"), Buffer.from(x!, "base64url")]));
  const url = "https://rpc.synthetic.invalid/?api-key=synthetic-private-value";
  const planted: [value: string, plant: (recording: Recording) => void, problem: RegExp][] = [
    [pair, recording => { recording.steps[2]!.facts.signature = pair; }, /^Step 3 of 5 \(buy\): the fact signature holds a private key instead of a signature\. Treat that key as leaked\.$/],
    [url, recording => { recording.steps[0]!.facts.pool = url; }, /^Step 1 of 5 \(launch\): the fact pool does not have the form of an address\.$/],
    [url, recording => { recording.steps[4]!.reasons = [url]; }, /^Step 5 of 5 \(recovery-drill\): the recorded reasons cannot follow/],
    [url, recording => { recording.steps[1]![url] = url; }, /^Step 2 of 5 \(discover-listing\): a field is missing or not in the format\.$/],
    [url, recording => { recording.steps[1]!.call = url; }, /^Step 2 of 5 \(discover-listing\): its call is not part of the format\.$/],
    [url, recording => { recording.runId = url; }, /^The run id does not look like /],
    [url, recording => { recording.label = url; }, /^The label is not the one of a localnet rehearsal\.$/],
    [url, recording => { recording[url] = url; }, /^The file is not a rehearsal recording: /],
  ];
  for (const [value, plant, problem] of planted) {
    const recording = copyOf(PASSED);
    plant(recording);
    const { code, report, printed } = await verify(dir, textOf(recording));
    assert.equal(code, 1);
    assert.match(report.problem, problem);
    assert.ok(!printed.includes(value) && !printed.includes("synthetic-private-value"));
    assert.ok(!accepted(recording));
  }
});

test("an unreadable file is called unreadable, never empty or passed", async t => {
  const dir = directory(t), text = textOf(PASSED), path = join(dir, "recording.synthetic.json");
  // Spaces after the recording fill the file up to the limit. One more byte is too many.
  assert.equal((await verify(dir, text.padEnd(MAX_RECORDING_BYTES))).code, 0);
  const large = await verify(dir, text.padEnd(MAX_RECORDING_BYTES + 1));
  assert.deepEqual([large.code, large.report.status, large.report.sha256], [1, "unreadable", null]);
  assert.match(large.text, /^M2 rehearsal recording: UNREADABLE, nothing was checked\nThe file must be a readable, regular file of at most 256 KiB that nothing is writing\.$/m);
  const binary = await verify(dir, Buffer.concat([Buffer.from(text), Buffer.from([0xff])]));
  assert.deepEqual([binary.code, binary.report.status, binary.report.problem], [1, "unreadable", "The file is not UTF-8 text."]);
  for (const junk of ["", "{}", "[]", "null", "hello", "[".repeat(MAX_RECORDING_BYTES), "\"".repeat(MAX_RECORDING_BYTES), "[{\"a\":".repeat(40_000), "[[{},".repeat(50_000)])
    assert.deepEqual([(await verify(dir, junk)).report.status, verifyRehearsalRecording(junk).run], ["invalid", null], junk.slice(0, 8));

  writeFileSync(path, text);
  symlinkSync(path, join(dir, "link"));
  mkdirSync(join(dir, "folder"));
  for (const [name, problem] of [["missing", "The file does not exist."], ["link", /regular file/], ["folder", /regular file/]] as const) {
    const { status, stdout, stderr } = await cli("replay", "m2-rehearsal", join(dir, name), "--json");
    const report = JSON.parse(stdout);
    assert.deepEqual([status, stderr, report.status, report.failingStep, report.run], [1, "", "unreadable", null, null]);
    if (typeof problem === "string") assert.equal(report.problem, problem); else assert.match(report.problem, problem);
    assert.ok(!stdout.includes(dir));
  }
});

test("wrong arguments exit 2 with the usage, and the journal replay parses as before", async t => {
  const path = join(directory(t), "recording.synthetic.json");
  writeFileSync(path, textOf(PASSED));
  for (const argv of [[], ["--json"], [path, path], [path, "--json", "--json"], ["--json", "--json"], ["--dry-run", path], [path, "--help"], ["-"], [" "]]) {
    const { status, stdout, stderr } = await cli("replay", "m2-rehearsal", ...argv);
    assert.deepEqual([status, stdout], [2, ""], argv.length + " arguments");
    assert.match(stderr, /^replay m2-rehearsal takes one recording file and an optional --json\nReplay \(offline[^]*\n {2}bark-recon replay m2-rehearsal <recording\.json> \[--json\]\n$/);
    assert.ok(!stderr.includes(path));
  }
  const help = await cli("replay", "--help");
  assert.deepEqual(await cli("replay", "m2-rehearsal", "--help"), help);
  assert.equal(help.status, 0);
  assert.match(help.stdout, /^ {2}bark-recon replay --from [^]*^ {2}bark-recon replay m2-rehearsal <recording\.json> \[--json\]$/m);
  assert.ok((await cli("--help")).stdout.includes(help.stdout));
  // The words are a command only in first place. Elsewhere, and for other words, the old refusal stays.
  for (const argv of [["m2"], ["--dry-run", "m2-rehearsal", path], [path]]) {
    const { status, stdout, stderr } = await cli("replay", ...argv);
    assert.deepEqual([status, stdout, stderr.split("\n")[0]], [2, "", "Unexpected replay option or positional argument"]);
  }
});
