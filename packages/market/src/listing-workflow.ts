import { reconCompliance, requireReconCompliance } from "@bark/compliance";
import { isDeepStrictEqual } from "node:util";
import type { CanonicalTokenId, Repository, Timestamp, VersionedRecord } from "@bark/project";
import { barkOnlyAdmission, referenceCopy, type AdmissionDecision, type AdmissionSubject } from "./admission.js";
import { immutable } from "./data.js";
import { DELIST_REASONS, type DelistReason, type ListingHistory, type ListingRecord } from "./listing.js";

export const LISTING_REQUEST_STATES = ["submitted", "in-review", "admitted", "rejected", "removed", "appealed"] as const;
export type ListingRequestState = typeof LISTING_REQUEST_STATES[number];
/** An appeal cannot restore a listing. Resolution returns to the retained prior
 * rejected/removed state; the recorded outcome is only an operational review. */
export const LISTING_REQUEST_TRANSITIONS: Readonly<Record<ListingRequestState, readonly ListingRequestState[]>> = Object.freeze({
  submitted: Object.freeze(["in-review"] as const),
  "in-review": Object.freeze(["admitted", "rejected"] as const),
  admitted: Object.freeze(["removed"] as const),
  rejected: Object.freeze(["appealed"] as const),
  removed: Object.freeze(["appealed"] as const),
  appealed: Object.freeze(["rejected", "removed"] as const),
});
export const LISTING_POLICY_PENDING = "policy-pending (Q07)" as const;
export type ListingAppealOutcome = "upheld" | "reconsideration-requested";
export interface ListingRequestInput {
  readonly id: string;
  readonly projectId: string;
  readonly asset: CanonicalTokenId;
  readonly evidenceRefs: readonly string[];
}
interface ActorAt {
  readonly actorId: string;
  readonly at: Timestamp;
}
export interface ListingRequestDecision extends ActorAt {
  readonly admission: AdmissionDecision;
  readonly originState: AdmissionSubject["origin"]["status"];
  readonly reason: typeof LISTING_POLICY_PENDING | "origin-not-established" | "bark-origin-observed";
}
export interface ListingRequestRemoval extends ActorAt { readonly reason: DelistReason }
export interface ListingRequestAppealReview extends ActorAt { readonly outcome: ListingAppealOutcome }
export interface ListingRequestAppeal extends ActorAt {
  readonly evidenceRefs: readonly string[];
  readonly review: ListingRequestAppealReview | null;
}
export interface ListingRequest extends ListingRequestInput {
  readonly synthetic: true;
  readonly requesterId: string;
  readonly submittedAt: Timestamp;
  readonly state: ListingRequestState;
  readonly review: ActorAt | null;
  readonly decision: ListingRequestDecision | null;
  readonly removal: ListingRequestRemoval | null;
  readonly appeal: ListingRequestAppeal | null;
}
/** Public facts only. No actor, requester, evidence references or appeal details. */
export interface ListingRemovalNotice {
  readonly projectId: string;
  readonly asset: CanonicalTokenId;
  readonly reason: DelistReason;
  readonly at: Timestamp;
}
/** TODO(Q07): Whether listing fees are wanted remains undecided. No methods,
 * amount fields, charge, escrow, settlement or payment capability. */
export interface ListingFeePolicy {}

export interface ListingWorkflowOptions {
  readonly synthetic: true;
  /** Current host-supplied asset and origin bound to the exact project. A request
   * never supplies origin evidence or establishes a token's launch identity. */
  readonly assetOf: (projectId: string) => { readonly asset: CanonicalTokenId; readonly origin: AdmissionSubject["origin"] } | null;
  /** Explicit host assignment to an independent reviewer (no implicit admin grant).
   * Host must verify current non-conflicting roles, stable principal mapping
   * and separation from any different affected asset owner. */
  readonly independentReviewer: (requestId: string, principalId: string) => boolean;
  /** Current legacy listing history for the project/asset. The trusted host must
   * also check canonical asset aliases, not simply ignore old delisting records. */
  readonly legacyListing: (projectId: string, asset: CanonicalTokenId) => ListingHistory | null;
}
export interface ListingWorkflowLookup {
  readonly managed: boolean;
  readonly listing: ListingHistory | null;
  readonly visible: boolean;
}
export class ListingWorkflowError extends Error {
  override readonly name = "ListingWorkflowError";
  constructor(readonly code: "invalid" | "denied" | "conflict" | "unavailable" | "not-found") { super("Listing workflow " + code); }
}
function invalid(): never { throw new ListingWorkflowError("invalid"); }
function conflict(): never { throw new ListingWorkflowError("conflict"); }
function denied(): never { throw new ListingWorkflowError("denied"); }
function unavailable(): never { throw new ListingWorkflowError("unavailable"); }

