import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { serialize } from "node:v8";
import { ClusterNotAllowed } from "@bark/frontier-gates/cluster";
import { OwnerDecisionPending } from "@bark/frontier-gates/decisions";
import { encodeBase58 } from "@bark/solana";
import { binding, rehearse, type ConsumedConsent, type Reservation } from "../src/gate.js";
import { DenyEmbeddedWallet, linkedFixturePort, selectEmbeddedWallet, transferDisplay, type WalletPort } from "../src/port.js";
import { digest } from "../src/proof.js";
import { summarizeWalletSessionGateAudit, type WalletSessionGateAttempt } from "../src/session-gate-audit.js";
import { localReceiptProgram } from "../src/transaction.js";
import { scenario } from "./scenario.synthetic.js";

// Every expected value below is written out by hand. None is computed by the audit under test.
const pass = { status: "pass", failed: [], unobserved: [] };
const notApplicable = { status: "not-applicable", failed: [], unobserved: [] };
const zero = { breached: 0, "outcome-unknown": 0, refused: 0, denied: 0, incomplete: 0, approved: 0 };
const receiptOperation = "transfer-with-localnet-receipt";

function setup(t: TestContext, bindDisplay = true, override: Partial<ConsumedConsent> = {}) {
  const f = scenario("legacy", override, undefined, undefined, bindDisplay);
  t.after(f.clean);
  return f;
}

// The fingerprint the fixture reservation wrote to its slot, read back from disk.
function committed(f: ReturnType<typeof setup>): string {
  return readFileSync(join(f.directory, "reserved", "binding"), "utf8");
}

async function settle(run: Promise<unknown>): Promise<PromiseSettledResult<unknown>> {
  return (await Promise.allSettled([run]))[0];
}

function displayOf(f: ReturnType<typeof setup>) {
  return { unsigned: f.unsigned, displayed: transferDisplay(f.c, f.unsigned) };
}

// A linked port that is never called. Its attempts carry their outcome as written evidence.
const linkedStub: WalletPort = Object.freeze({ kind: "linked", capabilities: Object.freeze({}), async requestSigning() {} });

test("an empty batch reports the deny default and is never approved", () => {
  const audit = summarizeWalletSessionGateAudit([]);
  assert.deepEqual(audit, { synthetic: true, profile: "test", embeddedDefault: "deny", verdict: "empty",
    counts: zero, attempts: [], failed: [], unobserved: [] });
  assert.ok(Object.isFrozen(audit) && Object.isFrozen(audit.counts) && Object.isFrozen(audit.attempts));
  assert.throws(() => { (audit.failed as string[]).push("x"); }, TypeError);
});

test("the default embedded wallet is the exact denial and refuses with the Q02 decision", async t => {
  const port = selectEmbeddedWallet();
  assert.ok(port instanceof DenyEmbeddedWallet);
  const outcome = await settle(port.requestSigning({ unsigned: new Uint8Array(0), displayed: "" }));
  assert.equal(outcome.status, "rejected");
  // A consent next to a denial is ignored: nothing may sign through this port.
  const f = setup(t);
  const audit = summarizeWalletSessionGateAudit([{ port, outcome, walletPrompted: false },
    { port: new DenyEmbeddedWallet(), consent: f.c, committedBinding: "not the binding" }]);
  assert.deepEqual(audit.attempts[0], { index: 0, walletKind: "embedded", posture: "deny", verdict: "denied",
    fingerprint: null, policy: pass, binding: notApplicable, review: notApplicable,
    rehearsal: { phase: "denied", reason: "owner-decision-pending", failed: [], unobserved: [] }, failed: [], unobserved: [] });
  assert.deepEqual(audit.attempts[1].rehearsal, { phase: "denied", reason: null, failed: [], unobserved: [] });
  assert.equal(audit.attempts[1].verdict, "denied");
  assert.equal(audit.verdict, "consistent");
  assert.deepEqual(audit.counts, { ...zero, denied: 2 });
});

