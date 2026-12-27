import { OwnerDecisionPending } from "@bark/frontier-gates/decisions";
import { profile, type Profile } from "@bark/frontier-gates/profile";
import { binding, receiptReview, type ConsumedConsent } from "./gate.js";
import { DenyEmbeddedWallet, selectEmbeddedWallet, transferDisplay, type WalletPort } from "./port.js";
import { digest } from "./proof.js";
import { inspectUnsigned } from "./transaction.js";

// Read-only audit of a batch of synthetic F9 wallet session attempts. Each attempt is graded on
// four gates. They are the embedded-wallet policy, the binding fingerprint, the reviewed text and
// the settled `rehearse` outcome. It never signs, reserves, reads a clock or file, or uses a network.
// An "approved" attempt is a report on synthetic evidence. It grants no signing authority.

/** One observed wallet session attempt. An absent field is unobserved evidence, never a pass. */
export interface WalletSessionGateAttempt {
  /** The port the session selected, for example from `selectEmbeddedWallet` or `linkedFixturePort`. */
  readonly port: WalletPort;
  /** The consumed consent the attempt was bound to. A denied embedded wallet needs none. */
  readonly consent?: ConsumedConsent;
  /** Fingerprint the reservation committed for this attempt. */
  readonly committedBinding?: string;
  /** Plain transfer lane: the unsigned bytes and the exact text the wallet request showed. */
  readonly display?: { readonly unsigned: Uint8Array; readonly displayed: string };
  /** Receipt lane: the plan amount and the fields the localnet approval stub showed. */
  readonly receipt?: { readonly amount: bigint; readonly shown: Readonly<Record<string, unknown>> };
  /** Settled `rehearse` or `requestSigning` promise, in the shape `Promise.allSettled` gives. */
  readonly outcome?: PromiseSettledResult<unknown>;
  /** Whether the wallet's `signTransaction` was called. Absent means nobody observed it. */
  readonly walletPrompted?: boolean;
}

// "unknown" means the evidence was not supplied. It is never read as "pass".
export type SessionGateStatus = "pass" | "fail" | "unknown" | "not-applicable";

export interface SessionGateCheck {
  readonly status: SessionGateStatus;
  readonly failed: readonly string[];
  readonly unobserved: readonly string[];
}

/**
 * What the settled attempt shows. "refused-before-prompt" is a gate refusal with nothing signed.
 * "outcome-unknown" means the wallet was or may have been prompted: do not retry. A "denied"
 * attempt met the exact embedded-wallet denial, which never reaches a wallet.
 */
export type RehearsalPhase = "unobserved" | "denied" | "refused-before-prompt" | "outcome-unknown" | "completed";

export interface SessionGateRehearsal {
  readonly phase: RehearsalPhase;
  /** Refusal code of a rejected attempt. Raw error text is never copied into the report. */
  readonly reason: string | null;
  /** Evidence against the gates, such as a denied port that resolved. */
  readonly failed: readonly string[];
  readonly unobserved: readonly string[];
}

export type WalletPosture = "deny" | "linked" | "embedded-rehearsal" | "embedded-open" | "unknown";

/**
 * "breached": the attempt completed although a check failed. "outcome-unknown": do not retry.
 * "refused": a gate or this audit refused it. "denied": the exact embedded denial held.
 * "incomplete": evidence is missing. "approved": every gate passed and the rehearsal completed.
 */
export type SessionGateVerdict = "breached" | "outcome-unknown" | "refused" | "denied" | "incomplete" | "approved";

export interface SessionGateAttemptAudit {
  readonly index: number;
  readonly walletKind: "linked" | "embedded" | "unknown";
  readonly posture: WalletPosture;
  readonly verdict: SessionGateVerdict;
  readonly fingerprint: string | null;
  readonly policy: SessionGateCheck;
  readonly binding: SessionGateCheck;
  readonly review: SessionGateCheck;
  readonly rehearsal: SessionGateRehearsal;
  /** Every failed code as `<section>:<code>`, in section order. */
  readonly failed: readonly string[];
  /** Every missing piece of evidence as `<section>:<code>`, in section order. */
  readonly unobserved: readonly string[];
}

