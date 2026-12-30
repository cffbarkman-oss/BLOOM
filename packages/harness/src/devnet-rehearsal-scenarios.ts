/**
 * The scenarios of the recorded devnet rehearsal, each with the exit check that decides if it passed.
 * Spec: docs/bark/backend/DEVNET-E2E-REHEARSAL.md. The steps (D0, D5, ...) are those of
 * scripts/frontier/devnet-e2e-rehearsal.mjs, which owns the run, its limits and its evidence files.
 *
 * This module only lists the scenarios and judges recorded results.
 * It imports nothing, so it has no way to reach a network, a file, a key or a wallet.
 * It cannot build, sign, send or retry a transaction.
 *
 * Missing evidence is never a pass:
 * - A scenario without a recorded result is `not-recorded`.
 * - A scenario passes only on one result of this run, recorded on devnet in send mode. That result must
 *   name the scenario's exit check and record every condition of it as `held`.
 * - A condition recorded as `failed` makes the scenario `failed`. Any other gap makes it `unknown`.
 *
 * Six passed scenarios are not a passed run, and no report is a sign-off. The other steps (the smoke and
 * drift reads, migration, the claim drill and the close-out) are judged by the run's own summary, and
 * Charlie reviews the evidence and signs off. Same-model review is not an audit; nothing here is cleared
 * for real funds.
 */

export type DevnetRehearsalScenarioName =
  | "preflight" | "launch" | "buy" | "sell" | "receipt" | "outcome-unknown-recovery";

export interface DevnetRehearsalCondition {
  readonly id: string;
  /** What must be observed. An inference or assumption does not count. */
  readonly holds: string;
}

export interface DevnetRehearsalExitCheck {
  readonly id: string;
  /** All of them must be recorded as `held`. */
  readonly conditions: readonly DevnetRehearsalCondition[];
}

export interface DevnetRehearsalScenario {
  readonly name: DevnetRehearsalScenarioName;
  /** The step id in the spec and in the rehearsal script. */
  readonly step: string;
  /** The script's own name for that step, as `--step` takes it. */
  readonly stepName: string;
  readonly purpose: string;
  /** True when the step sends a transaction in the real run. This module never sends one. */
  readonly sends: boolean;
  /** The evidence file the script writes for the step. */
  readonly evidence: string;
  readonly exitCheck: DevnetRehearsalExitCheck;
}

/** The label the spec puts on every devnet record. */
export const DEVNET_REHEARSAL_LABEL = "devnet rehearsal: not production, not qualification evidence";

const condition = (id: string, holds: string): DevnetRehearsalCondition => Object.freeze({ id, holds });
// Part of every exit check: the `scenario` helper appends it.
const NO_HARD_STOP = condition("no-hard-stop", "None of the hard stops S1 to S12 was raised in this step.");
const scenario = (
  name: DevnetRehearsalScenarioName, step: string, stepName: string, sends: boolean,
  purpose: string, exitCheckId: string, conditions: readonly DevnetRehearsalCondition[],
): DevnetRehearsalScenario => Object.freeze({
  name, step, stepName, purpose, sends, evidence: step + "-" + stepName + ".devnet.json",
  exitCheck: Object.freeze({ id: exitCheckId, conditions: Object.freeze([...conditions, NO_HARD_STOP]) }),
});

const FINALIZED = condition("finalized", "The transaction is finalized and its status has a null error. A transaction that landed and failed does not count.");
const CONSENT = condition("one-use-consent", "The operator saw the bound quote (amount in, minimum out, expiry, all charges) and confirmed it once.");
const ZERO_BARK_FEE = condition("zero-bark-fee", "The Bark fee leg was read and is exactly 0.");

