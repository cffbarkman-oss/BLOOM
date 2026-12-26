# Protected source changes: 10wh-web-load

| Region | New SHA-256 | Commit | Reason | Frontier review |
| --- | --- | --- | --- | --- |
| whole:apps/web/ | fe704fda9479739edc7273d222bb61890eb19cce1146f7b74f41e8a446e7da37 | self | 10WH web-load (browser findings 1 to 3): index.html has a static header and "Loading the workspace." inside #root, which React replaces; it states no data, evidence state or safety, and after 15 seconds a status line suggests a reload. The loopback contract preview names ui.js and style.css by content digest and sends those names with no-cache, a content tag, 304 answers and gzip when accepted; any other name, the archive fixture server, the page and every read stay no-store, and the security headers are byte for byte the same. No screen, amount, fee, authority or read changes; tests in static-files.synthetic.test.ts and starting.synthetic.mjs | frontier review: pending |
