# N19 verified actor-context correction

26 October 2026. Narrow defect correction to frozen `9b7e1fe1d944bce35e434df1d39de5d57d3e2a87`, authorized after the analogous N15 finding.

Before source changes, a local browser reproduction confirmed HTTP503 during user→operator selection changed the label/hash to operator while retaining user account/controls/history. The actual operator server projection correctly contained no account/wallet/history. Exact before/after is preserved in `wallet-boundary-study/ACTOR-FAILURE-REPRO.json`.

Context selection now commits actor/hash/view together after matching response shape, actor binding, nonregressing version and request-generation checks. Failed switches retain the complete old labelled context. A held valid fetch keeps the old actor selected/disabled until commit removes private controls. Malformed, wrong-actor, relabeled-private and stale successful responses are rejected before assignment. Strict client projection contracts do not replace production authentication; the selector remains explicitly fictional.

29 Node tests and 13 actual Chromium groups pass, including the six HTTP/fetch/invalid-success failure variants, held matching commit and existing full session/recovery/restart checks. No model, grant, wallet, clock or financial behavior changed. Frozen receipts and three captures remain byte-identical; no PNG was refreshed. `ACTOR-REVIEW-FIX.json` records hashes and results. Independent verification pending. N21 remained paused during this correction; no new task/stage/dependency/spending.