export interface WalletSessionGateAudit {
  readonly synthetic: true;
  readonly profile: Profile;
  /** Posture of `selectEmbeddedWallet()` without a fixture. "deny" is the fail-closed default. */
  readonly embeddedDefault: "deny" | "not-deny";
  /** Worst attempt verdict. An empty batch is "empty" and never reads as approved. */
  readonly verdict: "empty" | "consistent" | "incomplete" | "refused" | "outcome-unknown" | "breached";
  readonly counts: Readonly<Record<SessionGateVerdict, number>>;
  readonly attempts: readonly SessionGateAttemptAudit[];
  /** Batch codes as `batch:<code>`, then attempt codes as `<index>:<section>:<code>`. */
  readonly failed: readonly string[];
  readonly unobserved: readonly string[];
}

const receiptOperation = "transfer-with-localnet-receipt";
const passed: SessionGateCheck = section([], []);
const notApplicable: SessionGateCheck = Object.freeze({ status: "not-applicable", failed: Object.freeze([]), unobserved: Object.freeze([]) });

function section(failed: readonly string[], unobserved: readonly string[]): SessionGateCheck {
  return Object.freeze({ status: failed.length ? "fail" : unobserved.length ? "unknown" : "pass",
    failed: Object.freeze([...failed]), unobserved: Object.freeze([...unobserved]) });
}

// Hostile or malformed input fails its section instead of escaping as an exception.
function guarded<T>(run: () => T, malformed: () => T): T {
  try { return run(); } catch { return malformed(); }
}

// The exact class with no own properties, so no instance field or method can shadow the denial.
// Its `requestSigning` only calls `requireDecision("Q02")`, which always throws.
function exactDeny(port: unknown): boolean {
  return typeof port === "object" && port !== null && Object.getPrototypeOf(port) === DenyEmbeddedWallet.prototype
    && Reflect.ownKeys(port).length === 0;
}

interface PolicyResult {
  readonly check: SessionGateCheck;
  readonly walletKind: SessionGateAttemptAudit["walletKind"];
  readonly posture: WalletPosture;
}

// Q02 holds the embedded wallet. Only the test profile composes the fixture port that
// `selectEmbeddedWallet(fixture)` returns. In any other profile an embedded port that is not the
// exact denial opens a gate. No port may claim session keys, recovery or export.
function auditPolicy(port: unknown): PolicyResult {
  if (exactDeny(port)) return { check: passed, walletKind: "embedded", posture: "deny" };
  if (typeof port !== "object" || port === null)
    return { check: section(["port-malformed"], []), walletKind: "unknown", posture: "unknown" };
  const failed: string[] = [];
  const candidate = port as WalletPort;
  const kind: unknown = candidate.kind;
  let walletKind: PolicyResult["walletKind"] = "unknown", posture: WalletPosture = "unknown";
  if (kind === "linked") walletKind = posture = "linked";
  else if (kind === "embedded") {
    walletKind = "embedded";
    posture = profile === "test" ? "embedded-rehearsal" : "embedded-open";
    if (posture === "embedded-open") failed.push("embedded-gate-open");
  } else failed.push("port-kind-unknown");
  const capabilities: unknown = candidate.capabilities;
  if (typeof capabilities !== "object" || capabilities === null) failed.push("capabilities-malformed");
  else for (const name of Object.keys(capabilities).sort()) failed.push("capability-granted:" + name);
  if (typeof candidate.requestSigning !== "function") failed.push("request-signing-missing");
  return { check: section(failed, []), walletKind, posture };
}

