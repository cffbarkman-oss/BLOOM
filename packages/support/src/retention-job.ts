import { isProxy } from "node:util/types";
import { PRIVACY_STORES, requireReconCompliance } from "@bark/compliance";
import { parseRetentionPolicies } from "./retention-policy.js";

export type RetentionMode = "dry-run" | "apply";
export type RetentionScalar = string | number | boolean | null;

/** Record whose entire payload belongs to a closed synthetic fixture. The
 * trusted fixture host supplies trigger/hold/scope facts, never a client. */
export interface SyntheticRetentionRecord {
  readonly synthetic: true;
  readonly id: string;
  readonly store: string;
  readonly triggerAt: number | null;
  readonly hold: boolean | "unknown";
  readonly scope: "exclusive" | "shared" | "unknown";
  readonly fields: Readonly<Record<string, RetentionScalar>>;
}

export interface SyntheticRetentionExport {
  readonly synthetic: true;
  readonly records: readonly SyntheticRetentionRecord[];
}

export interface RetentionCascadeCounts {
  readonly primary: number;
  readonly search: number;
  readonly notifications: number;
  readonly cache: number;
  readonly exportBundles: number;
}

type RetentionReason = "policyDecision" | "triggerUnknown" | "triggerFuture" | "hold" | "holdUnknown" |
  "scopeUnresolved" | "fieldsUncovered" | "notDue";
type ReasonCounts = Readonly<Record<RetentionReason, number>>;

export interface RetentionStoreResult {
  readonly store: string;
  readonly policy: "placeholder" | "decision-needed" | "missing";
  readonly status: "evaluated" | "decision-needed" | "unavailable";
  readonly unavailableReason: "store-unavailable" | "policy-missing" | null;
  /** null means coverage/authority missing, not an empty store. */
  readonly examined: number | null;
  readonly eligible: number | null;
  readonly purged: number | null;
  /** Planned retained count in dry-run; actual in apply. */
  readonly retained: number | null;
  readonly reasons: ReasonCounts | null;
}

/** Aggregate only, never record/subject/bundle identity, field data, search
 * terms, or raw adapter errors. Counts are for explicitly covered model
 * stores with a policy only, not all instances in the real data map. */
export interface RetentionRun {
  readonly synthetic: true;
  readonly mode: RetentionMode;
  readonly at: number;
  readonly stores: readonly RetentionStoreResult[];
  readonly counts: {
    readonly examined: number;
    readonly eligible: number;
    readonly purged: number;
    readonly retained: number;
    readonly unavailableStores: number;
    readonly decisionNeededStores: number;
  };
  /** Predicted in dry-run; removed in apply. */
  readonly cascade: RetentionCascadeCounts;
}

type Policy = ReturnType<typeof parseRetentionPolicies>["policies"][number];

function invalid(): never { throw new TypeError("retention fixture invalid"); }
function unavailable(): never { throw new Error("retention record or export unavailable"); }
function invalidClock(): never { throw new Error("retention clock invalid or regressed"); }

function gate(): void {
  // TODO(frontier: F14): real retention/destruction needs Q05 authorization
  // and Q08 evidence for all configured stores, replay, restore and backups.
  requireReconCompliance("privacy");
}