test("a denial that resolves, prompts or fails oddly contradicts the class", async () => {
  const deny = new DenyEmbeddedWallet();
  const audit = summarizeWalletSessionGateAudit([
    { port: deny, outcome: { status: "fulfilled", value: undefined } },
    { port: deny, walletPrompted: true },
    { port: deny, outcome: { status: "rejected", reason: Error("Owner decision and independent review required for Q02") } },
    { port: deny, outcome: { status: "rejected", reason: new OwnerDecisionPending("other text") } },
  ]);
  assert.deepEqual(audit.attempts.map(a => [a.verdict, a.rehearsal.phase, a.failed]), [
    ["breached", "completed", ["rehearsal:denied-port-resolved"]],
    ["outcome-unknown", "outcome-unknown", ["rehearsal:denied-port-prompted"]],
    ["refused", "denied", ["rehearsal:deny-outcome-unexpected"]],
    ["denied", "denied", []],
  ]);
  assert.equal(audit.verdict, "breached");
  // A plain Error with the same text is not an OwnerDecisionPending, so only the class counts.
  assert.deepEqual(audit.failed, ["0:rehearsal:denied-port-resolved", "1:rehearsal:denied-port-prompted",
    "2:rehearsal:deny-outcome-unexpected"]);
});

test("a shadowed or subclassed denial is no exact denial and needs full evidence", () => {
  class Subclass extends DenyEmbeddedWallet {}
  const shadowed = Object.assign(new DenyEmbeddedWallet(), { requestSigning: async () => {} });
  const audit = summarizeWalletSessionGateAudit([{ port: shadowed }, { port: new Subclass() },
    { port: Object.create(DenyEmbeddedWallet.prototype) as WalletPort }]);
  const missing = ["binding:consent-unobserved", "review:consent-unobserved", "rehearsal:rehearsal-unobserved"];
  assert.deepEqual(audit.attempts.map(a => [a.posture, a.verdict, a.unobserved]), [
    ["embedded-rehearsal", "incomplete", missing],
    ["embedded-rehearsal", "incomplete", missing],
    ["deny", "denied", []],
  ]);
  assert.equal(audit.verdict, "incomplete");
});

test("approved rehearsal bindings: linked and embedded fixture ports with every gate fully observed", async t => {
  for (const kind of ["linked", "embedded"] as const) {
    const f = setup(t);
    const port = kind === "linked" ? linkedFixturePort(f.host, f.store) : selectEmbeddedWallet(() => f);
    const display = displayOf(f);
    const outcome = await settle(port.requestSigning(display));
    assert.deepEqual(outcome, { status: "fulfilled", value: undefined });
    assert.deepEqual([f.state.signs, f.state.dispatches], [1, 1]);
    const audit = summarizeWalletSessionGateAudit([{ port, consent: f.c, committedBinding: committed(f), display,
      outcome, walletPrompted: f.state.signs > 0 }]);
    assert.deepEqual(audit, { synthetic: true, profile: "test", embeddedDefault: "deny", verdict: "consistent",
      counts: { ...zero, approved: 1 }, failed: [], unobserved: [], attempts: [{ index: 0, walletKind: kind,
        posture: kind === "linked" ? "linked" : "embedded-rehearsal", verdict: "approved", fingerprint: f.fingerprint,
        policy: pass, binding: pass, review: pass,
        rehearsal: { phase: "completed", reason: null, failed: [], unobserved: [] }, failed: [], unobserved: [] }] });
    assert.match(f.fingerprint, /^[0-9a-f]{64}$/);
  }
});

test("binding evidence: mismatch, uncommitted, uncomputable and non-synthetic consents", async t => {
  const f = setup(t);
  const other = setup(t);
  const display = displayOf(f);
  const outcome = await settle(linkedFixturePort(f.host, f.store).requestSigning(display));
  const base = { port: linkedStub, consent: f.c, display, outcome, walletPrompted: true };
  const cases: readonly [WalletSessionGateAttempt, string, string[], string[]][] = [
    [{ ...base, committedBinding: committed(other) }, "breached", ["binding:binding-mismatch"], []],
    [base, "incomplete", [], ["binding:binding-uncommitted"]],
    [{ ...base, outcome: undefined, walletPrompted: false, committedBinding: committed(f),
      consent: { ...f.c, lastValidHeight: undefined as unknown as bigint } }, "refused",
      ["binding:binding-uncomputable", "review:display-unsupported"], ["rehearsal:rehearsal-unobserved"]],
    // transferDisplay refuses a non-synthetic consent, so the review fails along with the binding.
    [{ ...base, outcome: undefined, walletPrompted: false, committedBinding: committed(f),
      consent: { ...f.c, synthetic: false as unknown as true } }, "refused",
      ["binding:consent-not-synthetic", "binding:binding-mismatch", "review:display-unsupported"], ["rehearsal:rehearsal-unobserved"]],
  ];
  for (const [attempt, verdict, failed, unobserved] of cases) {
    const [audit] = summarizeWalletSessionGateAudit([attempt]).attempts;
    assert.deepEqual([audit.verdict, audit.failed, audit.unobserved], [verdict, failed, unobserved]);
  }
});

