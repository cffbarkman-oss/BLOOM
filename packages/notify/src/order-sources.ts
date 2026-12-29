import { createHash } from "node:crypto";
import {
  ORDER_ALERT_KINDS, ORDER_FINAL_ALERT_KINDS, ORDER_NOTIFICATION_CATEGORY, type OrderAlertEvent, type OrderAlertKind,
  type OrderFinalAlertKind, type OrderFinalNotificationEvent, type OrderNotificationEvent,
} from "./types.js";

/**
 * First-party order alerts O1 to O4 (owner decision 6 Dec #14, Q14 A; alerts SPEC 2.1 and 3.1).
 * This module is the only implementation of their owner, history, identity, copy and ordering
 * rules. order-final-sources.ts gives the O1 and O2 names under their earlier path.
 *
 * The recipient is only the account the trusted host bound to the order at order entry. Nothing
 * here looks up a wallet owner, holder or follower. No wallet field of the record is read either:
 * this is no wallet-following. The adapters read the order record and nothing else: no amount,
 * cost, token, payer, destination, slot, signature, error text or note is copied into an alert.
 *
 * O1 and O2 take finality from the record's state alone. OrderReconciler.applyChainStatus in
 * packages/execution/src/order-state.ts ends an order as landed or failed only on a finalized
 * chain status. A confirmed or processed status leaves it pending, with a note such as
 * "confirmed, awaiting finality". So landed is a finalized landing (O1) and failed a finalized
 * revert (O2). The state decides, never a note.
 *
 * O3 "Outcome unknown. Don't retry." is a warning. O4 "can be closed" is sent only from the B2
 * absence receipt that OrderReconciler.reconcileAbsence records, never from a timer, a block
 * height, an expiry or a missing status. No adapter signs, retries or builds anything.
 *
 * The engine does not admit the orders category yet (see ORDER_NOTIFICATION_CATEGORY). These
 * events reach no inbox and no outbox, and external delivery stays disabled.
 */

/** The fields of an execution OrderRecord (packages/execution/src/order-state.ts) that these
 * adapters read, as OrderReconciler.get() and all() present it. Structural on purpose:
 * @bark/notify takes no dependency on @bark/execution. */
export interface OrderAlertSource {
  readonly requestId: string;
  /** The API key that created the order. Null means no key, so nobody may read it. */
  readonly principal: string | null;
  readonly state: string;
  readonly signature: string | null;
  readonly lastValidBlockHeight: bigint;
  readonly history: readonly { readonly state: string; readonly at: number; readonly note?: string }[];
  readonly recoveryTerms?: { readonly startSlot: number };
  /** The B2 absence receipt: finalized bank past the order's height, history covering its window. */
  readonly absence?: { readonly slot: number; readonly blockHeight: string; readonly historyFromSlot: number };
  /** A chain status seen after the absence release (rev12-w-007): the release was wrong. */
  readonly contradiction?: unknown;
}

/** The fields O1 and O2 read on top of OrderAlertSource. Only whether the error is null is read:
 * its content is never copied. */
export interface OrderFinalAlertSource extends OrderAlertSource {
  readonly slot: number | null;
  readonly error: unknown;
}

/** Trusted host binding made at order entry: the account that placed the order and the API key
 * the record names. Never derived from the signing wallet, and never from a subscriber or request. */
export interface OrderOwnerBinding {
  readonly synthetic: true;
  readonly requestId: string;
  readonly principal: string;
  readonly ownerId: string;
}

/** Fixed English copy for O3 and O4 from alerts SPEC 3.1, with no inserted values. Catalogue copy
 * and the Swedish draft come with the engine wiring. */
export const ORDER_ALERT_COPY: Readonly<Record<OrderAlertKind, { readonly title: string; readonly body: string }>> = Object.freeze({
  "order-outcome-unknown": Object.freeze({
    title: "Outcome unknown. Don't retry.",
    body: "We cannot yet tell whether your transaction landed. Do not place it again. We keep checking. Open the order for its status.",
  }),
  "order-attempt-closable": Object.freeze({
    title: "Earlier order can be closed",
    body: "Your earlier order can no longer land, and it did not execute. You can close it. A new order needs your fresh confirmation.",
  }),
});

/** Fixed English copy for O1 and O2 from alerts SPEC 3.1, with no inserted values. */
export const ORDER_FINAL_ALERT_COPY: Readonly<Record<OrderFinalAlertKind, { readonly title: string; readonly body: string }>> = Object.freeze({
  "order-finalized": Object.freeze({
    title: "Transaction finalized",
    body: "Your transaction is finalized on chain. Open the order to see the result.",
  }),
  "order-reverted": Object.freeze({
    title: "Transaction failed on chain",
    body: "Your transaction is finalized on chain, but it failed. The trade did not happen. Network costs may still apply. " +
      "Open the order for details.",
  }),
});

