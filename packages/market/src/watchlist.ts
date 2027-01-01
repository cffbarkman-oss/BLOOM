import { FileRepository, InMemoryRepository } from "@bark/project";
import type { AccountReference, ProjectId, Repository, VersionedRecord } from "@bark/project";
import type { Watchlist } from "./routes.js";

/** Limits for one account scope: an account in one mode and, for events, one event.
 * They apply when a write adds something. An older file that is over a
 * limit still opens. Its lists can be renamed, reduced or deleted. */
export const MAX_WATCHLISTS = 20;
export const MAX_WATCHLIST_TOKENS = 50;
export const MAX_WATCHLIST_NAME_LENGTH = 64;

interface WatchlistRecord {
  /** Internal, collision-free storage key; never part of the public list DTO. */
  readonly id: string;
  readonly account: AccountReference;
  readonly watchlistId: string;
  readonly projectIds: readonly ProjectId[];
  /** Absent on an unnamed list, as in every file from before names existed. */
  readonly name?: string;
  /** Marks the last revision of a deleted list. It holds no name or tokens. */
  readonly deleted?: true;
}

/** A list with the version that its next versioned write states. */
export interface SavedWatchlist extends Watchlist {
  /** Null when the list has no name. A label, not a key: two lists may share one. */
  readonly name: string | null;
  /** Grows by one with every stored change and survives a reopen. */
  readonly version: number;
}

export type WatchlistRefusal =
  "already-exists" | "deleted" | "list-limit" | "not-found" | "token-limit" | "version-conflict";

/** A well-formed write that was refused before anything was stored. After a
 * `version-conflict`, read the list again and let the user decide on the new content.
 * The message holds only the reason, no ID or name. */
export class WatchlistRefusedError extends Error {
  override readonly name = "WatchlistRefusedError";
  constructor(readonly reason: WatchlistRefusal) { super("Private watchlist write refused: " + reason); }
}

export interface AccountWatchlists {
  get(id: string): Watchlist | null;
  list(): readonly Watchlist[];
  /** Adding creates the list if absent; repeats are no-ops. One token is merged into the
   * current list, so no version is needed. Refused at a limit and on a deleted list. */
  add(id: string, projectId: ProjectId): Watchlist;
  /** Removing an absent project is a no-op; removing from an absent list returns null. */
  remove(id: string, projectId: ProjectId): Watchlist | null;
  /** One list with its name and version; null if it is absent or deleted. */
  saved(id: string): SavedWatchlist | null;
  /** Every list of this account with name and version, ordered as in `list`. */
  allSaved(): readonly SavedWatchlist[];
  /** A new, empty list at version 1. A deleted list keeps its ID, so that an old
   * alert reference cannot reach another list. Spaces around a name are dropped. */
  create(id: string, name: string): SavedWatchlist;
  /** The writes below are versioned: refused unless `expectedVersion` is the current one.
   * A write that changes nothing stores nothing and keeps the version. */
  rename(id: string, name: string, expectedVersion: number): SavedWatchlist;
  addToken(id: string, projectId: ProjectId, expectedVersion: number): SavedWatchlist;
  removeToken(id: string, projectId: ProjectId, expectedVersion: number): SavedWatchlist;
  /** Hides the list for good. This is no erasure: a file keeps the earlier revisions
   * until the reviewed purge of Q05/Q08 exists. */
  delete(id: string, expectedVersion: number): void;
  /** Local private export only; TODO(Q05/Q08): reviewed export/retention policy and transport. */
  exportJson(): string;
  /** Metadata for a rule bound by the host to this same account scope. Not a delivery instruction. */
  alertReference(id: string): { readonly watchlistId: string } | null;
}

const invalid = (): Error => new TypeError("Invalid private watchlist data");
const validId = (value: unknown): value is string =>
  typeof value === "string" && value.trim().length > 0 && value.length <= 256;
/** Text a list can show as its name. It needs a visible character. Refused are control
 * characters, line breaks, broken surrogates and marks that reorder nearby text. */
const validName = (value: unknown): value is string =>
  typeof value === "string" && value.length <= MAX_WATCHLIST_NAME_LENGTH && value === value.trim() &&
  value.replace(/[\p{Default_Ignorable_Code_Point}\u2800]/gu, "").trim().length > 0 &&
  !/[\p{Cc}\p{Cs}\p{Zl}\p{Zp}\p{Bidi_Control}]/u.test(value);
const compare = (a: string, b: string): number => a < b ? -1 : a > b ? 1 : 0;

