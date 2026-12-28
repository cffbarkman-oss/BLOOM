# Protected source changes: b66-l2-08-signature-bound-to-message

| Region | New SHA-256 | Commit | Reason | Frontier review |
| --- | --- | --- | --- | --- |
| packages/execution/src/order-state.ts#OrderReconciler | a0bd7bd9d32063f3f09ffaf0750d4a34a004bcc9dfb44b50071958526df9b23c | self | Verify canonical Ed25519 signatures against the recorded payer and wallet bytes. Only matching messages permit submission. Hold changed messages for chain reconciliation because the blockhash may differ. Preserve late answers after an absence release. | frontier review: pending |
| whole:packages/execution/ | f474327c4ed93db2bdc74862f46a883cf4809629e3c9c1605ccf31b5e162375c | self | Offline tests cover rejection without writes, retry, holds and late answers. Orders without a message remain a gap. They retain legacy signature handling. | frontier review: pending |
| packages/execution/src/order-state.ts#OrderReconciler | 5fb9e7b4b6e3622db505cea56a82c8bca8460992442debac067fe2238d867f2b | self | Hold changed replies even after release. Refuse another order's message and stale evidence after a wallet reply. | frontier review: pending |
| whole:packages/execution/ | 44e3e331e95447337a3e24c1cde07266bf4eab2b5df197d58ba4edb60259116a | self | Test late replies, restart, replacement holds, contradictions and evidence getters. Orders without a message retain legacy handling. | frontier review: pending |
| packages/execution/src/order-state.ts#OrderReconciler | e5c91afd16330af85a77505e0484f918a30ac24f1c102cd2478a01bccee26a60 | self | Restore the original absence step lookup during snapshot validation. | frontier review: pending |
| whole:packages/execution/ | f7600f3762184420a0df2ac3086421c70f3decd0bbac6a3f304af3bbe6a9888e | self | Keep the existing history lookup and storage inventory. Orders without a message retain legacy handling. | frontier review: pending |