/** SPEC H9. Bark runs on devnet and localnet only, so every order alert is a test. */
export const ORDER_ALERT_TEST_LABEL = "Devnet test. Not real funds.";

/** What an order alert shows: fixed copy, the test label and a link to the order view (SPEC H4). */
export interface OrderAlertText {
  readonly title: string;
  readonly body: string;
  readonly label: string;
  readonly href: string;
}

/** One order's alerts for its owner: the latest state and the alerts it replaced. */
export interface OrderAlertThread<E extends OrderAlertEvent = OrderNotificationEvent> {
  readonly ownerId: string;
  readonly requestId: string;
  readonly current: E;
  /** Older alerts for this order, newest first. Marked superseded, never dropped silently (SPEC H10). */
  readonly superseded: readonly E[];
}
/** A thread over all four kinds, O1 to O4. */
export type OrderAlertThreadWithFinal = OrderAlertThread<OrderAlertEvent>;

const ALL_KINDS = Object.freeze([...ORDER_ALERT_KINDS, ...ORDER_FINAL_ALERT_KINDS] as const);
const HELD = "unknown-pending-reconciliation";
// A B2 release is stored as "rejected" with this note and shown as "reconciled-absent".
const RELEASED = ["reconciled-absent", "rejected"];
const RELEASE_NOTE = "Finalized reconciliation found no execution.";
const LATEST_MS = 8_640_000_000_000_000;
const EVENT_ID = /^orders:[0-9a-f]{64}$/;

const validId = (value: unknown): value is string => typeof value === "string" &&
  /^[A-Za-z0-9][A-Za-z0-9:._-]{0,199}$/.test(value);
const validSlot = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
const isFinal = (alert: OrderAlertEvent): alert is OrderFinalNotificationEvent =>
  ORDER_FINAL_ALERT_KINDS.some(kind => kind === alert.kind);

type Step = OrderAlertSource["history"][number];

/** The owner this alert may go to, or null. The binding must name this order and the API key
 * the record names. An order bound to no key has no owner to tell. Package-internal: the
 * routing preview uses it to name a refusal. */
export function orderAlertOwner(record: OrderAlertSource, owner: OrderOwnerBinding): string | null {
  if (!record || typeof record !== "object" || !owner || typeof owner !== "object" || owner.synthetic !== true) return null;
  if (!validId(record.requestId) || owner.requestId !== record.requestId) return null;
  if (typeof record.principal !== "string" || record.principal === "" || owner.principal !== record.principal) return null;
  return validId(owner.ownerId) ? owner.ownerId : null;
}

/** The alert kind of a state that ends an order on chain, or null for every other state.
 * Package-internal, like orderAlertOwner. */
export function orderFinalKind(state: unknown): OrderFinalAlertKind | null {
  return state === "landed" ? "order-finalized" : state === "failed" ? "order-reverted" : null;
}

/** The record's history, or null. Every step must be well formed, and the last must be the
 * record's state. The signature must be absent or printable ASCII. */
function steps(record: OrderAlertSource): readonly Step[] | null {
  const history = record.history;
  if (!Array.isArray(history) || history.length === 0) return null;
  for (const step of history) {
    if (!step || typeof step.state !== "string" || !Number.isSafeInteger(step.at) || step.at < 0 || step.at > LATEST_MS) return null;
  }
  if (history[history.length - 1].state !== record.state) return null;
  if (record.signature !== null && !(typeof record.signature === "string" && /^[\x21-\x7e]{1,256}$/.test(record.signature))) return null;
  return history;
}

/** Whether a decimal height string is above the order's last valid block height. It compares
 * the digits exactly, with no number conversion. */
function heightAbove(digits: unknown, lastValid: bigint): boolean {
  if (typeof digits !== "string" || !/^\d+$/.test(digits) || typeof lastValid !== "bigint" || lastValid < 0n) return false;
  const height = digits.replace(/^0+(?=\d)/, "");
  const floor = lastValid.toString();
  return height.length > floor.length || (height.length === floor.length && height > floor);
}

/** `step` is the history index the alert reports, so a later state of the order always has a
 * higher step. The identity is the order, the kind, the signature and that step (SPEC D6). */