/** Check the closed plain-data schema without evaluating property accessors. */
function fields(value: unknown, keys: readonly string[]): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Object.getPrototypeOf(value) !== Object.prototype ||
      Reflect.ownKeys(value).length !== keys.length) throw invalid();
  const entries: [string, unknown][] = [];
  for (const key of keys) {
    const property = Object.getOwnPropertyDescriptor(value, key);
    if (!property?.enumerable || !("value" in property)) throw invalid();
    entries.push([key, property.value]);
  }
  return Object.fromEntries(entries);
}

function accountCopy(value: unknown): AccountReference {
  const mode = typeof value === "object" && value !== null
    ? Object.getOwnPropertyDescriptor(value, "mode")?.value : undefined;
  if (mode === "event") {
    const { id, eventId } = fields(value, ["id", "mode", "eventId"]);
    if (validId(id) && validId(eventId)) return { id, mode, eventId };
  } else if (mode === "paper" || mode === "demo" || mode === "live") {
    const { id } = fields(value, ["id", "mode"]);
    if (validId(id)) return { id, mode };
  }
  throw invalid();
}

function keyFor(account: AccountReference, id: string): string {
  if (!validId(id)) throw invalid();
  return JSON.stringify([account.mode, account.id, account.mode === "event" ? account.eventId : null, id]);
}

/** Rows written before names and deletion existed hold neither optional field. */
function validateRecord(value: unknown): void {
  const optional = ["name", "deleted"].filter(key => typeof value === "object" && value !== null && Object.hasOwn(value, key));
  const { id, account, watchlistId, projectIds, name, deleted } =
    fields(value, ["id", "account", "watchlistId", "projectIds", ...optional]);
  const scope = accountCopy(account);
  if (!validId(watchlistId) || id !== keyFor(scope, watchlistId) || !Array.isArray(projectIds) ||
      Object.getPrototypeOf(projectIds) !== Array.prototype || Reflect.ownKeys(projectIds).length !== projectIds.length + 1) {
    throw invalid();
  }
  if (optional.includes("deleted") ? deleted !== true || optional.length !== 1 || projectIds.length !== 0
    : optional.includes("name") && !validName(name)) throw invalid();
  let previous: string | undefined;
  for (let i = 0; i < projectIds.length; i++) {
    const property = Object.getOwnPropertyDescriptor(projectIds, String(i));
    if (!property?.enumerable || !("value" in property) || !validId(property.value) ||
        (previous !== undefined && compare(previous, property.value) >= 0)) throw invalid();
    previous = property.value;
  }
}

function view(record: WatchlistRecord): Watchlist {
  return { id: record.watchlistId, projectIds: [...record.projectIds] };
}

function savedView({ value, version }: VersionedRecord<WatchlistRecord>): SavedWatchlist {
  return { ...view(value), name: value.name ?? null, version };
}

/** Private local repositories. A trusted host selects the account from its
 * authenticated binding, not a request-body account id or client-selected mode.
 * The returned capability operates only within that account/mode/event partition.
 * This store does not implement authentication, account switching, retention,
 * project admission, or alert delivery. TODO(Q08): production datastore and
 * trusted account/session integration.
 */
export class PrivateWatchlistStore {
  private constructor(private readonly repository: Repository<WatchlistRecord>) {}

  static memory(clock: () => string): PrivateWatchlistStore {
    return new PrivateWatchlistStore(new InMemoryRepository(clock));
  }

  static file(path: string, clock: () => string): PrivateWatchlistStore {
    try {
      const repository = new FileRepository<WatchlistRecord>(path, clock);
      // The generic repository validates its envelope, not this private
      // domain schema. Check all revisions, including superseded rows.
      for (const latest of repository.all()) {
        for (const { value, version } of repository.history(latest.id)) {
          validateRecord(value);
          // Nothing is ever written behind a deletion.
          if (value.deleted && version !== latest.version) throw invalid();
        }
      }
      return new PrivateWatchlistStore(repository);
    } catch {
      // Do not echo private ids, raw records, or file paths in diagnostics.
      throw new Error("Cannot open private watchlist store");
    }
  }

