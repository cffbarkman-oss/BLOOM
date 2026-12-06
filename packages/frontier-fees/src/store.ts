import { requireHook, type MatrixSource } from "@bark/frontier-compliance/hooks";
import type { SyntheticTermsReview, Terms } from "@bark/frontier-compliance/hooks";
import { createHash } from "node:crypto";
import { canonicalJson } from "@bark/quote";
import { requireAssumption } from "@bark/frontier-gates/decisions";
import { amount, check, evidence } from "./guard.js";
import { resource, verifyStoredReview, type Debit, type Review } from "./quote.js";

export interface ConsentPolicy {
  matrix: MatrixSource;
  acceptances: SyntheticTermsReview;
  // Host resolves the current terms for the stored review, independently of the request.
  currentTerms(review: Review): Terms;
}
export interface Grant { effectDigest?: string; id: string; review: Review; grantedAt: number; expires: number }
export interface Request {
  grant: string; operation: string; account: string; role: string; digest: string;
  idempotencyKey: string; operationVersion: bigint;
  resources: readonly { resource: string; version: bigint }[];
}
export interface Status {
  readonly synthetic: true; readonly profile: "test"; readonly operation: string;
  readonly ordinal: bigint; readonly idempotencyKey: string;
}
export interface ConsentReservationStore {
  commitReservation(request: Request): Promise<{ kind: "committed" | "replayed"; status: Status }>;
  replay(idempotencyKey: string): Promise<Status | undefined>;
}
export type Clock = () => { now: number; trusted: boolean; height: bigint | null; validHash: boolean; generation: bigint };
interface Reservation extends Status {
  type: "reserve"; grant: string; fingerprint: string; gross: readonly Debit[];
}
interface Terminal {
  synthetic: true; profile: "test"; type: "terminal"; operation: string; key: string;
  outcome: "failed" | "no-effect" | "success" | "partial" | "incident"; actual: readonly Debit[];
}
interface Conflict { synthetic: true; profile: "test"; type: "conflict"; operation: string; disputed: Terminal }
// Pre-A03c checkpoints lack both envelope labels. Keep their anchored bytes intact.
type LegacyConflict = Omit<Conflict, "synthetic" | "profile"> & { synthetic?: never; profile?: never };
interface Quarantine {
  synthetic: true; profile: "test"; type: "quarantine"; operation: string; key: string; evidenceDigest: string; resources: readonly string[];
}
type Event = Reservation | Terminal | Conflict | LegacyConflict | Quarantine;
function touched(event: Event, attempts: readonly Reservation[]) {
  if (event.type === "reserve") return event.gross;
  if (event.type === "conflict") return event.disputed.actual;
  const reservation = attempts.find(a => a.idempotencyKey === event.key);
  check(reservation, "orphan terminal");
  return event.type === "quarantine" ? [...reservation.gross,...event.resources.map(resource => ({ resource,units:0n }))] : [...reservation.gross, ...event.actual];
}
// The review wire codec deliberately encodes bigints as decimal strings. The
// in-memory journal also needs to distinguish those native types on recovery.
function journalDigest(value: unknown): string {
  function typed(v: unknown): unknown {
    if (Array.isArray(v)) return ["array", v.map(typed)];
    if (v !== null && typeof v === "object") {
      return ["record", Object.entries(v).sort(([a],[b]) => a < b ? -1 : a > b ? 1 : 0).map(([k,x]) => [k, typed(x)])];
    }
    return [typeof v, v];
  }
  return createHash("sha256").update(canonicalJson(typed(value))).digest("hex");
}
function total(rows: readonly Debit[], resource: string) {
  return rows.reduce((sum, row) => sum + (row.resource === resource ? row.units : 0n), 0n);
}
export function fitsBudget(limit: bigint, spent: bigint, held: bigint, proposed: bigint) {
  return [limit,spent,held,proposed].every(n => typeof n === "bigint" && n >= 0n) && spent + held + proposed <= limit;
}
function state(events: readonly Event[]) {
  const attempts = events.filter((e): e is Reservation => e.type === "reserve");
  const terminals = events.filter((e): e is Terminal => e.type === "terminal");
  const open = attempts.filter(a => !terminals.some(t => t.key === a.idempotencyKey));
  return { ordinal: BigInt(attempts.length), version: BigInt(events.length),
    spent: terminals.flatMap(t => t.actual), holds: open.flatMap(a => a.gross), open: open.length,
    closed: events.some(e => e.type === "conflict" || e.type === "quarantine") || terminals.some(t => ["success", "partial", "incident"].includes(t.outcome)) };
}
function status(r: Reservation): Status {
  return { synthetic: true, profile: "test", operation: r.operation, ordinal: r.ordinal, idempotencyKey: r.idempotencyKey };
}