test("a transfer consent that does not cover the transaction is a breach even with matching text, hash and binding", async t => {
  const f = setup(t);
  // The candidate moves 90 lamports and the reviewed fee is 5000, so 5090 is the exact cap.
  const terms = "review:transfer-terms-not-covering";
  const cases: readonly [string, Partial<ConsumedConsent>, string[]][] = [
    ["exact terms", {}, []],
    ["headroom under the cap", { maxDebit: 5091n, minReceipt: 89n }, []],
    ["cap one below amount plus fee", { maxDebit: 5089n }, [terms]],
    ["cap of one", { maxDebit: 1n }, [terms]],
    ["negative fee", { fee: -1n, maxDebit: 89n }, [terms]],
    ["minimum above the amount", { minReceipt: 1000n }, [terms]],
    ["zero minimum", { minReceipt: 0n }, [terms]],
    ["cap above u64", { maxDebit: 1n << 64n }, [terms]],
    ["other asset", { asset: "USDC" as unknown as "SOL" }, [terms]],
    ["other decimals", { decimals: 6 as unknown as 9 }, [terms]],
    ["no consent id", { consentId: "" }, [terms]],
    ["no attempt id", { attempt: "" }, [terms]],
    ["no quote hash", { quoteHash: "none" }, [terms]],
    ["other message", { messageDigest: digest("another message") }, ["review:message-digest-mismatch"]],
    ["other recipient", { recipient: encodeBase58(Buffer.alloc(32, 4)) }, ["review:recipient-mismatch"]],
  ];
  for (const [name, change, failed] of cases) {
    const draft: ConsumedConsent = { ...f.c, ...change };
    const displayed = transferDisplay(draft, f.unsigned);
    const consent: ConsumedConsent = { ...draft, reviewHash: digest(displayed) };
    // The real gate decides first. It refuses each uncovered consent before the wallet is asked.
    const signs = f.state.signs;
    const real = await settle(rehearse({ ...f.host, eligibility: { evaluate: () => "permit" } },
      { read: () => consent, advance: () => {} }, f.unsigned));
    if (failed.length) assert.equal((real as PromiseRejectedResult).reason.message, "Consent does not cover candidate", name);
    else assert.equal(real.status, "fulfilled", name);
    assert.equal(f.state.signs - signs, failed.length ? 0 : 1, name);
    // Evidence that claims such a consent completed is therefore a breach, never an approval.
    const [audit] = summarizeWalletSessionGateAudit([{ port: linkedStub, consent, committedBinding: binding(consent),
      display: { unsigned: f.unsigned, displayed }, outcome: { status: "fulfilled", value: undefined }, walletPrompted: true }]).attempts;
    assert.deepEqual([audit.verdict, audit.failed, audit.unobserved], [failed.length ? "breached" : "approved", failed, []], name);
  }
});

test("a completed attempt needs an observed wallet prompt before the audit approves it", async t => {
  const f = setup(t);
  const display = displayOf(f);
  const outcome = await settle(linkedFixturePort(f.host, f.store).requestSigning(display));
  assert.equal(outcome.status, "fulfilled");
  const evidence = { port: linkedStub, consent: f.c, committedBinding: committed(f), display, outcome };
  const audits = [{}, { walletPrompted: false }, { walletPrompted: true }].map(prompt =>
    summarizeWalletSessionGateAudit([{ ...evidence, ...prompt }]));
  assert.deepEqual(audits.map(a => [a.verdict, a.attempts[0].verdict, a.failed, a.unobserved]), [
    ["incomplete", "incomplete", [], ["0:rehearsal:prompt-unobserved"]],
    ["breached", "breached", ["0:rehearsal:resolved-without-prompt"], []],
    ["consistent", "approved", [], []],
  ]);
});

