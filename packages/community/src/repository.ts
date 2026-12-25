/** Create-only journal over the shared MIT append-only project repositories. */
import { FileRepository, InMemoryRepository } from "@bark/project";
import type { Repository } from "@bark/project";

export interface JournalRecord { readonly id: string }
export interface CommunityRepository<T extends JournalRecord> {
  append(record: T): void;
  get(id: string): T | undefined;
  /** In append order; snapshots, never mutable references to stored originals. */
  all(): readonly T[];
  /** Optional. The records after the first `count`, detached and in the order of
   * all(), or undefined when the port cannot vouch that those first records are
   * the ones the caller has already read. Callers must then use all(). */
  since?(count: number): readonly T[] | undefined;
}

class Journal<T extends JournalRecord> implements CommunityRepository<T> {
  /** Ids in append order. The wrapped repository is private to this object and
   * create-only, so this list grows on every write and nothing before it changes. */
  private readonly order: string[];

  constructor(private readonly records: Repository<T>) {
    this.order = this.initialIds();
  }

  private initialIds(): string[] {
    const records = this.records.all();
    if (records.some(record => record.version !== 1)) {
      throw new Error("Community journal must contain only initial revisions");
    }
    return records.map(record => record.id);
  }

  append(record: T): void {
    this.order.push(this.records.append(record, 0).id);
  }

  get(id: string): T | undefined {
    return this.records.get(id)?.value;
  }

  all(): readonly T[] {
    return this.records.all().map(record => record.value);
  }

  since(count: number): readonly T[] | undefined {
    // A replaced reader (subclass, proxy, assigned method) is the authority on
    // what the journal contains; this list knows nothing about it.
    if (this.all !== Journal.prototype.all || this.get !== Journal.prototype.get || count > this.order.length) return undefined;
    return this.order.slice(count).map(id => this.records.get(id)!.value);
  }
}

export class InMemoryCommunityRepository<T extends JournalRecord> extends Journal<T> {
  constructor(clock: () => string) {
    super(new InMemoryRepository<T>(clock));
  }
}

/** Local, single-writer storage; inherits strict replay and private file creation. */
export class FileCommunityRepository<T extends JournalRecord> extends Journal<T> {
  constructor(path: string, clock: () => string) {
    super(new FileRepository<T>(path, clock));
  }
}
