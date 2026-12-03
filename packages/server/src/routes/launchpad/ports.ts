/**
 * Launchpad dependency boundary. Implementations are supplied by callers, not assembled by
 * HTTP handlers. TODO(Q08): persistence, isolation and hosting; TODO(Q02): account bindings.
 * The account and beneficiary context comes from authorization, never body/query input.
 */
import type { Page } from "@bark/api";
import type { AccountReference, Evidence, IdentityDisclosure, Project, ProjectId } from "@bark/project";
import type { DiscoveryQuery, DiscoveryRow } from "@bark/projection";
import type { LifecycleState, LifecycleStepRecord } from "@bark/lifecycle";
import type { ClaimReceipt, ClaimStatus } from "@bark/ledger";
import type { Quote } from "@bark/quote";

export interface AccountContext {
  readonly account: AccountReference;
  readonly beneficiaryId: string;
}

/** A port must return only facts authorized for this exact account (including mode/event). */
export interface Scoped<T> {
  readonly account: AccountReference;
  readonly value: T;
  /** Synthetic fixture facts cannot be promoted to provider evidence. */
  readonly synthetic?: true;
}

export interface DraftInput {
  readonly identity: IdentityDisclosure;
  readonly chain: string;
  readonly templateVersion: string;
  readonly path: Project["path"]["kind"];
  readonly fixedSupply: { readonly units: bigint; readonly decimals: number };
}

export type DraftRecord = Pick<Project, "id" | "identity" | "chain" | "templateVersion" | "path" | "supply">;
export interface LifecycleRecord {
  readonly state: LifecycleState;
  readonly step: LifecycleStepRecord;
}

type PortResult<T> = Scoped<Evidence<T>> | null;
type MaybePromise<T> = T | Promise<T>;

/** No payment, signing or provider-effect capability is passed to the server. */
export interface LaunchpadPorts {
  createDraft(context: AccountContext, input: DraftInput): MaybePromise<PortResult<DraftRecord>>;
  readDraft(context: AccountContext, projectId: ProjectId): MaybePromise<PortResult<DraftRecord>>;
  /** Reads a stored quote. Does not calculate a quote or contact a provider. */
  readQuote(context: AccountContext, projectId: ProjectId): MaybePromise<PortResult<Quote>>;
  readLifecycle(context: AccountContext, projectId: ProjectId): MaybePromise<PortResult<LifecycleRecord>>;
  /** Reuse the existing discovery query/page contract. No launch grouping or sorting in HTTP. */
  listDiscovery(context: AccountContext, query: DiscoveryQuery): MaybePromise<PortResult<Page<DiscoveryRow>>>;
  readClaimStatus(context: AccountContext, projectId: ProjectId): MaybePromise<PortResult<ClaimStatus>>;
  /** Exact project/account receipts, newest first; no balance or claimability inference. */
  listReceipts(context: AccountContext, projectId: ProjectId): MaybePromise<PortResult<readonly ClaimReceipt[]>>;
}

export interface ReceiptPageQuery { readonly limit: number; readonly cursor?: string }

/** Internal typed result, NOT a wire DTO. Only the evidence serializer may expose selected facts. */
export type LaunchpadResult =
  | { readonly kind: "draft"; readonly record: PortResult<DraftRecord> }
  | { readonly kind: "quote"; readonly record: PortResult<Quote> }
  | { readonly kind: "lifecycle"; readonly record: PortResult<LifecycleRecord> }
  | { readonly kind: "discovery"; readonly record: PortResult<Page<DiscoveryRow>> }
  | { readonly kind: "claimStatus"; readonly record: PortResult<ClaimStatus> }
  | { readonly kind: "receipts"; readonly record: PortResult<readonly ClaimReceipt[]>; readonly page: ReceiptPageQuery };

export class LaunchpadInputError extends Error {
  override readonly name = "LaunchpadInputError";
  constructor(readonly code: "bad_request" | "invalid_cursor" | "secret-fields-forbidden", message: string) { super(message); }
}
