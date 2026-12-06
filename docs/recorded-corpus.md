# Public devnet transaction corpus (F2 / F6)

**Corpus: not captured.** Wave 3 prompt 80 has no configured RPC URL or
capture opt-in in this session. No endpoint was contacted and no recorded
fixture or manifest is committed. Tests exercise the tooling with invented
RPC replies in temporary directories only.

This is a manual read-only collection extension to
[prompt 58's single-signature capture](recorded-fixtures.md), intended to
collect candidate evidence without SOL. These would be **third-party,
already-public transactions**, not Bark-controlled scenarios. Discovery is
not execution, a deployment check, a parity oracle or a qualification run.

## Opt-in discovery and resume

Build first. Choose a documented candidate ID from the table below and an
official unauthenticated public devnet HTTPS RPC root,
`https://api.devnet.solana.com/` (one optional trailing slash). Custom hosts,
provider credentials, user information, explicit ports, query, fragment and
endpoint paths are refused by the shared capture policy; redirects and credential headers are not
supported. No default RPC URL, fallback provider, wallet, key or transaction
submission is available.

```sh
npm run build
BARK_CAPTURE_ENABLED=1 BARK_RPC_URL="$PUBLIC_DEVNET_RPC_URL" \
  node scripts/discover-tx.mjs --cluster devnet --program "$PROGRAM_ID" --limit 100
```

`--limit` is a required positive integer from 1 to 1000, the maximum
number of signature rows visited in this invocation, including existing
captures. Requests use finalized commitment and pages of at most 100
signatures, newest first; each additional page passes the preceding
processed public signature as its exclusive `before` cursor. Stop at
the requested bound or an empty page. Each new signature uses the two
prompt-58 `getTransaction` observations (jsonParsed and base64). All
requests are sequential with at least 500 ms between calls; failures
(including provider rate limits) stop rather than retrying or skipping
a signature. A listing's slot and known outcome must agree with the
captured observation. Missing outcomes remain unknown.

After each processed row the command prints its public signature as a
resume cursor. To continue older history, pass that last processed
signature as `--before "$LAST_SIGNATURE"` and another limit. Re-running
the same arguments also validates and reuses previously captured
signatures rather than refetching or replacing them; new head history
can shift that window. Use an explicit cursor when reproducible pagination
is required. Repeated signatures, cursor cycles, invalid order, mismatched
observations, invalid/sensitive records and directory problems fail closed.
Use a single writer per program directory. No background job or network
access is performed by the offline gate or tests.

## File layout and gate

Files live under `fixtures/recorded/devnet/<program-id>/`, one wrapper
per signature and a `manifest.recorded.json`. The directory is the *queried*
candidate even when the first outer instruction targets a different
program. Full signature references remain in the records; deterministic
hashed filenames (`<first 32 hex characters of SHA-256(signature)>.recorded.json`)
avoid confusing a signature-prefix collision with a completed capture. Each record wraps the validated prompt-58 v2 fixture
with only the target-program instruction positions, eight-byte
discriminator observations (hex or null), transaction-level status
and discriminator-based class. Digests bind the record fields for
offline integrity, not authentication. No instruction arguments, wire
bytes, RPC error bodies, listing memos or additional balance calculations
are retained. The nested v2 fixture and wrapper both declare the
`devnet-read-only` capture profile; the fixture also binds the official
devnet host. The single-signature capture contract uses the same profile
and filename-marker rules.

A manifest describes the observed corpus only: recorded/non-synthetic
markers, devnet cluster/profile and candidate, per-class counts, inclusive slot range,
capture timestamp and each signature's deterministic recorded filename and member digest.
The member name is checked against the signature and actual disk entry;
wrapper and nested fixture integrity checks include the capture profile. Each record is published exclusively
without overwriting existing files; the derived manifest is replaced
atomically. If interrupted between record and manifest publication,
rerun discovery to rebuild from validated existing wrappers. When a prior
manifest exists, its entire recorded subset must still match intact records;
missing or changed prior members are refused, not silently repaired. A stale
manifest is rejected by the offline gate, not treated as evidence.
An abnormal process termination can leave a staging directory; inspect
and remove only the incomplete staging output before resuming. A missing
corpus does not imply coverage.

Older unmarked file names (including `manifest.json`) and records/manifests
lacking explicit capture profiles are rejected by both the offline gate
and resume path. There is no committed legacy corpus; do not infer or add
a legacy profile by renaming or rehashing files. Keep historical material
outside the admitted corpus and recapture from the trusted public root
under the new contract if needed.

```sh
node scripts/check-recorded-fixtures.mjs
node --test scripts/capture-tx.synthetic.test.mjs scripts/discover-tx.synthetic.test.mjs scripts/devnet-programs.synthetic.test.mjs scripts/recorded-corpus.synthetic.test.mjs
```

The gate checks closed schemas, typed public identities, path membership,
canonical digests, classification evidence positions, class recomputation
and manifest agreement in addition to the existing v2 secret-shape checks.
The gate does not prove authenticity, completeness or the absence of
arbitrary secrets. Review every observation and redistribution/association
permission before committing it. The repository-wide secret scan is
unchanged: public signature references can resemble secrets and require
scoped, exact-line review before a real capture is eligible for commit.
Never automatically suppress that scan or commit an RPC URL with credentials.

### Candidate identities and classification sources

The referenced `docs/frontier/F6-METEORA-IDL-DIFF.md` is not on this
branch; use the existing [F6 design §§3.1–3.2](frontier/meteora-raydium-transactions.md)
published identity registry (Meteora SDK references M1–M8/M12/M15;
Raydium official program address reference R1). IDs identify *candidate*
programs on devnet, not approved deployments or verified executable
versions.

| Program | Documented devnet program ID | Address source | Instruction discriminator source |
| --- | --- | --- | --- |
| Meteora DBC | `dbcij3LWUppWqq96dh6gJWwBifmcGfLSB5D4DuSMaqN` | F6 §3.1, M1–M4/M12/M15 | [MIT DBC SDK 2.0.1](https://registry.npmjs.org/@meteora-ag/dynamic-bonding-curve-sdk/-/dynamic-bonding-curve-sdk-2.0.1.tgz), IDL 0.2.2 |
| Meteora DAMM v2 | `cpamdpZCGKUy5JxQXB4dcpGPiikHawvSWAd6mEn1sGG` | F6 §3.1, M5–M8 | [MIT DAMM v2 SDK 1.5.1](https://registry.npmjs.org/@meteora-ag/cp-amm-sdk/-/cp-amm-sdk-1.5.1.tgz), IDL 0.2.5 |
| Raydium LaunchLab | `DRay6fNdQ5J82H7xV6uq2aV3mNrUZ1J4PgSKsWgptcm6` | F6 §3.2, [R1 official address list](https://docs.raydium.io/reference/program-addresses.md) | [MIT release JSON 2026-09-09](https://github.com/raydium-io/raydium-docs-v1/blob/2d040c47b2a5c8117c030102798c9ed9660b7f22/public/idl/launchlab/2026-09-09/raydium_launchpad.json) |
| Raydium CPMM | `DRaycpLY18LhpbydsBWbVJtxpNv9oXPgjRSfpF2bWpYb` | F6 §3.2, R1 official address list | [MIT release JSON 2026-10-30](https://github.com/raydium-io/raydium-docs-v1/blob/2d040c47b2a5c8117c030102798c9ed9660b7f22/public/idl/cpmm/2026-10-30/raydium_cp_swap.json) |

Full source SHA-256 pins and notices:

| Program | Full source IDL SHA-256 |
| --- | --- |
| DBC | `63035b9a4a04b6a7f8fb9f81778275049c129a70d6f8bf6e08866516cf3da4cc` |
| DAMM v2 | `7f5e5f5e9cab57cd208575dc53359676550e41ee0c19fc822560fe1062fd3ac5` |
| LaunchLab | `94f2405a89d172ef6cf632682076455dba927f9c103ed32178d0b237c643b3bb` |
| CPMM | `e970d765469559c62089c0cf0bdceb6524c36eb9fd1ae7244d1ef85dd3afcaac` |

Both pinned Meteora SDK archives were recovered offline and checked with
`scripts/verify-meteora-idls.mjs` (archive SHA-512, manifest, licence and
full IDL SHA-256; existing IDL excerpts also match). The two exact
Raydium official release JSONs were also recovered from available local
artifacts, independently hashed against the pins in
[Raydium IDL provenance](../packages/venues/idl/README.md), and their
archive MIT licence bytes match the retained licence notice. This
addresses the original-source unavailability for these **metadata
facts** in prompt 53; it does not change that handoff's historic STOP or
qualify layouts/deployments. The Raydium older unlicensed IDL mirror,
GPL SDK, and noncommercial Meteora program sources are not used.
The release JSON Raydium addresses are mainnet; the devnet addresses
come from the separate F6 address registry. Neither identical
discriminators across clusters nor identical Meteora addresses across
clusters prove that an observed deployment implements those release
interfaces.

[MIT Meteora licence](../packages/bags/idl/LICENSE) and
[notice](../packages/bags/idl/NOTICE);
[MIT Raydium docs-v1 licence](../packages/venues/idl/LICENSE.raydium-docs-v1)
and [notice](../packages/venues/idl/NOTICE). The
[offline catalog](../scripts/devnet-programs.mjs) contains only
independently checked program IDs and instruction names/eight-byte
discriminators with local observation labels, not full IDLs, argument
schemas, layouts, SDKs or program code. No full artifact or dependency
was added. Each catalog row was compared to the hashed artifact before
inclusion.

Classification is per queried candidate program, with both top-level
and inner instruction positions. An observation's first eight bytes
are compared only with that program's pinned discriminator table:

- LaunchLab's `buy_exact_in`/`buy_exact_out` and
  `sell_exact_in`/`sell_exact_out` distinguish the two directions.
- DBC and DAMM v2 `swap`/`swap2` (and DBC's transfer-hook variant),
  and CPMM `swap_base_input`/`swap_base_output`, do **not** encode
  direction in the discriminator. They are unknown, never inferred as
  buy or sell using balances, account roles, logs or arguments.
- Only `migration_damm_v2` (DBC) and `migrate_to_cpswap` (LaunchLab)
  label the candidate migration actions; legacy DAMM v1/AMM migration
  instructions are unknown for these paths. Metadata preparation is not
  migration. Successor pool initialization in a destination program's
  own corpus is a create observation, not proof of migration. Initializers
  label create; creating a config, position or auxiliary account alone
  is not pool creation evidence.
- A failed transaction containing a target-program instruction is
  labelled failed before considering economic-action labels. This does
  not attribute the failure's cause to that program. An address mention
  without a target instruction observation yields unknown, even on a
  failed transaction.
- Successful observations yield one class only when at least one mapped
  positive category is present, no known ambiguous trade/legacy
  migration or missing discriminator is present, and all recognised
  positive classes agree. Other unmapped or known auxiliary prefixes
  do not supply a label or override a positive witness (e.g. same-program
  event CPI); without a positive witness the result is unknown.
  Conflicting recognized actions or unavailable status yield unknown.
  The label describes a discriminator witness rather than an exhaustive
  account of a transaction. No event count or final-fill semantics is
  inferred from it.

[F2 §5a (runtime acceptance)](frontier/curve-engine-and-final-fill.md#5a-test-specification)
requires ≥100 distinct successful **final-fill** executions, ≥20 successful
migrations and ≥30 negative/refusal/partial-failure cases per selected
path/configuration family, plus boundary/mode coverage and matched
prestate, independent predictions and runtime evidence. A third-party
buy/sell discriminator witness does not establish any final-fill
condition; even a migration action or failed transaction is only a
candidate sample. The same signature in two program corpora is not
two independent executions. Threshold comparison can report observed
candidate classes, but cannot count them as qualifying F2 cases or
assert a threshold met.

### Capture count versus F2 thresholds

The session has no observations from any of the candidates. The figures
below are **unavailable**, not estimates or zero-valued observations.
The thresholds are per selected pinned configuration family/path, not
pooled program counts.

| Candidate | Buy/sell witness count vs ≥100 successful final fills | Migrate witness count vs ≥20 successful migrations | Failed witness count vs ≥30 negative cases | Create / unknown |
| --- | --- | --- | --- | --- |
| Meteora DBC | Not captured; direction unavailable | Not captured | Not captured | Not captured |
| Meteora DAMM v2 | Not captured; direction unavailable | Not captured | Not captured | Not captured |
| Raydium LaunchLab | Not captured | Not captured | Not captured | Not captured |
| Raydium CPMM | Not captured; direction unavailable | Not captured | Not captured | Not captured |

No F2 threshold is established. Even after collection, raw class counts
cannot prove per-family qualification: execution-time deployed program
versions, pinned genesis, config/mode, prestate, provider predictions,
final-fill conditions, reconciliation and independent review are outside
this tool. See [F2](frontier/curve-engine-and-final-fill.md) and
[F6](frontier/meteora-raydium-transactions.md), the existing
[frontier TODO registry](frontier-todos.md), and
[prompt 58's evidence limitations](recorded-fixtures.md#licence-and-evidence-limitations).
