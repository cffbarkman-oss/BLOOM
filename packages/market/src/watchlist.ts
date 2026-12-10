import { FileRepository, InMemoryRepository } from "@bark/project";
import type { AccountReference, ProjectId, Repository } from "@bark/project";
import type { Watchlist } from "./routes.js";

interface WatchlistRecord {
  /** Internal, collision-free storage key; never part of the public list DTO. */
  readonly id: string;
  readonly account: AccountReference;
  readonly watchlistId: string;
  readonly projectIds: readonly ProjectId[];
}

export interface AccountWatchlists {
  get(id: string): Watchlist | null;
  list(): readonly Watchlist[];
  /** Adding creates the list if absent; repeats are no-ops. */
  add(id: string, projectId: ProjectId): Watchlist;
  /** Removing an absent project is a no-op; removing from an absent list returns null. */
  remove(id: string, projectId: ProjectId): Watchlist | null;
  /** Local private export only; TODO(Q05/Q08): reviewed export/retention policy and transport. */
  exportJson(): string;
  /** Metadata for a rule bound by the host to this same account scope. Not a delivery instruction. */
  alertReference(id: string): { readonly watchlistId: string } | null;
}

const invalid = (): Error => new TypeError("Invalid private watchlist data");
const validId = (value: unknown): value is string =>
  typeof value === "string" && value.trim().length > 0 && value.length <= 256;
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

function validateRecord(value: unknown): void {
  const { id, account, watchlistId, projectIds } = fields(value, ["id", "account", "watchlistId", "projectIds"]);
  const scope = accountCopy(account);
  if (!validId(watchlistId) || id !== keyFor(scope, watchlistId) || !Array.isArray(projectIds) ||
      Object.getPrototypeOf(projectIds) !== Array.prototype || Reflect.ownKeys(projectIds).length !== projectIds.length + 1) {
    throw invalid();
  }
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
        for (const revision of repository.history(latest.id)) validateRecord(revision.value);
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
    const get = (id: string): Watchlist | null => {
      const current = repository.get(keyFor(scope, id));
      return current === undefined ? null : view(current.value);
    };
    const list = (): readonly Watchlist[] => repository.all()
      .filter(({ value }) => value.id === keyFor(scope, value.watchlistId))
      .map(({ value }) => view(value))
      .sort((a, b) => compare(a.id, b.id));
    const change = (id: string, projectId: ProjectId, add: boolean): Watchlist | null => {
      if (!validId(projectId)) throw invalid();
      const key = keyFor(scope, id);
      const current = repository.get(key);
      if (current === undefined && !add) return null;
      const previous = current?.value.projectIds ?? [];
      const present = previous.includes(projectId);
      if (current !== undefined && present === add) return view(current.value);
      const projectIds = (add ? [...previous, projectId] : previous.filter(project => project !== projectId)).sort(compare);
      const record: WatchlistRecord = { id: key, account: scope, watchlistId: id, projectIds };
      validateRecord(record);
      try {
        return view(repository.append(record, current?.version ?? 0).value);
      } catch {
        // The repository publishes a revision only after a successful append.
        throw new Error("Private watchlist write failed");
      }
    };
    return Object.freeze({
      get,
      list,
      add: (id: string, projectId: ProjectId) => change(id, projectId, true)!,
      remove: (id: string, projectId: ProjectId) => change(id, projectId, false),
      exportJson: () => JSON.stringify({ account: scope, watchlists: list() }),
      alertReference: (id: string) => get(id) === null ? null : { watchlistId: id },
    });
  }
}
