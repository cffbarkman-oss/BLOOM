# Serve flags

Generated from the serve launcher, its argument parser and docs/serve-flags.json. Regenerate with node scripts/serve-doc.mjs.

| Flag | Takes | Default | What it does |
| --- | --- | --- | --- |
| --port | number | 8080 | HTTP listener port, integer 0..65535; 0 requests an OS-assigned ephemeral port |
| --data | directory | .bark-data | where events.jsonl lives; a supplied value must be nonblank; there is no --store |
| --interval | milliseconds | 3000 | indexing poll interval, integer 1..2147483647 milliseconds; validated even without a fetcher |
| --fetcher | module path | none | a module exporting fetchBatch() and decode(tx); a supplied path must be nonblank; without it /health reports indexer: null |
| --self-test | nothing | off | start, hit /health, exit 0 or 1; used by CI |
| --venues | mint=path | none | unsupported; rejected at startup (exit 2) because the launcher has no page registrations |
| --venues-max-age | seconds | none | unsupported; rejected at startup (exit 2) even without --venues |
