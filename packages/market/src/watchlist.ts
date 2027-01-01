import { closeSync, existsSync, fsyncSync, openSync, realpathSync, renameSync, rmSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { requireReconCompliance } from "@bark/compliance";
import { FileRepository, InMemoryRepository, MAX_REPLAY_REVISIONS } from "@bark/project";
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

/** `account-deletion`: a privacy request is deleting this account, or has deleted it, and no
 * write in this process may bring its lists back. */
export type WatchlistRefusal =
  "account-deletion" | "already-exists" | "deleted" | "list-limit" | "not-found" | "token-limit" | "version-conflict";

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
  /** Hides the list for good. This is no erasure. Earlier revisions stay stored
   * until a privacy request purges the account. */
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

/** Every stored revision, oldest first within each list. Lists keep the order of their first revision. */
function revisionsOf(repository: Repository<WatchlistRecord>): VersionedRecord<WatchlistRecord>[] {
  return repository.all().flatMap(({ id }) => repository.history(id));
}

function fill<R extends InMemoryRepository<WatchlistRecord>>(
  repository: R, revisions: readonly VersionedRecord<WatchlistRecord>[],
): R {
  for (let at = 0; at < revisions.length; at += MAX_REPLAY_REVISIONS) {
    repository.replayRevisions(revisions.slice(at, at + MAX_REPLAY_REVISIONS));
  }
  return repository;
}

/** The file as it is on disk, with every revision checked. */
function openChecked(path: string, clock: () => string): FileRepository<WatchlistRecord> {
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
    return repository;
  } catch {
    // Do not echo private ids, raw records, or file paths in diagnostics.
    throw new Error("Cannot open private watchlist store");
  }
}

function sync(path: string): void {
  const entry = openSync(path, "r");
  try {
    fsyncSync(entry);
  } finally {
    closeSync(entry);
  }
}

/** Puts a file with exactly these revisions in the place of the old one. The new file is complete,
 * checked and on disk before the rename, so a crash at any point leaves one of the two files whole. */
function replaceFile(path: string, clock: () => string, revisions: readonly VersionedRecord<WatchlistRecord>[]): void {
  // Behind a link the old data would survive if only the link were replaced.
  const target = realpathSync(path);
  // One fixed name: a crash can leave a copy of private data here, and the next rewrite removes it.
  // "wx" creates a new owner-only file and follows nothing that appears at this name meanwhile.
  const staged = target + ".rewrite";
  rmSync(staged, { force: true });
  closeSync(openSync(staged, "wx", 0o600));
  try {
    fill(new FileRepository<WatchlistRecord>(staged, clock), revisions);
    openChecked(staged, clock);
    sync(staged);
    renameSync(staged, target);
  } catch (error) {
    rmSync(staged, { force: true });
    throw error;
  }
  // If only this fails, the new file is already in place. The caller must still run the rewrite again.
  sync(dirname(target));
}

/** Private local repositories. A trusted host selects the account from its
 * authenticated binding, not a request-body account id or client-selected mode.
 * The returned capability operates only within that account/mode/event partition.
 * This store does not implement authentication, account switching, retention,
 * project admission, or alert delivery. TODO(Q08): production datastore and
 * trusted account/session integration.
 */
export class PrivateWatchlistStore {
  /** Accounts that a privacy request is deleting or has deleted. Kept in this process only:
   * a stored mark would name the account after its purge. */
  private readonly closed = new Set<string>();

  private constructor(
    private readonly clock: () => string,
    /** Absent for a store in memory. */
    private readonly path: string | undefined,
    /** Undefined after a rewrite of the file, until the next use reads it again. */
    private loaded: Repository<WatchlistRecord> | undefined,
  ) {}

  static memory(clock: () => string): PrivateWatchlistStore {
    return new PrivateWatchlistStore(clock, undefined, new InMemoryRepository(clock));
  }

  static file(path: string, clock: () => string): PrivateWatchlistStore {
    // Like the repository, keep to one file even if the working directory changes.
    const file = resolve(path);
    return new PrivateWatchlistStore(clock, file, openChecked(file, clock));
  }