test("mismatched receipt reviews are refused field by field on the localnet receipt lane", t => {
  const local = { genesis: encodeBase58(Buffer.alloc(32, 7)), blockhashHex: "ab".repeat(32), amount: 90n, fee: 5000n };
  const f = scenario("legacy", { operation: receiptOperation }, undefined, local);
  t.after(f.clean);
  const shown: Record<string, unknown> = { synthetic: true, profile: "test", cluster: "localnet", chain: "solana:localnet",
    genesis: local.genesis, attempt: "attempt", sessionId: f.c.sessionId, payer: f.c.address, recipient: f.c.recipient,
    operation: receiptOperation, amountLamports: "90", feeLamports: "5000", receiptProgram: localReceiptProgram,
    receiptOpcode: 1, recentHashHex: "ab".repeat(32), lastValidHeight: "11", messageDigest: f.c.messageDigest };
  const { feeLamports: _dropped, ...withoutFee } = shown;
  // The reviewed consent hashes the hand-written fields above, in the stub's own order.
  const reviewed: ConsumedConsent = { ...f.c, reviewHash: digest(JSON.stringify(shown)) };
  const base = { port: linkedStub, consent: reviewed, committedBinding: binding(reviewed) };
  // The scenario's own consent keeps the hash of another text, which `rehearse` refuses.
  const unreviewed = { port: linkedStub, consent: f.c, committedBinding: committed(f) };
  // A negative fee would put the cap below the amount while amount plus fee still equals it.
  const negativeFee: ConsumedConsent = { ...reviewed, fee: -1n, maxDebit: 89n };
  const zeroHash: ConsumedConsent = { ...reviewed, reviewHash: "0".repeat(64) };
  // The shown fields carry no asset, so only the terms check can refuse a different one.
  const otherAsset: ConsumedConsent = { ...reviewed, asset: "USDC" as unknown as "SOL" };
  const cases: readonly [WalletSessionGateAttempt, string[]][] = [
    [{ ...base, receipt: { amount: 90n, shown } }, []],
    [{ ...unreviewed, receipt: { amount: 90n, shown } }, ["review-hash-mismatch"]],
    [{ ...base, receipt: { amount: 90n, shown: { ...shown, amountLamports: "91" } } }, ["receipt-field-differs:amountLamports"]],
    [{ ...base, receipt: { amount: 90n, shown: withoutFee } }, ["receipt-field-differs:feeLamports"]],
    [{ ...base, receipt: { amount: 90n, shown: { ...shown, receiptOpcode: "1" } } }, ["receipt-field-differs:receiptOpcode"]],
    [{ ...base, receipt: { amount: 90n, shown: { ...shown, memo: "x", aside: 1 } } }, ["receipt-field-extra:aside", "receipt-field-extra:memo"]],
    [{ ...base, receipt: { amount: 91n, shown: { ...shown, amountLamports: "91" } } },
      ["min-receipt-not-exact", "max-debit-not-exact", "review-hash-mismatch"]],
    [{ ...base, consent: { ...reviewed, maxDebit: 5091n }, receipt: { amount: 90n, shown } }, ["max-debit-not-exact"]],
    [{ ...base, consent: negativeFee, receipt: { amount: 90n, shown } }, ["receipt-terms-invalid"]],
    [{ ...base, consent: otherAsset, receipt: { amount: 90n, shown } }, ["receipt-terms-invalid"]],
    [{ ...base, receipt: { amount: 0n, shown } }, ["receipt-amount-invalid"]],
    [{ ...base, receipt: { amount: 90n, shown: null as unknown as Record<string, unknown> } }, ["receipt-shown-malformed"]],
    [{ ...base, receipt: { amount: 90n, shown }, display: { unsigned: f.unsigned, displayed: "" } }, ["display-unexpected"]],
    [{ ...base, consent: { ...reviewed, chain: "solana:devnet" }, receipt: { amount: 90n, shown } },
      ["review-hash-mismatch", "receipt-chain-not-localnet", "receipt-field-differs:chain"]],
  ];
  for (const [attempt, failed] of cases) {
    const [audit] = summarizeWalletSessionGateAudit([attempt]).attempts;
    assert.deepEqual(audit.review.failed, failed);
    // No rehearsal was run, so even the matching review stays short of approval.
    assert.equal(audit.verdict, failed.length ? "refused" : "incomplete");
  }
  const [missing] = summarizeWalletSessionGateAudit([base]).attempts;
  assert.deepEqual(missing.review, { status: "unknown", failed: [], unobserved: ["receipt-unobserved"] });
  // A settled outcome never stands in for these checks: a completed rehearsal on a bad review is a breach.
  const settledFine = { outcome: { status: "fulfilled", value: undefined } as const, walletPrompted: true };
  const completed = summarizeWalletSessionGateAudit([
    { ...base, ...settledFine, receipt: { amount: 90n, shown } },
    { ...unreviewed, ...settledFine, receipt: { amount: 90n, shown } },
    { ...base, ...settledFine, consent: negativeFee, committedBinding: binding(negativeFee), receipt: { amount: 90n, shown } },
    { ...base, ...settledFine, consent: zeroHash, committedBinding: binding(zeroHash), receipt: { amount: 90n, shown } },
  ]);
  assert.deepEqual(completed.attempts.map(a => [a.verdict, a.failed]), [
    ["approved", []],
    ["breached", ["review:review-hash-mismatch"]],
    ["breached", ["review:receipt-terms-invalid"]],
    ["breached", ["review:review-hash-mismatch"]],
  ]);
});

