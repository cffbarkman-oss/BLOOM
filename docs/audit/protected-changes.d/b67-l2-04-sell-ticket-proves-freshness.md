# Protected source changes for b67-l2-04-sell-ticket-proves-freshness

| Region | New SHA-256 | Commit | Reason | Frontier review |
| --- | --- | --- | --- | --- |
| whole:packages/launch/ | b1cb13e7678b58d1094b7a1e76c48c41206aeb98c6cd6b58baffb4bcab9d28f6 | self | Export the devnet sell preview. Bound quote lifetime and require a recent balance observation. Both limits default to 30 seconds. Test irreversible expiry and clock rollback. Tickets remain unsigned with zero Bark fees. | frontier review: pending |
