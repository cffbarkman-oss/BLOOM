import { createHash } from "node:crypto";
import { ORDER_ALERT_COPY, orderAlertHref, type OrderAlertSource, type OrderOwnerBinding } from "./order-sources.js";
import { ORDER_ALERT_KINDS, ORDER_NOTIFICATION_CATEGORY, type OrderNotificationEvent } from "./types.js";

/**
 * First-party order alerts O1 "Transaction finalized" and O2 "Transaction failed on chain"
 * (owner decision 6 Dec #14, Q14 A: "your transaction finalized"; alerts SPEC 2.1 and 3.1).
 *
 * The finality source is the order record itself. OrderReconciler.applyChainStatus in
 * packages/execution/src/order-state.ts ends an order as landed or failed only on a finalized
 * chain status. A confirmed or processed status leaves it pending, with a note such as
 * "confirmed, awaiting finality". So landed is a finalized landing (O1) and failed a finalized
 * revert (O2). Every other state, pending included, produces nothing. The state decides, never a
 * note. Execution says the same of its landed note.
 *
 * The recipient rule is the one O3 and O4 use: only the account the host bound to the order and
 * its API key. No wallet field is read, so this is no wallet-following. No amount, token, payer,
 * slot, signature or error text ever reaches an alert. The copy is fixed text with no inserted
 * values, and every rendering carries the devnet label (SPEC H8, H9).
 *
 * The owner, history and identity rules repeat order-sources.ts on purpose. This item may not
 * change that file or types.ts. So ORDER_ALERT_KINDS lacks O1 and O2 for now, and
 * latestOrderAlerts there still refuses them. latestOrderAlertsWithFinal here covers all four
 * kinds. The wiring item that admits the orders category to the engine folds both modules into
 * one. Until then these events reach no inbox and no outbox.
 */

/** O1 and O2, in lifecycle order (alerts SPEC 1.1). */
export const ORDER_FINAL_ALERT_KINDS = Object.freeze(["order-finalized", "order-reverted"] as const);
export type OrderFinalAlertKind = typeof ORDER_FINAL_ALERT_KINDS[number];

/** The OrderRecord fields O1 and O2 read on top of OrderAlertSource. Only whether the error is
 * null is read: its content is never copied. */
export interface OrderFinalAlertSource extends OrderAlertSource {
  readonly slot: number | null;
  readonly error: unknown;
}

/** An O1 or O2 alert. Same shape and identity rule as OrderNotificationEvent (SPEC D6). */
export interface OrderFinalNotificationEvent extends Omit<OrderNotificationEvent, "kind"> {
  readonly kind: OrderFinalAlertKind;
}

/** Any order alert, O1 to O4. */
export type OrderAlertEvent = OrderNotificationEvent | OrderFinalNotificationEvent;

/** Fixed English copy from alerts SPEC 3.1. No value is inserted. */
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

/** One order's alerts for its owner, O1 to O4: the latest state and the alerts it replaced. */
export interface OrderAlertThreadWithFinal {
  readonly ownerId: string;
  readonly requestId: string;
  readonly current: OrderAlertEvent;
  /** Older alerts for this order, newest first. Marked superseded, never dropped silently (SPEC H10). */
  readonly superseded: readonly OrderAlertEvent[];
}

const LATEST_MS = 8_640_000_000_000_000;
const EVENT_ID = /^orders:[0-9a-f]{64}$/;
const ALL_KINDS: readonly string[] = [...ORDER_ALERT_KINDS, ...ORDER_FINAL_ALERT_KINDS];

const validId = (value: unknown): value is string => typeof value === "string" &&
  /^[A-Za-z0-9][A-Za-z0-9:._-]{0,199}$/.test(value);
const validSlot = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
const isFinal = (alert: OrderAlertEvent): alert is OrderFinalNotificationEvent =>
  ORDER_FINAL_ALERT_KINDS.some(kind => kind === alert.kind);