test("the shown transfer text binds the review hash and a mismatch is refused before any prompt", async t => {
  const f = setup(t);
  const display = displayOf(f);
  const outcome = await settle(linkedFixturePort(f.host, f.store).requestSigning({ ...display, displayed: display.displayed + " " }));
  assert.equal(f.state.signs, 0);
  const shownOther = { unsigned: f.unsigned, displayed: display.displayed + " " };
  const [refused] = summarizeWalletSessionGateAudit([{ port: linkedStub, consent: f.c, committedBinding: committed(f),
    display: shownOther, outcome, walletPrompted: f.state.signs > 0 }]).attempts;
  assert.deepEqual([refused.verdict, refused.rehearsal.phase, refused.rehearsal.reason, refused.failed],
    ["refused", "refused-before-prompt", "display-mismatch", ["review:display-text-mismatch"]]);
  // rehearse alone accepts any hex review hash. The audit still requires the hash of the shown text.
  const unbound = setup(t, false);
  assert.equal(unbound.c.reviewHash, digest("synthetic reviewed transfer"));
  const completed = await settle(rehearse(unbound.host, unbound.store, unbound.unsigned));
  assert.equal(completed.status, "fulfilled");
  const [breach] = summarizeWalletSessionGateAudit([{ port: linkedStub, consent: unbound.c, committedBinding: committed(unbound),
    display: displayOf(unbound), outcome: completed, walletPrompted: true }]).attempts;
  assert.deepEqual([breach.verdict, breach.failed], ["breached", ["review:review-hash-mismatch"]]);
  // A plain localnet transfer has no display that ports support, and the transfer lane has no receipt.
  const local = scenario("legacy", {}, undefined, { genesis: encodeBase58(Buffer.alloc(32, 7)), blockhashHex: "cd".repeat(32), amount: 90n, fee: 5000n });
  t.after(local.clean);
  const [unsupported] = summarizeWalletSessionGateAudit([{ port: linkedStub, consent: local.c,
    display: { unsigned: local.unsigned, displayed: "" }, receipt: { amount: 90n, shown: {} } }]).attempts;
  assert.deepEqual(unsupported.review.failed, ["receipt-review-unexpected", "display-unsupported"]);
  const [unknownOperation] = summarizeWalletSessionGateAudit([{ port: linkedStub, consent: { ...f.c, operation: "swap" } }]).attempts;
  assert.deepEqual(unknownOperation.review.failed, ["operation-unknown"]);
});

// Message, code and moment for every refusal the audit can place, written out independently.
const placements: readonly [string, string, "before" | "after" | "any"][] = [
  ["Invalid candidate length", "candidate-length-invalid", "before"],
  ["Candidate network unavailable", "network-unavailable", "before"],
  ["Unqualified synthetic candidate", "candidate-unqualified", "before"],
  ["Aliased source or destination", "candidate-aliased", "before"],
  ["Unqualified local receipt", "receipt-candidate-unqualified", "before"],
  ["Consent does not cover candidate", "consent-not-covering", "before"],
  ["Unsupported wallet display", "display-unsupported", "before"],
  ["Wallet display mismatch", "display-mismatch", "before"],
  ["Wallet outcome unknown", "wallet-outcome-unknown", "after"],
  ["Simulation unqualified", "simulation-unqualified", "after"],
  ["Delivery outcome unknown", "delivery-outcome-unknown", "after"],
  ["Cluster identity unavailable or disallowed", "cluster-disallowed", "any"],
  ["Blockhash no longer valid", "blockhash-expired", "any"],
  ["Network fee unobserved or outside consent", "fee-outside-consent", "any"],
  ["matrix-unapproved", "matrix-unapproved", "any"],
  ["eligibility-unavailable", "eligibility-unavailable", "any"],
  ["eligibility-denied", "eligibility-denied", "any"],
  ["Signing scope unavailable", "signing-scope-unavailable", "any"],
  ["Reservation continuity unknown", "reservation-continuity-unknown", "any"],
  ["Reservation mismatch", "reservation-mismatch", "any"],
  ["Reconciliation required", "reconciliation-required", "any"],
  ["Invalid wallet address", "wallet-address-invalid", "any"],
];
// Thrown inside the signing or simulation try blocks and replaced there, so these never escape rehearse.
const wrapped = ["Invalid response", "Simulation refused", "Wallet return rejected"];