function plain(value: unknown, keys?: readonly string[]): Record<string, unknown> {
  if (typeof value !== "object" || value === null || isProxy(value) ||
      (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null)) return invalid();
  const own = Reflect.ownKeys(value);
  if ((keys && (own.length !== keys.length || !keys.every(key => Object.hasOwn(value, key)))) ||
      !own.every(key => typeof key === "string" && (() => {
        const descriptor = Object.getOwnPropertyDescriptor(value, key);
        return descriptor?.enumerable && "value" in descriptor;
      })())) return invalid();
  return value as Record<string, unknown>;
}
function stringList(value: unknown): readonly string[] {
  if (isProxy(value) || !Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype ||
      Reflect.ownKeys(value).length !== value.length + 1) return invalid();
  const list: string[] = [];
  for (let i = 0; i < value.length; i++) {
    const descriptor = Object.getOwnPropertyDescriptor(value, String(i));
    if (!descriptor?.enumerable || !("value" in descriptor) || typeof descriptor.value !== "string") return invalid();
    list.push(descriptor.value);
  }
  if (new Set(list).size !== list.length) return invalid();
  return list;
}
function identity(value: unknown): value is string {
  return typeof value === "string" && /^synthetic-[A-Za-z0-9][A-Za-z0-9._:-]{0,119}$/.test(value);
}
function clockTime(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 && !Object.is(value, -0);
}
function scalar(value: unknown): value is RetentionScalar {
  return value === null || typeof value === "boolean" || typeof value === "string" ||
    (typeof value === "number" && Number.isSafeInteger(value) && !Object.is(value, -0));
}
function snapshot(row: SyntheticRetentionRecord): SyntheticRetentionRecord {
  return Object.freeze({ ...row, fields: Object.freeze({ ...row.fields }) });
}
function readFixture(input: unknown): SyntheticRetentionRecord {
  const row = plain(input, ["synthetic", "id", "store", "triggerAt", "hold", "scope", "fields"]);
  if (row.synthetic !== true || !identity(row.id) || typeof row.store !== "string" ||
      (row.triggerAt !== null && !clockTime(row.triggerAt)) ||
      (row.hold !== true && row.hold !== false && row.hold !== "unknown") ||
      (row.scope !== "exclusive" && row.scope !== "shared" && row.scope !== "unknown")) return invalid();
  const entries = Object.entries(plain(row.fields));
  if (entries.length === 0 || !entries.every(([name, value]) =>
      /^[A-Za-z][A-Za-z0-9_.-]{0,127}$/.test(name) && scalar(value))) return invalid();
  const fields = Object.freeze(Object.fromEntries(entries)) as Readonly<Record<string, RetentionScalar>>;
  return Object.freeze({ synthetic: true, id: row.id, store: row.store, triggerAt: row.triggerAt,
    hold: row.hold, scope: row.scope, fields });
}
function emptyReasons(): Record<RetentionReason, number> {
  return { policyDecision: 0, triggerUnknown: 0, triggerFuture: 0, hold: 0, holdUnknown: 0,
    scopeUnresolved: 0, fieldsUncovered: 0, notDue: 0 };
}

/** Pure eligibility for the synthetic model. The existing inventory is an
 * independent prohibition on deleting history and review-required groups,
 * even if the local config is altered to claim a placeholder there. */
function reason(row: SyntheticRetentionRecord, policy: Policy, now: number): RetentionReason | null {
  if (policy.retain !== "placeholder" || policy.periodSeconds === null) return "policyDecision";
  if (row.hold === true) return "hold";
  if (row.hold === "unknown") return "holdUnknown";
  if (row.scope !== "exclusive") return "scopeUnresolved";
  if (row.triggerAt === null) return "triggerUnknown";
  if (row.triggerAt > now) return "triggerFuture";
  if (Object.keys(row.fields).some(field => !policy.fields.includes(field))) return "fieldsUncovered";
  // Safe non-negative subtraction, no overflowing trigger + period.
  return now - row.triggerAt >= policy.periodSeconds ? null : "notDue";
}

/** A process-local closed reference model, NOT a production store adapter.
 * Every read route is modeled separately, including cached export bundles.
 * No filesystem, host store, network, or destructive external effect port is
 * accepted. A fixture's previously returned/copied bytes cannot be recalled.
 * Tombstones are opaque synthetic record IDs only; their actual linkage,
 * lifetime and durable restore semantics remain an owner decision. */