/** The owner this alert may go to, or null: the binding must name this order and its API key. */
function boundOwner(record: OrderFinalAlertSource, owner: OrderOwnerBinding): string | null {
  if (!record || typeof record !== "object" || !owner || owner.synthetic !== true) return null;
  if (!validId(record.requestId) || owner.requestId !== record.requestId) return null;
  if (typeof record.principal !== "string" || record.principal === "" || owner.principal !== record.principal) return null;
  return validId(owner.ownerId) ? owner.ownerId : null;
}

/** True when every history step is well formed and the last one is the record's state. */
function wellFormedHistory(record: OrderFinalAlertSource): boolean {
  const history = record.history;
  return Array.isArray(history) && history.length > 0 &&
    history.every(step => !!step && typeof step.state === "string" && Number.isSafeInteger(step.at) && step.at >= 0 &&
      step.at <= LATEST_MS) &&
    history[history.length - 1].state === record.state;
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
  const ownerId = boundOwner(record, owner);
  if (ownerId === null || !wellFormedHistory(record)) return null;
  const kind = record.state === "landed" ? "order-finalized" : record.state === "failed" ? "order-reverted" : null;
  if (kind === null || typeof record.signature !== "string" || !/^[\x21-\x7e]{1,256}$/.test(record.signature) ||
      !validSlot(record.slot)) return null;
  const errorFits = kind === "order-finalized" ? record.error === null : record.error !== null && record.error !== undefined;
  if (!errorFits) return null;
  const step = record.history.length - 1;
  // The identity is the order, the kind, the signature and the step (SPEC D6), as for O3 and O4.
  const identity = [record.requestId, kind, record.signature, String(step)];
  const digest = createHash("sha256").update(identity.map(part => part.length + ":" + part).join("")).digest("hex");
  return Object.freeze({
    synthetic: true, eventId: ORDER_NOTIFICATION_CATEGORY + ":" + digest, category: ORDER_NOTIFICATION_CATEGORY, kind,
    subjectId: record.requestId, recipientIds: Object.freeze([ownerId] as [string]),
    observedAt: Math.floor(record.history[step].at / 1000), step,
  });
}

function isOrderAlert(value: OrderAlertEvent): boolean {
  return !!value && typeof value === "object" && value.synthetic === true && value.category === ORDER_NOTIFICATION_CATEGORY &&
    ALL_KINDS.includes(value.kind) && typeof value.eventId === "string" && EVENT_ID.test(value.eventId) &&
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
 * Latest state wins (SPEC H10, D5) over all four order kinds, with the rules of latestOrderAlerts.
 * Alerts are grouped by owner and order. The highest history step is current, whatever the
 * arrival order. So O1 or O2 replaces an earlier O3 or O4, which is kept and marked superseded. A
 * replayed alert counts once. Distinct orders never mute each other.
 *
 * A finalized outcome ends an order, so it must be the newest alert of its thread, alone at its
 * step, and the only O1 or O2 there. Anything else is conflicting input and throws. So does an
 * event ID reused with other content, or any alert that is not a well-formed order alert.
 */
export function latestOrderAlertsWithFinal(alerts: readonly OrderAlertEvent[]): readonly OrderAlertThreadWithFinal[] {
  if (!Array.isArray(alerts)) throw new Error("Invalid order notification event");
  const byId = Array.from(alerts, alert => {
    if (!isOrderAlert(alert)) throw new Error("Invalid order notification event");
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
  const threads: OrderAlertThreadWithFinal[] = [];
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

/** The fixed copy, the devnet label and the order-view link for any order alert, O1 to O4, or
 * null for a malformed alert. Nothing from the source record is inserted. */
export function orderAlertText(alert: OrderAlertEvent): OrderAlertText | null {
  if (!isOrderAlert(alert)) return null;
  const href = orderAlertHref(alert.subjectId);
  if (href === null) return null;
  const copy = isFinal(alert) ? ORDER_FINAL_ALERT_COPY[alert.kind] : ORDER_ALERT_COPY[alert.kind];
  return Object.freeze({ title: copy.title, body: copy.body, label: ORDER_ALERT_TEST_LABEL, href });
}
