# perf-market-listing-rows: validate listing rows once per change

Both changes live in process memory only. They add no subject, field or file, and nothing new is
written to disk or logged. So the groups and retention keys still fit.

- `repository.ts` counts its stored revisions in one number, `revisions`. The number names no record
  and no person. A host reads it as `revision`.
- `listing-workflow.ts` keeps the listing requests that passed its last full check, in `kept`. That is
  one private copy of the latest revision of each request, with the revision number it was read at.
  Two maps find these copies by project ID or asset. Before, the same copies and three sets of
  keys were built and dropped on every read. The host's repository already holds all of this data.
  The next read after any stored revision drops the copy and checks everything again, and the copy
  goes away with its workflow.

A repository without a usable revision number gets no kept copy. The legacy listing, the publication
policy and the resulting visibility are never kept.

| Store group(s) | Reviewed source | Storage-surface fingerprint |
| --- | --- | --- |
| `market-listings` | `packages/market/src/listing-workflow.ts` | `37c4ade36968f9d6-67bb906598ea6f32-4d0facf9af06c482-892a89d4a543bc18` |
| `project, market-watchlists, market-listings, market-search, support` | `packages/project/src/repository.ts` | `7711dec7c33f630e-d25b8200cabb3afa-e2fb8d93d0cffc62-6c503a94b39e5f72` |
