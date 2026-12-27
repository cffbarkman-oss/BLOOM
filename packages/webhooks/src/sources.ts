import { createHash } from "node:crypto";
import type { EngineOutcome } from "@bark/alerts";
import { requireReconCompliance } from "@bark/compliance";
import { ListingWorkflow } from "@bark/market";
import { projectionNotificationEvent, type ProjectionAudience } from "@bark/notify";
import type { FixtureEvent } from "@bark/projection";
import type { WebhookEvent, WebhookScope } from "./types.js";

/** Names that reach a prototype when an ID or a field name later keys a plain object. */
const PROTOTYPE_KEYS: readonly string[] = ["__proto__", "constructor", "prototype"];
const validId = (value: unknown): value is string =>
  typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9:._-]{0,199}$/.test(value) && !PROTOTYPE_KEYS.includes(value);
/** Opaque upstream occurrence ID: well-formed, bounded text with at least one visible
 * character and no control character or line separator. */
const validSourceId = (value: unknown): value is string =>
  typeof value === "string" && value.length > 0 && value.length <= 1024 &&
    /[\p{L}\p{N}\p{P}\p{S}]/u.test(value) && !/[\p{Cc}\p{Zl}\p{Zp}]/u.test(value) &&
    !PROTOTYPE_KEYS.includes(value) && Buffer.from(value, "utf8").toString("utf8") === value;
/** The listing workflow's own request ID format; its `get` throws on anything else. */
const validRequestId = (value: unknown): value is string => validId(value) && value.length <= 128;
const validTime = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0 &&
    Number.isFinite(new Date(value * 1000).getTime());

type Fields = Readonly<Record<string, unknown>>;

/** Copy a source or audience once, or refuse it (null). Only own data fields of a plain
 * object count: an inherited value, accessor, symbol or prototype key is refused, and so
 * is any field outside `allowed`. Ignoring an unknown field would let a caller believe a
 * filter applies when no adapter reads it. Later checks use the copy only: what was
 * checked is what gets published. */
function ownFields(value: unknown, allowed?: readonly string[]): Fields | null {
  try {
    if (value === null || typeof value !== "object") return null;
    const prototype: unknown = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null) return null;
    const copy: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
    for (const key of Reflect.ownKeys(value)) {
      if (typeof key !== "string" || PROTOTYPE_KEYS.includes(key) || (allowed && !allowed.includes(key))) return null;
      const field = Object.getOwnPropertyDescriptor(value, key);
      if (!field || !Object.hasOwn(field, "value")) return null;
      copy[key] = field.value;
    }
    return copy;
  } catch { return null; } // A throwing proxy trap is a malformed source.
}

/** Copy a list by index, or refuse it (null). A hole, an accessor or an item that fails
 * `read` refuses the whole list; an overridden iterator is never consulted. */
function ownList<T>(value: unknown, read: (item: unknown) => T | null): T[] | null {
  try {
    if (!Array.isArray(value)) return null;
    const count: unknown = value.length;
    if (typeof count !== "number" || !Number.isSafeInteger(count) || count < 0) return null;
    const copy: T[] = [];
    for (let index = 0; index < count; index++) {
      const field = Object.getOwnPropertyDescriptor(value, index);
      const item = field && Object.hasOwn(field, "value") ? read(field.value) : null;
      if (item === null) return null;
      copy.push(item);
    }
    return copy;
  } catch { return null; }
}
const readId = (value: unknown): string | null => validId(value) ? value : null;
/** The rule ID of one engine row that has no field beyond `allowed`. */
const readRow = (allowed: readonly string[]) => (value: unknown): { readonly ruleId: string } | null => {
  const ruleId = readId(ownFields(value, allowed)?.ruleId);
  return ruleId === null ? null : { ruleId };
};

/** Only the already-authorized synthetic audience from the host is accepted.
 * Source adapters normalize notifications; they neither infer public audience
 * from status nor create access. The worker must recheck permission before
 * each attempt, including retries. No adapter is an HTTP ingestion endpoint. */
interface Audience {
  readonly synthetic: true;
  readonly recipientIds: readonly string[];
}

