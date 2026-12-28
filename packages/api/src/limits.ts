/**
 * Local rate budgets. All times are nonnegative integer Unix seconds. The
 * store serializes the read/refill/spend operation, so concurrent callers
 * cannot each spend the same token. Identities are verified host IDs, never
 * presented credentials, IP addresses, URL parameters or query strings.
 */
import { closeSync, fsyncSync, mkdtempSync, openSync, readFileSync, renameSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

export interface LimitClock { now(): number }

export interface BucketPolicy {
  readonly max: number;
  readonly windowSeconds: number;
  /** Discrete refills retain legacy HTTP quotas; continuous is a token bucket. */
  readonly refill?: "continuous" | "window";
}

export type BucketSubject =
  | { readonly kind: "principal" | "key" | "ip-hash"; readonly id: string }
  | { readonly kind: "anonymous" | "global" };

export interface BucketKey {
  /** Canonical method + route template (or an explicit internal budget name). */
  readonly route: string;
  readonly subject: BucketSubject;
}

export interface BucketDecision {
  readonly allowed: boolean;
  readonly limit: number;
  readonly remaining: number;
  /** Absolute time at which an unused bucket would next be full. */
  readonly resetAt: number;
  /** Whole seconds until a denied request can next spend one token. */
  readonly retryAfterSeconds: number;
}

/** Each token costs windowSeconds units; a second refills max units. */
export interface BucketState {
  readonly max: number;
  readonly windowSeconds: number;
  readonly refill: "continuous" | "window";
  readonly units: number;
  readonly lastAt: number;
  readonly resetAt: number;
}

type Update<T> = (state: BucketState | undefined, effectiveAt: number) => { state: BucketState; result: T };

/** Trusted storage port. Operations are synchronous, atomic and fail closed. */
export interface BucketStore {
  update<T>(key: string, now: number, operation: Update<T>): T;
  /** Discard only fully replenished buckets, preserving the clock high-water mark. */
  prune(now: number): number;
}

interface Snapshot {
  observedAt: number;
  buckets: Map<string, BucketState>;
}

function integer(value: unknown, minimum = 0): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= minimum;
}
function checkedTime(now: number): number {
  if (!integer(now)) throw new RangeError("Invalid limit clock");
  return now;
}
function addTime(now: number, seconds: number): number {
  return checkedTime(now + seconds);
}
function capacity(policy: Pick<BucketPolicy, "max" | "windowSeconds">): number {
  if (!integer(policy.max, 1) || !integer(policy.windowSeconds, 1) ||
      !integer(policy.max * policy.windowSeconds, 1)) throw new RangeError("Invalid bucket policy");
  return policy.max * policy.windowSeconds;
}
function checkedPolicy(policy: BucketPolicy): Required<BucketPolicy> {
  capacity(policy);
  const refill = policy.refill ?? "continuous";
  if (refill !== "continuous" && refill !== "window") throw new RangeError("Invalid bucket refill");
  return { max: policy.max, windowSeconds: policy.windowSeconds, refill };
}
function validString(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= 1024 && !/[\u0000-\u001f\u007f-\u009f]/u.test(value);
}
function serializeKey(key: BucketKey): string {
  if (!validString(key.route)) throw new RangeError("Invalid bucket route");
  const subject = key.subject;
  switch (subject.kind) {
    case "principal":
    case "key":
      if (!validString(subject.id)) throw new RangeError("Invalid bucket identity");
      return JSON.stringify([key.route, subject.kind, subject.id]);
    case "ip-hash":
      if (typeof subject.id !== "string" || !/^[0-9a-f]{64}$/.test(subject.id))
        throw new RangeError("Invalid IP digest");
      return JSON.stringify([key.route, subject.kind, subject.id]);
    case "anonymous":
    case "global":
      return JSON.stringify([key.route, subject.kind]);
    default: throw new RangeError("Invalid bucket subject");
  }
}
function validateSerializedKey(raw: unknown): asserts raw is string {
  if (typeof raw !== "string") throw new Error("Invalid stored bucket key");
  const tuple: unknown = JSON.parse(raw);
  if (!Array.isArray(tuple)) throw new Error("Invalid stored bucket key");
  const [route, kind, id] = tuple;
  const expected = kind === "anonymous" || kind === "global"
    ? serializeKey({ route, subject: { kind } })
    : serializeKey({ route, subject: { kind, id } });
  if (raw !== expected) throw new Error("Invalid stored bucket key");
}
function exact(value: unknown, keys: readonly string[]): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value) &&
    Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
}
function validState(raw: unknown, observedAt: number): raw is BucketState {
  if (!exact(raw, ["max", "windowSeconds", "refill", "units", "lastAt", "resetAt"]) ||
      !integer(raw.max, 1) || !integer(raw.windowSeconds, 1) ||
      (raw.refill !== "continuous" && raw.refill !== "window") ||
      !integer(raw.units) || !integer(raw.lastAt) || raw.lastAt > observedAt ||
      !integer(raw.resetAt) || raw.resetAt < raw.lastAt) return false;
  const full = raw.max * raw.windowSeconds;
  if (!integer(full, 1) || raw.units > full) return false;
  const delay = raw.resetAt - raw.lastAt;
  return raw.refill === "window"
    ? raw.units % raw.windowSeconds === 0 && delay > 0 && delay <= raw.windowSeconds
    : delay === Math.ceil((full - raw.units) / raw.max);
}
function updateSnapshot<T>(snapshot: Snapshot, key: string, now: number, operation: Update<T>): T {
  validateSerializedKey(key);
  const effectiveAt = Math.max(checkedTime(now), snapshot.observedAt);
  const { state, result } = operation(snapshot.buckets.get(key), effectiveAt);
  if (!validState(state, effectiveAt) || state.lastAt !== effectiveAt) throw new Error("Invalid bucket state");
  snapshot.buckets.set(key, Object.freeze({ ...state }));
  snapshot.observedAt = effectiveAt;
  return result;
}
function pruneSnapshot(snapshot: Snapshot, now: number): number {
  const at = Math.max(checkedTime(now), snapshot.observedAt);
  let removed = 0;
  for (const [key, state] of snapshot.buckets) {
    if (at >= state.resetAt) {
      snapshot.buckets.delete(key);
      removed++;
    }
  }
  snapshot.observedAt = at;
  return removed;
}

