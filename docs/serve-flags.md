# Serve flags

Generated from scripts/serve.mjs and docs/serve-flags.json. Regenerate with node scripts/serve-doc.mjs.

| Flag | Takes | Default | What it does |
| --- | --- | --- | --- |
| --port | number | 8080 | the port the HTTP server listens on |
| --data | directory | .bark-data | where events.jsonl lives; there is no --store |
| --interval | milliseconds | 3000 | how often the indexing loop runs, when a fetcher is supplied |
| --fetcher | module path | none | a module exporting fetchBatch(); without it /health reports indexer: null |
| --self-test | nothing | off | start, hit /health, exit 0 or 1; used by CI |
| --venues | mint=path | none | unsupported; rejected at startup (exit 2) because the launcher has no page registrations |
| --venues-max-age | seconds | none | unsupported; rejected at startup (exit 2) even without --venues |