/** Marked synthetic, with a checked copy of the recipients. A repeated recipient counts
 * once, because hosts may merge audiences. A repeated rule ID is refused instead. */
function readAudience(fields: Fields | null): Audience | null {
  const recipientIds = fields?.synthetic === true ? ownList(fields.recipientIds, readId) : null;
  return recipientIds && { synthetic: true, recipientIds };
}

function authorizedEvent(kind: WebhookScope, identity: readonly string[], subjectId: string,
  observedAt: number, audience: Audience | null): WebhookEvent | null {
  if (!audience || !identity.every(validSourceId) || !validId(subjectId) || !validTime(observedAt)) return null;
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
  const source = ownFields(record), payload = ownFields(source?.payload);
  const target = ownFields(audience, ["synthetic", "sourceEventId", "projectId", "chain", "recipientIds"]);
  const authorized = readAudience(target);
  if (!authorized || source?.synthetic !== true || source.kind !== "launch" || payload?.type !== "launch" ||
      !validSourceId(source.signature)) return null; // The record ID is derived from the signature.
  const event = projectionNotificationEvent({ ...source, payload } as unknown as FixtureEvent,
    { ...target, ...authorized } as unknown as ProjectionAudience);
  if (!event || event.kind !== "launch") return null;
  return authorizedEvent("project.observed", [event.eventId], event.subjectId, event.observedAt, authorized);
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
  const target = ownFields(audience, ["synthetic", "requestId", "projectId", "occurrence", "recipientIds"]);
  const authorized = readAudience(target);
  if (!(workflow instanceof ListingWorkflow) || !authorized || !target || !validRequestId(target.requestId) ||
      !validId(target.projectId) || (target.occurrence !== "decision" && target.occurrence !== "removal")) return null;
  const record = workflow.get(target.requestId);
  if (!record || record.synthetic !== true || record.id !== target.requestId || record.projectId !== target.projectId) return null;
  const observation = record[target.occurrence];
  if (!observation) return null;
  const milliseconds = Date.parse(observation.at);
  if (!Number.isFinite(milliseconds) || new Date(milliseconds).toISOString() !== observation.at) return null;
  requireReconCompliance("listing");
  // The retained occurrence key stays stable through reads and appeal replay.
  return authorizedEvent("listing.status.changed", [record.id, record.projectId, target.occurrence],
    record.projectId, Math.floor(milliseconds / 1000), authorized);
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
  const origin = ownFields(source, ["synthetic", "engineId", "outcome", "observedAt"]);
  const target = ownFields(audience, ["synthetic", "engineId", "sourceEventId", "ruleId", "recipientIds"]);
  const authorized = readAudience(target);
  const outcome = ownFields(origin?.outcome,
    ["eventKey", "fired", "suppressed", "duplicate", "sent", "failed", "outcomes"]);
  if (!authorized || !origin || !target || !outcome || origin.synthetic !== true || !validId(origin.engineId) ||
      origin.engineId !== target.engineId || !validSourceId(target.sourceEventId) || !validId(target.ruleId) ||
      outcome.eventKey !== target.sourceEventId || outcome.duplicate !== false || !validTime(origin.observedAt)) return null;
  const fired = ownList(outcome.fired, readId);
  const suppressed = ownList(outcome.suppressed, readRow(["ruleId", "reason"]));
  const outcomes = ownList(outcome.outcomes, readRow(["ruleId", "reason", "results"]));
  // The engine reports each rule once: fired with one outcome, or suppressed.
  if (!fired || !suppressed || !outcomes || new Set(fired).size !== fired.length || !fired.includes(target.ruleId) ||
      suppressed.some((row, index) => fired.includes(row.ruleId) ||
        suppressed.slice(0, index).some(earlier => earlier.ruleId === row.ruleId)) ||
      outcomes.length !== fired.length || !outcomes.every(row => fired.includes(row.ruleId)) ||
      new Set(outcomes.map(row => row.ruleId)).size !== fired.length) return null;
  return authorizedEvent("alert.fired", [origin.engineId, target.sourceEventId, target.ruleId],
    target.ruleId, origin.observedAt, authorized);
}