function orderAlert<K extends OrderAlertKind | OrderFinalAlertKind>(kind: K, record: OrderAlertSource, ownerId: string,
  step: number, at: number): OrderNotificationEvent<K> {
  const identity = [record.requestId, kind, record.signature ?? "", String(step)];
  const digest = createHash("sha256").update(identity.map(part => part.length + ":" + part).join("")).digest("hex");
  return Object.freeze({
    synthetic: true, eventId: ORDER_NOTIFICATION_CATEGORY + ":" + digest, category: ORDER_NOTIFICATION_CATEGORY, kind,
    subjectId: record.requestId, recipientIds: Object.freeze([ownerId] as [string]), observedAt: Math.floor(at / 1000), step,
  });
}

/**
 * O3 order-outcome-unknown: the order is held as unknown-pending-reconciliation AND the poller's
 * observed block height is above the order's last valid block height (SPEC 2.1). A null or
 * malformed status before the height passes produces nothing: the order view shows "unknown".
 * The alert reports the step where the current hold began, so a replay gives the same event and
 * a new hold (after a contradicted release) gives a new one.
 */
export function orderOutcomeUnknownEvent(record: OrderAlertSource, owner: OrderOwnerBinding,
  observedBlockHeight: bigint): OrderNotificationEvent | null {
  const ownerId = orderAlertOwner(record, owner);
  const history = ownerId === null ? null : steps(record);
  if (ownerId === null || history === null || record.state !== HELD) return null;
  if (typeof observedBlockHeight !== "bigint" || typeof record.lastValidBlockHeight !== "bigint" ||
      !(observedBlockHeight > record.lastValidBlockHeight)) return null;
  let start = history.length - 1;
  while (start > 0 && history[start - 1].state === HELD) start -= 1;
  return orderAlert("order-outcome-unknown", record, ownerId, start, history[start].at);
}

/**
 * O4 order-attempt-closable comes only from the absence receipt of owner pick B2, 8 Dec.
 * The order was held, then released by reconcileAbsence. Its receipt shows a finalized bank past
 * the order's height, and history covering the order's whole window. No chain status has
 * contradicted the release. There is no block-height or clock input, so expiry alone cannot
 * produce it.
 */
export function orderAttemptClosableEvent(record: OrderAlertSource, owner: OrderOwnerBinding): OrderNotificationEvent | null {
  const ownerId = orderAlertOwner(record, owner);
  const history = ownerId === null ? null : steps(record);
  if (ownerId === null || history === null || typeof record.signature !== "string" || record.contradiction !== undefined) return null;
  const last = history.length - 1;
  const release = history[last];
  if (!RELEASED.includes(record.state) || !RELEASED.includes(release.state) || release.note !== RELEASE_NOTE ||
      !history.slice(0, last).some(step => step.state === HELD)) return null;
  const absence = record.absence;
  const terms = record.recoveryTerms;
  if (!absence || typeof absence !== "object" || !terms || typeof terms !== "object" ||
      !validSlot(absence.slot) || !validSlot(absence.historyFromSlot) || !validSlot(terms.startSlot) ||
      absence.historyFromSlot > terms.startSlot || absence.slot < terms.startSlot ||
      !heightAbove(absence.blockHeight, record.lastValidBlockHeight)) return null;
  return orderAlert("order-attempt-closable", record, ownerId, last, release.at);
}

/**
 * O1 order-finalized for a landed record, O2 order-reverted for a failed one, else null.
 *
 * A landed record must carry a null error, a failed one a non-null error (SPEC 2.1). Both need a
 * signature and the slot of their status. A record that disagrees produces nothing: doubtful
 * input is never called final (SPEC H1). The alert reports the last history step. A replay of
 * the same record therefore gives the same event.
 */
export function orderFinalEvent(record: OrderFinalAlertSource, owner: OrderOwnerBinding): OrderFinalNotificationEvent | null {
  const ownerId = orderAlertOwner(record, owner);
  const history = ownerId === null ? null : steps(record);
  if (ownerId === null || history === null) return null;
  const kind = orderFinalKind(record.state);
  if (kind === null || typeof record.signature !== "string" || !validSlot(record.slot)) return null;
  const errorFits = kind === "order-finalized" ? record.error === null : record.error !== null && record.error !== undefined;
  if (!errorFits) return null;
  const last = history.length - 1;
  return orderAlert(kind, record, ownerId, last, history[last].at);
}

function isOrderAlert(value: OrderAlertEvent, kinds: readonly string[]): boolean {
  return !!value && typeof value === "object" && value.synthetic === true && value.category === ORDER_NOTIFICATION_CATEGORY &&
    kinds.includes(value.kind) && typeof value.eventId === "string" && EVENT_ID.test(value.eventId) &&
    validId(value.subjectId) && Array.isArray(value.recipientIds) && value.recipientIds.length === 1 &&
    validId(value.recipientIds[0]) && Number.isSafeInteger(value.observedAt) && value.observedAt >= 0 &&
    Number.isSafeInteger(value.step) && value.step >= 0;
}