  private get repository(): Repository<WatchlistRecord> {
    // Only a store with a file is ever without loaded records.
    return this.loaded ??= openChecked(this.path!, this.clock);
  }

  /** For a privacy export: all that is stored for this account ID, in every mode and event.
   * One array per list, oldest revision first. Removed tokens and deleted lists are included. */
  accountHistory(accountId: string): readonly (readonly VersionedRecord<WatchlistRecord>[])[] {
    requireReconCompliance("privacy");
    if (!validId(accountId)) throw invalid();
    const history = this.repository.all().filter(({ value }) => value.account.id === accountId)
      .map(({ id }) => this.repository.history(id));
    // Neither an empty answer nor hidden lists would be the truth between the two steps of a deletion.
    if (history.length > 0 && this.closed.has(accountId)) throw new Error("Private watchlist deletion is not finished");
    return history;
  }

  /** First step of a privacy deletion. Deletes every list of this account ID and refuses later writes.
   * The deletions are stored, so a restart keeps the lists hidden. The data is still there.
   * Use `watchlistPrivacyPort`, which checks for a hold first. */
  closeAccount(accountId: string): void {
    requireReconCompliance("privacy");
    if (!validId(accountId)) throw invalid();
    // Caller code, so it runs before the records are read.
    const recordedAt = this.clock();
    this.rewrite(current => {
      const live = current.all().filter(({ value }) => value.account.id === accountId && !value.deleted);
      return live.length === 0 ? null : [...revisionsOf(current), ...live.map(({ id, version, value }) => ({
        id, version: version + 1, revisionId: JSON.stringify([id, version + 1]), recordedAt,
        value: { id, account: value.account, watchlistId: value.watchlistId, projectIds: [], deleted: true } as const,
      }))];
    });
    this.closed.add(accountId);
  }

  /** Second step. Drops every stored revision of this account ID, in every mode and event. Revisions of
   * other accounts keep their versions and times. This always rewrites. So a repeat finishes an earlier
   * attempt and removes what a crash left behind. Backups and unused disk blocks are out of its reach (Q08). */
  eraseAccount(accountId: string): void {
    requireReconCompliance("privacy");
    if (!this.closed.has(accountId)) throw new Error("Private watchlist purge needs a tombstone first");
    this.rewrite(current => revisionsOf(current).filter(({ value }) => value.account.id !== accountId));
  }

  /** Exchanges all records at once. `edit` sees the file as it is on disk now, which can hold more than
   * this instance has read. Null means that nothing has to change. */
  private rewrite(edit: (current: Repository<WatchlistRecord>) => readonly VersionedRecord<WatchlistRecord>[] | null): void {
    const { path, clock } = this;
    const revisions = edit(path === undefined ? this.repository : openChecked(path, clock));
    if (revisions === null) return;
    try {
      if (path === undefined) this.loaded = fill(new InMemoryRepository(clock), revisions);
      // Without a file there is nothing on disk to replace.
      else if (existsSync(path)) replaceFile(path, clock, revisions);
    } catch {
      throw new Error("Private watchlist rewrite failed");
    } finally {
      // Old or new, the next use reads the file that is in place. Erased data is not served from memory.
      if (path !== undefined) this.loaded = undefined;
    }
  }

  forAccount(account: AccountReference): AccountWatchlists {
    const scope = accountCopy(account);
    /** The latest revision, also when that is a deletion. */
    const latest = (id: string): VersionedRecord<WatchlistRecord> | undefined => this.repository.get(keyFor(scope, id));
    const live = (id: string): VersionedRecord<WatchlistRecord> | undefined => {
      const current = latest(id);
      return current?.value.deleted ? undefined : current;
    };
    const allLive = (): readonly VersionedRecord<WatchlistRecord>[] => this.repository.all()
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
      if (this.closed.has(scope.id)) throw new WatchlistRefusedError("account-deletion");
      try {
        return this.repository.append(record, version);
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