function shape(value: unknown, fields: readonly string[]): asserts value is Record<string, unknown> {
  if (!value || typeof value !== "object" || ![Object.prototype, null].includes(Object.getPrototypeOf(value)) ||
      Reflect.ownKeys(value).length !== fields.length || !fields.every(field => {
        const descriptor = Object.getOwnPropertyDescriptor(value, field);
        return descriptor?.enumerable && "value" in descriptor;
      })) invalid();
}
function identifier(value: unknown): asserts value is string {
  if (typeof value !== "string" || !/^[A-Za-z0-9][A-Za-z0-9:._-]{0,127}$/.test(value)) invalid();
}
function timestamp(value: unknown): asserts value is Timestamp {
  if (typeof value !== "string" || !Number.isFinite(Date.parse(value)) || new Date(value).toISOString() !== value) invalid();
}
function actorAt(actorId: unknown, at: unknown): void { identifier(actorId); timestamp(at); }
function assertAsset(value: unknown): asserts value is CanonicalTokenId {
  shape(value, ["chain", "address"]); identifier(value.chain); identifier(value.address);
}
function sameAsset(a: CanonicalTokenId, b: CanonicalTokenId): boolean {
  return a.chain === b.chain && a.address === b.address;
}
function evidenceRefs(value: unknown): asserts value is readonly string[] {
  if (!Array.isArray(value) || value.length > 32 || Reflect.ownKeys(value).length !== value.length + 1) invalid();
  for (let i = 0; i < value.length; i++) {
    const descriptor = Object.getOwnPropertyDescriptor(value, String(i));
    if (!descriptor?.enumerable || !("value" in descriptor)) invalid();
    identifier(descriptor!.value);
  }
  if (new Set(value).size !== value.length) invalid();
}
function oneOf<T extends string>(value: unknown, options: readonly T[]): asserts value is T {
  if (typeof value !== "string" || !options.includes(value as T)) invalid();
}
function validateRequestInput(input: unknown): asserts input is ListingRequestInput {
  shape(input, ["id", "projectId", "asset", "evidenceRefs"]);
  identifier(input.id); identifier(input.projectId); assertAsset(input.asset); evidenceRefs(input.evidenceRefs);
}
function validateAt(value: unknown, fields: readonly string[] = []): asserts value is Record<string, unknown> & ActorAt {
  shape(value, ["actorId", "at", ...fields]); actorAt(value.actorId, value.at);
}
function chronological(earlier: Timestamp, later: Timestamp): void {
  if (Date.parse(later) < Date.parse(earlier)) invalid();
}
function originDecision(origin: AdmissionSubject["origin"], projectId: string): Omit<ListingRequestDecision, keyof ActorAt> {
  if (origin?.status === "observed") {
    shape(origin, ["status", "value", "evidence"]);
    shape(origin.evidence, ["id", "source", "observedAt"]);
    referenceCopy(origin.evidence as unknown as Parameters<typeof referenceCopy>[0]);
    oneOf(origin.value, ["bark-launched", "external"] as const);
  } else if (origin?.status === "unknown") shape(origin, ["status"]);
  else if (origin?.status === "unavailable") {
    shape(origin, ["status", "reason"]);
    if (typeof origin.reason !== "string" || !origin.reason.trim()) invalid();
  } else invalid();
  const admission = barkOnlyAdmission.evaluate({ projectId, origin });
  const reason = admission.state === "admitted" ? "bark-origin-observed" :
    admission.state === "refused" ? LISTING_POLICY_PENDING : "origin-not-established";
  return { admission, reason, originState: origin.status };
}
function validateDecision(value: unknown, projectId: string): asserts value is ListingRequestDecision {
  validateAt(value, ["admission", "reason", "originState"]);
  oneOf(value.originState, ["observed", "unknown", "unavailable"] as const);
  shape(value.admission, ["state", "reason", "evidenceReferences"]);
  let expected: ReturnType<typeof originDecision>;
  const refs = value.admission.evidenceReferences;
  if (!Array.isArray(refs)) invalid();
  if (value.originState === "observed") {
    if (refs.length !== 1 || Reflect.ownKeys(refs).length !== 2) invalid();
    const ref = refs[0] as Parameters<typeof referenceCopy>[0];
    shape(ref, ["id", "source", "observedAt"]);
    const originValue = value.admission.state === "admitted" ? "bark-launched" : "external";
    expected = originDecision({ status: "observed", value: originValue, evidence: ref }, projectId);
  } else {
    expected = originDecision(value.originState === "unknown" ? { status: "unknown" } :
      { status: "unavailable", reason: "not-retained" }, projectId);
  }
  if (!isDeepStrictEqual(expected, { admission: value.admission, originState: value.originState, reason: value.reason })) invalid();
}
function independent(request: ListingRequest, principalId: string): boolean {
  return ![request.requesterId, request.review?.actorId, request.decision?.actorId, request.removal?.actorId, ...correctionActors(request)].includes(principalId);
}

