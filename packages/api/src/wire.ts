/** Wire shapes supplement the route policy table. Every route must have a deliberate
 * contract entry: generator checks the mapping in both directions. */
import { choices, literal, obj, str, type WireRoute, type WireSchema } from "./wire-schema.js";
import { launchpadSchemas, launchpadWire, mode } from "./wire-launchpad.js";
import { legacySchemas, legacyWire } from "./wire-legacy.js";
import { marketIntelSchemas, marketIntelWire } from "./wire-market.js";
import { candleSchemas, candleWire } from "./wire-candles.js";
import { socialSchemas, socialWire } from "./wire-social.js";
import { r1Schemas, r1Wire } from "./views/r1/wire.js";
import { r2Schemas, r2Wire } from "./views/r2/wire.js";
import { searchSchemas, searchWire } from "./wire-search.js";
import { notifySchemas, notifyWire } from "./wire-notify.js";
import { watchlistSchemas, watchlistWire } from "./wire-watchlists.js";
import { webhookSchemas, webhookWire } from "./wire-webhooks.js";
import { walletTrackingSchemas, walletTrackingWire } from "./wire-wallet-tracking.js";
import { moderationSchemas, moderationWire } from "./wire-moderation.js";
import { creatorSchemas, creatorWire } from "./wire-creator.js";
import { supportSchemas, supportWire } from "./wire-support.js";
import { listingSchemas, listingWire } from "./wire-listing.js";
import { paperRecordSchemas, paperRecordWire } from "./wire-paper-records.js";
import { rankingSchemas, rankingWire } from "./wire-rankings.js";
import { privacySchemas, privacyWire } from "./wire-privacy.js";
import { helpContentSchemas, helpContentWire } from "./wire-help-content.js";
import type { ErrorCode } from "./http.js";

const codes = [
  "bad_request", "unauthorized", "not_found", "rate_limited", "invalid_cursor",
  "upstream_unavailable", "not_implemented", "mode-mismatch", "identity-mismatch", "secret-fields-forbidden",
  "frontier-pending", "compliance-pending", "idempotency-conflict", "reconciliation-required", "internal",
] as const satisfies readonly ErrorCode[];
// A newly added public error code must be accounted for here as well.
type AssertNever<T extends never> = T;
type MissingErrorCodes = AssertNever<Exclude<ErrorCode, typeof codes[number]>>;
const error = (code: WireSchema) => obj({ code, message: str, requestId: str });
export const WIRE_SCHEMAS: Readonly<Record<string, WireSchema>> = {
  ApiError: obj({ error: error(choices(...codes)), mode }, ["mode"]),
  FrontierPendingResponse: obj({ error: error(literal("frontier-pending")), mode }),
  NotImplemented: obj({ error: error(literal("not_implemented")) }),
  ...legacySchemas,
  ...launchpadSchemas,
  ...marketIntelSchemas,
  ...candleSchemas,
  ...socialSchemas,
  ...r1Schemas,
  ...r2Schemas,
  ...notifySchemas,
  ...searchSchemas,
  ...walletTrackingSchemas,
  ...moderationSchemas,
  ...creatorSchemas,
  ...supportSchemas,
  ...listingSchemas,
  ...paperRecordSchemas,
  ...rankingSchemas,
  ...privacySchemas,
  ...webhookSchemas,
  ...watchlistSchemas,
  ...helpContentSchemas,
};
export const WIRE_ROUTES: Readonly<Record<string, WireRoute>> = {
  ...legacyWire, ...launchpadWire, ...marketIntelWire, ...candleWire, ...socialWire, ...r1Wire, ...r2Wire, ...notifyWire, ...webhookWire, ...watchlistWire, ...searchWire, ...walletTrackingWire, ...moderationWire, ...creatorWire, ...supportWire, ...listingWire, ...paperRecordWire, ...rankingWire, ...privacyWire, ...helpContentWire,
};
