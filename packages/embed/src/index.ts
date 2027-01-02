/**
 * @bark/embed - the signed embed contract for the Bark chart widget.
 *
 * The widget is a distribution lever: it puts Bark's chart, and its cost and schedule
 * transparency, on pages Bark does not own. The signature, allowlist, expiry and kill switch are
 * what make that safe rather than a phishing vector.
 */

export * from "./embed.js";
export * from "./policy-audit.js";
export {
  BRIDGE_STATUS_NOTICE,
  bridgeStatusEmbedView,
  type BridgeRecovery,
  type BridgeStatusEmbedView,
  type BridgeStatusLabel,
  type BridgeStatusNetwork,
  type BridgeStatusProvider,
  type BridgeStatusReading,
  type BridgeStatusTimeline,
  type BridgeStatusTransfer,
  type BridgeStatusUnavailableReason,
} from "./bridge-status-embed.js";
export {
  dlnRecoveryEmbedView,
  type DlnRecoveryReading,
  type DlnRecoveryStatus,
} from "./embed-dln-recovery-view.js";
export {
  BRIDGE_ROUTE_CHOICE_NOTICE, bridgeRouteChoiceEmbedView, type BridgeRoute, type BridgeRouteAnswer, type BridgeRouteAsset,
  type BridgeRouteChoiceEmbedView, type BridgeRouteChoiceInput, type BridgeRouteDlnResult, type BridgeRouteGap,
  type BridgeRouteMayanResult, type BridgeRouteRequest,
} from "./bridge-route-choice-embed.js";