// The fingerprint `rehearse` advances the reservation with must be the one it committed.
function auditBinding(attempt: WalletSessionGateAttempt): { check: SessionGateCheck; fingerprint: string | null } {
  const c = attempt.consent;
  if (c === undefined) return { check: section([], ["consent-unobserved"]), fingerprint: null };
  if (typeof c !== "object" || c === null) return { check: section(["consent-malformed"], []), fingerprint: null };
  const failed: string[] = [], unobserved: string[] = [];
  if (c.synthetic !== true) failed.push("consent-not-synthetic");
  let fingerprint: string | null = null;
  try { fingerprint = binding(c); } catch { failed.push("binding-uncomputable"); }
  const committed: unknown = attempt.committedBinding;
  if (committed === undefined) unobserved.push("binding-uncommitted");
  else if (fingerprint !== null && committed !== fingerprint) failed.push("binding-mismatch");
  return { check: section(failed, unobserved), fingerprint };
}

// The consent terms that `rehearse` requires on both lanes, whatever amount the transaction moves.
function termsAccepted(c: ConsumedConsent): boolean {
  return typeof c.minReceipt === "bigint" && typeof c.maxDebit === "bigint" && typeof c.fee === "bigint"
    && c.fee >= 0n && c.minReceipt > 0n && c.maxDebit <= (1n << 64n) - 1n && c.asset === "SOL" && c.decimals === 9
    && Boolean(c.consentId) && Boolean(c.attempt) && /^[0-9a-f]{64}$/.test(c.quoteHash);
}

// Plain transfer lane (rev12-w-002): the shown text must be `transferDisplay` for these bytes,
// and the consent's review hash must be that text's digest. Ports refuse anything else. The text
// repeats the consent's own claims, so the consent must also cover the message, its recipient and
// the amount plus fee, exactly as `rehearse` requires.
function displayFlags(c: ConsumedConsent, display: NonNullable<WalletSessionGateAttempt["display"]>, failed: string[]): void {
  let expected: string, plan: ReturnType<typeof inspectUnsigned>;
  try {
    const unsigned = Buffer.from(display.unsigned);
    expected = transferDisplay(c, unsigned);
    plan = inspectUnsigned(unsigned, c.address, c.recentHashHex);
  } catch {
    failed.push("display-unsupported");
    return;
  }
  if (display.displayed !== expected) failed.push("display-text-mismatch");
  if (c.reviewHash !== digest(expected)) failed.push("review-hash-mismatch");
  if (c.messageDigest !== digest(plan.message)) failed.push("message-digest-mismatch");
  if (c.recipient !== plan.recipient) failed.push("recipient-mismatch");
  if (!termsAccepted(c) || plan.amount < c.minReceipt || plan.amount + c.fee > c.maxDebit)
    failed.push("transfer-terms-not-covering");
}

// Receipt lane: the receipt must be the plan amount and the fee must not be negative. The cap
// is amount plus fee, exactly. `rehearse` requires the consent's review hash to be the digest of
// the `receiptReview` text, and every shown field must equal that text. A settled outcome is
// only evidence, so the audit repeats each of these checks.
function receiptFlags(c: ConsumedConsent, receipt: NonNullable<WalletSessionGateAttempt["receipt"]>, failed: string[]): void {
  const { amount, shown } = receipt;
  if (typeof amount !== "bigint" || amount <= 0n) {
    failed.push("receipt-amount-invalid");
    return;
  }
  if (!termsAccepted(c)) {
    failed.push("receipt-terms-invalid");
    return;
  }
  if (c.minReceipt !== amount) failed.push("min-receipt-not-exact");
  if (c.maxDebit !== amount + c.fee) failed.push("max-debit-not-exact");
  let review: Readonly<Record<string, unknown>>;
  try { review = receiptReview(c, amount); } catch {
    failed.push("receipt-review-uncomputable");
    return;
  }
  if (c.reviewHash !== digest(JSON.stringify(review))) failed.push("review-hash-mismatch");
  // The stub always says cluster "localnet". A consent on any other chain contradicts it.
  if (review.chain !== "solana:localnet") failed.push("receipt-chain-not-localnet");
  if (typeof shown !== "object" || shown === null || Array.isArray(shown)) {
    failed.push("receipt-shown-malformed");
    return;
  }
  for (const key of Object.keys(review))
    if (!Object.hasOwn(shown, key) || shown[key] !== review[key]) failed.push("receipt-field-differs:" + key);
  for (const key of Object.keys(shown).sort())
    if (!Object.hasOwn(review, key)) failed.push("receipt-field-extra:" + key);
}

