# b68-l5-01-watchlist-named-bounded-lists: saved watchlists hold a name and a deletion mark

`PrivateWatchlistStore` in `watchlist.ts` keeps account-scoped lists in a versioned repository, in memory or in one local
file. Two fields of a stored revision are new.

- **`name`** is text typed by the account owner, with at most 64 characters. It can be personal, so it belongs to the subject of
  the list. `exportJson` includes it. A list saved before names existed has no such field.
- **`deleted`** marks the last revision of a deleted list. That revision holds no name and no tokens. It keeps the account
  reference and the list ID, so no later list can take that ID.

**Deleting a list is not an erasure.** Every read and the export leave the list out, but earlier revisions stay in the
repository with their names and tokens. Removing those needs the reviewed purge for this group, which does not exist yet.
Q05 and Q08 stay open.

The fingerprint changes only through the new `WatchlistRefusedError`. It carries one of six fixed reasons and never an
account, a list ID, a name or a token. The store group, its owner scope and its retention key do not change.

| Store group(s) | Reviewed source | Storage-surface fingerprint |
| --- | --- | --- |
| `market-watchlists` | `packages/market/src/watchlist.ts` | `983376c1b9753697-22f98e905749e8b7-2a797442fe23d846-dd803885e9c1bddb` |
