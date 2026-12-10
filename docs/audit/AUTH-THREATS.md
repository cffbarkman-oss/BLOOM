# Auth and wallet binding review for G8

A07 stopped at the launch fee contract review. This document records the threats and evidence required for external review. Q02 is unanswered. Identity proof grants no transaction authority.

| Boundary | Threat | Acceptance evidence required |
| --- | --- | --- |
| API key ingestion and comparison (AUD-086) | Malformed persisted scope or expiry broadens access. Secret comparison leaks prefix information. | Reject invalid metadata on load. Verify fixed-length secret digests with a constant-time comparison. Exercise malformed, expired and wrong-scope records. |
| Binding persistence (AUD-029, AUD-184) | A failed read appears to be empty state, or an unsuccessful write changes the association visible in memory. | Distinguish initial absence from unreadable state. Inject read and write failures and restart. Both views must agree before reporting a successful binding. |
| Telegram challenge lifecycle (AUD-087, AUD-183) | An expired or consumed challenge survives restoration, or two consumers claim it concurrently. | Test expiry equality, clock inconsistencies, stale restore and concurrent consumption. Reject unverifiable lifetime and replay. Bound retention of expired challenges. |
| Wallet proof and session scope | A genuine signature is reused across applications, chains, accounts or purposes. | Bind an expiring single-use challenge to the intended domain, chain, principal and binding purpose. Test each field independently and reject transaction-signing payloads. |
| Activation | A fixture or test adapter makes binding reachable before approval. | Exercise the public composition entry points with Q02 unanswered. Require rejection before binding state or external effects change. |

External review and implementation evidence remain pending for each boundary.

A07b staged file-store mutations before rename and tested failed issuance and a failed startup read with synthetic local files. The existing corrupt-JSON recovery test still requires automatic replacement. Independent reviewers must assess that recovery contract, multiple processes opening the same snapshot, and durable one-use consumption before any binding activation. Auth metadata, message domain, challenge lifetime and the Q02 activation fence remain outstanding.

A07c validates persisted key scopes, digest width and timestamps before indexing, copies mutable records and compares every fixed-width digest using Node’s timingSafeEqual. The binding store requires the test profile. Its versioned signature binds chat, wallet, nonce, issuance ID and both ends of a bounded lifetime. Verification rejects clock rollback before issuance and equality at expiry. Snapshot and restore discard expired challenges. A short in-memory expiry diagnostic survives for up to 60 seconds of clock time. Legacy pending challenges require reissuance. Independent G8 review must cover multi-process file locking, crash durability and rollback of old snapshots before Q02 activation.
