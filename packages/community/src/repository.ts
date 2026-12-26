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
   * all(). Undefined unless the port can vouch that the caller has read exactly
   * those first records: the last had id `last`, and `all`, the reader the
   * caller sees on this port, is the port's own. Callers must then use all(). */
  since?(count: number, last: string, all: () => readonly T[]): readonly T[] | undefined;
}

class Journal<T extends JournalRecord> implements CommunityRepository<T> {
  /** Ids in append order. The wrapped repository is private to this object and
   * create-only, so this list grows on every write and nothing before it changes. */
  private readonly order: string[];

  constructor(private readonly records: Repository<T> & { readonly size: number }) {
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

  since(count: number, last: string, all: () => readonly T[]): readonly T[] | undefined {
    // A replaced reader (subclass, proxy, assigned method) is the authority on
    // what the journal contains; this list knows nothing about it. The store
    // counts its own records, so a write this list missed shows here too.
    if (all !== Journal.prototype.all || this.order.length !== this.records.size ||
        (count > 0 && this.order[count - 1] !== last)) return undefined;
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
