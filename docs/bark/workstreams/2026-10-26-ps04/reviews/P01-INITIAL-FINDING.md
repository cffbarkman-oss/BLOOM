# P01 initial candidate finding

Candidate `aaf1ce1b1b7afa4303c3e3777a9e4eb84d13bf15`, P3: a successful storage write followed by unavailable confirmation read is described as saved bytes retained unchanged.

`device-workspace.js` Save calls setItem, then getItem to confirm. The common run catch always says `Workspace action unavailable; current valid settings and saved bytes retained.` An actual browser reproduction lets the native setItem persist revision1 with edited interval5, then injects a single failed confirmation getItem. The existing stored revision is new while in-memory revision remains0, but the UI's statement about saved bytes is false. No false success, lost settings, financial effect or broader storage-corruption claim is made.

Run `node .../reviews/p01-save-uncertainty-repro.mjs <exact-candidate-copy> <existing-reviewed-chart-bundle>`. Script SHA-256 `bd4de68a026cf012d619ee634ea73394b1594e8615654103d3232279dae3e211`. Original exit1/output are preserved separately; do not relabel them passed. Proposed narrow correction: truthful unconfirmed-write feedback and reviewed re-read before replacement; no persistence architecture expansion.

Review actual first tool time12:30:26.277155 UTC; conservative assigned interval begins12:29:51.739512 UTC and must end by12:59:51.739512. Review continues; this is not a final verdict. No qualified external Solana/security appointment or production/accessibility award follows.

## Second finding: older file intent survives later outer Save

The new outer Save captures existing pane controls without advancing the pane's presentation intent. An already-started file read can complete afterward and replace the visible chart presentation. The original single-chart Save explicitly invalidates earlier presentation/file intent. Reproduction: hold paneA File.text with interval15, press outer Save (current/stored interval1), release the older file; current becomes15 while saved remains1. The outer Saved notice remains historical. This notice alone is not the finding: an explicitly newer user edit may legitimately leave a historical save notice. The reported regression is the older asynchronous operation surviving the later explicit Save boundary.

Exact unchanged repro `p01-save-import-race-repro.mjs`, SHA-256 `2bb7915acb8192f864ae27e670eac6933ee549d9b95a2d4a405c6e8e0729eee7`, original exit1/raw output preserved. No stored-byte corruption, financial effect or automatic second save occurs. Coordinator routed narrow prior-read fencing to the original owner; no reviewer product edit.