/** One synchronous writer in the current process. */
export class InMemoryBucketStore implements BucketStore {
  private readonly snapshot: Snapshot = { observedAt: 0, buckets: new Map() };
  private busy = false;
  private transaction<T>(operation: () => T): T {
    if (this.busy) throw new Error("Bucket store transaction is already active");
    this.busy = true;
    try { return operation(); } finally { this.busy = false; }
  }
  update<T>(key: string, now: number, operation: Update<T>): T {
    return this.transaction(() => updateSnapshot(this.snapshot, key, now, operation));
  }
  prune(now: number): number {
    return this.transaction(() => pruneSnapshot(this.snapshot, now));
  }
}

function readSnapshot(path: string): Snapshot {
  let text: string;
  try { text = readFileSync(path, "utf8"); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return { observedAt: 0, buckets: new Map() };
    throw error;
  }
  const raw: unknown = JSON.parse(text);
  if (!exact(raw, ["version", "observedAt", "buckets"]) || raw.version !== 1 ||
      !integer(raw.observedAt) || !Array.isArray(raw.buckets)) throw new Error("Invalid bucket store");
  const buckets = new Map<string, BucketState>();
  for (const row of raw.buckets) {
    if (!Array.isArray(row) || row.length !== 2 || !validState(row[1], raw.observedAt))
      throw new Error("Invalid stored bucket");
    const [key, state] = row;
    validateSerializedKey(key);
    if (buckets.has(key)) throw new Error("Duplicate stored bucket");
    buckets.set(key, Object.freeze(state));
  }
  return { observedAt: raw.observedAt, buckets };
}
function writeSnapshot(path: string, snapshot: Snapshot): void {
  const parent = dirname(path);
  const temporary = mkdtempSync(join(parent, ".buckets-"));
  try {
    const candidate = join(temporary, "state.json");
    const fd = openSync(candidate, "wx", 0o600);
    try {
      writeFileSync(fd, JSON.stringify({ version: 1, observedAt: snapshot.observedAt, buckets: [...snapshot.buckets] }));
      fsyncSync(fd);
    } finally { closeSync(fd); }
    renameSync(candidate, path);
    const directory = openSync(parent, "r");
    try { fsyncSync(directory); } finally { closeSync(directory); }
  } finally { rmSync(temporary, { recursive: true, force: true }); }
}

/**
 * Local file-backed storage. All writers must use this store and the same
 * canonical host path on a filesystem supporting exclusive create and
 * atomic rename. Contention fails closed rather than permitting a stale
 * spend. An interrupted writer may leave a lock; only an operator who has
 * confirmed no active writers may remove it. Not a distributed store.
 */
