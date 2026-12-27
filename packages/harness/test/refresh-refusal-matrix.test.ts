// Task 004 release half, follow-up of the recovery-01d review: every refusal branch of
// OrderReconciler.requestFreshConsent (packages/execution/src/order-state.ts) ends the review that was
// open before it. A refused price refresh means the caller asked for a new price, so the old consent id
// must never be confirmed after it. scenarios.test.ts pins this for one branch (a negative cost); this
// matrix pins it branch by branch: expired, ahead of the two-minute review limit, not reviewable, a cost that is
// not a bigint, and an unsafe clock or expiry.
//
// SYNTHETIC ids and amounts only: no price, fee, venue, wallet or network is implied or reached, and
// nothing in this file is signed or sent. The reconciler opens this path only in its test profile, and this
// file does not change its own process, so the matrix runs in a child process whose whole environment
// is that one profile setting, the way scenarios.test.ts runs releaseHalf.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";

type Outcome = "accepted" | "fence" | `refused: ${string}`;

/** What one row reports. Each field is the outcome of one call, in the order the row makes those calls. */
interface Row {
  /** The refresh under test; null for the control that makes none. */
  readonly refresh: Outcome | null;
  /** Confirming under the consent id of the review that was open before the refresh. */
  readonly oldConsent: Outcome;
  /** A valid review asked for afterwards, and then confirming it under its own id. */
  readonly laterReview: Outcome;
  readonly laterConsent: Outcome;
  /** Whether the order ends with a consent receipt. */
  readonly retryConsent: "recorded" | "none";
}

/**
 * Runs in the child process. The parent passes this function to the child as source text, so it
 * must use nothing but its own imports.
 *
 * Every row starts from its own book: one order, held after a lost send, released by both finalized
 * proofs, with one open review (the old consent id). The row then makes its refresh and reports what
 * each later call does. It reports facts and judges nothing: an OrderStateError is reported with its
 * message, the owner-decision fence as "fence", and any other error ends the child with a failure.
 */
