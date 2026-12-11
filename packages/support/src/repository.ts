/** Internal journal adapter: one immutable entry per revision of a stable case ID. */
import { FileRepository, InMemoryRepository } from "@bark/project";
import type { Repository } from "@bark/project";

export type RepositoryClock = () => string;
interface JournalRecord<T> {
  readonly id: string;
  readonly entry: T;
}

/** Reuses the MIT project store's optimistic revisions and defensive snapshots.
 * The public domain repository adds validation before calling this adapter.
 */
export class CaseJournal<T extends { readonly caseId: string }> {
  constructor(private readonly records: Repository<JournalRecord<T>>) {}

  append(entry: T, expectedVersion: number): void {
    this.records.append({ id: entry.caseId, entry }, expectedVersion);
  }

  history(caseId: string): readonly T[] {
    return this.records.history(caseId).map(record => {
      if (record.value.entry.caseId !== caseId) throw new Error("Invalid case journal");
      return record.value.entry;
    });
  }

  caseIds(): readonly string[] {
    return this.records.all().map(record => record.id);
  }
}

export function memoryJournal<T extends { readonly caseId: string }>(clock: RepositoryClock): CaseJournal<T> {
  return new CaseJournal(new InMemoryRepository<JournalRecord<T>>(clock));
}

/** Local single-writer journal; production database/hosting is undecided (Q08). */
export function fileJournal<T extends { readonly caseId: string }>(path: string, clock: RepositoryClock): CaseJournal<T> {
  return new CaseJournal(new FileRepository<JournalRecord<T>>(path, clock));
}