export class FileBucketStore implements BucketStore {
  private readonly path: string;
  constructor(path: string) { this.path = resolve(path); }
  private transaction<T>(operation: (snapshot: Snapshot) => T): T {
    const lock = this.path + ".lock";
    // No timeout or expiry: a paused writer must never lose its lock.
    const fd = openSync(lock, "wx", 0o600);
    try {
      const snapshot = readSnapshot(this.path);
      const result = operation(snapshot);
      writeSnapshot(this.path, snapshot);
      return result;
    } finally {
      try { closeSync(fd); } finally { unlinkSync(lock); }
    }
  }
  update<T>(key: string, now: number, operation: Update<T>): T {
    return this.transaction(snapshot => updateSnapshot(snapshot, key, now, operation));
  }
  prune(now: number): number {
    return this.transaction(snapshot => pruneSnapshot(snapshot, now));
  }
}

function refill(state: BucketState | undefined, policy: Required<BucketPolicy>, at: number): BucketState {
  const full = capacity(policy);
  if (!state || at >= state.resetAt) {
    const resetAt = policy.refill === "window" ? addTime(at, policy.windowSeconds) : at;
    return { ...policy, units: full, lastAt: at, resetAt };
  }
  // Only a live bucket holds spend that a changed policy could reset or reprice.
  // An expired one is full again, and prune deletes it under the same condition.
  if (state.max !== policy.max || state.windowSeconds !== policy.windowSeconds || state.refill !== policy.refill)
    throw new Error("Bucket policy changed; use a reviewed store migration");
  if (policy.refill === "window") return { ...state, lastAt: at };
  // Before resetAt, this product is bounded by the unfilled capacity.
  const units = Math.min(full, state.units + (at - state.lastAt) * policy.max);
  return { ...state, units, lastAt: at };
}

/** Uses integer token units and a store-owned monotonic clock high-water mark. */
export class TokenBucketService {
  constructor(
    private readonly store: BucketStore = new InMemoryBucketStore(),
    private readonly clock: LimitClock = { now: () => Math.floor(Date.now() / 1000) },
  ) {}

  prime(key: BucketKey, policy: BucketPolicy, now = this.clock.now()): void {
    const normalized = checkedPolicy(policy);
    this.store.update(serializeKey(key), now, (state, at) => ({ state: refill(state, normalized, at), result: undefined }));
  }

  consume(key: BucketKey, policy: BucketPolicy, now = this.clock.now()): BucketDecision {
    const normalized = checkedPolicy(policy);
    return this.store.update(serializeKey(key), now, (previous, at) => {
      const state = refill(previous, normalized, at);
      const allowed = state.units >= state.windowSeconds;
      const units = allowed ? state.units - state.windowSeconds : state.units;
      const resetAt = state.refill === "window" ? state.resetAt :
        addTime(at, Math.ceil((capacity(state) - units) / state.max));
      const retryAt = state.refill === "window" ? resetAt :
        addTime(at, Math.ceil(Math.max(0, state.windowSeconds - units) / state.max));
      return {
        state: { ...state, units, resetAt },
        result: {
          allowed, limit: state.max, remaining: Math.floor(units / state.windowSeconds), resetAt,
          retryAfterSeconds: allowed ? 0 : retryAt - now,
        },
      };
    });
  }

  prune(now = this.clock.now()): number { return this.store.prune(now); }
}

/**
 * Replay tokens already spent by accepted domain records. Each token returns
 * exactly one window after it was spent. This retains rolling-window social
 * limits, including on restart, without charging failed writes or retries.
 */
export function rollingBudget(
  policy: Pick<BucketPolicy, "max" | "windowSeconds">, acceptedTimes: readonly number[], now: number,
): { allowed: boolean; retryAfterSeconds: number } {
  if (!integer(policy.max, 1) || !integer(policy.windowSeconds, 1)) throw new RangeError("Invalid rolling budget");
  checkedTime(now);
  const live = acceptedTimes.filter(at => {
    if (!integer(at) || at > now) throw new RangeError("Invalid accepted timestamp");
    return now - at < policy.windowSeconds;
  });
  if (live.length < policy.max) return { allowed: true, retryAfterSeconds: 0 };
  live.sort((a, b) => a - b);
  const next = live[live.length - policy.max]!;
  return { allowed: false, retryAfterSeconds: policy.windowSeconds - (now - next) };
}
