// Independent, synthetic-only witness for fees-and-consent.md §4.5 and §5a D.
// A bounded accounting trace, not a store, authority, permit, or signer.
export type Debits = Readonly<Record<string, bigint>>;
export type MaybeDebits = Debits | null;

function known(vector: MaybeDebits): vector is Debits {
  return vector !== null && Object.values(vector).every(n => typeof n === "bigint" && n >= 0n);
}

function sameCells(left: Debits, right: Debits): boolean {
  return Object.keys(left).length === Object.keys(right).length &&
    Object.keys(left).every(key => Object.hasOwn(right, key));
}

function sameAmounts(left: Debits, right: Debits): boolean {
  return sameCells(left, right) && Object.keys(left).every(key => left[key] === right[key]);
}

export interface RetryBound {
  readonly maximum: MaybeDebits;
  readonly cumulative: MaybeDebits;
  readonly held: MaybeDebits;
  readonly candidate: MaybeDebits;
  readonly attemptsUsed: bigint;
  readonly maxAttempts: bigint;
  readonly unresolved: boolean | null;
}

export type BoundDecision = "fits" | "unknown" | "unlisted" | "unresolved" | "attempt-limit" | "over-bound";

/** Arithmetic and independent unresolved-attempt exclusion, with no authority semantics. */
export function retryBound(input: RetryBound): BoundDecision {
  const { maximum, cumulative, held, candidate, attemptsUsed, maxAttempts, unresolved } = input;
  if (!known(maximum) || !known(cumulative) || !known(held) || !known(candidate) ||
      unresolved === null || typeof attemptsUsed !== "bigint" || typeof maxAttempts !== "bigint" ||
      attemptsUsed < 0n || maxAttempts <= 0n || Object.keys(maximum).length === 0) return "unknown";
  if (![cumulative, held, candidate].every(vector => sameCells(maximum, vector))) return "unlisted";
  if (unresolved || Object.values(held).some(n => n > 0n)) return "unresolved";
  if (attemptsUsed >= maxAttempts) return "attempt-limit";
  return Object.keys(maximum).every(key => cumulative[key] + held[key] + candidate[key] <= maximum[key])
    ? "fits" : "over-bound";
}

/** One shared resource, with already reserved commitments, independently of per-operation headroom. */
export function sharedCapacity(maximum: bigint | null, held: readonly bigint[] | null, candidate: bigint | null): boolean {
  return typeof maximum === "bigint" && maximum >= 0n &&
    typeof candidate === "bigint" && candidate >= 0n && held !== null &&
    held.every(n => typeof n === "bigint" && n >= 0n) &&
    held.reduce((sum, n) => sum + n, candidate) <= maximum;
}

export interface ClockProbe {
  readonly issue: bigint;
  readonly grant: bigint;
  readonly consentExpiry: bigint;
  readonly quoteExpiry: bigint;
  readonly operationExpiry: bigint;
  readonly evidenceExpiry: bigint;
  readonly sheetExpiry: bigint;
  readonly authorityExpiry: bigint;
  readonly now: bigint | null;
  readonly lastValidHeight: bigint;
  readonly height: bigint | null;
  readonly hashValid: boolean | null;
  readonly clockTrusted: boolean | null;
  readonly generationCurrent: boolean | null;
}

/** Half-open time validity and inclusive known height, with separate independent hash validity. */
export function clockFits(clock: ClockProbe): boolean {
  const { issue, grant, consentExpiry, quoteExpiry, operationExpiry, evidenceExpiry,
    sheetExpiry, authorityExpiry, now, lastValidHeight, height, hashValid,
    clockTrusted, generationCurrent } = clock;
  if (now === null || height === null || hashValid !== true ||
      clockTrusted !== true || generationCurrent !== true) return false;
  if (![issue, grant, consentExpiry, quoteExpiry, operationExpiry, evidenceExpiry, sheetExpiry,
    authorityExpiry, now, lastValidHeight, height].every(n => typeof n === "bigint" && n >= 0n)) return false;
  return issue <= grant && grant <= now && now < consentExpiry &&
    consentExpiry <= quoteExpiry && quoteExpiry <= operationExpiry &&
    consentExpiry <= evidenceExpiry && consentExpiry <= sheetExpiry && consentExpiry <= authorityExpiry &&
    now < evidenceExpiry && now < sheetExpiry && now < authorityExpiry && height <= lastValidHeight;
}