async function refusalMatrix() {
  const { OrderReconciler, OrderStateError } = await import("@bark/execution");
  const { FrontierPendingError } = await import("@bark/frontier");
  type Reconciler = InstanceType<typeof OrderReconciler>;
  type Persister = NonNullable<ConstructorParameters<typeof OrderReconciler>[0]>["persister"];
  type Outcome = "accepted" | "fence" | `refused: ${string}`;
  // Every call below passes its clock explicitly. The wall clock is fixed as well, so a call that
  // falls back to it still sees the case's time.
  const START = 1_800_000_000_000;
  Date.now = () => START;
  const HEIGHT = 1_000n;
  const START_SLOT = 500;
  const REVIEW_MS = 60_000;
  /** CONSENT_REVIEW_MAX_MS in order-state.ts: the longest a review may stay open. */
  const LIMIT_MS = 120_000;
  const FIRST_COST = 1_005_000n;
  const CURRENT_COST = 1_012_000n;
  const id = (name: string) => "SYNTHETIC-refresh-" + name;
  const terms = { payer: id("payer"), destination: id("destination"), startSlot: START_SLOT, remainingQuantity: 1_000_000n };

  const attempt = (call: () => unknown): Outcome => {
    try {
      call();
    } catch (error) {
      if (error instanceof FrontierPendingError) return "fence";
      if (error instanceof OrderStateError) return `refused: ${error.message}`;
      throw error;
    }
    return "accepted";
  };

  /** An order released as absent, with one open review (`old`) asked for at `at`. */
  const released = (name: string, at: number, persister?: Persister) => {
    const book: Reconciler = new OrderReconciler(persister === undefined ? {} : { persister });
    const requestId = id(name);
    const signature = id(name + "-signature");
    book.register({ requestId, lastValidBlockHeight: HEIGHT, now: at, recoveryTerms: terms });
    book.markSigned(requestId, signature, at);
    book.markSubmitted(requestId, at);
    book.applyChainStatus(requestId, null, HEIGHT + 1n, at);
    book.reconcileAbsence(requestId, {
      synthetic: true, profile: "test", signature, commitment: "finalized", status: null,
      blockHeight: HEIGHT + 1n, slot: START_SLOT + 10, historyFromSlot: START_SLOT,
      payer: terms.payer, destination: terms.destination, matchingDebit: false, matchingCredit: false,
    }, at);
    const old = book.requestFreshConsent(requestId, FIRST_COST, at + REVIEW_MS, at);
    return { book, requestId, old };
  };

  /** The calls every row makes after its refresh, at `at`. */
  const after = (book: Reconciler, requestId: string, oldConsentId: string, at: number, refresh: Outcome | null) => {
    const oldConsent = attempt(() => book.confirmFreshConsent(requestId, oldConsentId, at));
    let later: ReturnType<Reconciler["requestFreshConsent"]> | null = null;
    const laterReview = attempt(() => { later = book.requestFreshConsent(requestId, CURRENT_COST, at + REVIEW_MS, at); });
    const laterId: string | null = later === null ? null : (later as { consentId: string }).consentId;
    const laterConsent = laterId === null ? "no review" : attempt(() => book.confirmFreshConsent(requestId, laterId, at));
    return { refresh, oldConsent, laterReview, laterConsent, retryConsent: book.get(requestId)?.consentReceipt ? "recorded" : "none" };
  };

  /** A row whose refresh differs from a valid one only in its arguments, on the case's clock. */
  const argumentRow = (name: string, cost: unknown, expiresAt: unknown, now: unknown) => {
    const { book, requestId, old } = released(name, START);
    const refresh = attempt(() => book.requestFreshConsent(requestId, cost as bigint, expiresAt as number, now as number));
    return after(book, requestId, old.consentId, START, refresh);
  };

  const matrix: Record<string, unknown> = {
    // Controls. Without a refresh the old id is confirmed, so every refusal below is the refresh's doing.
    // A valid refresh at the two-minute limit replaces the old review, as scenarios.test.ts pins.
    "no-refresh": (() => {
      const { book, requestId, old } = released("no-refresh", START);
      return after(book, requestId, old.consentId, START, null);
    })(),
    "refresh-at-limit": argumentRow("refresh-at-limit", CURRENT_COST, START + LIMIT_MS, START),

    // Expired: the new review would already end at or before the caller's own clock.
    "expires-at-now": argumentRow("expires-at-now", CURRENT_COST, START, START),
    "expires-before-now": argumentRow("expires-before-now", CURRENT_COST, START - 1, START),
    // Ahead: the new review would stay open longer than the two-minute review limit (rev12-w-009).
    "expires-past-limit": argumentRow("expires-past-limit", CURRENT_COST, START + LIMIT_MS + 1, START),
    // A cost that is not a non-negative bigint: a number, a decimal string, no cost at all, or a bigint below zero.
    "cost-number": argumentRow("cost-number", Number(CURRENT_COST), START + REVIEW_MS, START),
    "cost-string": argumentRow("cost-string", CURRENT_COST.toString(), START + REVIEW_MS, START),
    "cost-missing": argumentRow("cost-missing", undefined, START + REVIEW_MS, START),
    "cost-negative": argumentRow("cost-negative", -1n, START + REVIEW_MS, START),
    // An expiry that is not a safe integer. NaN and a fraction pass both window checks, so only the
    // safe-integer check ever refuses them; the others are refused by it too.
    "expiry-fraction": argumentRow("expiry-fraction", CURRENT_COST, START + REVIEW_MS + 0.5, START),
    "expiry-nan": argumentRow("expiry-nan", CURRENT_COST, Number.NaN, START),
    "expiry-unsafe": argumentRow("expiry-unsafe", CURRENT_COST, Number.MAX_SAFE_INTEGER + 1, START),
    "expiry-string": argumentRow("expiry-string", CURRENT_COST, String(START + REVIEW_MS), START),
    // A caller's clock that is not a safe integer. Only the safe-integer check refuses NaN or a fraction.
    "now-fraction": argumentRow("now-fraction", CURRENT_COST, START + REVIEW_MS, START + 0.5),
    "now-nan": argumentRow("now-nan", CURRENT_COST, START + REVIEW_MS, Number.NaN),

    // Not reviewable: the order has a consent receipt that still runs, or that a replacement holds. A
    // review is open only while the order is reviewable, so each row moves the caller's clock: every
    // step takes the caller's own clock, and two callers' clocks need not agree.
    // Here the refresh arrives on a caller's clock from before the receipt ran out.
    "receipt-still-running": (() => {
      const { book, requestId, old: consented } = released("receipt-still-running", START);
      book.confirmFreshConsent(requestId, consented.consentId, START);
      const ranOut = START + REVIEW_MS;
      const old = book.requestFreshConsent(requestId, FIRST_COST, ranOut + REVIEW_MS, ranOut);
      const refresh = attempt(() => book.requestFreshConsent(requestId, CURRENT_COST, ranOut - 1 + REVIEW_MS, ranOut - 1));
      return after(book, requestId, old.consentId, ranOut, refresh);
    })(),
    // A replacement quoted before the receipt ran out holds the consent while it stays quoted and unsigned. Once it
    // expires unsigned it holds nothing, so the order is reviewable again when the old id is tried.
    "replacement-holds-consent": (() => {
      const { book, requestId, old: consented } = released("replacement-holds-consent", START);
      book.confirmFreshConsent(requestId, consented.consentId, START);
      const ranOut = START + REVIEW_MS;
      const old = book.requestFreshConsent(requestId, FIRST_COST, ranOut + REVIEW_MS, ranOut);
      const replacement = id("replacement-order");
      book.register({
        requestId: replacement, lastValidBlockHeight: HEIGHT + 500n, now: ranOut - 1,
        recoveryTerms: { ...terms, startSlot: START_SLOT + 20 },
        replaces: { requestId, consentId: consented.consentId, currentCost: FIRST_COST },
      });
      const refresh = attempt(() => book.requestFreshConsent(requestId, CURRENT_COST, ranOut + REVIEW_MS, ranOut));
      const closed = book.expireStale(HEIGHT + 501n, ranOut).map(record => record.requestId);
      if (closed.join() !== replacement) throw new Error("SYNTHETIC replacement did not expire");
      return after(book, requestId, old.consentId, ranOut, refresh);
    })(),

    // No longer released as absent: a chain status contradicts the absence release (rev12-w-007). Its consent
    // check refuses the old id as well, so this row pins the outcome, not the order of checks.
    "release-contradicted": (() => {
      const { book, requestId, old } = released("release-contradicted", START);
      book.applyChainStatus(requestId, { slot: START_SLOT + 20, err: null, confirmationStatus: "processed" }, HEIGHT + 1n, START);
      const refresh = attempt(() => book.requestFreshConsent(requestId, CURRENT_COST, START + REVIEW_MS, START));
      return after(book, requestId, old.consentId, START, refresh);
    })(),

    // The order store changed behind the reconciler: it refuses before it reads the request, and
    // every later write needs recovery, so the old id is refused too. Same caveat as the row above.
    "store-needs-recovery": (() => {
      const rows = new Map<string, unknown>();
      const persister = {
        complete: true as const,
        all: () => [...rows.values()].map(row => structuredClone(row)),
        save: (record: { requestId: string }) => { rows.set(record.requestId, structuredClone(record)); },
      } as unknown as Persister;
      const { book, requestId, old } = released("store-needs-recovery", START, persister);
      const stored = rows.get(requestId) as { updatedAt: number };
      rows.set(requestId, { ...stored, updatedAt: stored.updatedAt + 1 });
      const refresh = attempt(() => book.requestFreshConsent(requestId, CURRENT_COST, START + REVIEW_MS, START));
      return after(book, requestId, old.consentId, START, refresh);
    })(),
  };
  return matrix;
}

