# Protected source changes: exec-05-priority-fee-ceiling

| Region | New SHA-256 | Commit | Reason | Frontier review |
| --- | --- | --- | --- | --- |
| whole:packages/execution/ | 41b995483b5fc446477e4d830b395738b132e24524ac834575092182eca41baf | self | exec-05 Money 15 A (Charlie, 11 Dec 2026; same-model review plus owner sign-off, not an outside audit): parsePolicy refuses a priority fee plus tip (bribe) above 0.01 SOL per transaction (MAX_PRIORITY_PLUS_TIP_LAMPORTS = 10,000,000; exactly 0.01 SOL is allowed) and warns above 0.001 SOL (WARN_PRIORITY_PLUS_TIP_LAMPORTS = 1,000,000) with the total in SOL, in integer lamports and in every MEV mode, off included; both are reviewed constants and raising them needs Charlie's sign-off; network and Jito costs the user pays, not Bark fees; the default policy (0.002 SOL) is unchanged and now warns; a 0% configuration stays valid; no fee amount, rate or split changes | frontier review: pending |