/** Validate all retained revisions, including immutable fields and historical
 * actor separation. Generic repository envelopes alone are not workflow facts. */
function validateRevision(record: ListingRequest, prior?: ListingRequest): void {
  shape(record, ["synthetic", "id", "projectId", "asset", "requesterId", "evidenceRefs", "submittedAt", "state", "review", "decision", "removal", "appeal", ...(Object.hasOwn(record ?? {}, "corrections") ? ["corrections"] : [])]); correctionEntries(record);
  if (record.synthetic !== true) invalid();
  validateRequestInput({ id: record.id, projectId: record.projectId, asset: record.asset, evidenceRefs: record.evidenceRefs });
  actorAt(record.requesterId, record.submittedAt);
  oneOf(record.state, LISTING_REQUEST_STATES);
  if (!prior) {
    if (record.state !== "submitted" || record.review !== null || record.decision !== null || record.removal !== null || record.appeal !== null || record.corrections !== undefined) invalid();
    return;
  }
  if (correctionRevision(record, prior)) return; if (!LISTING_REQUEST_TRANSITIONS[prior.state].includes(record.state)) conflict();
  let expected: ListingRequest;
  switch (prior.state) {
    case "submitted": {
      const review = record.review;
      validateAt(review);
      if (review.actorId === record.requesterId) denied();
      chronological(record.submittedAt, review.at);
      expected = { ...prior, state: "in-review", review };
      break;
    }
    case "in-review": {
      const decision = record.decision;
      validateDecision(decision, record.projectId);
      if (decision.actorId === record.requesterId) denied();
      chronological(prior.review!.at, decision.at);
      expected = { ...prior, state: decision.admission.state === "admitted" ? "admitted" : "rejected", decision };
      break;
    }
    case "admitted": {
      const removal = record.removal;
      validateAt(removal, ["reason"]);
      oneOf(removal.reason, DELIST_REASONS);
      if (removal.actorId === record.requesterId) denied();
      chronological(latest(prior), removal.at);
      expected = { ...prior, state: "removed", removal };
      break;
    }
    case "rejected": case "removed": {
      const appeal = record.appeal;
      if (prior.appeal !== null) conflict();
      validateAt(appeal, ["evidenceRefs", "review"]);
      evidenceRefs(appeal.evidenceRefs);
      if (appeal.actorId !== record.requesterId) denied();
      if (appeal.review !== null) invalid();
      chronological(prior.removal?.at ?? prior.decision!.at, appeal.at);
      expected = { ...prior, state: "appealed", appeal };
      break;
    }
    case "appealed": {
      const review = record.appeal?.review;
      validateAt(review, ["outcome"]);
      oneOf(review.outcome, ["upheld", "reconsideration-requested"] as const);
      if (!independent(prior, review.actorId)) denied();
      chronological(prior.appeal!.at, review.at);
      expected = { ...prior, state: prior.removal === null ? "rejected" : "removed", appeal: { ...prior.appeal!, review } };
      break;
    }
  }
  if (!isDeepStrictEqual(record, expected)) invalid();
}