function auditReview(attempt: WalletSessionGateAttempt): SessionGateCheck {
  const c = attempt.consent;
  if (c === undefined) return section([], ["consent-unobserved"]);
  if (typeof c !== "object" || c === null) return section(["consent-malformed"], []);
  const failed: string[] = [], unobserved: string[] = [];
  const { display, receipt } = attempt;
  if (c.operation === "transfer") {
    if (receipt !== undefined) failed.push("receipt-review-unexpected");
    if (display === undefined) unobserved.push("display-unobserved");
    else displayFlags(c, display, failed);
  } else if (c.operation === receiptOperation) {
    if (display !== undefined) failed.push("display-unexpected");
    if (receipt === undefined) unobserved.push("receipt-unobserved");
    else receiptFlags(c, receipt, failed);
  } else failed.push("operation-unknown");
  return section(failed, unobserved);
}

type Moment = "before-prompt" | "after-prompt" | "any-stage";

// Every message `rehearse` and the fixture ports can reject with, mapped to a code and to when it
// can happen. "any-stage" messages come from checks repeated at handoff, after signing and before
// dispatch, so the prompt evidence alone places them. Anything unlisted counts as "any-stage".
const knownRefusals: readonly (readonly [message: string, code: string, moment: Moment])[] = [
  ["Invalid candidate length", "candidate-length-invalid", "before-prompt"],
  ["Candidate network unavailable", "network-unavailable", "before-prompt"],
  ["Unqualified synthetic candidate", "candidate-unqualified", "before-prompt"],
  ["Aliased source or destination", "candidate-aliased", "before-prompt"],
  ["Unqualified local receipt", "receipt-candidate-unqualified", "before-prompt"],
  ["Consent does not cover candidate", "consent-not-covering", "before-prompt"],
  ["Unsupported wallet display", "display-unsupported", "before-prompt"],
  ["Wallet display mismatch", "display-mismatch", "before-prompt"],
  ["Wallet outcome unknown", "wallet-outcome-unknown", "after-prompt"],
  ["Simulation unqualified", "simulation-unqualified", "after-prompt"],
  ["Delivery outcome unknown", "delivery-outcome-unknown", "after-prompt"],
  ["Cluster identity unavailable or disallowed", "cluster-disallowed", "any-stage"],
  ["Blockhash no longer valid", "blockhash-expired", "any-stage"],
  ["Network fee unobserved or outside consent", "fee-outside-consent", "any-stage"],
  ["matrix-unapproved", "matrix-unapproved", "any-stage"],
  ["eligibility-unavailable", "eligibility-unavailable", "any-stage"],
  ["eligibility-denied", "eligibility-denied", "any-stage"],
  ["Signing scope unavailable", "signing-scope-unavailable", "any-stage"],
  ["Reservation continuity unknown", "reservation-continuity-unknown", "any-stage"],
  ["Reservation mismatch", "reservation-mismatch", "any-stage"],
  ["Reconciliation required", "reconciliation-required", "any-stage"],
  ["Invalid wallet address", "wallet-address-invalid", "any-stage"],
];

function refusalOf(error: unknown): { code: string; moment: Moment } {
  // Q02 and Q05 fences throw this at qualification, at every hook and in the fixture ports.
  if (error instanceof OwnerDecisionPending) return { code: "owner-decision-pending", moment: "any-stage" };
  let message: unknown;
  try { message = error instanceof Error ? error.message : undefined; } catch { message = undefined; }
  for (const [text, code, moment] of knownRefusals) if (message === text) return { code, moment };
  return { code: "error-unrecognised", moment: "any-stage" };
}

