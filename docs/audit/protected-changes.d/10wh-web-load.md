# Protected source changes: 10wh-web-load

| Region | New SHA-256 | Commit | Reason | Frontier review |
| --- | --- | --- | --- | --- |
| whole:apps/web/ | badeb71806f3e6b7954d739f63f4ee4130e95e9d3e95a962558d75f65c010cf7 | self | 10WH web-load (browser findings 1 to 3): index.html has a static header and "Loading the workspace." inside #root, which React replaces; it states no data, status or safety, and says after five seconds what it means if the text stays. The loopback preview sends ui.js and style.css with no-cache, a content tag, 304 answers and gzip when accepted. The page and every read stay no-store, and the security headers are byte for byte the same. No screen, amount, fee, authority or read changes; tests in static-files.synthetic.test.ts and starting.synthetic.mjs | frontier review: pending |
