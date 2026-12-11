# First-party informational alerts after rebase

Q14 permits two private messages. Both producers currently project synthetic events in the test profile. The event has five fields, `type`, `recipient`, `eventId`, `synthetic` and `profile`. The ID is a deterministic digest for deduplication. The recipient comes from the producer's reviewed account binding. Neither producer accepts a topic, subscription, wallet list or delivery address.

| Source | When to read the event | Private inbox copy |
| --- | --- | --- |
| F4 `openAlertJournal`, `transactionFinalizedAlert(intentId)` | After reconciliation commits a finalized matched, partial or failed transaction for a reviewed owner-role intent. Confirmation, unresolved evidence and disputes yield no event. | Your transaction finalized. |
| F5 `openAlertLedger`, `claimAvailableAlert(request, price, grant)` | Re-evaluate when eligibility, backing or approvals change. F5 checks the current clock, compliance matrix, rights, threshold, backing and bound grant before addressing the instruction's beneficiary. Reservation suppresses further availability. | Your claim is available. |

After rebase, the trusted adapter should read committed F4 state or evaluate F5 eligibility, then insert the first available event into a private outbox with a unique key on source, recipient and event ID. Replay the same read on recovery. Recheck availability or reconciliation status and resolve the recipient to the current authenticated inbox owner before delivery. Drop a stale event or missing owner binding. Acknowledge only after idempotent inbox insertion. Keep payloads free of transaction details, balances, counterparties and claim instructions. Wallet-following subscriptions, trade actions, perps and payment or signing callbacks stay deferred.

G11 remains pending external reviewer. Synthetic fixtures exercise projection and refusal only. The future delivery adapter needs reviewed identity binding, replay and privacy tests, plus a separate release decision before activation.
