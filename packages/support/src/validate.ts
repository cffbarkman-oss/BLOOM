/** Strict structural checks on the local record format, not identity or evidence verification. */
import { CASE_CATEGORIES } from "./types.js";
import type { ActorKind, CaseEntry, CaseRole, EvidenceCitation, PaymentInstruction, ReferenceLink } from "./types.js";

function invalid(): never { throw new Error("Invalid support record"); }

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value) ||
      ![Object.prototype, null].includes(Object.getPrototypeOf(value))) invalid();
  if (Reflect.ownKeys(value).some(key => {
    const descriptor = Object.getOwnPropertyDescriptor(value, key)!;
    return typeof key !== "string" || !descriptor.enumerable || !("value" in descriptor);
  })) invalid();
  return value as Record<string, unknown>;
}

function fields(value: unknown, required: readonly string[], optional: readonly string[] = []): void {
  const record = object(value);
  if (!required.every(key => Object.hasOwn(record, key)) ||
      Object.keys(record).some(key => !required.includes(key) && !optional.includes(key))) invalid();
}

function list<T>(value: readonly T[], check: (item: T) => void): void {
  if (!Array.isArray(value) || Reflect.ownKeys(value).length !== value.length + 1) invalid();
  for (let i = 0; i < value.length; i++) {
    const descriptor = Object.getOwnPropertyDescriptor(value, String(i));
    if (!descriptor?.enumerable || !("value" in descriptor)) invalid();
    check(descriptor.value as T);
  }
}

function text(value: unknown): void {
  if (typeof value !== "string" || value.trim().length === 0) invalid();
}

function oneOf(value: unknown, choices: readonly string[]): void {
  if (typeof value !== "string" || !choices.includes(value)) invalid();
}

export function timestamp(value: unknown): number {
  if (typeof value !== "string") invalid();
  const parts = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d{1,3}))?Z$/.exec(value);
  if (!parts) invalid();
  const date = new Date(value);
  if (!Number.isFinite(date.valueOf()) ||
      date.toISOString() !== `${parts[1]}.${(parts[2] ?? "").padEnd(3, "0")}Z`) invalid();
  return date.valueOf();
}

function reference(value: ReferenceLink): void {
  fields(value, ["kind", "id"]);
  oneOf(value.kind, ["receipt", "quote", "consent", "reconciliation", "claim",
    "moderation", "appeal", "project", "account", "evidence"]);
  text(value.id);
}

function citations(value: readonly EvidenceCitation[]): void {
  list(value, citation => {
    fields(citation, ["reference", "state"]);
    reference(citation.reference);
    oneOf(citation.state, ["unknown", "unavailable", "observed"]);
  });
  if (value.length === 0) invalid();
}

function payment(value: PaymentInstruction): void {
  object(value);
  const common = ["state", "id", "caseId", "amount", "recipientReference", "proposal"];
  switch (value.state) {
    case "proposed": fields(value, common); break;
    case "approved": fields(value, [...common, "approval"]); break;
    case "executed": fields(value, [...common, "approval", "execution"]); break;
    default: invalid();
  }
  text(value.id);
  text(value.caseId);
  text(value.recipientReference);
  fields(value.amount, ["asset", "units"]);
  if (typeof value.amount.units !== "bigint") invalid();
  const asset = value.amount.asset;
  object(asset);
  if (asset.kind === "chainAsset") {
    fields(asset, ["kind", "assetId", "chain", "decimals"]);
    text(asset.assetId);
  } else if (asset.kind === "projectToken") {
    fields(asset, ["kind", "projectId", "chain", "decimals"]);
    text(asset.projectId);
  } else invalid();
  text(asset.chain);
  if (!Number.isSafeInteger(asset.decimals) || asset.decimals < 0) invalid();
  fields(value.proposal, ["actorId", "at"]);
  text(value.proposal.actorId);
  timestamp(value.proposal.at);
  if (value.state !== "proposed") {
    fields(value.approval, ["actorId", "at", "referenceId"]);
    text(value.approval.actorId);
    timestamp(value.approval.at);
    text(value.approval.referenceId);
  }
  if (value.state === "executed") {
    fields(value.execution, ["actorId", "at", "receiptId"]);
    text(value.execution.actorId);
    timestamp(value.execution.at);
    text(value.execution.receiptId);
  }
  // Deliberately no approval, funds, entitlement, amount, or role separation policy.
}

