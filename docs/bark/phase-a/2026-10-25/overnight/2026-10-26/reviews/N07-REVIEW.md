# N07 independent review — bounded launcher accepted

26 October 2026. Reviewed launcher source/tests at **4786a6011dfda1d519b8a209029680da07bdc66d**, identical in exercised disposable assembly **e646142c54c3a5bad244fe71910d96b9a0ca2321**. The latter includes the accepted corrected chart `1b0a577a6bb6115f3d60a958f9752aafb9ed5595`; its chart subtree is byte-identical. Source inspection confirms a small composition of existing harness exports, with isolated `creator-study`/`order-study` subdirectories, optional explicitly supplied bundle, cleanup of every successfully opened handle on later startup failure and a one-hour CLI stop timer. No new framework, proxy, scheduler, provider, financial rules or automatic pending execution.

Actually ran:

```sh
node --test phase-a/launchpad/overnight/launcher.test.mjs
node docs/bark/phase-a/2026-10-25/overnight/2026-10-26/reviews/n07-independent.mjs /tmp/bark-n07-review.6V8zki /workspace/BARK-a02-evaluation/phase-a/evaluation/a02/.package-review/lightweight-charts/package/dist/lightweight-charts.standalone.production.js
```

All **4** source integration tests and **5** independent groups pass. Independent cases launch real CLI subprocesses, save a creator review and explicitly armed seven-unit order, then send real **SIGTERM**. Both listeners reject connections, writer/recovery locks are absent and acknowledged log bytes remain. A real CLI restart with the exact admitted renderer restores both full states; the served renderer hash matches, and **SIGINT** closes all three listeners without changing either journal. A wrong optional bundle exits code 1, emits no usable origins or directory path, releases both already opened writers and preserves saved bytes. Actual invalid/unknown CLI switches start no services. Deliberately corrupting a private order log causes startup rejection without replacement; the creator writer can immediately reopen with unchanged state. All child processes and temporary files were cleaned in finally blocks. The one-hour elapsed timer was source-inspected, not waited out.

Actual dependency hashes:

| File | SHA-256 |
| --- | --- |
| `launcher.mjs` | `2a8e7493505009ed669dd257d984a1fcdd67ea03908c967e70f890ad8717e76c` |
| `interface/server.mjs` | `d135ec73eb9cf7531203d26a4a44898cf2e2621c886a9f4693691f52f1cb289f` |
| `interface/model.mjs` | `92bea7ed373af7d60abd1e0c3ee054f7009a965dd49d72948e4b01f85fc6a4f1` |
| `order-study/server.mjs` | `d58409161de3fca4a408c638444184f5c98bf59079d3f92cebcc0e5a887e346b` |
| `order-study/model.mjs` | `3a2fa65c14d6c1ce14b1408e4569c920501af267bd704f907c5b569e54d4f0e7` |
| `orders/index.mjs` | `6b29441e2b266747868853c842f063d15119ffb2d385d4375f132060f060c34d` |
| `journal/index.mjs` | `9a81d3e7183e4fb27b006a0bde0e0cdfb9d49073f6668712b013198ae88bec49` |
| `chart-study/server.mjs` | `1cc0f243f2af0ab60c3a15ad826d91443698df44d4fb0421edf0067811fcb93b` |

Independent [script](n07-independent.mjs) SHA-256 `2e271387c19ba63bd87b28428840afa38110fea5fbad2f68e4ced83b3d578b6d`; [result](N07-INDEPENDENT-CHECKS.json) `7ef272c40ae5da73f5ceaf200d2caf34d07d2c069069b54c563ffbae04389a22`.

No remaining material finding in this bounded launcher. Acceptance is composition/cleanup of the exact local mock studies, preserving all N01/N02/N04/N05/N06 limits. It is not production installation, hosting, authentication/security, unattended operation, financial execution, funds, SDK/provider integration or whole first-release acceptance. The public CLI receipt contains literal-loopback origins, not fixture API tokens or storage paths; those harnesses still serve their temporary tokens to the local browser by design. No new network source, install, spend, protected access, agent or configuration change. Effective model/effort/speed unobservable.
