# Protected source changes: b66-l2-08-signature-bound-to-message

| Region | New SHA-256 | Commit | Reason | Frontier review |
| --- | --- | --- | --- | --- |
| packages/execution/src/order-state.ts#OrderReconciler | a0bd7bd9d32063f3f09ffaf0750d4a34a004bcc9dfb44b50071958526df9b23c | self | Verify canonical Ed25519 signatures against the recorded payer and wallet bytes. Only matching messages permit submission. Hold changed messages for chain reconciliation because the blockhash may differ. Preserve late answers after an absence release. | frontier review: pending |
| whole:packages/execution/ | f474327c4ed93db2bdc74862f46a883cf4809629e3c9c1605ccf31b5e162375c | self | Offline tests cover rejection without writes, retry, holds and late answers. Orders without a message remain a gap. They retain legacy signature handling. | frontier review: pending |
