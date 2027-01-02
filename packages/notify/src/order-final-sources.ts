/**
 * The O1 "Transaction finalized" and O2 "Transaction failed on chain" names, under the path their
 * callers use. There is no second set of rules here. order-sources.ts holds the one implementation
 * of the owner, history, identity, copy and ordering rules for all four order alerts.
 */
export {
  ORDER_ALERT_TEST_LABEL, ORDER_FINAL_ALERT_COPY, latestOrderAlertsWithFinal, orderAlertText, orderFinalEvent,
  type OrderAlertText, type OrderAlertThreadWithFinal, type OrderFinalAlertSource,
} from "./order-sources.js";
export {
  ORDER_FINAL_ALERT_KINDS, type OrderAlertEvent, type OrderFinalAlertKind, type OrderFinalNotificationEvent,
} from "./types.js";
