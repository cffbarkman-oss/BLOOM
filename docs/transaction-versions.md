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

---

## Where the gate actually applies - a correction

The first version of this page implied that a v1 transaction breaks the pump.fun decoder. It does not,
and checking rather than assuming was worthwhile:

| Parsing target | Version-sensitive? | Why |
| --- | --- | --- |
| **log events** (`Program data:`) | **no** | the program emits the same bytes whatever envelope carried it |
| **account state** (curve, pool) | **no** | accounts are not versioned; their layout is the program's |
| **transaction message** (accounts, instructions) | **yes** | v1 moves signatures, inlines addresses and replaces the config instructions |

So the decoder now **reports** the version when serialized bytes are supplied and leaves it `null`
when they are not - `versionChecked: false` means "unknown", never "legacy". It does not refuse a v1
transaction, because refusing would discard trades it can read perfectly well.

What remains version-sensitive is the message layer: the builders emit legacy and v0, and
`isSupportedVersion` returns false for v1. That is the honest boundary - the same one this document
claimed before the nuance was checked, now stated at the right level.


---

## Counting a mixed stream

A decoder may now return either trades or **trades plus the format it observed**:

~~~ts
decode: (tx) => ({ trades, version: "0" })
~~~

`IndexStats.versions` aggregates those into a count per format. An indexer mixing v0 and v1 streams
can finally say something the docs could only promise: *"two v0s and one v1 in this batch"*.

The field is empty when no decoder reported a version - and **empty is not legacy**. A bare array
means the decoder did not look, which is a different fact from "it looked and found legacy", and the
stats keep that distinction the same way the token page keeps `missing` separate from an empty list.

---

## Why it is optional rather than required

Most decoders parse logs, which are version-agnostic. Requiring a version would force them to lie
("legacy" when they never asked) or to fail. Optional reporting lets a decoder that *can* see the
serialized transaction contribute the fact, and leaves the rest silent instead of guessing.


---

## The builder side: refused before sending

The decoder round trip has a mirror image. `assembleTransaction` **refuses a v1 message** with a typed
error:

~~~ts
assembleTransaction(message, signatures, required)
  -> Uint8Array                       // legacy and v0
  -> throws UnsupportedVersionError   // v1
  -> throws Error                     // any other version
~~~

The reason is not caution, it is layout: v1 puts signatures **at the end** and addresses inline, so
concatenating signature-count + signatures + message produces bytes that look like a transaction and
fail verification. The assembler runs after the keys have signed and before anything is sent, so
**refusing before sending is the difference between an error and a lost fee.**

| Message first byte | Meaning | Builder |
| --- | --- | --- |
| below 0x80 | legacy | assembles |
| 0x80 | v0 | assembles |
| 0x81 | v1 | **refused** (`UnsupportedVersionError`) |
| 0x82 to 0xff | unknown version | **refused**: its signer keys cannot be located |

An empty message is refused too, because "no message" and "a message with no instructions" are both
bugs that would otherwise surface as a cluster rejection.

For legacy and v0 the signer set comes from the message, not from the caller:

- the header's required-signature count must equal `required` and the number of signatures;
- the compact-u16 account key count is read as the runtime reads it: a zero byte after the first
  (an alias of a shorter encoding) or a value above u16 is refused, not normalised;
- the signature slots are walked by index, so an empty slot (a hole in a sparse array, `undefined`
  or `null`) is refused instead of skipped;
- each signature must verify (ed25519, over the message bytes) against the account key at its index.

What the assembler still does not inspect: the address-table lookups of a v0 message, its size
against the packet limit, trailing bytes, or whether the message's signer set is the one a plan
names. A cluster rejects the first three. An extra signer still has to sign, so it takes nobody's
authority; the caller compares the signers it holds keys for (as `scripts/validator-send.mjs`
does). The plan itself is checked against the reviewed params by `assertPlanOrder`
([launch-write-path.md](launch-write-path.md)).


---

## Measured: v1 is already the majority

On 2026-11-19, thirty pump.fun-linked transactions were fetched from a public RPC with
`encoding: "base64"` and passed through `detectTransactionVersion`:

| Format | Count | Share |
| --- | --- | --- |
| legacy | 6 | 20% |
| v0 | 5 | 17% |
| **v1** | **19** | **63%** |
| unknown | 0 | 0% |

Evidence: `docs/evidence/tx-versions-2026-11-19.json`.

---

## The measurement found a bug in the detector

The first run reported **11 unknown** and split the rest legacy/v0. Every "unknown" was a v1
transaction, and the reason is the layout: **v1 begins with the version byte 0x81, not a signature
count**, because signatures move to the end. The detector read 0x81 as a compact-u16 length, computed
a message offset of 8258 bytes into a 1,545-byte transaction, and refused it.

The bug was invisible for a round because it looked like a clean refusal. Fixing it was two lines;
finding it required measuring the thing the map said was measurable and nobody had measured.

| Before the fix | After |
| --- | --- |
| 6 legacy, 13 v0, 11 unknown | 6 legacy, 5 v0, **19 v1**, 0 unknown |

---

## What this changes

- **The map's v1 section is no longer speculative.** v1 is not a future format; it is most of the
  traffic for this program today.
- **The "version is an operational fact" argument is settled in one direction**: the account-parsing
  path, if added, needs a v1 reader first, not eventually.
- **Log decoding is confirmed version-agnostic on real data**: the live run decoded v1 transactions
  through their `Program data` lines exactly as it decoded v0.


---

## Read paths request version 1

The read paths in the table below ask the provider for `maxSupportedTransactionVersion: 1`. With `0`, the
provider answers a v1 transaction with error -32015, so a reader cannot read most pump.fun traffic. Asking
for 1 does not mean every reader parses v1; each one states what it does with the format it gets back:

| Read path | v1 response |
| --- | --- |
| `RpcEventSource` (projection) | read from the provider's JSON like v0 (signatures, account keys, status); any other reported format is an `unsupported-version` gap |
| `scripts/record-rpc.mjs` | requires 1 in the request shape and refuses anything else; records only a known format label |
| `scripts/capture-tx.mjs` | refused by name ("v1 capture is not supported") on the first read, before the second: the fixture's wire digest reads the legacy/v0 layout |
| `scripts/discover-tx.mjs` (through capture-tx) | not refused by name: it stops at the first v1 signature with its generic error "Discovery rejected: invalid or unavailable observation, configuration or corpus; resume with the last processed cursor", which drops capture-tx's reason; resuming from that cursor reaches the same signature and stops again |
| `scripts/sample-pump-launches.mjs` | read: it uses only `Program data:` log lines, which are the same in every format |
| `scripts/frontier/raydium-parity.mjs` | refused: its key resolution is the legacy/v0 layout |

Outside tests, one read path still asks for `0`: `scripts/frontier/launchlab-observed.mjs` in its `--capture`
mode, so its `getTransaction` reads of a v1 transaction fail with error -32015. It is left unchanged here
because open PR #12 changes that file; the follow-up is tracked as BR-020c.