function listingHistory(request: ListingRequest): ListingHistory | null {
  const decision = request.decision;
  if (!decision) return null; if (request.corrections) return correctedHistory(request, decision);
  const status = decision.admission.state === "admitted" ? "listed" : decision.admission.state;
  const record: ListingRecord = {
    id: request.projectId, status, admission: decision.admission, originState: decision.originState, delistReason: null,
    audit: { action: "admission", actorId: decision.actorId, at: decision.at, reason: decision.admission.reason, status },
  };
  if (!request.removal) return { record, history: [record] };
  const removal = request.removal;
  const removed: ListingRecord = {
    ...record, status: "delisted", delistReason: removal.reason,
    audit: { action: "delist", actorId: removal.actorId, at: removal.at, reason: removal.reason, status: "delisted" },
  };
  return { record: removed, history: [record, removed] };
}

/** All latest requests after every check passed, deeply frozen. A project and an
 * asset each belong to at most one request, and both maps hold the row values. */
interface ValidRows {
  readonly rows: readonly VersionedRecord<ListingRequest>[];
  readonly byProject: ReadonlyMap<string, ListingRequest>;
  readonly byAsset: ReadonlyMap<string, ListingRequest>;
  /** Each row by the repository's own immutable revision that it was checked against. */
  readonly checked: ReadonlyMap<VersionedRecord<ListingRequest>, VersionedRecord<ListingRequest>>;
}
/** The repository's own object for this row, or undefined when it cannot stand for
 * the row: none is offered, reading it fails, it differs, or it can still change. */
function storedRevision(repository: Repository<ListingRequest>, row: VersionedRecord<ListingRequest>): VersionedRecord<ListingRequest> | undefined {
  try {
    const stored = repository.stored?.(row.id);
    return stored !== undefined && isDeepStrictEqual(stored, row) && immutable(stored) ? stored : undefined;
  } catch { return undefined; }
}
function assetKey(asset: CanonicalTokenId): string { return JSON.stringify([asset.chain, asset.address]); }
function deepFreeze<T>(value: T): T {
  if (typeof value === "object" && value !== null) {
    for (const item of Object.values(value)) deepFreeze(item);
    Object.freeze(value);
  }
  return value;
}

/** TODO(frontier: F14) Synthetic local workflow only. Host roles, approved
 * real-data sources, lawful visibility/retention and release decisions remain
 * open (Q05/Q07). TODO(Q08): production transaction/concurrency guarantees.
 * This single-writer repository is the sole authority for managed assets; no
 * cross-store relisting/effect, listing charge or external notification. */
export class ListingWorkflow {
  private writing = false;
  private poisoned = false;
  /** The last valid rows and the repository revision they were read at. Listing
   * visibility is not kept: every lookup works it out again. */
  private kept: { readonly revision: number; readonly valid: ValidRows } | undefined;
  constructor(private readonly repository: Repository<ListingRequest>, private readonly options: ListingWorkflowOptions) {
    if (options?.synthetic !== true || typeof options.assetOf !== "function" ||
        typeof options.legacyListing !== "function" || typeof options.independentReviewer !== "function" || !["undefined", "function"].includes(typeof options.materialErrorCorrector)) invalid();
  }

  private rows(): readonly VersionedRecord<ListingRequest>[] { return this.valid().rows; }

  /** Validates again unless the repository reports the revision of the kept rows.
   * After a higher revision, only listings whose stored object changed are checked.
   * Without a usable revision nothing is kept, so every read validates every listing. */
  private valid(): ValidRows {
    if (this.poisoned) unavailable();
    try {
      const revision = this.repository.revision, kept = this.kept;
      if (kept !== undefined && kept.revision === revision) return kept.valid;
      this.kept = undefined;
      const usable = typeof revision === "number" && Number.isSafeInteger(revision);
      // A revision only grows. A lower one belongs to other data, so nothing carries over.
      const valid = this.validatedRows(usable && kept !== undefined && revision > kept.revision ? kept.valid.checked : undefined);
      // If a revision was stored during the checks, these rows may miss it.
      if (usable && this.repository.revision === revision) this.kept = { revision, valid };
      return valid;
    } catch { return unavailable(); }
  }

