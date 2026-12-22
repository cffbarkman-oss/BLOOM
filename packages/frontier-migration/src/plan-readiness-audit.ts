import { isDeepStrictEqual } from "node:util";
import { profile } from "@bark/frontier-gates/profile";
import { MigrationJournal, exactPlan, label, nativePorts, type Binding, type Fill, type Plan } from "./coordinator.synthetic.js";
import { DenyByDefaultFeeDestination, type FeeDestinationPort, type RightsContract } from "./destination.js";

// Read-only readiness audit of one synthetic migration launch.
// It mirrors the coordinator: the F4 fill rule, every exactPlan clause,
// the transitions MigrationJournal.worker can append and the F10 destination.
// It reports every blocking finding rather than only the first denial.
// It appends nothing and signs nothing. It reads no file, network or environment.

/** One entry of a journal checkpoint, exactly as `MigrationJournal.checkpoint()` returns it. */
export type MigrationJournalEntry = ReturnType<MigrationJournal["checkpoint"]>[number];
type Phase = MigrationJournalEntry["phase"];

export interface MigrationPlanReadinessInput {
  readonly binding: Binding;
  /** The plan the coordinator would pin, or the F6 refusal. */
  readonly plan: Plan | "unqualified";
  /** The resolved F4 fill; `undefined` while it is missing. */
  readonly fill: Fill | undefined;
  /** The live journal, or a checkpoint of it (for example a stored backup). */
  readonly journal: MigrationJournal | readonly MigrationJournalEntry[];
  /** The F10 port; when absent the coordinator's deny-by-default native port applies. */
  readonly destination?: FeeDestinationPort;
}

/**
 * `ready`: plan, fill, F10 destination and journal admit a new reservation.
 * The coordinator also needs the evidence in `unassessed` before one starts.
 * `held`: an exposure or evidence is outstanding.
 * `graduated`: the journal is complete. `blocked`: a denial applies. `invalid`: input malformed.
 */
export type MigrationReadinessStatus = "ready" | "held" | "graduated" | "blocked" | "invalid";
/** Evidence the coordinator reads that this audit never sees. */
export type MigrationReadinessUnassessed = "F7-protection" | "availability" | "later-node-observation" | "pinned-plan";
export type MigrationReadinessCode =
  | "input-invalid" | "input-binding-invalid" | "input-plan-invalid" | "input-fill-invalid"
  | "input-journal-invalid" | "input-destination-invalid"
  | "fill-missing" | "fill-unlabelled" | "fill-amount-invalid" | "fill-not-finalized" | "fill-not-ready"
  | "fill-sale-incomplete" | "fill-reserve-below-threshold" | "fill-debit-over-cap" | "fill-output-mismatch"
  | "plan-unqualified" | "plan-unlabelled" | "plan-nodes-invalid" | "plan-cost-invalid" | "plan-assets-invalid"
  | "plan-base-mint-mismatch" | "plan-supply-mismatch" | "plan-quote-reserve-mismatch"
  | "plan-terminal-price-mismatch" | "plan-deductions-invalid" | "plan-reserve-partition-mismatch" | "plan-inexact"
  | "destination-denied" | "destination-unrecognised" | "destination-unavailable" | "destination-default-not-deny"
  | "journal-transition-invalid" | "journal-node-failed" | "post-effect-unproven" | "cost-cap-exhausted"
  | "graduation-occurrence-mismatch"
  | "local-reservation-open" | "external-observation-open" | "exposure-uncertain" | "completion-unassessed";