type TerminalOutcome = "no-effect" | "failed" | "success" | "partial";
export type RetryEvent =
  | { readonly kind: "reserve"; readonly consent: string; readonly request: string; readonly candidate: Debits; readonly partialMinimum: bigint | null }
  | { readonly kind: "observe"; readonly observation: "possible-handoff" | "lost-response" | "timeout" |
      "status-null" | "confirmed" | "cancelled" | "expired" | "finalized-incomplete" }
  | { readonly kind: "observe"; readonly observation: "reserve-return"; readonly recovered: Debits }
  | { readonly kind: "terminal"; readonly ordinal: bigint; readonly receipt: string;
      readonly outcome: TerminalOutcome; readonly actual: MaybeDebits;
      readonly evidenceComplete: boolean; readonly noDispatchFence: boolean;
      readonly partialReceipt: bigint | null };

export interface RetryTrace {
  readonly maximum: Debits;
  readonly maxAttempts: bigint;
  readonly events: readonly RetryEvent[];
}

type AttemptStatus = "reserved" | "no-effect" | "failed" | "success" | "partial" | "incident";
type Fence = "held" | "possibly-exposed" | "terminal";
interface Attempt {
  readonly ordinal: bigint;
  readonly consent: string;
  readonly request: string;
  readonly candidate: Debits;
  readonly partialMinimum: bigint | null;
  readonly fence: Fence;
  readonly status: AttemptStatus;
  readonly terminalReceipt: string | null;
}

export interface RetrySnapshot {
  readonly decision: string;
  readonly attemptsUsed: bigint;
  readonly cumulative: Debits;
  readonly held: Debits;
  readonly consumedConsents: readonly string[];
  readonly attempts: readonly {
    readonly ordinal: bigint; readonly consent: string; readonly request: string;
    readonly fence: Fence; readonly status: AttemptStatus; readonly terminalReceipt: string | null;
  }[];
  // Counts distinct reservation and terminal-application records of this
  // economic journal; observations and denied requests are not such records.
  readonly journalCardinality: bigint;
  readonly operation: "open" | "continuation-required" | "satisfied" | "frozen";
}

function zeros(vector: Debits): Debits {
  return Object.fromEntries(Object.keys(vector).map(key => [key, 0n]));
}

function add(left: Debits, right: Debits): Debits {
  return Object.fromEntries(Array.from(new Set([...Object.keys(left), ...Object.keys(right)]),
    key => [key, (left[key] ?? 0n) + (right[key] ?? 0n)]));
}