/** Runs refusalMatrix in a child process whose whole environment is the test profile. */
function matrixInChild(): Readonly<Record<string, Row>> {
  const child = spawnSync(process.execPath, [
    "--input-type=module", "-e",
    "process.stdout.write(JSON.stringify(await (" + refusalMatrix.toString() + ")()))",
  ], {
    cwd: new URL("../../", import.meta.url), encoding: "utf8",
    env: { BARK_FRONTIER_PROFILE: "test" },
  });
  assert.equal(child.status, 0, child.stderr);
  return JSON.parse(child.stdout) as Record<string, Row>;
}

let cached: Readonly<Record<string, Row>> | null = null;
const matrix = () => (cached ??= matrixInChild());

const UNAVAILABLE = "refused: fresh priced review unavailable";
const CONSENT_REQUIRED = "refused: fresh consent required";
const NEEDS_RECOVERY = "refused: order persistence requires recovery";

/** A refused refresh, the old id refused, and the order still open to one new review and its consent. */
const refusedThenOpen: Row = {
  refresh: UNAVAILABLE, oldConsent: CONSENT_REQUIRED, laterReview: "accepted", laterConsent: "accepted", retryConsent: "recorded",
};

/** Listed here as well as in the child, so a row dropped from the child fails the comparison below. */
const ARGUMENT_ROWS = [
  "expires-at-now", "expires-before-now", "expires-past-limit",
  "cost-number", "cost-string", "cost-missing", "cost-negative",
  "expiry-fraction", "expiry-nan", "expiry-unsafe", "expiry-string",
  "now-fraction", "now-nan",
] as const;
const NOT_REVIEWABLE_ROWS = ["receipt-still-running", "replacement-holds-consent"] as const;
const OTHER_ROWS = ["no-refresh", "refresh-at-limit", "release-contradicted", "store-needs-recovery"] as const;