export interface MigrationReadinessFinding {
  readonly code: MigrationReadinessCode;
  readonly node: string | null;
  /** Position of the journal entry concerned, when there is one. */
  readonly at: number | null;
  readonly detail: string;
}
export type MigrationNextAction = "reserve" | "sign" | "simulation" | "send" | "await-receipt" | "graduate" | "none";
export type DestinationVerdict = "synthetic-bound" | "denied" | "unrecognised" | "unavailable";
export interface MigrationPlanReadiness {
  readonly synthetic: true;
  readonly status: MigrationReadinessStatus;
  /** What the coordinator would do next; `none` unless the status is ready or held. */
  readonly next: { readonly action: MigrationNextAction; readonly node: string | null };
  readonly plan: "exact" | "incomplete" | "unqualified" | "unchecked";
  readonly fill: "eligible" | "ineligible" | "missing" | "unchecked";
  readonly destination: {
    readonly source: "supplied" | "native-default" | "unchecked";
    readonly verdict: DestinationVerdict | "unchecked";
    /** The native default must deny; anything else blocks. */
    readonly nativeDefault: "denied" | "not-denied" | "unchecked";
  };
  readonly journal: {
    readonly length: number | null;
    readonly replay: "consistent" | "inconsistent" | "unchecked";
    readonly closed: readonly string[];
    /** The first plan node without a close, while one is left. */
    readonly node: string | null;
    /** Sum of local receipt costs, the figure the coordinator caps. */
    readonly spent: bigint | null;
    readonly graduated: boolean;
  };
  /** Blocking findings, in a fixed order: fill, plan, destination, journal. */
  readonly findings: readonly MigrationReadinessFinding[];
  /** Outstanding exposure or evidence; never blocking by itself. */
  readonly holds: readonly MigrationReadinessFinding[];
  /** Always the same list: no status, `ready` included, covers this evidence. */
  readonly unassessed: readonly MigrationReadinessUnassessed[];
}

const PHASES: readonly Phase[] = ["reserve", "sign", "simulation", "send", "observe-external", "close", "failure", "graduate", "no-dispatch", "uncertain"];
const OUTCOMES: readonly unknown[] = ["matched", "proven-no-dispatch", "unknown", "finalized-no-success"];
const WITH_RECEIPT: readonly Phase[] = ["observe-external", "no-dispatch", "close", "failure"];
const WITH_POST_EFFECT: readonly Phase[] = ["observe-external", "close", "failure"];
const ORDINAL = /^(0|[1-9]\d*)(\.(0|[1-9]\d*))*$/;
const U64 = 1n << 64n;
// Evidence outside the audit's input, in order:
// the F7 protected answer (the native default says unqualified),
// node availability, observations of later nodes,
// and the plan and fill the journal pinned.
const UNASSESSED: readonly MigrationReadinessUnassessed[] = ["F7-protection", "availability", "later-node-observation", "pinned-plan"];

