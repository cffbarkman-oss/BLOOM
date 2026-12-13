# Protected source changes: prot-01c-unproven-closures

| Region | New SHA-256 | Commit | Reason | Frontier review |
| --- | --- | --- | --- | --- |
| packages/execution/src/order-state.ts#OrderReconciler | b9f034b6df4e1ff5f598caf7ed4cb4fe1da98b8956afac6e0ae37d470863e774 | self | prot-01c: a sender's refusal of a signed order holds it (replaceable false) instead of closing it; a quote handed to a wallet is held at its height and a late signature is recorded; only a finalized status ends an order; the absence proofs (owner pick B2) release any held order with a signature (rev-fable-pm-52 H2 (a), H2 (b), F7) | frontier review: pending |
| packages/execution/src/settlement.ts#reconcileSwap | 37e519aad598bc5c7150ff8e73192de5c14982a0743547623f618074cc980681 | self | prot-01c: reconcileSwap refuses a non-bigint or non-positive inAmount and non-bigint deltas, so a missing observation is never read as zero (rev-fable-pm-52 M1); no fee amount, rate or split changes | frontier review: pending |
| whole:packages/execution/ | bb9422d306921078b14b194dde3014d6494d4d7a8e534eca121708e01dcded19 | self | prot-01c: no attempt closes without finalized proof (rev-fable-pm-52 H2 (a), H2 (b), F7): held refusals and wallet hand-offs, the record rule's hand-off exception, stored signed rejections held again on load; reconcileSwap input checks (M1); tests | frontier review: pending |
