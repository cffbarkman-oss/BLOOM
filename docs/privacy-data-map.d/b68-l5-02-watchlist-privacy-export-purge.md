# b68-l5-02-watchlist-privacy-export-purge: saved watchlists can be exported and purged

`PrivateWatchlistStore` in `watchlist.ts` keeps the lists of each account in a versioned repository. It lives in memory or
in one local file. Until now that file kept removed tokens and deleted lists forever. The new adapter in
`watchlist-privacy.ts` lets `PrivacyRequests` handle this group. Its subject is the account ID, in every mode and event.

- **Export** returns all stored revisions of that account. Removed tokens and deleted lists are included. A list name is
  free text that may identify someone else. So the adapter withholds it, and `nameStatus` says so.
- **Tombstone** stores a deletion for every live list. The lists stay hidden after a restart, and the data is still there.
- **Purge** drops every revision of the account. Other accounts keep their revisions, versions and times.

**New state in the store:**

- `closed` holds the account IDs of deletions in this process. It refuses later writes for them. It is never stored: a
  stored mark would name the account after its purge. A durable fence against restored data needs Q08.
- `path` and `loaded` let the store read the file again after a rewrite, so that erased data is not served from memory.
- `<file>.rewrite` is a temporary copy next to the file, for its owner only. It replaces the file by a rename once it is complete,
  checked and synced. A crash can leave this copy behind. The next purge removes it, whichever account it is for.

**Out of reach:** backups, unused disk blocks, the legacy `WatchlistStore` and the SQL tables.
Retention, the disclosure of names and the approval for real data stay open in Q05 and Q08. Without a host that supplies retention
facts, a hold counts as unknown and nothing is purged.

The store group, its owner scope, disposition and retention key do not change. The adapter itself holds no state.

| Store group(s) | Reviewed source | Storage-surface fingerprint |
| --- | --- | --- |
| `market-watchlists` | `packages/market/src/watchlist.ts` | `33ed86367c5356f9-fe802fe541aa6d91-216ba0807afe9994-fa676f4f188f002d` |
