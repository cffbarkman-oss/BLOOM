# F3 and F5 process-crash recovery

Evidence: **synthetic file-journal, not a qualified database**. Both runs used the test profile on Node 22.23.5. The fixture supplies every balance, earning and delivery. It demonstrates accounting and process-restart mechanics only.

| Run | Seed | Concurrent writers | Logical operations | Committed batches | Earned / paid / remaining | Reserved / available |
| --- | ---: | ---: | ---: | ---: | --- | --- |
| Default | 20261205 | 4 | 200 | 8 | 40 / 8 / 32 | 8 / 24 |
| Long | 20261206 | 16 | 20,000 | 32 | 160 / 32 / 128 | 32 / 96 |

After building, run `node --test scripts/frontier/store-durability.synthetic.test.mjs`. The default is also in `npm test`. Prefix the focused command with `BARK_LONG_DURABILITY=1` for the long run. Each round reports its seed, victim, phase, cumulative operations and byte offsets. The seed fixes the victim and fault choices. The OS schedules the competing writers, so the publication order and final frame length can vary.

## What was measured

Every writer opens the same directory and waits at a barrier after reading the current tail. It applies its batch through the F3 reservation interface and the F5 history interface. It stages the F3 checkpoint and new F5 journal bytes together, syncs the file and competes to create the next numbered hard link. The filesystem admits one writer per sequence number. A loser reopens the latest tail and reruns the batch. Recovery walks the numbered frames, checks their checksums and parent hashes, restores F3 against its checkpoint anchor and replays F5 against its journal head.

Each run has two rounds. A seeded SIGKILL interrupts a partial staged write in one round and a published write awaiting acknowledgement in the other. The parent first checks exactly which batch IDs survived, then forks a fresh writer with the victim's original workload. The partial batch must commit on retry. The published batch must replay without a second publication. Operations count logical requests in completed batches, including expected refusals and idempotent retries. Re-execution after lost publication races adds physical calls. The parent compares observed per-batch outcome counts with the workload. The default run executes 28 F5 commands and 172 F3 requests. The long run executes 112 F5 commands and 19,888 F3 requests across 32 publications.

- **F3** checks an oversized request against the opening funds, races two distinct grants over the same resources, retries the winning key, attempts reuse with a fresh key and challenges the shared-funds fence. Exactly one grant survives. Its held amounts are 60 and 40 against separate opening balances of 65 each.
- **F5** gives each batch five earned and collected base units and reserves two. Even-numbered batches settle two to their beneficiary. Odd-numbered batches leave two reserved. The parent checks receipt identities, lot totals, custody balances after each movement, and exact earned, remaining and locked rights against the expected batch IDs.
- **Recovery** checks the previously observed prefix and compares hashes from two fresh recoveries of each latest tail. Removing an acknowledged frame fails the retained-prefix check. Truncating the final published frame to zero, to a seeded interior offset or immediately before its terminating newline fails recovery in each round. Restoring the original bytes reproduces the original state hash.

The adapter exercises local process death on a filesystem supporting same-directory hard links. Host power loss, database isolation and replicated durability require separate evidence. Q08 remains open. Independent Sol review of the synthetic G3 and G5 evidence is pending. These results confer no provider, G7 or G8 qualification.