/** Whole slices are compared at once, so a failure lists every row that differs, not only the first one. */
const rows = (names: readonly string[]) => Object.fromEntries(names.map(name => [name, matrix()[name]]));
const expectEach = (names: readonly string[], row: Row) => Object.fromEntries(names.map(name => [name, row]));

test("every row of the refusal matrix ran, and no other", () => {
  assert.deepEqual(Object.keys(matrix()).sort(), [...ARGUMENT_ROWS, ...NOT_REVIEWABLE_ROWS, ...OTHER_ROWS].sort());
});

test("controls: without a refresh the old id is confirmed; a valid refresh at the limit replaces it", () => {
  assert.deepEqual(matrix()["no-refresh"], {
    refresh: null, oldConsent: "accepted",
    // The receipt now runs, so the order takes no new review until that receipt runs out.
    laterReview: UNAVAILABLE, laterConsent: "no review", retryConsent: "recorded",
  });
  assert.deepEqual(matrix()["refresh-at-limit"], { ...refusedThenOpen, refresh: "accepted" });
});

test("a refresh refused for its arguments (expired, ahead, non-bigint, unsafe) leaves the old consent id refused", () => {
  assert.deepEqual(rows(ARGUMENT_ROWS), expectEach(ARGUMENT_ROWS, refusedThenOpen));
});

test("a refresh refused because the order is not reviewable leaves the old id refused", () => {
  assert.deepEqual(rows(NOT_REVIEWABLE_ROWS), expectEach(NOT_REVIEWABLE_ROWS, refusedThenOpen));
});

test("a refresh refused for a contradicted release or a store needing recovery leaves the old id refused", () => {
  // A contradicted order takes no review and no consent again.
  assert.deepEqual(matrix()["release-contradicted"], {
    refresh: UNAVAILABLE, oldConsent: CONSENT_REQUIRED, laterReview: UNAVAILABLE, laterConsent: "no review", retryConsent: "none",
  });
  // A reconciler whose store changed behind it refuses every step until it is rebuilt from the store.
  assert.deepEqual(matrix()["store-needs-recovery"], {
    refresh: NEEDS_RECOVERY, oldConsent: NEEDS_RECOVERY, laterReview: NEEDS_RECOVERY, laterConsent: "no review", retryConsent: "none",
  });
});