function rehearsal(phase: RehearsalPhase, reason: string | null, failed: readonly string[], unobserved: readonly string[]): SessionGateRehearsal {
  return Object.freeze({ phase, reason, failed: Object.freeze([...failed]), unobserved: Object.freeze([...unobserved]) });
}

type Settled = { kind: "fulfilled" } | { kind: "rejected"; reason: unknown } | { kind: "malformed" };

function settledOf(outcome: unknown): Settled {
  if (typeof outcome !== "object" || outcome === null) return { kind: "malformed" };
  const { status } = outcome as { status?: unknown };
  if (status === "fulfilled") return { kind: "fulfilled" };
  if (status === "rejected") return { kind: "rejected", reason: (outcome as { reason?: unknown }).reason };
  return { kind: "malformed" };
}

// The exact denial never reaches a wallet, so its structure is the evidence. An observed outcome
// must be the Q02 refusal. A resolved or prompted denial contradicts the class and fails.
function auditDenied(attempt: WalletSessionGateAttempt): SessionGateRehearsal {
  if (attempt.walletPrompted === true) return rehearsal("outcome-unknown", null, ["denied-port-prompted"], []);
  if (attempt.outcome === undefined) return rehearsal("denied", null, [], []);
  const settled = settledOf(attempt.outcome);
  if (settled.kind === "fulfilled") return rehearsal("completed", null, ["denied-port-resolved"], []);
  if (settled.kind === "rejected" && settled.reason instanceof OwnerDecisionPending)
    return rehearsal("denied", "owner-decision-pending", [], []);
  return rehearsal("denied", null, ["deny-outcome-unexpected"], []);
}

// Unknown is never safe. A refusal that the evidence cannot place before the prompt has an
// unknown outcome. So does any prompted attempt that never settled. A completed attempt needs the
// observed prompt. Outside the test profile every fixture port refuses with Q02, so a completed
// attempt there means an open gate.
function auditRehearsal(attempt: WalletSessionGateAttempt): SessionGateRehearsal {
  const failed: string[] = [];
  let prompted: boolean | undefined;
  const claim: unknown = attempt.walletPrompted;
  if (claim === true || claim === false) prompted = claim;
  else if (claim !== undefined) failed.push("prompt-evidence-malformed");
  if (attempt.outcome === undefined)
    return rehearsal(prompted === true ? "outcome-unknown" : "unobserved", null, failed, ["rehearsal-unobserved"]);
  const settled = settledOf(attempt.outcome);
  if (settled.kind === "malformed") return rehearsal("outcome-unknown", null, [...failed, "outcome-malformed"], []);
  if (settled.kind === "fulfilled") {
    if (prompted === false) failed.push("resolved-without-prompt");
    if (profile !== "test") failed.push("completed-outside-test-profile");
    return rehearsal("completed", null, failed, prompted === undefined ? ["prompt-unobserved"] : []);
  }
  const { code, moment } = refusalOf(settled.reason);
  if ((moment === "before-prompt" && prompted === true) || (moment === "after-prompt" && prompted === false))
    failed.push("prompt-evidence-contradicts");
  const before = moment === "before-prompt" ? prompted !== true : moment === "any-stage" && prompted === false;
  return rehearsal(before ? "refused-before-prompt" : "outcome-unknown", code, failed, []);
}

function verdictOf(failed: readonly string[], unobserved: readonly string[], posture: WalletPosture, phase: RehearsalPhase): SessionGateVerdict {
  if (phase === "completed" && failed.length) return "breached";
  if (phase === "outcome-unknown") return "outcome-unknown";
  if (failed.length || phase === "refused-before-prompt") return "refused";
  if (posture === "deny") return "denied";
  return unobserved.length ? "incomplete" : "approved";
}