export class SyntheticRetentionWorkspace {
  readonly synthetic = true as const;
  readonly #policies = new Map<string, Policy>();
  readonly #covered: ReadonlySet<string>;
  readonly #clock: () => number;
  readonly #primary = new Map<string, SyntheticRetentionRecord>();
  readonly #index = new Map<string, { readonly row: SyntheticRetentionRecord; readonly terms: readonly string[] }>();
  readonly #notificationQueue = new Map<string, SyntheticRetentionRecord>();
  readonly #cache = new Map<string, SyntheticRetentionRecord>();
  readonly #exportBundles = new Map<string, SyntheticRetentionExport>();
  readonly #tombstones = new Set<string>();
  readonly #withdrawnExports = new Set<string>();
  readonly #auditLog: RetentionRun[] = [];

  constructor(config: unknown, clock: () => number, coveredStores: readonly string[]) {
    gate();
    const parsed = parseRetentionPolicies(config);
    for (const policy of parsed.policies) {
      const store = PRIVACY_STORES.find(definition => definition.id === policy.store);
      if (!store || (store.disposition !== "purge" && policy.retain !== "decision-needed"))
        throw new TypeError("retention policy incompatible with inventory");
      this.#policies.set(policy.store, policy);
    }
    const covered = stringList(coveredStores);
    if (typeof clock !== "function" || covered.some(id => !PRIVACY_STORES.some(store => store.id === id))) invalid();
    this.#clock = clock;
    this.#covered = new Set(covered);
  }

