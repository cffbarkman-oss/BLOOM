# w40-02-c4-market-listing-write-and-preview: check only the changed listing after a write

Both changes live in process memory only. They add no subject, field or file, and nothing new is
written to disk or logged. So the groups and retention keys still fit.

- `listing-workflow.ts` adds one map, `checked`, to its kept listing rows. It leads from
  the repository's own stored revision of a request to the private copy that passed the checks. The
  repository already holds these revisions, so the map adds references, not copies.
  The map is replaced together with the kept rows, and it goes away with its workflow.
- `service.ts` keeps nothing new. After a review or a delisting it rebuilds the search index as before,
  but reads in full only the listings that have a new stored revision.

A repository without usable stored revisions still gets a full check of every listing. The legacy
listing, the publication policy and the resulting visibility are never kept.

| Store group(s) | Reviewed source | Storage-surface fingerprint |
| --- | --- | --- |
| `market-listings` | `packages/market/src/listing-workflow.ts` | `2934e1e837238738-573c640ec587a057-bb830f3a8b8b51ef-77b65a45cff0d318` |
| `market-data` | `packages/market/src/service.ts` | `7c9ec2513d79ddec-5d165973f6a7270f-bc6510ace02f01f3-06292fdaa1f35260` |