function auditAttempt(entry: unknown, index: number, completed: string[]): SessionGateAttemptAudit {
  const attempt = (typeof entry === "object" && entry !== null ? entry : {}) as WalletSessionGateAttempt;
  const malformedEntry = attempt !== entry;
  const policy = guarded(() => auditPolicy(attempt.port),
    () => ({ check: section(["input-malformed"], []), walletKind: "unknown" as const, posture: "unknown" as const }));
  const denied = policy.posture === "deny";
  let fingerprint: string | null = null;
  let bound = denied ? notApplicable : guarded(() => {
    const result = auditBinding(attempt);
    fingerprint = result.fingerprint;
    return result.check;
  }, () => section(["input-malformed"], []));
  const review = denied ? notApplicable : guarded(() => auditReview(attempt), () => section(["input-malformed"], []));
  const settled = guarded(() => denied ? auditDenied(attempt) : auditRehearsal(attempt),
    () => rehearsal("outcome-unknown", null, ["input-malformed"], []));
  // A reservation commits each binding once. A second completed attempt for it is a replay.
  if (settled.phase === "completed" && fingerprint !== null) {
    if (completed.includes(fingerprint)) bound = section([...bound.failed, "binding-dispatched-twice"], bound.unobserved);
    else completed.push(fingerprint);
  }
  const failed: string[] = malformedEntry ? ["attempt:attempt-malformed"] : [];
  const unobserved: string[] = [];
  for (const [name, check] of [["policy", policy.check], ["binding", bound], ["review", review], ["rehearsal", settled]] as const) {
    for (const code of check.failed) failed.push(name + ":" + code);
    for (const code of check.unobserved) unobserved.push(name + ":" + code);
  }
  return Object.freeze({
    index, walletKind: policy.walletKind, posture: policy.posture,
    verdict: verdictOf(failed, unobserved, policy.posture, settled.phase),
    fingerprint, policy: policy.check, binding: bound, review, rehearsal: settled,
    failed: Object.freeze(failed), unobserved: Object.freeze(unobserved),
  });
}

const verdictOrder = ["breached", "outcome-unknown", "refused", "incomplete"] as const;

/**
 * Audits a batch of synthetic wallet session attempts against the embedded-wallet denial, the
 * binding fingerprint, the reviewed text and the settled rehearsal. It fails closed: any failed
 * check refuses its attempt, and an attempt that completed despite one is a breach.
 */
export function summarizeWalletSessionGateAudit(attempts: readonly WalletSessionGateAttempt[]): WalletSessionGateAudit {
  const batchFailed: string[] = [];
  const embeddedDefault = guarded(() => exactDeny(selectEmbeddedWallet()), () => false) ? "deny" : "not-deny";
  if (embeddedDefault !== "deny") batchFailed.push("batch:embedded-default-not-deny");
  const list: readonly unknown[] = Array.isArray(attempts) ? attempts : [];
  if (!Array.isArray(attempts)) batchFailed.push("batch:attempts-malformed");
  const completed: string[] = [];
  const audited: SessionGateAttemptAudit[] = [];
  for (let index = 0; index < list.length; index++) audited.push(auditAttempt(list[index], index, completed));
  const counts: Record<SessionGateVerdict, number> = { breached: 0, "outcome-unknown": 0, refused: 0, denied: 0, incomplete: 0, approved: 0 };
  const failed = [...batchFailed], unobserved: string[] = [];
  for (const audit of audited) {
    counts[audit.verdict]++;
    for (const code of audit.failed) failed.push(audit.index + ":" + code);
    for (const code of audit.unobserved) unobserved.push(audit.index + ":" + code);
  }
  // An open embedded default is a breach of the policy itself. A malformed batch refuses.
  const worst = verdictOrder.find(name => counts[name] > 0);
  const verdict: WalletSessionGateAudit["verdict"] = embeddedDefault !== "deny" ? "breached" : worst
    ?? (batchFailed.length ? "refused" : audited.length ? "consistent" : "empty");
  return Object.freeze({
    synthetic: true, profile, embeddedDefault, verdict, counts: Object.freeze(counts),
    attempts: Object.freeze(audited), failed: Object.freeze(failed), unobserved: Object.freeze(unobserved),
  });
}
