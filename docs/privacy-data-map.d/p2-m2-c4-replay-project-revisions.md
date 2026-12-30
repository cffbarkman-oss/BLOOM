# p2-m2-c4-replay-project-revisions: replay recorded revisions safely

The repository can take revisions that another journal recorded. These have the envelope that it
already stores, and use the same journal lines and file mode. No subject or field is new, and
nothing goes to another file or to a log. So the groups and retention keys still fit.

- `replayRevisions` copies and checks its batch, then stores all of it or nothing. The copy
  lives as long as the call. The planner in `replay-project-revisions.ts` keeps no state.
- `RevisionReplayError` carries a reason, a batch position and the revision ID. That ID holds the
  record ID, which `VersionConflictError` shows too. Neither error holds a record's value.
- `journalBytes` is one number: how many journal bytes this instance has read and written. A
  journal of another size has changed elsewhere, and is not written to.
- The journal is now opened by descriptor, so that a failed write can be cut off again.

| Store group(s) | Reviewed source | Storage-surface fingerprint |
| --- | --- | --- |
| `project, market-watchlists, market-listings, market-search, support` | `packages/project/src/repository.ts` | `74befd30a4c4c517-a639c56256ffaa11-87eddebd3e76a9f2-8bcee0178882dd92` |