  /** `passed` holds rows that passed before. The repository promises that a listing
   * and its history are unchanged while it hands out the same stored object. Each
   * latest row is still read and compared, and a second project or asset is refused. */
  private validatedRows(passed?: ValidRows["checked"]): ValidRows {
    const rows: VersionedRecord<ListingRequest>[] = [], checked = new Map<VersionedRecord<ListingRequest>, VersionedRecord<ListingRequest>>();
    const ids = new Set<string>(), byProject = new Map<string, ListingRequest>(), byAsset = new Map<string, ListingRequest>();
    const latest = [...this.repository.all()].map(row => ({ row, stored: storedRevision(this.repository, row) }));
    // One unusable stored object puts the promise in doubt for all: check every listing.
    const reuse = latest.every(({ stored }) => stored !== undefined) ? passed : undefined;
    for (const { row, stored } of latest) {
      const valid = (stored && reuse?.get(stored)) ?? this.validatedRow(row), { value } = valid, asset = assetKey(value.asset);
      if (ids.has(row.id) || byProject.has(value.projectId) || byAsset.has(asset)) unavailable();
      ids.add(row.id); byProject.set(value.projectId, value); byAsset.set(asset, value);
      rows.push(valid);
      if (stored) checked.set(stored, valid);
    }
    return { rows: Object.freeze(rows), byProject, byAsset, checked };
  }

  /** One listing after every retained revision of it passed, as a frozen private copy. */
  private validatedRow(row: VersionedRecord<ListingRequest>): VersionedRecord<ListingRequest> {
    const history = this.repository.history(row.id);
    if (history.length !== row.version || !isDeepStrictEqual(history.at(-1), row) ||
        !isDeepStrictEqual(this.repository.get(row.id), row)) unavailable();
    for (let i = 0; i < history.length; i++) {
      const version = history[i];
      if (version.id !== row.id || version.value.id !== row.id || version.version !== i + 1) unavailable();
      validateRevision(version.value, history[i - 1]?.value);
    }
    // A copy, because a repository may hand out its own objects: never freeze those.
    return Object.freeze({ ...row, value: deepFreeze(structuredClone(row.value)) });
  }

  private write(operation: (rows: readonly VersionedRecord<ListingRequest>[]) => ListingRequest): ListingRequest {
    if (this.writing || this.poisoned) unavailable();
    this.writing = true;
    try {
      const rows = this.rows();
      const next = operation(rows);
      const prior = rows.find(row => row.id === next.id);
      validateRevision(next, prior?.value);
      try {
        this.repository.append(next, prior?.version ?? 0);
        const persisted = this.rows().find(row => row.id === next.id);
        if (!persisted || persisted.version !== (prior?.version ?? 0) + 1 || !isDeepStrictEqual(persisted.value, next)) unavailable();
        return structuredClone(persisted!.value);
      } catch {
        // Append acknowledgement could have failed after durable persistence.
        // Require validated reopen instead of serving uncertain projections.
        this.poisoned = true; return unavailable();
      }
    } finally { this.writing = false; }
  }

  private request(rows: readonly VersionedRecord<ListingRequest>[], id: string): ListingRequest {
    identifier(id);
    const row = rows.find(row => row.id === id);
    if (!row) throw new ListingWorkflowError("not-found");
    return row.value;
  }
  private change(id: string, state: ListingRequestState, actorId: string, at: Timestamp,
    operation: (current: ListingRequest) => ListingRequest): ListingRequest {
    actorAt(actorId, at);
    return this.write(rows => {
      const current = this.request(rows, id);
      if (current.state !== state) conflict();
      return operation(current);
    });
  }

  private currentAsset(projectId: string, asset: CanonicalTokenId): ReturnType<ListingWorkflowOptions["assetOf"]> & {} {
    const current = this.options.assetOf(projectId);
    if (!current) return unavailable();
    assertAsset(current.asset);
    if (!sameAsset(current.asset, asset)) return conflict();
    return structuredClone(current);
  }

