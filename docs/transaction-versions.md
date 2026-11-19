# Transaction versions

Solana has three wire formats. A decoder that assumes one of them does not fail on the others - it
mis-parses them, which is worse than refusing.

| Format | First message byte | Distinguishing feature |
| --- | --- | --- |
| legacy | below 0x80 | no version byte, static account list |
| **v0** | **0x80** | address lookup tables, resolved externally |
| **v1** | **0x81** | signatures at the end, inline addresses, config mask |

~~~ts
detectTransactionVersion(bytes) -> { version: "legacy" | 0 | 1; messageOffset } | { version: "unknown"; reason }
isSupportedVersion(bytes)       -> false for v1
~~~

---

## Why detection is not trivial

The version byte is in the **message**, not at the start of the transaction: the transaction begins
with a compact-u16 signature count and up to 64-byte signatures. Detection therefore parses the count,
skips `count * 64` bytes, and reads the next byte. Multi-byte counts (128+ signatures) are handled.

Anything unparseable returns **unknown with a reason** rather than a guess, so the caller decides
whether it is a skip or a hard failure.

---

## What changed in v1, and why it matters to an indexer

- Signatures move to the end, and the signed region is the message up to the signature offset.
- A four-byte **TransactionConfigMask** replaces Compute Budget instructions; inside a v1 transaction
  those instructions are **ignored**.
- An unset compute-unit limit **resolves to zero**, not to an implicit default - a v1 transaction must
  set what it needs.
- Addresses are **inline**, so the 4,096-byte limit replaces ALT compression.

---

## The two ways historical decoding fails

| Failure | Cause | Mitigation |
| --- | --- | --- |
| truncated log line | RPC truncation (F67) | count as `unreadable`, skip the line |
| missing lookup table | ALT closed since the transaction | resolve addresses at capture, or parse instructions |

Both point the same way: **the durable source is instruction data and account state, not the log
line.** Bark's decoders read logs today and now state their supported version explicitly, which is the
honest intermediate position.

---

## Tests

Seven: legacy, v0, v1 detection, unsupported version, truncated and empty buffers, a multi-byte
compact-u16 count, and `isSupportedVersion` disagreeing with v1.
