import type { Appeal, AppealDecision, AppealRecord, ModerationAction, Reversal } from "./types.js";

/** Shared append-only moderation transitions for project rooms and social
 * profiles/posts. Permission checks and target ownership stay surface-specific. */
type ActionBase = Pick<ModerationAction, "id" | "actorId" | "role" | "createdAt">;

export type ActionState<A extends ActionBase> =
  | { readonly state: "active"; readonly action: A }
  | { readonly state: "reversed"; readonly action: A; readonly reversal: Reversal };

export type ModerationMutation<A extends ActionBase> =
  | { readonly id: string; readonly kind: "moderation"; readonly action: A }
  | { readonly id: string; readonly kind: "reversal"; readonly actionId: string; readonly reversal: Reversal }
  | { readonly id: string; readonly kind: "appeal"; readonly appeal: Appeal }
  | { readonly id: string; readonly kind: "appeal-decision"; readonly appealId: string; readonly decision: AppealDecision };

export function assertId(value: string): void {
  if (typeof value !== "string" || !value.trim() || value.length > 1024) throw new Error("Invalid identifier");
}

export function assertReason(reason: string): void {
  if (typeof reason !== "string" || !reason.trim() || reason.length > 2000) throw new Error("Moderation reason required");
}

export function assertTime(time: number): void {
  if (!Number.isSafeInteger(time) || time < 0) throw new Error("Invalid local timestamp");
}

export function activeAction<A extends ActionBase>(actions: ReadonlyMap<string, ActionState<A>>, id: string): A {
  const entry = actions.get(id);
  if (!entry || entry.state !== "active") throw new Error("Active moderation action required");
  return entry.action;
}

function appealForAction(appeals: ReadonlyMap<string, AppealRecord>, actionId: string): AppealRecord | undefined {
  return [...appeals.values()].find(record => record.appeal.actionId === actionId);
}

function validateReversal(action: ActionBase, reversal: Reversal): void {
  assertId(reversal.actorId); assertReason(reversal.reason); assertTime(reversal.createdAt);
  if (reversal.createdAt < action.createdAt ||
      (reversal.role !== "bark-moderator" &&
       (reversal.actorId !== action.actorId || reversal.role !== action.role))) {
    throw new Error("Reversal not authorized");
  }
}

function validateDecision(action: ActionBase, appeal: Appeal, decision: AppealDecision): void {
  assertId(decision.reviewerId); assertReason(decision.reason); assertTime(decision.createdAt);
  if (decision.reviewerId === action.actorId || decision.reviewerId === appeal.appellantId) {
    throw new Error("Independent reviewer required");
  }
  if (decision.createdAt < appeal.createdAt || (decision.outcome !== "upheld" && decision.outcome !== "overturned")) {
    throw new Error("Invalid appeal decision");
  }
}

/** In-memory replay projection only; the caller checks its journal's IDs,
 * validates new actions against surface permissions, and persists every entry. */
export class ModerationProjection<A extends ActionBase> {
  readonly actions = new Map<string, ActionState<A>>();
  readonly appeals = new Map<string, AppealRecord>();

  constructor(
    private readonly validateAction: (action: A) => void,
    private readonly affected: (action: A) => string,
  ) {}

  apply(record: ModerationMutation<A>): void {
    switch (record.kind) {
      case "moderation": {
        const action = structuredClone(record.action);
        if (record.id !== action.id) throw new Error("Moderation id mismatch");
        this.validateAction(action);
        this.actions.set(action.id, { state: "active", action });
        break;
      }
      case "reversal": {
        const action = activeAction(this.actions, record.actionId);
        if (appealForAction(this.appeals, action.id)?.state === "pending") throw new Error("Appeal pending");
        validateReversal(action, record.reversal);
        this.actions.set(action.id, { state: "reversed", action, reversal: structuredClone(record.reversal) });
        break;
      }
      case "appeal": {
        const appeal = structuredClone(record.appeal);
        if (record.id !== appeal.id || appealForAction(this.appeals, appeal.actionId)) throw new Error("Invalid or duplicate appeal");
        const action = activeAction(this.actions, appeal.actionId);
        assertId(appeal.id); assertReason(appeal.reason); assertTime(appeal.createdAt);
        if (appeal.appellantId !== this.affected(action) || appeal.createdAt < action.createdAt) {
          throw new Error("Only affected participant may appeal");
        }
        this.appeals.set(appeal.id, { state: "pending", appeal });
        break;
      }
      case "appeal-decision": {
        const pending = this.appeals.get(record.appealId);
        if (pending?.state !== "pending") throw new Error("Pending appeal required");
        const { appeal } = pending;
        const action = activeAction(this.actions, appeal.actionId);
        const decision = structuredClone(record.decision);
        validateDecision(action, appeal, decision);
        this.appeals.set(appeal.id, { state: "decided", appeal, decision });
        if (decision.outcome === "overturned") {
          this.actions.set(action.id, { state: "reversed", action, reversal: {
            actorId: decision.reviewerId, role: "independent-reviewer",
            reason: decision.reason, createdAt: decision.createdAt,
          } });
        }
        break;
      }
      default: throw new Error("Unknown moderation journal record");
    }
  }
}