  submit(input: ListingRequestInput, actorId: string, at: Timestamp): ListingRequest {
    requireReconCompliance("listing");
    validateRequestInput(input); actorAt(actorId, at);
    const submitted = structuredClone(input);
    return this.write(rows => {
      if (rows.some(row => row.id === submitted.id || row.value.projectId === submitted.projectId || sameAsset(row.value.asset, submitted.asset))) conflict();
      this.currentAsset(submitted.projectId, submitted.asset);
      const legacy = this.options.legacyListing(submitted.projectId, submitted.asset);
      if (legacy?.record.status === "listed" || legacy?.record.status === "delisted") conflict();
      return { ...submitted, synthetic: true, requesterId: actorId, submittedAt: at, state: "submitted", review: null, decision: null, removal: null, appeal: null };
    });
  }
  startReview(id: string, actorId: string, at: Timestamp): ListingRequest {
    requireReconCompliance("listing");
    return this.change(id, "submitted", actorId, at, current => ({ ...current, state: "in-review", review: { actorId, at } }));
  }
  decide(id: string, actorId: string, at: Timestamp, correction?: { readonly evidenceRefs: readonly string[] }): ListingRequest {
    requireReconCompliance("listing"); if (correction !== undefined) return this.corrected(id, correction, actorId, at);
    return this.change(id, "in-review", actorId, at, current => {
      if (current.requesterId === actorId) denied();
      const subject = this.currentAsset(current.projectId, current.asset);
      const legacy = this.options.legacyListing(current.projectId, current.asset);
      if (legacy?.record.status === "listed" || legacy?.record.status === "delisted") conflict();
      const decision = originDecision(subject.origin, current.projectId);
      return { ...current, state: decision.admission.state === "admitted" ? "admitted" : "rejected", decision: { actorId, at, ...decision } };
    });
  }
  remove(id: string, reason: DelistReason, actorId: string, at: Timestamp): ListingRequest {
    requireReconCompliance("listing");
    oneOf(reason, DELIST_REASONS);
    return this.change(id, "admitted", actorId, at, current => ({ ...current, state: "removed", removal: { actorId, at, reason } }));
  }
  appeal(id: string, input: { readonly evidenceRefs: readonly string[] }, actorId: string, at: Timestamp): ListingRequest {
    requireReconCompliance("listing");
    shape(input, ["evidenceRefs"]); evidenceRefs(input.evidenceRefs); actorAt(actorId, at);
    const refs = structuredClone(input.evidenceRefs);
    return this.write(rows => {
      const current = this.request(rows, id);
      if ((current.state !== "rejected" && current.state !== "removed") || current.appeal !== null) conflict();
      if (current.requesterId !== actorId) denied();
      return { ...current, state: "appealed", appeal: { actorId, at, evidenceRefs: refs, review: null } };
    });
  }
  decideAppeal(id: string, outcome: ListingAppealOutcome, actorId: string, at: Timestamp): ListingRequest {
    requireReconCompliance("listing");
    oneOf(outcome, ["upheld", "reconsideration-requested"] as const);
    return this.change(id, "appealed", actorId, at, current => {
      if (!independent(current, actorId) || this.options.independentReviewer(id, actorId) !== true) denied();
      return { ...current, state: current.removal === null ? "rejected" : "removed", appeal: { ...current.appeal!, review: { actorId, at, outcome } } };
    });
  }
  get(id: string): ListingRequest | null {
    identifier(id);
    const value = this.rows().find(row => row.id === id)?.value;
    return value ? structuredClone(value) : null;
  }
  list(): readonly ListingRequest[] { return this.rows().map(row => structuredClone(row.value)); }
  isIndependentReviewer(id: string, principalId: string): boolean {
    identifier(principalId);
    const current = this.get(id);
    return current !== null && independent(current, principalId) && this.options.independentReviewer(id, principalId) === true;
  }
  notice(id: string): ListingRemovalNotice | null {
    return this.removalNotice(this.get(id));
  }
  publicNotice(projectId: string): ListingRemovalNotice | null {
    requireReconCompliance("listing");
    identifier(projectId);
    return this.removalNotice(this.rows().find(row => row.value.projectId === projectId)?.value ?? null);
  }
  private removalNotice(request: ListingRequest | null): ListingRemovalNotice | null {
    return request?.removal ? structuredClone({ projectId: request.projectId, asset: request.asset, reason: request.removal.reason, at: request.removal.at }) : null;
  }
  lookup(projectId: string, asset?: CanonicalTokenId): ListingWorkflowLookup {
    identifier(projectId);
    if (asset !== undefined) assertAsset(asset);
    const { byProject, byAsset } = this.valid();
    const request = byProject.get(projectId);
    const assetRequest = asset === undefined ? undefined : byAsset.get(assetKey(asset));
    if (!request && !assetRequest) {
      const legacy = asset === undefined ? null : this.options.legacyListing(projectId, asset);
      if (legacy?.record.status === "delisted") return structuredClone({ managed: true, listing: legacy.record.id === projectId ? legacy : null, visible: false });
      return { managed: false, listing: null, visible: false };
    }
    // Alias project, missing identity or changed binding is never another way
    // to publish this asset. Retained workflow/notice remain available by id.
    if (!request || request !== assetRequest) return { managed: true, listing: null, visible: false };
    const listing = listingHistory(request);
    const legacy = this.options.legacyListing(projectId, request.asset);
    if (legacy?.record.status === "delisted") return structuredClone({ managed: true, listing: legacy.record.id === projectId ? legacy : null, visible: false });
    return structuredClone({ managed: true, listing, visible: request.state === "admitted" && reconCompliance("publication").state === "allow" });
  }