/** Independent Table D traces from an explicit complete empty history. */
export function retryTrace(input: RetryTrace): readonly RetrySnapshot[] {
  let cumulative = zeros(input.maximum);
  let held = zeros(input.maximum);
  let attempts: Attempt[] = [];
  let operation: RetrySnapshot["operation"] = "open";
  let journal = 0n;
  const terminals = new Map<bigint, Extract<RetryEvent, { kind: "terminal" }>>();
  const replace = (attempt: Attempt): void => {
    attempts = attempts.map(row => row.ordinal === attempt.ordinal ? attempt : row);
  };
  const snapshots: RetrySnapshot[] = [];
  for (const event of input.events) {
    let decision: string;
    const active = attempts.find(row => row.status === "reserved");
    switch (event.kind) {
      case "reserve": {
        const prior = attempts.find(row => row.request === event.request);
        if (prior) {
          decision = prior.consent === event.consent && prior.partialMinimum === event.partialMinimum && sameAmounts(prior.candidate, event.candidate)
            ? "duplicate-status" : "idempotency-conflict";
        } else if (attempts.some(row => row.consent === event.consent)) {
          decision = "consumed-consent";
        } else if (operation !== "open") {
          decision = "operation-blocked";
        } else {
          const fit = retryBound({ maximum: input.maximum, cumulative, held, candidate: event.candidate,
            attemptsUsed: BigInt(attempts.length), maxAttempts: input.maxAttempts, unresolved: active !== undefined });
          if (fit !== "fits") {
            decision = fit;
          } else {
            attempts = [...attempts, { ordinal: BigInt(attempts.length) + 1n, consent: event.consent, request: event.request,
              candidate: { ...event.candidate }, partialMinimum: event.partialMinimum, status: "reserved", fence: "held", terminalReceipt: null }];
            held = { ...event.candidate };
            journal++;
            decision = "reserved";
          }
        }
        break;
      }
      case "observe": {
        if (active && event.observation === "possible-handoff") {
          replace({ ...active, fence: "possibly-exposed" });
        }
        // None of these observations qualifies terminal actuals or no-dispatch.
        decision = active ? "hold-retained" : "no-economic-change";
        break;
      }
      case "terminal": {
        const prior = terminals.get(event.ordinal);
        if (prior) {
          if (event.receipt === prior.receipt && event.outcome === prior.outcome &&
              known(event.actual) && known(prior.actual) && sameAmounts(event.actual, prior.actual) &&
              event.evidenceComplete === prior.evidenceComplete && event.noDispatchFence === prior.noDispatchFence &&
              event.partialReceipt === prior.partialReceipt) {
            decision = "duplicate-receipt";
          } else {
            operation = "frozen";
            decision = "receipt-conflict";
          }
          break;
        }
        const actual = event.actual;
        if (!active || active.ordinal !== event.ordinal || !event.evidenceComplete || !known(actual) ||
            !Object.keys(input.maximum).every(key => Object.hasOwn(actual, key)) ||
            (event.outcome === "no-effect" && (!event.noDispatchFence || Object.values(actual).some(n => n !== 0n)))) {
          decision = "hold-retained";
          break;
        }
        const overHeld = Object.keys(actual).some(key =>
          !Object.hasOwn(active.candidate, key) || actual[key] > active.candidate[key]);
        const invalidPartial = event.outcome === "partial" &&
          (typeof active.partialMinimum !== "bigint" || active.partialMinimum <= 0n ||
            typeof event.partialReceipt !== "bigint" || event.partialReceipt < active.partialMinimum);
        cumulative = add(cumulative, actual);
        const overLifetime = Object.keys(cumulative).some(key =>
          !Object.hasOwn(input.maximum, key) || cumulative[key] > input.maximum[key]);
        const incident = overHeld || overLifetime || invalidPartial;
        if (incident) operation = "frozen";
        else if (event.outcome === "partial") operation = "continuation-required";
        else if (event.outcome === "success") operation = "satisfied";
        held = zeros(input.maximum);
        replace({ ...active, status: incident ? "incident" : event.outcome, fence: "terminal", terminalReceipt: event.receipt });
        terminals.set(event.ordinal, event);
        journal++;
        decision = incident ? "incident-accounted" : "terminal-accounted";
        break;
      }
    }
    snapshots.push({
      decision,
      attemptsUsed: BigInt(attempts.length),
      cumulative: { ...cumulative },
      held: { ...held },
      consumedConsents: attempts.map(row => row.consent),
      attempts: attempts.map(({ ordinal, consent, request, status, fence, terminalReceipt }) =>
        ({ ordinal, consent, request, status, fence, terminalReceipt })),
      journalCardinality: journal,
      operation,
    });
  }
  return snapshots;
}