type Loose = Record<string, unknown>;
function isRecord(value: unknown): value is Loose {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function filled(value: unknown): value is string {
  return typeof value === "string" && value.length > 0;
}
function big(value: unknown): value is bigint {
  return typeof value === "bigint";
}
// The coordinator's amount rule: an integer in [0, 2^64).
function amount(value: unknown): value is bigint {
  return typeof value === "bigint" && value >= 0n && value < U64;
}
// Holes count as failures, unlike Array.prototype.every.
function all(list: readonly unknown[], check: (value: unknown) => boolean): boolean {
  for (let i = 0; i < list.length; i++) if (!check(list[i])) return false;
  return true;
}
function labelled(value: { readonly synthetic?: unknown; readonly profile?: unknown; readonly genesis?: unknown }): boolean {
  return value.synthetic === true && value.profile === profile && value.genesis === label.genesis;
}
function frozen<T>(value: T): T {
  if (typeof value === "object" && value !== null && !Object.isFrozen(value)) {
    for (const inner of Object.values(value)) frozen(inner);
    Object.freeze(value);
  }
  return value;
}

function bindingProblem(binding: unknown): string | undefined {
  if (!isRecord(binding) || !labelled(binding)) return "binding lacks the synthetic label";
  if (binding.route !== "dbc-damm-v2" && binding.route !== "launchlab-cpmm") return "binding route is unknown";
  const rights = binding.rights;
  if (!isRecord(rights) || !labelled(rights)) return "rights lack the synthetic label";
  if (rights.mode !== "simulation") return "rights mode must be simulation";
  if (![binding.mint, rights.project, rights.predecessor, rights.successor, rights.migrationOccurrence].every(filled))
    return "binding identities must be non-empty text";
  if (rights.predecessor === rights.successor) return "predecessor and successor must differ";
  return undefined;
}
function planProblem(plan: unknown): string | undefined {
  if (plan === "unqualified") return undefined;
  if (!isRecord(plan)) return "plan must be an object or unqualified";
  const reserves = plan.reserves, price = plan.terminalPrice, nodes = plan.nodes;
  if (!Array.isArray(reserves) || reserves.length !== 2) return "plan needs a base and quote reserve";
  const leg = (value: unknown) => isRecord(value) && typeof value.asset === "string" &&
    typeof value.recipient === "string" && typeof value.ordinal === "string" && big(value.units);
  if (!all(reserves, r => isRecord(r) && typeof r.asset === "string" && [r.gross, r.residual, r.net].every(big) &&
      Array.isArray(r.deductions) && all(r.deductions, leg))) return "reserve fields have the wrong types";
  if (!Array.isArray(price) || price.length !== 2 || !all(price, big)) return "terminal price must be two integers";
  if (!Array.isArray(nodes) || !all(nodes, value => typeof value === "string")) return "plan nodes must be text";
  if (![plan.fixedSupply, plan.otherAllocation, plan.maxCost, plan.cap].every(big) ||
      typeof plan.payer !== "string" || typeof plan.costAsset !== "string") return "plan totals have the wrong types";
  return undefined;
}
function receiptShaped(receipt: unknown): boolean {
  return isRecord(receipt) && isRecord(receipt.binding) && typeof receipt.node === "string" &&
    (receipt.reservation === null || Number.isSafeInteger(receipt.reservation)) &&
    (receipt.actor === "local" || receipt.actor === "external") && OUTCOMES.includes(receipt.outcome) &&
    typeof receipt.occurrence === "string" && typeof receipt.payer === "string" &&
    typeof receipt.costAsset === "string" && big(receipt.cost);
}
function entryProblem(entry: unknown): string | undefined {
  if (!isRecord(entry) || !labelled(entry)) return "entry lacks the synthetic label";
  if (!PHASES.includes(entry.phase as Phase)) return "entry phase is unknown";
  if (!filled(entry.node)) return "entry node must be non-empty text";
  if (entry.receipt !== undefined && !receiptShaped(entry.receipt)) return "entry receipt has the wrong shape";
  if (entry.postEffect !== undefined && entry.postEffect !== null && !isRecord(entry.postEffect))
    return "entry post-effect has the wrong shape";
  return undefined;
}

type Pair = [MigrationReadinessCode, string];
// The coordinator's private `eligible` rule, one clause per code.
function fillFindings(fill: Fill): Pair[] {
  const found: Pair[] = [];
  if (!labelled(fill)) found.push(["fill-unlabelled", "fill lacks the synthetic label"]);
  const figures = [fill.target, fill.sold, fill.reserve, fill.threshold, fill.cap, fill.debit, fill.output, fill.expectedOutput];
  if (!figures.every(amount)) {
    found.push(["fill-amount-invalid", "fill figures must be u64 integers"]);
    return found;
  }
  if (fill.finalizedMatched !== true) found.push(["fill-not-finalized", "fill is not finalized and matched"]);
  if (fill.ready !== true) found.push(["fill-not-ready", fill.ready === null ? "readiness is still pending" : "fill is marked not ready"]);
  if (!(fill.target > 0n && fill.sold === fill.target)) found.push(["fill-sale-incomplete", `sold ${fill.sold} of target ${fill.target}`]);
  if (!(fill.threshold > 0n && fill.reserve >= fill.threshold))
    found.push(["fill-reserve-below-threshold", `reserve ${fill.reserve} under threshold ${fill.threshold}`]);
  if (!(fill.debit > 0n && fill.cap >= fill.debit)) found.push(["fill-debit-over-cap", `debit ${fill.debit} against cap ${fill.cap}`]);
  if (!(fill.output > 0n && fill.output === fill.expectedOutput))
    found.push(["fill-output-mismatch", `output ${fill.output} expected ${fill.expectedOutput}`]);
  return found;
}
function nodesUsable(plan: Plan): boolean {
  return plan.nodes.length > 0 && plan.nodes.every(filled) && plan.nodes.every((id, i) => plan.nodes.indexOf(id) === i);
}
// Every exactPlan clause by name, plus the coordinator's base-mint check.
// The supply and quote-reserve clauses need an eligible fill.
function planFindings(plan: Plan, fill: Fill | undefined, mint: string): Pair[] {
  const found: Pair[] = [];
  const [base, quote] = plan.reserves;
  const [n, d] = plan.terminalPrice;
  const ordinals = plan.reserves.flatMap(r => r.deductions.map(l => l.ordinal));
  if (!labelled(plan)) found.push(["plan-unlabelled", "plan lacks the synthetic label"]);
  if (!nodesUsable(plan)) found.push(["plan-nodes-invalid", "nodes must be unique non-empty text"]);
  if (!filled(plan.payer) || !filled(plan.costAsset) || !amount(plan.cap) || !amount(plan.maxCost) || plan.cap < plan.maxCost)
    found.push(["plan-cost-invalid", "payer, cost asset or cost cap invalid"]);
  if (!filled(base.asset) || !filled(quote.asset) || base.asset === quote.asset)
    found.push(["plan-assets-invalid", "reserve assets must be distinct text"]);
  if (base.asset !== mint) found.push(["plan-base-mint-mismatch", "base reserve is not the bound mint"]);
  if (!amount(plan.fixedSupply) || !amount(plan.otherAllocation) ||
      fill !== undefined && fill.sold + base.gross + plan.otherAllocation !== plan.fixedSupply)
    found.push(["plan-supply-mismatch", "sold, base gross and allocation must equal supply"]);
  if (fill !== undefined && quote.gross !== fill.reserve)
    found.push(["plan-quote-reserve-mismatch", `quote gross ${quote.gross} against reserve ${fill.reserve}`]);
  if (!(n > 0n && d > 0n && quote.net * d === base.net * n))
    found.push(["plan-terminal-price-mismatch", "net reserves do not meet the terminal price"]);
  if (ordinals.some((ordinal, i) => ordinals.indexOf(ordinal) !== i) ||
      !plan.reserves.every(r => r.deductions.every(l => l.asset === r.asset && filled(l.recipient) && ORDINAL.test(l.ordinal) && amount(l.units))))
    found.push(["plan-deductions-invalid", "deductions need own asset, recipient, ordinal and units"]);
  if (!plan.reserves.every(r => [r.gross, r.net, r.residual].every(amount) && r.net > 0n &&
      r.gross === r.net + r.residual + r.deductions.reduce((sum, l) => sum + l.units, 0n)))
    found.push(["plan-reserve-partition-mismatch", "gross must equal net, residual and deductions"]);
  return found;
}

function verdictOf(port: FeeDestinationPort, rights: RightsContract): DestinationVerdict {
  let answer: unknown;
  // The port gets a copy and cannot change the caller's binding.
  try { answer = port.assess(structuredClone(rights)); } catch { return "unavailable"; }
  return answer === "synthetic-bound" || answer === "denied" ? answer : "unrecognised";
}

interface NodeView { held: boolean; reservedAt: number; external: MigrationJournalEntry | undefined; last: Phase | undefined }
// The coordinator's per-node reading of the journal (local hold, external pin, last phase).
function nodeView(prefix: readonly MigrationJournalEntry[], node: string): NodeView {
  const view: NodeView = { held: false, reservedAt: -1, external: undefined, last: undefined };
  prefix.forEach((entry, at) => {
    if (entry.node !== node) return;
    view.held = entry.phase === "reserve" || (view.held && entry.phase !== "no-dispatch");
    if (entry.phase === "reserve") view.reservedAt = at;
    if (entry.phase === "observe-external" && view.external === undefined) view.external = entry;
    view.last = entry.phase;
  });
  return view;
}
function spentOf(prefix: readonly MigrationJournalEntry[]): bigint {
  return prefix.reduce((sum, entry) => sum + (entry.receipt?.actor === "local" ? entry.receipt.cost : 0n), 0n);
}
const LOCAL_BEFORE: Partial<Record<Phase, Phase>> = { sign: "reserve", simulation: "sign", send: "simulation" };
const LOCAL_AFTER: Partial<Record<Phase, MigrationNextAction>> = { reserve: "sign", sign: "simulation", simulation: "send" };

interface Violation { at: number; node: string; detail: string }
// Replays each entry against the rules MigrationJournal.worker applies before it appends.
// The first entry the coordinator could not have written is returned.
function firstViolation(steps: readonly MigrationJournalEntry[], binding: Binding, plan: Plan): Violation | undefined {
  const closed: string[] = [];
  for (let at = 0; at < steps.length; at++) {
    const entry = steps[at]!;
    const prefix = steps.slice(0, at);
    const fail = (detail: string): Violation => ({ at, node: entry.node, detail });
    if (prefix.some(e => e.phase === "graduate")) return fail("entry follows graduate");
    const receipt = entry.receipt;
    if ((receipt !== undefined) !== WITH_RECEIPT.includes(entry.phase))
      return fail(receipt === undefined ? "receipt missing for this phase" : "receipt not allowed for this phase");
    if (("postEffect" in entry) !== WITH_POST_EFFECT.includes(entry.phase))
      return fail("post-effect key does not fit this phase");
    const unproven = prefix.some(e => e.postEffect === null);
    const current = plan.nodes.find(id => !closed.includes(id));
    if (entry.phase === "graduate") {
      if (current !== undefined) return fail("graduate before every node closed");
      if (entry.node !== plan.nodes[plan.nodes.length - 1]) return fail("graduate names another node");
      if (prefix.at(-1)?.receipt?.occurrence !== binding.rights.migrationOccurrence)
        return fail("graduate without the migration occurrence");
      if (unproven) return fail("graduate after an unproven post-effect");
      continue;
    }
    if (entry.node !== current) return fail("entry for a node that is not current");
    const view = nodeView(prefix, current);
    if (view.last === "failure") return fail("entry after node failure");
    if (receipt !== undefined && (!labelled(receipt) || !isDeepStrictEqual(receipt.binding, binding) ||
        receipt.node !== current || !filled(receipt.occurrence))) return fail("receipt is not bound to this node");
    const proof = entry.postEffect;
    if (proof && !(labelled(proof) && isDeepStrictEqual(proof.receipt, receipt) && isDeepStrictEqual(proof.rightsAfter, binding.rights)))
      return fail("post-effect does not match its receipt");
    const exposed = view.held || view.external !== undefined;
    switch (entry.phase) {
      case "reserve":
        if (exposed || view.last === "uncertain") return fail("reserve while exposure is open");
        if (unproven) return fail("reserve after an unproven post-effect");
        if (spentOf(prefix) + plan.maxCost > plan.cap) return fail("reserve beyond the cost cap");
        break;
      case "sign": case "simulation": case "send": {
        const before = LOCAL_BEFORE[entry.phase];
        if (!view.held || view.external !== undefined || view.last !== before) return fail(`${entry.phase} must follow ${before}`);
        if (unproven) return fail(`${entry.phase} after an unproven post-effect`);
        break;
      }
      case "uncertain":
        if (view.last === "uncertain") return fail("uncertain entry repeated");
        break;
      case "observe-external":
        if (receipt!.actor !== "external" || receipt!.reservation !== null) return fail("observation is not external");
        if (view.external !== undefined) return fail("second external observation");
        break;
      case "no-dispatch":
        if (receipt!.actor !== "local" || !view.held || receipt!.reservation !== view.reservedAt)
          return fail("no-dispatch without its reservation");
        if (receipt!.outcome !== "proven-no-dispatch" || receipt!.cost !== 0n || receipt!.payer !== plan.payer ||
            receipt!.costAsset !== plan.costAsset) return fail("no-dispatch receipt is not proven");
        break;
      case "close": case "failure": {
        const r = receipt!;
        if (r.outcome !== (entry.phase === "close" ? "matched" : "finalized-no-success")) return fail("outcome does not fit phase");
        if (!amount(r.cost) || r.costAsset !== plan.costAsset) return fail("receipt cost or asset is invalid");
        if (prefix.some(e => (e.phase === "close" || e.phase === "failure") && e.receipt?.occurrence === r.occurrence))
          return fail("occurrence already settled");
        if (r.actor === "local") {
          if (!view.held || r.reservation !== view.reservedAt) return fail("local result without its reservation");
          if (view.external !== undefined) return fail("local result after external observation");
          if (r.cost > plan.maxCost || r.payer !== plan.payer) return fail("local cost or payer outside plan");
        } else {
          if (view.held) return fail("external result over a local reservation");
          if (view.external?.receipt?.occurrence !== r.occurrence || r.reservation !== null)
            return fail("external result without its observation");
          if (unproven) return fail("external result after an unproven post-effect");
        }
        if (entry.phase === "close") closed.push(current);
        break;
      }
    }
  }
  return undefined;
}

/**
 * Summarizes whether one synthetic migration plan is ready, and why not.
 * Deterministic and read-only: equal inputs give deep-equal frozen reports.
 */
export function summarizeMigrationPlanReadiness(input: MigrationPlanReadinessInput): MigrationPlanReadiness {
  const inputFindings: MigrationReadinessFinding[] = [];
  const reject = (code: MigrationReadinessCode, detail: string, at: number | null = null) =>
    inputFindings.push({ code, node: null, at, detail });
  // A live journal is read once, through its own cloning checkpoint().
  const given: unknown = isRecord(input) ? input.journal : undefined;
  const read: unknown = given instanceof MigrationJournal ? given.checkpoint() : given;
  if (!isRecord(input)) {
    reject("input-invalid", "input must be an object");
  } else {
    const bindingIssue = bindingProblem(input.binding);
    if (bindingIssue) reject("input-binding-invalid", bindingIssue);
    const planIssue = planProblem(input.plan);
    if (planIssue) reject("input-plan-invalid", planIssue);
    if (input.fill !== undefined && !isRecord(input.fill)) reject("input-fill-invalid", "fill must be an object or undefined");
    if (!Array.isArray(read)) reject("input-journal-invalid", "journal must be a MigrationJournal or checkpoint");
    else for (let at = 0; at < read.length; at++) {
      const issue = entryProblem(read[at]);
      if (issue) reject("input-journal-invalid", issue, at);
    }
    const port: unknown = input.destination;
    if (port !== undefined && !(isRecord(port) && typeof port.assess === "function"))
      reject("input-destination-invalid", "destination must offer an assess method");
  }
  if (inputFindings.length > 0) {
    return frozen({
      synthetic: true, status: "invalid", next: { action: "none", node: null }, plan: "unchecked", fill: "unchecked",
      destination: { source: "unchecked", verdict: "unchecked", nativeDefault: "unchecked" },
      journal: { length: null, replay: "unchecked", closed: [], node: null, spent: null, graduated: false },
      findings: inputFindings, holds: [], unassessed: [...UNASSESSED],
    });
  }

  const { binding, plan, fill } = input;
  const steps = read as readonly MigrationJournalEntry[];
  const findings: MigrationReadinessFinding[] = [];
  const holds: MigrationReadinessFinding[] = [];
  const block = ([code, detail]: Pair, node: string | null = null, at: number | null = null) => findings.push({ code, node, at, detail });
  const hold = ([code, detail]: Pair, node: string | null, at: number | null) => holds.push({ code, node, at, detail });

  // F4 fill.
  let fillVerdict: MigrationPlanReadiness["fill"] = "missing";
  if (fill === undefined) block(["fill-missing", "no resolved F4 fill yet"]);
  else {
    const found = fillFindings(fill);
    found.forEach(pair => block(pair));
    fillVerdict = found.length === 0 ? "eligible" : "ineligible";
  }

  // Plan completeness, by exactPlan and its named clauses.
  let planVerdict: MigrationPlanReadiness["plan"] = "unqualified";
  if (plan === "unqualified") block(["plan-unqualified", "F6 plan is unqualified"]);
  else {
    const usable = fillVerdict === "eligible" ? fill : undefined;
    const found = planFindings(plan, usable, binding.mint);
    if (usable !== undefined && found.length === 0 && !exactPlan(plan, usable))
      found.push(["plan-inexact", "exactPlan refused the plan"]);
    found.forEach(pair => block(pair));
    planVerdict = found.length > 0 ? "incomplete" : usable === undefined ? "unchecked" : "exact";
  }

  // F10 destination: only synthetic-bound passes. The native default must still deny.
  const supplied = input.destination;
  const verdict = verdictOf(supplied ?? nativePorts.destination, binding.rights);
  if (verdict === "denied") block(["destination-denied", "F10 destination denied the rights"]);
  if (verdict === "unrecognised") block(["destination-unrecognised", "F10 destination gave an unknown answer"]);
  if (verdict === "unavailable") block(["destination-unavailable", "F10 destination failed to answer"]);
  const nativeDefault = nativePorts.destination instanceof DenyByDefaultFeeDestination &&
    verdictOf(nativePorts.destination, binding.rights) === "denied" &&
    verdictOf(new DenyByDefaultFeeDestination(), binding.rights) === "denied" ? "denied" : "not-denied";
  if (nativeDefault !== "denied") block(["destination-default-not-deny", "native default destination does not deny"]);

  // Journal transitions.
  const spent = spentOf(steps);
  let summary: MigrationPlanReadiness["journal"] =
    { length: steps.length, replay: "unchecked", closed: [], node: null, spent, graduated: false };
  let next: MigrationPlanReadiness["next"] = { action: "none", node: null };
  // A journal is replayed only against a usable node list; otherwise the plan finding stands alone.
  if (plan !== "unqualified" && nodesUsable(plan)) {
    const violation = firstViolation(steps, binding, plan);
    if (violation) {
      block(["journal-transition-invalid", violation.detail], violation.node, violation.at);
      summary = { ...summary, replay: "inconsistent" };
    } else {
      const closed = plan.nodes.filter(id => steps.some(e => e.node === id && e.phase === "close"));
      const current = plan.nodes.find(id => !closed.includes(id));
      const graduated = steps.at(-1)?.phase === "graduate";
      summary = { length: steps.length, replay: "consistent", closed, node: current ?? null, spent, graduated };
      let unprovenAt = -1;
      steps.forEach((e, at) => { if (e.postEffect === null) unprovenAt = at; });
      if (unprovenAt >= 0)
        block(["post-effect-unproven", "a recorded post-effect is unproven"], steps[unprovenAt]!.node, unprovenAt);
      if (graduated) next = { action: "none", node: null };
      else if (current === undefined) {
        const last = plan.nodes[plan.nodes.length - 1]!;
        if (steps.at(-1)?.receipt?.occurrence !== binding.rights.migrationOccurrence)
          block(["graduation-occurrence-mismatch", "last close is not the migration occurrence"], last, steps.length - 1);
        hold(["completion-unassessed", "graduation needs a completion proof"], last, null);
        next = { action: "graduate", node: last };
      } else {
        // Entries after the last close all belong to the current node. Its last entry is the journal's last.
        const view = nodeView(steps, current);
        const lastAt = steps.length - 1;
        if (view.last === "failure") block(["journal-node-failed", "node ended in a recorded failure"], current, lastAt);
        else {
          if (view.held) hold(["local-reservation-open", "only the reserving worker may continue"], current, view.reservedAt);
          if (view.external) hold(["external-observation-open", "external observation awaits its result"], current, steps.indexOf(view.external));
          if (view.last === "uncertain") hold(["exposure-uncertain", "uncertain exposure awaits a receipt"], current, lastAt);
          if (view.last === "uncertain" || view.external || view.last === "send") next = { action: "await-receipt", node: current };
          else if (view.held) next = { action: LOCAL_AFTER[view.last!] ?? "await-receipt", node: current };
          else {
            if (spent + plan.maxCost > plan.cap)
              block(["cost-cap-exhausted", `spent ${spent} plus ${plan.maxCost} exceeds cap ${plan.cap}`], current);
            next = { action: "reserve", node: current };
          }
        }
      }
    }
  }

  const status: MigrationReadinessStatus = findings.length > 0 ? "blocked" : summary.graduated ? "graduated" :
    holds.length > 0 ? "held" : "ready";
  return frozen({
    synthetic: true, status,
    next: status === "ready" || status === "held" ? next : { action: "none", node: null },
    plan: planVerdict, fill: fillVerdict,
    destination: { source: supplied === undefined ? "native-default" : "supplied", verdict, nativeDefault },
    journal: summary, findings, holds, unassessed: [...UNASSESSED],
  });
}