  /** Owner decision 12 (6 Dec 2026): a rejection or removal that rested on a
   * material error can be corrected. This is not an appeal and does not use the
   * one appeal: `appeal` is left as it is, used or unused, and a correction is
   * possible before, after or without one. It needs the host's explicit
   * correction grant, an actor who took no earlier part in the request, and at
   * least one evidence reference. A correction is a new decision on the same
   * request, so it runs as `decide` with the evidence, under that method's
   * compliance check. The decision or removal set aside stays in the record. */
  correct(id: string, input: { readonly evidenceRefs: readonly string[] }, actorId: string, at: Timestamp): ListingRequest {
    shape(input, ["evidenceRefs"]);
    return this.decide(id, actorId, at, input);
  }
  private corrected(id: string, input: { readonly evidenceRefs: readonly string[] }, actorId: string, at: Timestamp): ListingRequest {
    shape(input, ["evidenceRefs"]); evidenceRefs(input.evidenceRefs); actorAt(actorId, at);
    if (input.evidenceRefs.length === 0) invalid();
    const refs = structuredClone(input.evidenceRefs);
    return this.write(rows => {
      const current = this.request(rows, id);
      if (current.state !== "rejected" && current.state !== "removed") conflict();
      if (!independent(current, actorId) || this.options.materialErrorCorrector?.(id, actorId) !== true) denied();
      // Restoring publishes the asset again, so the policy is evaluated on the
      // host's current origin evidence. If that does not admit it, nothing is recorded.
      const subject = this.currentAsset(current.projectId, current.asset);
      const legacy = this.options.legacyListing(current.projectId, current.asset);
      if (legacy?.record.status === "listed" || legacy?.record.status === "delisted") conflict();
      const decision = originDecision(subject.origin, current.projectId);
      if (decision.admission.state !== "admitted") conflict();
      const entry = { actorId, at, evidenceRefs: refs };
      const corrections = current.corrections ?? [];
      return current.removal === null
        ? { ...current, state: "admitted", decision: { actorId, at, ...decision },
          corrections: [...corrections, { ...entry, corrected: "rejection", superseded: current.decision! }] }
        : { ...current, state: "admitted", removal: null,
          corrections: [...corrections, { ...entry, corrected: "removal", superseded: current.removal }] };
    });
  }
}

// ---------------------------------------------------------------------------
// Material-error correction (owner decision 12, 6 Dec 2026).
//
// LISTING_REQUEST_TRANSITIONS above is the ordinary path and stays closed: an
// appeal still cannot restore a listing. A correction is a separate, separately
// authorised step with its own two edges. It is not an appeal outcome.
// ---------------------------------------------------------------------------

/** rejected or removed, back to admitted, only by a recorded correction. */
const CORRECTION_EDGES: Readonly<Partial<Record<ListingRequestState, ListingRequestState>>> =
  Object.freeze({ rejected: "admitted", removed: "admitted" });

interface ListingCorrection extends ActorAt {
  readonly evidenceRefs: readonly string[];
  readonly corrected: "rejection" | "removal";
  /** The decision or removal that was set aside, exactly as it was recorded. */
  readonly superseded: ListingRequestDecision | ListingRequestRemoval;
}
export interface ListingRequest {
  /** Material-error corrections, oldest first. Absent until the first one. Each
   * entry keeps the rejection or removal it set aside, so the record still shows
   * what was decided, by whom and when. Entries are only ever appended, and a
   * correction leaves `appeal` exactly as it was: it does not use the one appeal. */
  readonly corrections?: readonly ListingCorrection[];
}
export interface ListingWorkflowOptions {
  /** Explicit host grant to record a material-error correction on this request.
   * It is separate from the appeal-reviewer assignment and is never implied by
   * it. When the host supplies no grant, no correction can be recorded. */
  readonly materialErrorCorrector?: (requestId: string, principalId: string) => boolean;
}

