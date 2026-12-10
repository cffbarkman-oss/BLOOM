import type { LaunchpadMode } from "../../launchpad.js";
import { launchpadEvidence } from "../../wire-launchpad.js";
import { array, choices, int, literal, obj, str, union } from "../../wire-schema.js";
import { pending, pendingSchema, r1Envelope, r1EnvelopeSchema, unavailable, unavailableSchema,
  type Pending, type R1Envelope, type R1Source } from "./common.js";

export type R1CaseCategory = "trading" | "launch" | "claims" | "moderation" | "account";
export type R1CaseStatus = "open" | "in-progress" | "waiting-on-user" | "resolved";
export type R1FinancialImpact = "unknown" | "money-related" | "not-money-related";
export type R1ReferenceKind = "receipt" | "quote" | "consent" | "reconciliation" | "claim" |
  "moderation" | "appeal" | "project" | "account" | "evidence";
export type R1CaseRole = "requester" | "support-agent" | "reviewer" | "system";
export type R1CaseEntryType = "opened" | "note" | "response-recorded" | "financial-impact-recorded" |
  "reference-linked" | "reconciliation-recorded" | "status-changed" | "correction-recorded" |
  "compensation-recorded" | "payment-instruction-recorded" | "compliance-review-required" | "notification-intended";
export type R1Reconciliation = { readonly state: "unknown" | "unavailable" } |
  { readonly state: "observed"; readonly verdict: "matched" | "mismatched" | "unresolved" };
export type R1PaymentState = "proposed" | "approved" | "executed";
export interface R1SupportPayment {
  readonly state: R1PaymentState;
  readonly amount: Pending<"F15">;
  readonly settlement: Pending<"F4">;
}

export interface R1SupportEntry {
  readonly id: string;
  readonly role: R1CaseRole;
  readonly at: string;
  readonly type: R1CaseEntryType;
  readonly summary?: string;
  readonly status?: R1CaseStatus;
  readonly financialImpact?: R1FinancialImpact;
  readonly referenceKind?: R1ReferenceKind;
  readonly reconciliation?: R1Reconciliation;
  readonly payment?: R1SupportPayment;
}

export interface R1SupportCase {
  readonly id: string;
  readonly category: R1CaseCategory;
  readonly summary: string;
  readonly openedAt: string;
  readonly updatedAt: string;
  readonly status: R1CaseStatus;
  readonly financialImpact: R1FinancialImpact;
  readonly references: readonly { readonly kind: R1ReferenceKind; readonly state: "unavailable" }[];
  readonly reconciliations: readonly R1Reconciliation[];
  readonly corrections: readonly { readonly kind: "record-correction" | "restore-mishandled" }[];
  readonly compensations: readonly { readonly state: "recorded"; readonly amount: Pending<"F15"> }[];
  readonly paymentInstructions: readonly R1SupportPayment[];
  readonly flags: readonly "compliance-review-required"[];
  readonly intendedNotifications: readonly { readonly state: "intended"; readonly delivery: "unknown" }[];
  readonly version: number;
  readonly history: readonly R1SupportEntry[];
  readonly historyCoverage: "observed" | "truncated";
  readonly resolution?: { readonly summary: string };
}

export interface SupportSnapshot {
  readonly items: readonly R1SupportCase[];
}

const missingSnapshot: R1Source<SupportSnapshot> = {
  evidence: { state: "unavailable", value: null, source: null, observedAt: null, coverage: "unknown" },
};

function supportData(snapshot: R1Source<SupportSnapshot>) {
  return {
    snapshot,
    subject: unavailable("no-reviewed-subject-binding"),
    links: unavailable("no-scoped-reference-resolution"),
    responseTarget: unavailable("no-approved-response-policy"),
    continuation: unavailable("no-reviewed-private-cursor-transport"),
    notifications: unavailable("no-reviewed-delivery"),
    // TODO(frontier: F15) A support payment snapshot is not a payment authority or a promise.
    paymentAmount: pending("F15"),
    // TODO(frontier: F14) No real support-intake or delivery approval is established.
    eligibility: pending("F14"),
  };
}
export type R1SupportView = R1Envelope<"R1-10", ReturnType<typeof supportData>>;

export function supportView(mode: LaunchpadMode, source?: R1Source<SupportSnapshot>): R1SupportView {
  const snapshot = source?.synthetic === true ? source : missingSnapshot;
  const evidence = snapshot.evidence;
  const empty = evidence.state === "observed" && evidence.coverage === "observed" &&
    evidence.value.items.length === 0;
  return r1Envelope("R1-10", mode, empty ? "empty" : "partial", supportData(snapshot), snapshot.synthetic);
}

const category = choices("trading", "launch", "claims", "moderation", "account");
const status = choices("open", "in-progress", "waiting-on-user", "resolved");
const impact = choices("unknown", "money-related", "not-money-related");
const reference = choices("receipt", "quote", "consent", "reconciliation", "claim", "moderation", "appeal", "project", "account", "evidence");
const reconciliation = union(obj({ state: choices("unknown", "unavailable") }),
  obj({ state: literal("observed"), verdict: choices("matched", "mismatched", "unresolved") }));
const payment = obj({ state: choices("proposed", "approved", "executed"), amount: pendingSchema("F15"), settlement: pendingSchema("F4") });
const historyItem = obj({
  id: str, role: choices("requester", "support-agent", "reviewer", "system"), at: str,
  type: choices("opened", "note", "response-recorded", "financial-impact-recorded", "reference-linked", "reconciliation-recorded",
    "status-changed", "correction-recorded", "compensation-recorded", "payment-instruction-recorded", "compliance-review-required", "notification-intended"),
  summary: str, status, financialImpact: impact, referenceKind: reference, reconciliation, payment,
}, ["summary", "status", "financialImpact", "referenceKind", "reconciliation", "payment"]);
const caseBase = {
  id: str, category, summary: str, openedAt: str, updatedAt: str, financialImpact: impact,
  references: array(obj({ kind: reference, state: literal("unavailable") })), reconciliations: array(reconciliation),
  corrections: array(obj({ kind: choices("record-correction", "restore-mishandled") })),
  compensations: array(obj({ state: literal("recorded"), amount: pendingSchema("F15") })), paymentInstructions: array(payment),
  flags: array(literal("compliance-review-required")), intendedNotifications: array(obj({ state: literal("intended"), delivery: literal("unknown") })),
  version: int, history: array(historyItem), historyCoverage: choices("observed", "truncated"),
};
const snapshot = obj({ items: array(union(obj({ ...caseBase, status: choices("open", "in-progress", "waiting-on-user") }),
  obj({ ...caseBase, status: literal("resolved"), resolution: obj({ summary: str }) }))) });

export const supportSchema = r1EnvelopeSchema("R1-10", obj({
    snapshot: obj({ evidence: launchpadEvidence(snapshot), synthetic: literal(true) }, ["synthetic"]),
    subject: unavailableSchema, links: unavailableSchema, responseTarget: unavailableSchema, continuation: unavailableSchema,
    notifications: unavailableSchema, paymentAmount: pendingSchema("F15"), eligibility: pendingSchema("F14"),
  }));