/** Who may record `status-changed` to `resolved` (support spec section 1.4, S-3).
 * Never an AI actor, `system` or the requester. Any case: a `support-agent` or `reviewer`.
 * A money case (`hasMoneyHistory`): a `reviewer` only. Role and kind are host-supplied facts,
 * not identity checks; an unknown role or kind is refused.
 *
 * `validateEntry` sees one entry, so it applies the any-case rule. The money rule is for
 * the case gate. Today `case.ts` refuses every money resolution until F10/F15 qualify.
 * Whatever opens that gate must also call this with `moneyCase` true.
 */
export function mayResolve(author: { readonly role: CaseRole; readonly actorKind?: ActorKind }, moneyCase: boolean): boolean {
  if (author.actorKind !== undefined && author.actorKind !== "human") return false;
  return author.role === "reviewer" || (!moneyCase && author.role === "support-agent");
}

export function validateEntry(entry: CaseEntry): void {
  object(entry);
  const shape = (...extra: string[]) =>
    fields(entry, ["id", "caseId", "type", "actorId", "role", "at", ...extra], ["synthetic", "actorKind"]);
  text(entry.id);
  text(entry.caseId);
  text(entry.actorId);
  oneOf(entry.role, ["requester", "support-agent", "reviewer", "system"]);
  timestamp(entry.at);
  if (Object.hasOwn(entry, "synthetic") && entry.synthetic !== true) invalid();
  if (Object.hasOwn(entry, "actorKind")) oneOf(entry.actorKind, ["human", "ai"]);
  // S-2: AI actors write notes only. They never write in the requester role, because an AI may not act as the user.
  if (entry.actorKind === "ai" && (entry.type !== "note" || entry.role === "requester")) invalid();

  switch (entry.type) {
    case "opened":
      shape("category", "subjectId", "summary", "financialImpact", "references");
      oneOf(entry.category, CASE_CATEGORIES);
      text(entry.subjectId);
      text(entry.summary);
      oneOf(entry.financialImpact, ["unknown", "money-related", "not-money-related"]);
      list(entry.references, reference);
      break;
    case "note":
    case "response-recorded":
      shape("text");
      text(entry.text);
      if (entry.type === "response-recorded" && entry.role !== "support-agent") invalid();
      break;
    case "financial-impact-recorded":
      shape("financialImpact");
      oneOf(entry.financialImpact, ["unknown", "money-related", "not-money-related"]);
      break;
    case "reference-linked":
      shape("reference");
      reference(entry.reference);
      break;
    case "reconciliation-recorded":
      shape("observation");
      object(entry.observation);
      oneOf(entry.observation.state, ["unknown", "unavailable", "observed"]);
      if (entry.observation.state === "observed") {
        fields(entry.observation, ["reconciliationId", "state", "verdict"]);
        oneOf(entry.observation.verdict, ["matched", "mismatched", "unresolved"]);
      } else fields(entry.observation, ["reconciliationId", "state"]);
      text(entry.observation.reconciliationId);
      break;
    case "status-changed":
      oneOf(entry.status, ["open", "in-progress", "waiting-on-user", "resolved"]);
      if (entry.status === "resolved") {
        if (!mayResolve(entry, false)) invalid();
        shape("status", "resolution");
        fields(entry.resolution, ["summary", "evidence"]);
        text(entry.resolution.summary);
        citations(entry.resolution.evidence);
      } else shape("status");
      break;
    case "correction-recorded":
      shape("correction");
      fields(entry.correction, ["id", "kind", "target", "evidence", "reason"]);
      text(entry.correction.id);
      oneOf(entry.correction.kind, ["record-correction", "restore-mishandled"]);
      reference(entry.correction.target);
      citations(entry.correction.evidence);
      text(entry.correction.reason);
      break;
    case "compensation-recorded":
      shape("compensation");
      fields(entry.compensation, ["id", "paymentInstructionId", "evidence", "reason"]);
      text(entry.compensation.id);
      text(entry.compensation.paymentInstructionId);
      citations(entry.compensation.evidence);
      text(entry.compensation.reason);
      break;
    case "payment-instruction-recorded":
      shape("instruction");
      payment(entry.instruction);
      break;
    case "compliance-review-required":
      shape();
      break;
    case "notification-intended":
      shape("notification");
      fields(entry.notification, ["recipientId", "templateId"]);
      text(entry.notification.recipientId);
      text(entry.notification.templateId);
      break;
    default:
      invalid();
  }
}