  /** First admission or replay; reject tombstoned identifiers before rebuilding
   * any projection. Duplicate live identifiers are conflicts, not updates. */
  admit(input: unknown): boolean {
    gate();
    const row = readFixture(input);
    if (!this.#covered.has(row.store)) invalid();
    if (this.#tombstones.has(row.id)) return false;
    if (this.#primary.has(row.id)) return unavailable();
    this.#primary.set(row.id, snapshot(row));
    this.#index.set(row.id, Object.freeze({ row: snapshot(row), terms: Object.freeze(
      Object.values(row.fields).filter((value): value is string => typeof value === "string")
        .map(value => value.toLowerCase())) }));
    this.#notificationQueue.set(row.id, snapshot(row));
    this.#cache.set(row.id, snapshot(row));
    return true;
  }

  makeExport(bundleId: string, recordIds: readonly string[]): void {
    gate();
    const ids = stringList(recordIds);
    if (!identity(bundleId) || ids.length === 0 || ids.some(id => !identity(id))) invalid();
    if (this.#withdrawnExports.has(bundleId) || this.#exportBundles.has(bundleId)) return unavailable();
    const records: SyntheticRetentionRecord[] = [];
    for (const id of ids) {
      const row = this.#primary.get(id);
      if (!row || this.#tombstones.has(id)) return unavailable();
      records.push(snapshot(row));
    }
    this.#exportBundles.set(bundleId, Object.freeze({ synthetic: true, records: Object.freeze(records) }));
  }

  /** Each route checks the withdrawal fence even if a projection entry remains. */
  read(id: string): SyntheticRetentionRecord | undefined {
    gate();
    return this.#tombstones.has(id) ? undefined : this.#primary.get(id);
  }
  search(query: string): readonly SyntheticRetentionRecord[] {
    gate();
    if (typeof query !== "string" || query.length === 0) return invalid();
    const term = query.toLowerCase();
    return Object.freeze([...this.#index.values()].filter(entry => !this.#tombstones.has(entry.row.id) &&
      entry.terms.some(value => value.includes(term))).map(entry => entry.row));
  }
  notifications(): readonly SyntheticRetentionRecord[] {
    gate();
    return Object.freeze([...this.#notificationQueue.values()].filter(row => !this.#tombstones.has(row.id)));
  }
  readCache(id: string): SyntheticRetentionRecord | undefined {
    gate();
    return this.#tombstones.has(id) ? undefined : this.#cache.get(id);
  }
  readExport(id: string): SyntheticRetentionExport | undefined {
    gate();
    const bundle = this.#exportBundles.get(id);
    if (!bundle || this.#withdrawnExports.has(id) || bundle.records.some(row => this.#tombstones.has(row.id)))
      return undefined;
    return bundle;
  }
  /** Raw container sizes (not filtered by tombstones) prove modeled copies were
   * physically removed, in addition to the visibility tests for every route. */
  viewCounts(): RetentionCascadeCounts {
    gate();
    return Object.freeze({ primary: this.#primary.size, search: this.#index.size,
      notifications: this.#notificationQueue.size, cache: this.#cache.size, exportBundles: this.#exportBundles.size });
  }
  auditLog(): readonly RetentionRun[] {
    gate();
    return Object.freeze([...this.#auditLog]);
  }

  run(mode: RetentionMode): RetentionRun {
    gate();
    if (mode !== "dry-run" && mode !== "apply") return invalid();
    let now: number;
    try { now = this.#clock(); } catch { return invalidClock(); }
    if (!clockTime(now) || now < (this.#auditLog.at(-1)?.at ?? 0)) return invalidClock();

    const eligibleIds = new Set<string>();
    const counts = { examined: 0, eligible: 0, purged: 0, retained: 0, unavailableStores: 0, decisionNeededStores: 0 };
    const stores: RetentionStoreResult[] = [];
    for (const definition of PRIVACY_STORES) {
      const store = definition.id;
      const policy = this.#policies.get(store);
      const policyState = policy?.retain ?? "missing";
      if (policyState === "decision-needed" || definition.disposition !== "purge") counts.decisionNeededStores++;
      if (!policy || !this.#covered.has(store)) {
        counts.unavailableStores++;
        stores.push(Object.freeze({ store, policy: policyState, status: "unavailable",
          unavailableReason: !policy ? "policy-missing" : "store-unavailable",
          examined: null, eligible: null, purged: null, retained: null, reasons: null }));
        continue;
      }
      const reasons = emptyReasons();
      let examined = 0;
      let eligible = 0;
      for (const row of this.#primary.values()) {
        if (row.store !== store) continue;
        examined++;
        const why = reason(row, policy, now);
        if (why !== null) reasons[why]++;
        else {
          eligible++;
          eligibleIds.add(row.id);
        }
      }
      const purged = mode === "apply" ? eligible : 0;
      const retained = examined - eligible;
      counts.examined += examined;
      counts.eligible += eligible;
      counts.purged += purged;
      counts.retained += retained;
      stores.push(Object.freeze({ store, policy: policyState, status:
        policy.retain === "decision-needed" ? "decision-needed" : "evaluated",
        unavailableReason: null, examined, eligible, purged, retained, reasons: Object.freeze(reasons) }));
    }

    // Count actual independent copies selected for removal before any write.
    const cascade = { primary: 0, search: 0, notifications: 0, cache: 0, exportBundles: 0 };
    for (const id of eligibleIds) {
      if (this.#primary.has(id)) cascade.primary++;
      if (this.#index.has(id)) cascade.search++;
      if (this.#notificationQueue.has(id)) cascade.notifications++;
      if (this.#cache.has(id)) cascade.cache++;
    }
    const bundles = [...this.#exportBundles].filter(([, bundle]) =>
      bundle.records.some(row => eligibleIds.has(row.id))).map(([id]) => id);
    cascade.exportBundles = bundles.length;
    if (mode === "apply") {
      // Fence future admission/reads first. A mixed export bundle is revoked
      // entirely; never let a modified bundle masquerade as the original.
      for (const id of eligibleIds) this.#tombstones.add(id);
      for (const id of bundles) this.#withdrawnExports.add(id);
      for (const id of eligibleIds) {
        this.#primary.delete(id);
        this.#index.delete(id);
        this.#notificationQueue.delete(id);
        this.#cache.delete(id);
      }
      for (const id of bundles) this.#exportBundles.delete(id);
    }
    const report: RetentionRun = Object.freeze({ synthetic: true, mode, at: now, stores: Object.freeze(stores),
      counts: Object.freeze(counts), cascade: Object.freeze(cascade) });
    this.#auditLog.push(report);
    return report;
  }
}
