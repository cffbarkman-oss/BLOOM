# w15-14-scripts-routes-doc-determinism: the route reference script gains pure checks

This gate script still stores no user data. Its checks and its Markdown
rendering are now pure functions, so only the command itself reads or writes
files. It touches the same files as before, namely the API route table, three
documents under `docs/` and the generated `docs/routes.md`. The sets in its
checks hold route paths, endpoint names and command names, all for one run.
The `nonstore` group still fits it.

| Store group(s) | Reviewed source | Storage-surface fingerprint |
| --- | --- | --- |
| `nonstore` | `scripts/routes-doc.mjs` | `0429e3186cf1e8d8-be495e78cdb828f1-0a6daa75d1a0b854-5db535a243dbf8ee` |
