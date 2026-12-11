import { createHash } from "node:crypto";
import type { EngineOutcome } from "@bark/alerts";
import { requireReconCompliance } from "@bark/compliance";
import { ListingWorkflow } from "@bark/market";
import { projectionNotificationEvent, type ProjectionAudience } from "@bark/notify";
import type { FixtureEvent } from "@bark/projection";
import type { WebhookEvent, WebhookScope } from "./types.js";

const validId = (value: unknown): value is string =>
  typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9:._-]{0,199}$/.test(value);
const validSourceId = (value: unknown): value is string =>
  typeof value === "string" && value.length > 0 && value.length <= 1024 &&
    Buffer.from(value, "utf8").toString("utf8") === value;
const validTime = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0 &&
    Number.isFinite(new Date(value * 1000).getTime());

/** Only the already-authorized synthetic audience from the host is accepted.
 * Source adapters normalize notifications; they neither infer public audience
 * from status nor create access. The worker must recheck permission before
 * each attempt, including retries. No adapter is an HTTP ingestion endpoint. */
interface Audience {
  readonly synthetic: true;
  readonly recipientIds: readonly string[];
}

function authorizedEvent(kind: WebhookScope, identity: readonly string[], subjectId: string,
  observedAt: number, audience: Audience): WebhookEvent | null {
  if (!audience || audience.synthetic !== true || !Array.isArray(audience.recipientIds) ||
      !Array.from(audience.recipientIds).every(validId) || !identity.every(validSourceId) ||
      !validId(subjectId) || !validTime(observedAt)) return null;
  const recipientIds = [...new Set(audience.recipientIds)].sort();
  if (recipientIds.length === 0) return null;
  // Neutral status copy is still external publication, never implicit permission
  // from a synthetic source marker, event scope or saved preference.
  requireReconCompliance("publication");
  return {
    synthetic: true,
    id: kind + ":" + createHash("sha256").update(JSON.stringify(identity)).digest("hex"),
    kind, subjectId, observedAt, recipientIds,
  };
}

/** Reuse precisely the existing finalized fixture launch notification source.
 * Never infer that a project has just appeared from an account, holder, trade,
 * lifecycle stage or migration event. This notice is a launch observation, not
 * a token endorsement or proof of production listing. */
export function projectObservedWebhookEvent(record: FixtureEvent, audience: ProjectionAudience): WebhookEvent | null {
  if (record?.synthetic !== true || record.kind !== "launch" || record.payload?.type !== "launch") return null;
  const event = projectionNotificationEvent(record, audience);
  if (!event || event.kind !== "launch") return null;
  return authorizedEvent("project.observed", [event.eventId], event.subjectId, event.observedAt, event);
}

/** The synthetic workflow retains at most one decision and one removal per
 * request. A binding includes the exact occurrence, not a guess based on
 * listing visibility, lifecycle stage or appeal. */
export interface ListingWebhookAudience extends Audience {
  readonly requestId: string;
  readonly projectId: string;
  readonly occurrence: "decision" | "removal";
}

/** Neutral listing-status-record change from an actual validated workflow
 * journal. No actor, asset, origin evidence, decision reasoning, appeal data,
 * alleged availability, financial effects or private request body leave it.
 * Submission, start review and appeal are not listing status changes. */
export function listingStatusWebhookEvent(workflow: ListingWorkflow, audience: ListingWebhookAudience): WebhookEvent | null {
  if (!(workflow instanceof ListingWorkflow) || audience?.synthetic !== true || !validId(audience.requestId) ||
      !validId(audience.projectId) || !["decision", "removal"].includes(audience.occurrence)) return null;
  const record = workflow.get(audience.requestId);
  if (!record || record.synthetic !== true || record.id !== audience.requestId || record.projectId !== audience.projectId) return null;
  const observation = record[audience.occurrence];
  if (!observation) return null;
  const milliseconds = Date.parse(observation.at);
  if (!Number.isFinite(milliseconds) || new Date(milliseconds).toISOString() !== observation.at) return null;
  requireReconCompliance("listing");
  // The retained occurrence key stays stable through reads and appeal replay.
  return authorizedEvent("listing.status.changed", [record.id, record.projectId, audience.occurrence],
    record.projectId, Math.floor(milliseconds / 1000), audience);
}

/** Trusted synthetic host envelope around the existing alert engine outcome
 * (which has no profile marker or source timestamp). observedAt must be the
 * original AlertEvent.at, not delivery or ingestion time. engineId is a
 * stable host identity for the rule namespace, not a recipient's supplied key. */
export interface AlertWebhookSource {
  readonly synthetic: true;
  readonly engineId: string;
  readonly outcome: EngineOutcome;
  readonly observedAt: number;
}
export interface AlertWebhookAudience extends Audience {
  readonly engineId: string;
  readonly sourceEventId: string;
  readonly ruleId: string;
}

/** Alert firing is distinct from either the observation that triggered it or a
 * successfully delivered message. Consume the actual fired outcome only, never
 * the alert's wallet, mint, threshold, size, reason, rendered message or trade
 * data. The subject is the authorized rule, not a token or financial action. */
export function alertFiredWebhookEvent(source: AlertWebhookSource, audience: AlertWebhookAudience): WebhookEvent | null {
  if (source?.synthetic !== true || audience?.synthetic !== true || !validId(source.engineId) ||
      source.engineId !== audience.engineId || !validSourceId(audience.sourceEventId) || !validId(audience.ruleId) ||
      !source.outcome || source.outcome.eventKey !== audience.sourceEventId || source.outcome.duplicate !== false ||
      !validTime(source.observedAt)) return null;
  const { fired, suppressed, outcomes } = source.outcome;
  if (!Array.isArray(fired) || !Array.from(fired).every(validId) || new Set(fired).size !== fired.length ||
      !fired.includes(audience.ruleId) || !Array.isArray(suppressed) || !Array.isArray(outcomes) ||
      !Array.from(suppressed).every(row => row && validId(row.ruleId) && !fired.includes(row.ruleId)) ||
      outcomes.length !== fired.length || !Array.from(outcomes).every(row => row && fired.includes(row.ruleId)) ||
      new Set(outcomes.map(row => row.ruleId)).size !== fired.length) return null;
  return authorizedEvent("alert.fired", [source.engineId, source.outcome.eventKey, audience.ruleId],
    audience.ruleId, source.observedAt, audience);
}
