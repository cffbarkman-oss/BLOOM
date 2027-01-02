import {
  requireReconCompliance, type PrivacyExportRow, type PrivacyRetentionFacts, type PrivacyStorePort,
} from "@bark/compliance";
import { PrivateWatchlistStore } from "./watchlist.js";

type ListHistory = ReturnType<PrivateWatchlistStore["accountHistory"]>[number];

/** One row per stored revision and one per time that a token was on the list. So the rows grow
 * with the number of changes, not with changes times tokens. */
function listRows(subject: string, history: ListHistory): PrivacyExportRow[] {
  const row = (values: Readonly<Record<string, string | number | boolean | null>>, name?: string): PrivacyExportRow => ({
    fields: [
      ...Object.entries(values).map(([field, value]) => ({ name: field, value, subject, disclosure: "subject-only" as const })),
      // Free text can identify someone else, so the port contract withholds it. `nameStatus` says so.
      ...(name === undefined ? [] : [{ name: "name", value: name, subject, disclosure: "withhold" as const }]),
    ],
  });
  return history.flatMap(({ value, version, recordedAt }, index) => {
    const { account, watchlistId, projectIds, name, deleted } = value;
    const list = {
      synthetic: true, mode: account.mode, eventId: account.mode === "event" ? account.eventId : null, watchlistId,
    };
    const revision = row({
      ...list, record: "revision", version, recordedAt, tokenCount: projectIds.length,
      status: index < history.length - 1 ? "superseded" : deleted ? "deleted" : "current",
      nameStatus: name === undefined ? "none" : "withheld",
    }, name);
    const added = projectIds.filter(projectId => !history[index - 1]?.value.projectIds.includes(projectId));
    return [revision, ...added.map(projectId => {
      let next = index + 1;
      while (history[next]?.value.projectIds.includes(projectId)) next++;
      const removal = history[next];
      return row({
        ...list, record: "token", projectId, status: removal === undefined ? "saved" : "removed",
        addedVersion: version, addedAt: recordedAt,
        removedVersion: removal?.version ?? null, removedAt: removal?.recordedAt ?? null,
      });
    })];
  });
}

/** The privacy adapter of the saved watchlists, for `PrivacyRequests`. The subject is the account ID, in every
 * mode and event.
 *
 * - **Export** holds everything stored, with removed tokens and deleted lists. A list name is withheld.
 * - **Tombstone** stores a deletion for every list. They stay hidden after a restart.
 * - **Purge** then drops every revision of the account. A crash leaves the old or the new file whole.
 *
 * The host supplies the retention facts; without them a hold counts as unknown. Tombstone and purge each read the
 * hold again, and only an explicit `false` lets them pass.
 *
 * TODO(Q05/Q08): nobody has decided on retention, the disclosure of names, backups or a durable fence
 * against restored data. Until then this stays synthetic. The legacy `WatchlistStore` and the SQL tables are not covered. */
export function watchlistPrivacyPort(
  store: PrivateWatchlistStore,
  retentionFacts: (subject: string) => PrivacyRetentionFacts = () => ({ triggerAt: null, hold: "unknown" }),
): PrivacyStorePort {
  requireReconCompliance("privacy");
  if (!(store instanceof PrivateWatchlistStore) || typeof retentionFacts !== "function") {
    throw new TypeError("Invalid private watchlist privacy adapter");
  }
  const facts = (subject: string): PrivacyRetentionFacts => {
    requireReconCompliance("privacy");
    const { triggerAt, hold } = retentionFacts(subject);
    return Object.freeze({ triggerAt, hold });
  };
  const requireNoHold = (subject: string): void => {
    if (facts(subject).hold !== false) throw new Error("A hold on this private watchlist account is not ruled out");
  };
  // The store checks the privacy gate itself, right before it reads or changes anything.
  return Object.freeze({
    synthetic: true as const,
    id: "market-watchlists",
    exportRows: (subject: string) => store.accountHistory(subject).flatMap(history => listRows(subject, history)),
    retentionFacts: facts,
    tombstone: (subject: string) => {
      requireNoHold(subject);
      store.closeAccount(subject);
    },
    purge: (subject: string) => {
      requireNoHold(subject);
      store.eraseAccount(subject);
    },
    pseudonymize: () => {
      requireReconCompliance("privacy");
      throw new Error("Private watchlists are purged, never kept under a pseudonym");
    },
  });
}