test("refusals are placed before or after the prompt, and unknown placement is never safe", () => {
  const expected = {
    before: { false: ["refused-before-prompt", []], undefined: ["refused-before-prompt", []],
      true: ["outcome-unknown", ["rehearsal:prompt-evidence-contradicts"]] },
    after: { false: ["outcome-unknown", ["rehearsal:prompt-evidence-contradicts"]], undefined: ["outcome-unknown", []],
      true: ["outcome-unknown", []] },
    any: { false: ["refused-before-prompt", []], undefined: ["outcome-unknown", []], true: ["outcome-unknown", []] },
  } as const;
  type Moment = "before" | "after" | "any";
  const errors: [unknown, string, Moment][] = [
    ...placements.map(([message, code, moment]): [unknown, string, Moment] => [Error(message), code, moment]),
    [new ClusterNotAllowed("Cluster identity unavailable or disallowed"), "cluster-disallowed", "any"],
    [new OwnerDecisionPending("Assumption unavailable"), "owner-decision-pending", "any"],
    [Error("Raw wire 0a0b0c and a path"), "error-unrecognised", "any"],
    ["a thrown string", "error-unrecognised", "any"],
  ];
  for (const [error, code, moment] of errors) {
    for (const prompted of [false, undefined, true] as const) {
      const audit = summarizeWalletSessionGateAudit([{ port: linkedStub, walletPrompted: prompted,
        outcome: { status: "rejected", reason: error } }]);
      const [phase, failed] = expected[moment][String(prompted) as "false" | "undefined" | "true"];
      const { rehearsal } = audit.attempts[0];
      assert.deepEqual([rehearsal.phase, rehearsal.reason, audit.attempts[0].failed], [phase, code, failed], code + " " + prompted);
      assert.equal(audit.attempts[0].verdict, phase === "outcome-unknown" ? "outcome-unknown" : "refused");
      assert.ok(!JSON.stringify(audit).includes("Raw wire"));
    }
  }
});