export class InMemorySerializableStore implements ConsentReservationStore {
  #events: readonly Event[] = [];
  #highTime = -1;
  readonly #grants: readonly Grant[];
  readonly #balances: readonly Debit[];
  readonly #clock: Clock;
  readonly #fault?: (point: "before" | "after") => void;
  constructor(grants: readonly Grant[], balances: readonly Debit[], clock: Clock, fault?: (p: "before" | "after") => void, private readonly policy?: ConsentPolicy) {
    requireAssumption("DECISION-Q08-FRONTIER-PACKAGES");
    this.#grants = grants.map(g => {
      const review = verifyStoredReview(g.review);
      check(g.id.trim() && [g.grantedAt, g.expires].every(Number.isSafeInteger) && review.issued <= g.grantedAt && g.grantedAt < g.expires, "invalid stored grant");
      return { ...g, review };
    });
    check(new Set(grants.map(g => g.id)).size === grants.length, "duplicate grant");
    check(new Set(this.#grants.map(g => g.review.digest)).size === grants.length, "duplicate reviewed grant");
    for (const g of this.#grants) {
      const first = this.#grants.find(f => f.review.scope.operation === g.review.scope.operation)!.review;
      check(first.scope.account === g.review.scope.account && first.scope.operationExpiry === g.review.scope.operationExpiry &&
        first.maxAttempts === g.review.maxAttempts && canonicalJson(first.caps) === canonicalJson(g.review.caps), "operation budget changed");
    }
    check(balances.every(b => b.resource && amount(b.units) >= 0n) && new Set(balances.map(b => b.resource)).size === balances.length, "invalid shared balances");
    const assets = this.#grants.flatMap(g => g.review.quote.aggregateRetryBound!.totalPotentialDebit.map(d => d.asset));
    check(assets.every(a => assets.every(b => b.chain !== a.chain || b.assetId !== a.assetId || b.decimals === a.decimals)), "inconsistent asset decimals");
    this.#balances = structuredClone(balances);
    this.#clock = clock;
    this.#fault = fault;
  }
  // Test harness supplies a separately retained latest checkpoint. A database adapter
  // must qualify its own durable monotonic anchor before it can support recovery.
  checkpoint() {
    const snapshot = structuredClone({ synthetic: true, profile: "test", events: this.#events, highTime: this.#highTime });
    return { snapshot, anchor: this.#anchor(snapshot) };
  }
  #anchor(snapshot: unknown) {
    return journalDigest([this.#grants, this.#balances, snapshot]);
  }
  restore(snapshot: ReturnType<InMemorySerializableStore["checkpoint"]>["snapshot"], latestAnchor: string) {
    check(!this.#events.length && this.#highTime === -1 && this.#anchor(snapshot) === latestAnchor, "checkpoint integrity or continuity failure");
    this.#events = structuredClone(snapshot.events);
    this.#highTime = snapshot.highTime;
  }
  // Keep the emitted history contract stable across changes to imported receipt types.
  history(): (Reservation | Terminal | Conflict | Quarantine | {
    profile: "unknown";
    type: "conflict";
    operation: string;
    disputed: Terminal;
    synthetic?: never;
  })[] {
    return structuredClone(this.#events.map(event =>
      event.type === "conflict" && event.profile === undefined
        ? { ...event, profile: "unknown" as const }
        : event));
  }
  projection(operation: string) { return structuredClone(state(this.#events.filter(e => e.operation === operation))); }

  #requireConsent(g: Grant) {
    check(g.review.disclosedResidual !== undefined, "historical review requires fresh consent");
    requireHook("consent", g.review, this.policy?.matrix);
    if (!this.policy) throw Error("terms-acceptance-required");
    this.policy.acceptances.requireBeforeConsent(g.review.scope.account, this.policy.currentTerms(g.review), BigInt(g.grantedAt));
  }

  async replay(key: string) {
    const event = this.#events.find((e): e is Reservation => e.type === "reserve" && e.idempotencyKey === key);
    if (event) this.#requireConsent(this.#grants.find(g => g.id === event.grant)!);
    return event && status(event);
  }

  async commitReservation(input: Request) {
    const r = structuredClone(input);
    const fingerprint = journalDigest(r);
    // Compare the immutable journal head by identity. No callback or await between
    // the final comparison and publication. On interference, validate everything again.
    for (;;) {
      const head = this.#events;
      const prior = head.find((e): e is Reservation => e.type === "reserve" && e.idempotencyKey === r.idempotencyKey);
      if (prior) {
        check(prior.fingerprint === fingerprint, "idempotency conflict");
        this.#requireConsent(this.#grants.find(g => g.id === prior.grant)!);
        return { kind: "replayed" as const, status: status(prior) };
      }
      const g = this.#grants.find(v => v.id === r.grant);
      check(g && !head.some(e => e.type === "reserve" && e.grant === g.id), "grant unavailable");
      const v = g.review;
      check(r.idempotencyKey.trim() && v.digest === r.digest && v.scope.account === r.account && v.scope.role === r.role && v.scope.operation === r.operation, "grant scope mismatch");
      const op = state(head.filter(e => e.operation === r.operation));
      check(op.version === r.operationVersion && !op.closed && !op.open && op.ordinal < v.maxAttempts, "operation fenced");
      check(r.resources.length === v.gross.length, "incomplete resource versions");
      for (const row of v.gross) {
        const attempts = head.filter((e): e is Reservation => e.type === "reserve");
        const touches = head.filter(e => touched(e, attempts).some(d => d.resource === row.resource));
        check(!attempts.some(a => a.gross.some(d => d.resource === row.resource) &&
          !head.some(e => e.type === "terminal" && e.key === a.idempotencyKey)), "unresolved shared funds");
        check(!head.some(e => e.type === "terminal" && e.outcome === "incident" &&
          touched(e, attempts).some(d => d.resource === row.resource)), "disputed shared funds");
        check(!head.some(e => (e.type === "conflict" || e.type === "quarantine") && touched(e, attempts).some(d => d.resource === row.resource)), "disputed shared funds");
        check(r.resources.some(x => x.resource === row.resource && x.version === BigInt(touches.length)), "stale resource");
        const all = state(head);
        const balance = this.#balances.find(b => b.resource === row.resource);
        check(balance && fitsBudget(balance.units,total(all.spent,row.resource),total(all.holds,row.resource),row.units), "insufficient shared funds");
        check(fitsBudget(v.caps.find(c => c.resource === row.resource)!.units,total(op.spent,row.resource),0n,row.units), "gross retry cap");
      }
      const record: Reservation = { ...evidence, type: "reserve", operation: r.operation, ordinal: op.ordinal + 1n,
        idempotencyKey: r.idempotencyKey, fingerprint, grant: g.id, gross: v.gross };
      await Promise.resolve();
      if (head !== this.#events) continue;
      this.#fault?.("before");
      const clock = this.#clock();
      check(clock.trusted === true && Number.isSafeInteger(clock.now) && clock.now >= this.#highTime, "untrusted clock or rollback");
      this.#highTime = clock.now;
      check(clock.trusted === true && clock.validHash === true && typeof clock.height === "bigint" && clock.height >= 0n && clock.height <= v.lastHeight &&
        clock.generation === v.scope.generation && Number.isSafeInteger(clock.now) && clock.now >= g.grantedAt && clock.now < Math.min(g.expires, v.expires), "review expired or stale");
      if (head !== this.#events) continue;
      this.#requireConsent(g);
      if (head !== this.#events) continue;
      this.#events = [...head, record];
      this.#fault?.("after");
      return { kind: "committed" as const, status: status(record) };
    }
  }

  // A qualified contradiction freezes even after settlement, or before the
  // actual gross is known. A quarantine never removes a hold or fabricates a debit.
  verifyEffect(request: Request, effectDigest: string) {
    const grant = this.#grants.find(g => g.id === request.grant);
    check(grant && grant.review.disclosedResidual !== undefined && grant.review.digest === request.digest && /^[0-9a-f]{64}$/.test(effectDigest) &&
      grant.effectDigest === effectDigest, "unbound reviewed effect");
  }
  verifyExposure(request: Request, effectDigest: string) {
    this.verifyEffect(request,effectDigest);
    const attempt = this.#events.find((e): e is Reservation => e.type === "reserve" && e.idempotencyKey === request.idempotencyKey);
    check(attempt?.grant === request.grant && attempt.fingerprint === journalDigest(request), "exposure requires original reservation");
    const grant = this.#grants.find(g => g.id === request.grant)!;
    const attempts = this.#events.filter((e): e is Reservation => e.type === "reserve");
    check(!this.#events.some(e => e.type === "terminal" && e.key === attempt.idempotencyKey ||
      (e.type === "conflict" || e.type === "quarantine") && touched(e,attempts).some(d =>
        attempt.gross.some(a => a.resource === d.resource))), "terminal or disputed exposure");
    this.#requireConsent(grant);
    const now = this.#clock();
    check(now.trusted === true && Number.isSafeInteger(now.now) && now.now >= this.#highTime, "untrusted exposure clock");
    this.#highTime = now.now;
    check(now.generation === grant.review.scope.generation && now.now >= grant.grantedAt &&
      now.now < Math.min(grant.expires,grant.review.expires) && now.validHash === true && typeof now.height === "bigint" &&
      now.height >= 0n && now.height <= grant.review.lastHeight, "exposure authority expired");
  }
  quarantine(operation: string, key: string, evidenceDigest: string, resources: readonly string[]) {
    check(/^[0-9a-f]{64}$/.test(evidenceDigest) && this.#events.some(e =>
      e.type === "reserve" && e.operation === operation && e.idempotencyKey === key), "unbound quarantine");
    if (this.#events.some(e => e.type === "quarantine" && e.key === key && e.evidenceDigest === evidenceDigest)) return;
    this.#events = [...this.#events,{ synthetic:true,profile:"test",type:"quarantine",operation,key,evidenceDigest,resources:[...resources] }];
  }

  // Test-only F4 terminal evidence port. Missing evidence leaves the reservation intact.
  reconcile(event: Terminal) {
    check(event.type === "terminal" && event.synthetic === true && event.profile === "test" && ["failed", "no-effect", "partial", "success", "incident"].includes(event.outcome), "unqualified terminal");
    const a = this.#events.find((e): e is Reservation => e.type === "reserve" && e.idempotencyKey === event.key && e.operation === event.operation);
    check(a && Array.isArray(event.actual) && new Set(event.actual.map(d => d.resource)).size === event.actual.length, "invalid terminal");
    for (const row of event.actual) {
      check(row.resource && amount(row.units) >= 0n && (event.outcome === "incident" || a.gross.some(d => d.resource === row.resource && d.units >= row.units)), "unqualified breach");
    }
    check(a.gross.every(d => event.actual.some(v => v.resource === d.resource)), "missing actuals");
    check(event.outcome !== "no-effect" || event.actual.every(d => d.units === 0n), "invalid no-effect");
    if (event.outcome === "failed") {
      const review = this.#grants.find(g => g.id === a.grant)!.review;
      const gas = review.terms.messageFee;
      check(event.actual.every(d => d.units === (d.resource === resource(review.scope.account, gas.asset) ? gas.units : 0n)), "failure contradicts reviewed gas");
    }
    const existing = this.#events.find(e => e.type === "terminal" && e.key === event.key);
    if (existing) {
      if (canonicalJson(existing) === canonicalJson(event)) return;
      if (!this.#events.some(e => e.type === "conflict" && canonicalJson(e.disputed) === canonicalJson(event))) {
        const conflict: Conflict = { synthetic: true, profile: "test", type: "conflict", operation: event.operation, disputed: structuredClone(event) };
        this.#events = [...this.#events, conflict];
      }
      throw new Error("conflicting terminal");
    }
    this.#events = [...this.#events, structuredClone(event)];
  }
}
