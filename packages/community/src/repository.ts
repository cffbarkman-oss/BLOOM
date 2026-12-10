/** Create-only journal over the shared MIT append-only project repositories. */
import { FileRepository, InMemoryRepository } from "@bark/project";
import type { Repository } from "@bark/project";

export interface JournalRecord { readonly id: string }
export interface CommunityRepository<T extends JournalRecord> {
  append(record: T): void;
  get(id: string): T | undefined;
  /** In append order; snapshots, never mutable references to stored originals. */
  all(): readonly T[];
}

class Journal<T extends JournalRecord> implements CommunityRepository<T> {
  constructor(private readonly records: Repository<T>) {
    this.assertCreateOnly();
  }

  private assertCreateOnly(): void {
    if (this.records.all().some(record => record.version !== 1)) {
      throw new Error("Community journal must contain only initial revisions");
    }
  }

  append(record: T): void {
    this.records.append(record, 0);
  }

  get(id: string): T | undefined {
    return this.records.get(id)?.value;
  }

  all(): readonly T[] {
    return this.records.all().map(record => record.value);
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