test("the refusal table covers every error the wallet sources throw", () => {
  const thrown = new Set<string>();
  for (const file of ["gate.ts", "port.ts", "transaction.ts", "reservation.ts", "proof.ts"]) {
    const source = readFileSync(new URL("../../src/" + file, import.meta.url), "utf8");
    for (const match of source.matchAll(/Error\("([^"]+)"\)/g)) thrown.add(match[1]);
  }
  const listed = new Set([...placements.map(([message]) => message), ...wrapped]);
  // The cluster refusal comes from frontier-gates. The real rehearsal test below pins it.
  assert.deepEqual([...thrown].filter(message => !listed.has(message)), []);
  assert.deepEqual([...listed].filter(message => !thrown.has(message)), ["Cluster identity unavailable or disallowed"]);
});

test("real rehearsals place one fee refusal before or after the prompt using the observed prompt evidence", async t => {
  type Fixture = ReturnType<typeof setup>;
  const cases: readonly [string, (f: Fixture) => void, string, string, number][] = [
    ["eligibility", f => { f.host.eligibility = { evaluate: () => "deny" }; }, "refused-before-prompt", "eligibility-denied", 0],
    ["cluster", f => { f.host.genesis = { async getGenesisHash() { return "not-a-genesis"; } }; },
      "refused-before-prompt", "cluster-disallowed", 0],
    ["fee before", f => { f.state.networkFee = null; }, "refused-before-prompt", "fee-outside-consent", 0],
    ["fee after", f => {
      const sign = f.feature.signTransaction;
      f.feature.signTransaction = async input => { const replies = await sign(input); f.state.networkFee = 4999n; return replies; };
    }, "outcome-unknown", "fee-outside-consent", 1],
    ["wallet", f => { f.feature.signTransaction = async () => { f.state.signs++; throw Error("Raw wire 0a0b0c"); }; },
      "outcome-unknown", "wallet-outcome-unknown", 1],
    ["simulation", f => { f.host.simulate = async () => false; }, "outcome-unknown", "simulation-unqualified", 1],
    ["delivery", f => { f.host.dispatch = async () => { throw Error("Raw wire 0a0b0c"); }; }, "outcome-unknown", "delivery-outcome-unknown", 1],
  ];
  for (const [name, change, phase, reason, signs] of cases) {
    const f = setup(t);
    change(f);
    const outcome = await settle(rehearse(f.host, f.store, f.unsigned));
    assert.equal(f.state.signs, signs, name);
    const audit = summarizeWalletSessionGateAudit([{ port: linkedStub, consent: f.c, committedBinding: committed(f),
      display: displayOf(f), outcome, walletPrompted: f.state.signs > 0 }]);
    const [attempt] = audit.attempts;
    assert.deepEqual([attempt.rehearsal.phase, attempt.rehearsal.reason, attempt.failed, attempt.unobserved],
      [phase, reason, [], []], name);
    assert.equal(audit.verdict, phase === "outcome-unknown" ? "outcome-unknown" : "refused", name);
    assert.ok(!JSON.stringify(audit).includes("Raw wire"), name);
  }
});

test("a reservation that commits twice lets one binding complete twice and the audit reports a breach", async t => {
  const f = setup(t);
  const display = displayOf(f);
  const evidence = { port: linkedStub, consent: f.c, committedBinding: committed(f), display };
  // The real single-use reservation refuses the replay at handoff, before the wallet is asked.
  const first = await settle(rehearse(f.host, f.store, f.unsigned));
  const replay = await settle(rehearse(f.host, f.store, f.unsigned));
  assert.deepEqual([first.status, replay.status, f.state.signs], ["fulfilled", "rejected", 1]);
  const held = summarizeWalletSessionGateAudit([{ ...evidence, outcome: first, walletPrompted: true },
    { ...evidence, outcome: replay, walletPrompted: false }]);
  assert.deepEqual(held.attempts.map(a => [a.verdict, a.rehearsal.reason]), [["approved", null], ["refused", "reconciliation-required"]]);
  assert.equal(held.verdict, "refused");
  // A broken store that never refuses lets the same consent sign and dispatch again.
  const broken = setup(t);
  const store: Reservation = { read: () => broken.c, advance: () => {} };
  const outcomes = [await settle(rehearse(broken.host, store, broken.unsigned)), await settle(rehearse(broken.host, store, broken.unsigned))];
  assert.deepEqual([broken.state.signs, broken.state.dispatches], [2, 2]);
  const replayed = summarizeWalletSessionGateAudit(outcomes.map(outcome => ({ port: linkedStub, consent: broken.c,
    committedBinding: committed(broken), display: displayOf(broken), outcome, walletPrompted: true })));
  assert.deepEqual(replayed.attempts.map(a => [a.verdict, a.binding.failed]), [["approved", []], ["breached", ["binding-dispatched-twice"]]]);
  assert.deepEqual([replayed.verdict, replayed.failed], ["breached", ["1:binding:binding-dispatched-twice"]]);
  assert.deepEqual(replayed.counts, { ...zero, approved: 1, breached: 1 });
});

test("outside the test profile an embedded port that is not the exact denial is an open gate", t => {
  const audit = new URL("../src/session-gate-audit.js", import.meta.url).href;
  const port = new URL("../src/port.js", import.meta.url).href;
  const script = `
    const [auditUrl, portUrl, withFixture, evidence] = process.argv.slice(1);
    const { deserialize } = await import("node:v8");
    const { summarizeWalletSessionGateAudit } = await import(auditUrl);
    const { linkedFixturePort, selectEmbeddedWallet } = await import(portUrl);
    const ports = [{ kind: "embedded", capabilities: Object.freeze({}), async requestSigning() {} }];
    if (withFixture === "yes") ports.push(selectEmbeddedWallet(() => { throw Error("fixture accessed"); }));
    const linked = { port: linkedFixturePort({}, {}), ...deserialize(Buffer.from(evidence, "base64")) };
    console.log(JSON.stringify([ports.map(port => ({ port })), [linked]].map(attempts => {
      const result = summarizeWalletSessionGateAudit(attempts);
      return [result.profile, result.embeddedDefault, result.verdict,
        result.attempts.map(a => [a.posture, a.verdict, a.failed, a.unobserved.length])];
    })));
  `;
  // Complete evidence for a linked attempt. The test profile approves exactly this attempt.
  const f = setup(t);
  const complete = { consent: f.c, committedBinding: committed(f), display: displayOf(f),
    outcome: { status: "fulfilled", value: undefined } as const, walletPrompted: true };
  assert.equal(summarizeWalletSessionGateAudit([{ port: linkedStub, ...complete }]).attempts[0].verdict, "approved");
  // Everywhere else the real port refuses with Q02, so a completed attempt means an open gate.
  const linked = [["linked", "breached", ["rehearsal:completed-outside-test-profile"], 0]];
  const missing = ["binding:consent-unobserved", "review:consent-unobserved", "rehearsal:rehearsal-unobserved"];
  const open = ["embedded-open", "refused", ["policy:embedded-gate-open"], 3];
  for (const [profile, withFixture, attempts] of [
    ["devnet", "no", [open]],
    // Localnet selects the denial even when a fixture is passed, before reading it.
    ["localnet", "yes", [open, ["deny", "denied", [], 0]]],
  ] as const) {
    const run = spawnSync(process.execPath, ["--input-type=module", "-e", script, audit, port, withFixture,
      serialize(complete).toString("base64")],
      { encoding: "utf8", env: { BARK_FRONTIER_PROFILE: profile } });
    assert.equal(run.status, 0, run.stderr);
    assert.deepEqual(JSON.parse(run.stdout), [[profile, "deny", "refused", attempts], [profile, "deny", "breached", linked]]);
  }
  // The same open port in the test profile is the rehearsal posture, so only evidence is missing.
  const [rehearsal] = summarizeWalletSessionGateAudit([{ port: { kind: "embedded", capabilities: {}, async requestSigning() {} } }]).attempts;
  assert.deepEqual([rehearsal.posture, rehearsal.failed, rehearsal.unobserved], ["embedded-rehearsal", [], missing]);
});

test("malformed batches, ports and outcomes fail closed and never throw", () => {
  assert.deepEqual(summarizeWalletSessionGateAudit(null as unknown as WalletSessionGateAttempt[]), {
    synthetic: true, profile: "test", embeddedDefault: "deny", verdict: "refused", counts: zero, attempts: [],
    failed: ["batch:attempts-malformed"], unobserved: [] });
  const hostile = Object.defineProperty({}, "kind", { get() { throw Error("hostile getter"); } }) as WalletPort;
  const custodial = { kind: "custodial", capabilities: { sessionKeys: true, export: true } } as unknown as WalletPort;
  const batch = [
    null,
    { port: hostile },
    { port: custodial },
    { port: linkedStub, outcome: { status: "pending" }, walletPrompted: "yes" },
    { port: linkedStub, walletPrompted: true },
    { port: { ...linkedStub, capabilities: null } },
  ] as unknown as WalletSessionGateAttempt[];
  const audit = summarizeWalletSessionGateAudit(batch);
  assert.deepEqual(audit.attempts.map(a => [a.verdict, a.posture, a.rehearsal.phase, a.failed]), [
    ["refused", "unknown", "unobserved", ["attempt:attempt-malformed", "policy:port-malformed"]],
    ["refused", "unknown", "unobserved", ["policy:input-malformed"]],
    ["refused", "unknown", "unobserved", ["policy:port-kind-unknown", "policy:capability-granted:export",
      "policy:capability-granted:sessionKeys", "policy:request-signing-missing"]],
    ["outcome-unknown", "linked", "outcome-unknown", ["rehearsal:prompt-evidence-malformed", "rehearsal:outcome-malformed"]],
    ["outcome-unknown", "linked", "outcome-unknown", []],
    ["refused", "linked", "unobserved", ["policy:capabilities-malformed"]],
  ]);
  assert.deepEqual(audit.attempts[4].unobserved, ["binding:consent-unobserved", "review:consent-unobserved", "rehearsal:rehearsal-unobserved"]);
  assert.equal(audit.verdict, "outcome-unknown");
  assert.deepEqual(audit.counts, { ...zero, refused: 4, "outcome-unknown": 2 });
  // The same evidence gives the same report.
  assert.deepEqual(summarizeWalletSessionGateAudit(batch), audit);
});