/** Everyone who recorded a correction or whose step was set aside by one. */
function correctionActors(request: ListingRequest): readonly string[] {
  return (request.corrections ?? []).flatMap(entry => [entry.actorId, entry.superseded.actorId]);
}
/** Latest recorded time on the request; nothing later may be dated before it. */
function latest(request: ListingRequest): Timestamp {
  const times = [request.submittedAt, request.review?.at, request.decision?.at, request.removal?.at,
    request.appeal?.at, request.appeal?.review?.at, ...(request.corrections ?? []).map(entry => entry.at)];
  return times.reduce<Timestamp>((last, at) => at !== undefined && Date.parse(at) > Date.parse(last) ? at : last, request.submittedAt);
}
/** Check the retained correction list of one revision, entry by entry. */
function correctionEntries(record: ListingRequest): void {
  if (record.corrections === undefined) return;
  const list: unknown = record.corrections;
  if (!Array.isArray(list) || list.length === 0 || list.length > 32 || Reflect.ownKeys(list).length !== list.length + 1) invalid();
  for (const value of list as unknown[]) {
    validateAt(value, ["evidenceRefs", "corrected", "superseded"]);
    evidenceRefs(value.evidenceRefs);
    // A correction without evidence is only a second opinion.
    if ((value.evidenceRefs as readonly string[]).length === 0) invalid();
    oneOf(value.corrected, ["rejection", "removal"] as const);
    if (value.corrected === "removal") {
      validateAt(value.superseded, ["reason"]);
      oneOf(value.superseded.reason, DELIST_REASONS);
    } else {
      validateDecision(value.superseded, record.projectId);
      if (value.superseded.admission.state === "admitted") invalid();
    }
  }
}
/** True when this revision records one new correction, after checking it in
 * full. The list may only grow, one entry at a time, and an earlier entry never
 * changes. False means the revision is an ordinary transition. */
function correctionRevision(record: ListingRequest, prior: ListingRequest): boolean {
  const before = prior.corrections ?? [], after = record.corrections ?? [];
  if (after.length === before.length) return false;
  if (after.length !== before.length + 1 || !isDeepStrictEqual(after.slice(0, before.length), before)) invalid();
  const correction = after[before.length]!;
  if (CORRECTION_EDGES[prior.state] !== record.state) conflict();
  if (!independent(prior, correction.actorId)) denied();
  chronological(latest(prior), correction.at);
  let restored: ListingRequest;
  if (prior.state === "removed") {
    if (correction.corrected !== "removal" || !isDeepStrictEqual(correction.superseded, prior.removal)) invalid();
    restored = { ...prior, state: "admitted", removal: null, corrections: after };
  } else {
    const decision = record.decision;
    validateDecision(decision, record.projectId);
    if (correction.corrected !== "rejection" || !isDeepStrictEqual(correction.superseded, prior.decision) ||
        decision.admission.state !== "admitted" || decision.actorId !== correction.actorId || decision.at !== correction.at) invalid();
    restored = { ...prior, state: "admitted", decision, corrections: after };
  }
  // `appeal` is carried over untouched: used stays used, unused stays available.
  if (!isDeepStrictEqual(record, restored)) invalid();
  return true;
}
/** Public history of a corrected request, in the two existing audit actions. A
 * corrected rejection shows the first decision and then the admitting one; a
 * corrected removal shows the delisting and then a fresh admission entry dated
 * at the correction. Nothing that happened is dropped. */
function correctedHistory(request: ListingRequest, current: ListingRequestDecision): ListingHistory {
  const shown: ListingRecord[] = [];
  const admission = (decision: ListingRequestDecision, by: ActorAt = decision): ListingRecord => {
    const status = decision.admission.state === "admitted" ? "listed" : decision.admission.state;
    return { id: request.projectId, status, admission: decision.admission, originState: decision.originState, delistReason: null,
      audit: { action: "admission", actorId: by.actorId, at: by.at, reason: decision.admission.reason, status } };
  };
  const delisting = (removal: ListingRequestRemoval): ListingRecord => ({
    ...admission(current), status: "delisted", delistReason: removal.reason,
    audit: { action: "delist", actorId: removal.actorId, at: removal.at, reason: removal.reason, status: "delisted" },
  });
  const corrections = request.corrections ?? [];
  const first = corrections[0];
  if (first?.corrected === "rejection") shown.push(admission(first.superseded as ListingRequestDecision));
  shown.push(admission(current));
  for (const entry of corrections) {
    if (entry.corrected !== "removal") continue;
    shown.push(delisting(entry.superseded as ListingRequestRemoval), admission(current, entry));
  }
  if (request.removal) shown.push(delisting(request.removal));
  return { record: shown.at(-1)!, history: shown };
}