/** The scenarios in run order. */
export const DEVNET_REHEARSAL_SCENARIOS: readonly DevnetRehearsalScenario[] = Object.freeze([
  scenario("preflight", "D0", "preflight", false,
    "Check the cluster, the capped wallet and the programs before anything is signed.",
    "wallet-and-programs-verified", [
      condition("cluster", "W1: the genesis hash from the fixed endpoint is exactly the pinned devnet hash."),
      condition("address", "W2: the key file's address equals the full pinned address."),
      condition("balance-cap", "W3: the balance is at most 10 SOL."),
      condition("room-for-the-plan", "W4: balance minus plan total is at or above the floor."),
      condition("no-airdrop", "W5: no airdrop, faucet call or other top-up exists."),
      condition("no-mainnet", "W6: mainnet reads are off and no variable overrides the endpoint."),
      condition("programs-as-planned", "Every program in the allowlist has the owner, programdata slot and hash of the approved plan."),
      condition("nothing-signed", "The step produced no signature."),
    ]),
  scenario("launch", "D5", "launch", true,
    "Create the test mint and its curve pool in one transaction.",
    "launch-finalized-within-budget", [
      FINALIZED,
      condition("expected-signers", "The signers are exactly the approved address and the step's fresh mint key."),
      condition("admitted-programs", "Every invoked program is in the allowlist, inner calls included."),
      condition("within-budget", "The debit is at most the launch budget of the plan."),
      condition("accounts-read-back", "The mint and pool were read back with the expected owners."),
      ZERO_BARK_FEE,
    ]),
  scenario("buy", "D6", "buy", true,
    "Buy the launched token on a bound quote.",
    "buy-finalized-within-quote", [
      CONSENT, FINALIZED,
      condition("minimum-received", "The tokens received are at least the quote's minimum out."),
      condition("within-quoted-maximum", "The SOL debit is at most the maximum of the quote."),
      ZERO_BARK_FEE,
    ]),
  scenario("sell", "D7", "sell", true,
    "Sell back no more than the buy step bought.",
    "sell-finalized-within-quote", [
      condition("within-bought-amount", "The amount sold is at most what step D6 bought."),
      CONSENT, FINALIZED,
      condition("minimum-received", "The SOL received is at least the quote's minimum out."),
      condition("exact-token-debit", "The token balance fell by exactly the amount sold."),
      ZERO_BARK_FEE,
    ]),
  scenario("receipt", "D9", "receipt", false,
    "Read back every transaction of the run and reconcile it.",
    "every-operation-matched", [
      condition("all-fetched", "Every signature of this run was fetched at finalized and decoded."),
      condition("admitted-programs", "Every invoked program is in the allowlist, inner calls included."),
      condition("no-balance-gap", "The account changes replay from the opening balance of D0 to the closing balance with no gap."),
      condition("within-plan-total", "The cumulative spend is at most the plan total."),
      condition("all-matched", "Every operation is matched. None is unmatched or unknown."),
    ]),
  scenario("outcome-unknown-recovery", "D11", "recovery-drill", true,
    "Lose the outcome of a signed buy twice and recover without a resend.",
    "verdict-proven-without-resend", [
      condition("dont-retry-shown", "Both drills showed \"Outcome unknown. Don't retry.\" and blocked a resend."),
      condition("expiry-proven", "The finalized block height is above the last valid block height of each transaction."),
      condition("execution-proven", "The finalized status, with history searched, agrees with the balance comparison. Expiry alone is no proof."),
      condition("unsent-not-executed", "Drill A, signed but never broadcast, ended with the verdict not-executed."),
      condition("lost-response-executed", "Drill B, broadcast with its response dropped, ended with the verdict executed and reconciles."),
      condition("no-resend", "Neither drill sent a transaction again."),
      condition("fresh-consent", "The remaining quantity and cost were shown, and a new attempt needs fresh consent."),
    ]),
]);

export type DevnetRehearsalOutcome = "held" | "failed" | "unknown";

/** The recorded result of one scenario. An operator or a script derives it from the evidence. */
export interface DevnetRehearsalResult {
  readonly scenario: DevnetRehearsalScenarioName;
  readonly runId: string;
  /** The cluster the step verified, or `unknown`. */
  readonly cluster: "devnet" | "localnet" | "unknown";
  readonly mode: "send" | "dry-run";
  /** The id of the exit check that was applied. */
  readonly exitCheck: string;
  /** One outcome per condition id. One that is left out counts as unknown. */
  readonly conditions: Readonly<Record<string, DevnetRehearsalOutcome>>;
}

export type DevnetRehearsalStatus = "passed" | "failed" | "unknown" | "not-recorded";

export interface DevnetRehearsalVerdict {
  readonly scenario: DevnetRehearsalScenarioName;
  readonly step: string;
  readonly exitCheck: string;
  readonly status: DevnetRehearsalStatus;
  /** Why the scenario is not passed. Empty only for `passed`. */
  readonly reasons: readonly string[];
}

export interface DevnetRehearsalReport {
  readonly label: typeof DEVNET_REHEARSAL_LABEL;
  readonly runId: string;
  /** One verdict per listed scenario, in run order, whether or not it was recorded. */
  readonly verdicts: readonly DevnetRehearsalVerdict[];
  /** True when all six exit checks passed. It is not a passed run and not a sign-off. */
  readonly allPassed: boolean;
  /** Always pending. No input changes it, because only Charlie signs off. */
  readonly signOff: { readonly by: "Charlie"; readonly status: "pending" };
}

const RUN_ID = /^devnet-e2e-\d{8}T\d{4}Z$/;
const RESULT_FIELDS = Object.freeze(["scenario", "runId", "cluster", "mode", "exitCheck", "conditions"]);
const SIGN_OFF = Object.freeze({ by: "Charlie", status: "pending" } as const);