function sameAlert(a: OrderAlertEvent, b: OrderAlertEvent): boolean {
  return a.kind === b.kind && a.subjectId === b.subjectId && a.recipientIds[0] === b.recipientIds[0] &&
    a.observedAt === b.observedAt && a.step === b.step;
}

const order = (a: string, b: string): number => a < b ? -1 : a > b ? 1 : 0;

/**
 * Latest state wins (SPEC H10, D5). Groups alerts by owner and order; the alert with the highest
 * history step is current, whatever order the alerts arrived in, and every older one is kept as
 * superseded. Distinct orders never mute each other, and a new state is never hidden by an older
 * one. A replayed alert counts once. It throws on two alerts that share an event ID but differ in
 * content. It also throws on any alert that is not a well-formed order alert for one owner, or
 * not of one of `kinds`. Nothing is dropped silently.
 *
 * A finalized outcome ends an order, so it must be the newest alert of its thread, alone at its
 * step, and the only O1 or O2 there. Anything else is conflicting input and throws.
 */
function orderThreads<E extends OrderAlertEvent>(alerts: readonly E[], kinds: readonly E["kind"][]): readonly OrderAlertThread<E>[] {
  if (!Array.isArray(alerts)) throw new Error("Invalid order notification event");
  const byId = Array.from(alerts as readonly E[], alert => {
    if (!isOrderAlert(alert, kinds)) throw new Error("Invalid order notification event");
    return alert;
  }).sort((a, b) => order(a.eventId, b.eventId));
  const unique = byId.filter((alert, index) => {
    const previous = byId[index - 1];
    if (previous === undefined || previous.eventId !== alert.eventId) return true;
    if (!sameAlert(previous, alert)) throw new Error("Conflicting order notification identity");
    return false;
  });
  unique.sort((a, b) => order(a.recipientIds[0], b.recipientIds[0]) || order(a.subjectId, b.subjectId) ||
    b.step - a.step || b.observedAt - a.observedAt || order(a.eventId, b.eventId));
  const threads: OrderAlertThread<E>[] = [];
  for (let start = 0; start < unique.length;) {
    const current = unique[start];
    let end = start + 1;
    while (end < unique.length && unique[end].recipientIds[0] === current.recipientIds[0] &&
      unique[end].subjectId === current.subjectId) end += 1;
    const thread = unique.slice(start, end);
    const finals = thread.filter(isFinal).length;
    const tied = thread.length > 1 && thread[1].step === current.step;
    if (finals > 1 || (finals === 1 && (!isFinal(current) || tied))) throw new Error("Conflicting final order outcome");
    threads.push(Object.freeze({ ownerId: current.recipientIds[0], requestId: current.subjectId, current,
      superseded: Object.freeze(thread.slice(1)) }));
    start = end;
  }
  return Object.freeze(threads);
}

/** The threads of open orders. It takes O3 and O4 only, and throws on O1 or O2: a caller that can
 * also receive an outcome uses latestOrderAlertsWithFinal. */
export function latestOrderAlerts(alerts: readonly OrderNotificationEvent[]): readonly OrderAlertThread[] {
  return orderThreads(alerts, ORDER_ALERT_KINDS);
}

/** The threads over all four kinds. O1 or O2 replaces an earlier O3 or O4, which is kept and
 * marked superseded. */
export function latestOrderAlertsWithFinal(alerts: readonly OrderAlertEvent[]): readonly OrderAlertThreadWithFinal[] {
  return orderThreads(alerts, ALL_KINDS);
}

/** The alert's only action is a link to the order view, GET /orders/{requestId}. That view
 * answers only to the key that created the order. No sign, retry or pre-filled order (SPEC H4). */
export function orderAlertHref(requestId: string): string | null {
  return validId(requestId) ? "/orders/" + encodeURIComponent(requestId) : null;
}

/** The fixed copy, the devnet label and the order-view link for any order alert, O1 to O4, or
 * null for a malformed alert. Nothing from the source record is inserted. */
export function orderAlertText(alert: OrderAlertEvent): OrderAlertText | null {
  if (!isOrderAlert(alert, ALL_KINDS)) return null;
  const href = orderAlertHref(alert.subjectId);
  if (href === null) return null;
  const copy = isFinal(alert) ? ORDER_FINAL_ALERT_COPY[alert.kind] : ORDER_ALERT_COPY[alert.kind];
  return Object.freeze({ title: copy.title, body: copy.body, label: ORDER_ALERT_TEST_LABEL, href });
}