  forAccount(account: AccountReference): AccountWatchlists {
    const scope = accountCopy(account);
    const repository = this.repository;
    /** The latest revision, also when that is a deletion. */
    const latest = (id: string): VersionedRecord<WatchlistRecord> | undefined => repository.get(keyFor(scope, id));
    const live = (id: string): VersionedRecord<WatchlistRecord> | undefined => {
      const current = latest(id);
      return current?.value.deleted ? undefined : current;
    };
    const allLive = (): readonly VersionedRecord<WatchlistRecord>[] => repository.all()
      .filter(({ value }) => !value.deleted && value.id === keyFor(scope, value.watchlistId))
      .sort((a, b) => compare(a.value.watchlistId, b.value.watchlistId));
    const get = (id: string): Watchlist | null => {
      const current = live(id);
      return current === undefined ? null : view(current.value);
    };
    const list = (): readonly Watchlist[] => allLive().map(({ value }) => view(value));
    const saved = (id: string): SavedWatchlist | null => {
      const current = live(id);
      return current === undefined ? null : savedView(current);
    };
    const write = (id: string, version: number, content: Pick<WatchlistRecord, "projectIds" | "name" | "deleted">) => {
      const record: WatchlistRecord = { id: keyFor(scope, id), account: scope, watchlistId: id, ...content };
      validateRecord(record);
      try {
        return repository.append(record, version);
      } catch {
        // The repository publishes a revision only after a successful append.
        throw new Error("Private watchlist write failed");
      }
    };
    const start = (id: string, content: Pick<WatchlistRecord, "projectIds" | "name">) => {
      const current = latest(id);
      if (current !== undefined) throw new WatchlistRefusedError(current.value.deleted ? "deleted" : "already-exists");
      if (allLive().length >= MAX_WATCHLISTS) throw new WatchlistRefusedError("list-limit");
      return write(id, 0, content);
    };
    /** The revision a versioned write builds on, or a refusal. */
    const expected = (id: string, expectedVersion: number): VersionedRecord<WatchlistRecord> => {
      if (!Number.isSafeInteger(expectedVersion) || expectedVersion < 1) throw invalid();
      const current = latest(id);
      if (current === undefined) throw new WatchlistRefusedError("not-found");
      if (current.value.deleted) throw new WatchlistRefusedError("deleted");
      if (current.version !== expectedVersion) throw new WatchlistRefusedError("version-conflict");
      return current;
    };
    const change = (current: VersionedRecord<WatchlistRecord>, projectId: ProjectId, add: boolean) => {
      const { watchlistId, name, projectIds: previous } = current.value;
      if (previous.includes(projectId) === add) return current;
      if (add && previous.length >= MAX_WATCHLIST_TOKENS) throw new WatchlistRefusedError("token-limit");
      const projectIds = (add ? [...previous, projectId] : previous.filter(project => project !== projectId)).sort(compare);
      return write(watchlistId, current.version, { projectIds, ...(name === undefined ? {} : { name }) });
    };
    const token = (value: ProjectId): ProjectId => {
      if (!validId(value)) throw invalid();
      return value;
    };
    const label = (value: string): string => {
      const name: unknown = typeof value === "string" ? value.trim() : value;
      if (!validName(name)) throw invalid();
      return name;
    };
    return Object.freeze({
      get,
      list,
      add: (id: string, projectId: ProjectId) => {
        const added = token(projectId), current = live(id);
        return view((current === undefined ? start(id, { projectIds: [added] }) : change(current, added, true)).value);
      },
      remove: (id: string, projectId: ProjectId) => {
        const removed = token(projectId), current = live(id);
        return current === undefined ? null : view(change(current, removed, false).value);
      },
      saved,
      allSaved: () => allLive().map(savedView),
      create: (id: string, name: string) => savedView(start(id, { projectIds: [], name: label(name) })),
      rename: (id: string, name: string, expectedVersion: number) => {
        const next = label(name), current = expected(id, expectedVersion);
        return savedView(current.value.name === next ? current
          : write(id, current.version, { projectIds: current.value.projectIds, name: next }));
      },
      addToken: (id: string, projectId: ProjectId, expectedVersion: number) => {
        const added = token(projectId);
        return savedView(change(expected(id, expectedVersion), added, true));
      },
      removeToken: (id: string, projectId: ProjectId, expectedVersion: number) => {
        const removed = token(projectId);
        return savedView(change(expected(id, expectedVersion), removed, false));
      },
      delete: (id: string, expectedVersion: number) => {
        write(id, expected(id, expectedVersion).version, { projectIds: [], deleted: true });
      },
      // An unnamed list keeps the shape it had before names existed.
      exportJson: () => JSON.stringify({ account: scope, watchlists: allLive().map(({ value }) => {
        const { id, projectIds } = view(value);
        return { id, ...(value.name === undefined ? {} : { name: value.name }), projectIds };
      }) }),
      alertReference: (id: string) => get(id) === null ? null : { watchlistId: id },
    });
  }
}
