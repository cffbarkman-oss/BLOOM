# Protected source changes: prot-01b-order-principal-binding

| Region | New SHA-256 | Commit | Reason | Frontier review |
| --- | --- | --- | --- | --- |
| packages/execution/src/order-state.ts#OrderReconciler | 7b3b452b9cd93a27d9a7a8166d133b613f31c1729af60eb43e799962c47cdca0 | self | prot-01b: register records the API key that created the order (principal; CLAUDE-server-api-008, owner decision P11) and snapshot applies the shared record rule, so a record with an unusable principal or an empty signature is refused (rev-fable-pm-52 L3) | frontier review: pending |
| packages/execution/src/order-store.ts#FileOrderStore | 98b94694904e2acf06de5af2a1bdd2f2d5368fd22405168ae1b608e15177209c | self | prot-01b: a row stored without a principal loads bound to no key and is listed by unbound(), never assigned to a key; a save cannot change the principal of a stored order (CLAUDE-server-api-008, owner decision P11) | frontier review: pending |
| whole:packages/execution/ | c05d6a1c66eea2c2ae1397948fc62489db0f1f3f444ac94927ace66020492027 | self | prot-01b: order principal binding (CLAUDE-server-api-008, P11); a state reached by signing needs a non-empty signature (rev-fable-pm-52 L3); analyzeSniperConfig caps slippage at 10000 bps (N7, owner decision 10 Dec 2026); tests for these and for rev-fable-pm-52 L1 | frontier review: pending |
