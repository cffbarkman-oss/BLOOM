# Protected source changes: b67-l2-06-web-ticket-honours-quote-limits

| Region | New SHA-256 | Commit | Reason | Frontier review |
| --- | --- | --- | --- | --- |
| whole:apps/web/ | fa30e1c58fee9966699cc897adb279f7eba039f515399ae6b75457de416a642e | self | b67-l2-06-web-ticket-honours-quote-limits: the devnet trade ticket (market-trade-ticket.tsx, still stateless) blocks as expired when the source marks an output or the expiry of its quote stale, and as unknown when the quote lasts longer than the ticket's limit, 30 s unless the host sets another (a Bark engineering default that Charlie may change); it shows price impact and last valid block height as reported or as unknown, never 0, and says that the current block height is not checked; both are part of the reviewed terms, so a change needs a new review; a cost or limit marked stale says so; two synthetic examples and tests added; Bark fee stays exactly 0 bps, no network, no signing, no sending | frontier review: pending |