/** Copies a plain object's own data fields, reading each one once. Accessors are refused, never run. */
function plainCopy(value: unknown): Readonly<Record<string, unknown>> {
  if (value === null || typeof value !== "object" || Object.getPrototypeOf(value) !== Object.prototype)
    throw new TypeError("Invalid devnet rehearsal result: expected a plain object");
  const copy: Record<string, unknown> = Object.create(null);
  for (const key of Reflect.ownKeys(value)) {
    const property = Object.getOwnPropertyDescriptor(value, key);
    if (typeof key !== "string" || !property?.enumerable || !Object.hasOwn(property, "value"))
      throw new TypeError("Invalid devnet rehearsal result: expected data fields only");
    copy[key] = property.value;
  }
  return copy;
}

function oneOf<T extends string>(value: unknown, allowed: readonly T[], field: string): T {
  const found = allowed.find(candidate => candidate === value);
  if (found === undefined) throw new TypeError("Invalid devnet rehearsal result: " + field);
  return found;
}

/** Checks the shape of one result and copies it, so a later change by the caller has no effect. */
function readResult(value: unknown): DevnetRehearsalResult {
  const raw = plainCopy(value);
  if (Object.keys(raw).length !== RESULT_FIELDS.length || !RESULT_FIELDS.every(field => Object.hasOwn(raw, field)))
    throw new TypeError("Invalid devnet rehearsal result: missing or unexpected field");
  if (typeof raw.runId !== "string" || typeof raw.exitCheck !== "string")
    throw new TypeError("Invalid devnet rehearsal result: runId and exitCheck must be strings");
  const conditions = plainCopy(raw.conditions);
  for (const id of Object.keys(conditions)) oneOf(conditions[id], ["held", "failed", "unknown"], "condition outcome");
  return {
    scenario: oneOf(raw.scenario, DEVNET_REHEARSAL_SCENARIOS.map(row => row.name), "scenario"),
    runId: raw.runId,
    cluster: oneOf(raw.cluster, ["devnet", "localnet", "unknown"], "cluster"),
    mode: oneOf(raw.mode, ["send", "dry-run"], "mode"),
    exitCheck: raw.exitCheck,
    conditions: conditions as Readonly<Record<string, DevnetRehearsalOutcome>>,
  };
}

function judge(listed: DevnetRehearsalScenario, runId: string, recorded: readonly DevnetRehearsalResult[]): DevnetRehearsalVerdict {
  const reasons: string[] = [];
  let failed = false;
  if (recorded.length === 0) reasons.push("no result is recorded");
  if (recorded.length > 1) reasons.push("more than one result is recorded");
  for (const result of recorded) {
    if (result.runId !== runId) reasons.push("recorded in another run");
    if (result.cluster !== "devnet") reasons.push("the cluster is not verified as devnet");
    if (result.mode !== "send") reasons.push("recorded by a dry run");
    if (result.exitCheck !== listed.exitCheck.id) reasons.push("another exit check was applied");
    for (const { id } of listed.exitCheck.conditions) {
      const outcome = Object.hasOwn(result.conditions, id) ? result.conditions[id] : undefined;
      if (outcome === "held") continue;
      if (outcome === "failed") failed = true;
      reasons.push(id + ": " + (outcome ?? "not recorded"));
    }
    if (Object.keys(result.conditions).some(id => !listed.exitCheck.conditions.some(known => known.id === id)))
      reasons.push("a recorded condition is not part of the exit check");
  }
  const status = recorded.length === 0 ? "not-recorded" : failed ? "failed" : reasons.length > 0 ? "unknown" : "passed";
  return Object.freeze({
    scenario: listed.name, step: listed.step, exitCheck: listed.exitCheck.id, status, reasons: Object.freeze(reasons),
  });
}

/**
 * Judges one run's recorded results against each scenario's exit check. Every scenario gets a
 * verdict, so a missing result shows up as `not-recorded` and is never dropped.
 *
 * Throws a TypeError when the run id or a result is malformed or names an unknown scenario.
 * The message never repeats an input value.
 */
export function assessDevnetRehearsal(runId: string, results: readonly DevnetRehearsalResult[]): DevnetRehearsalReport {
  if (typeof runId !== "string" || !RUN_ID.test(runId)) throw new TypeError("Invalid devnet rehearsal run id");
  if (!Array.isArray(results)) throw new TypeError("Invalid devnet rehearsal results: expected an array");
  // Array.from visits holes too, so a sparse list is refused like any malformed result.
  const recorded = Array.from(results as readonly unknown[], readResult);
  const verdicts = Object.freeze(DEVNET_REHEARSAL_SCENARIOS.map(listed =>
    judge(listed, runId, recorded.filter(result => result.scenario === listed.name))));
  return Object.freeze({
    label: DEVNET_REHEARSAL_LABEL, runId, verdicts,
    allPassed: verdicts.every(verdict => verdict.status === "passed"), signOff: SIGN_OFF,
  });
}
