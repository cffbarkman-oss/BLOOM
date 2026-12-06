# Program drift: read-only deployment observations

The [program inventory](../programs.json) ties the repo's pinned Solana
program identifiers to decoder modules and the available source IDL pins.
It is **not** an approved deployment allowlist. A publicly published IDL
can lag a deployment, be changed independently of code, or be absent.
An account layout matching the retained source excerpt is not native
execution parity.

## Run

The [monitor](../../scripts/program-drift.mjs) is a separate manual tool.
The aggregate CI check runs its offline selftests only. There is no
scheduler, runtime decoder integration, automatic pin update or program
write. Build the workspace first if needed.

```sh
# Default: no RPC.
node scripts/program-drift.mjs

# Authorized public devnet read, report on stdout.
BARK_DRIFT_ENABLED=1 BARK_DRIFT_DEVNET_RPC_URL=https://api.devnet.solana.com/ \
  node scripts/program-drift.mjs
```

For devnet, the existing explicit BARK_RPC_URL is also accepted when
BARK_DRIFT_DEVNET_RPC_URL is unset. Supply the endpoint explicitly; never use a URL with an API key, user
information, a credential path or query, or an authenticated header.
The monitor accepts the official HTTPS cluster roots only, with no
redirects. It does not use the private provider configuration, a default
endpoint, transaction RPC methods, wallets or keys. A missing or refused
configuration does not trigger a fallback or a retry. HTTP authentication
refusal stops further reads for the entire run rather than requesting a key. Do not run live mode
as part of the offline verification command.

Mainnet observations require independent runner read permission
(`BARK_MAINNET_READ=1`), a separate exact
`BARK_DRIFT_MAINNET_READ=1` opt-in, an explicit
`BARK_DRIFT_MAINNET_RPC_URL=https://api.mainnet-beta.solana.com/` and
reviewed mainnet inventory rows. Without either permission, mainnet rows
are excluded before endpoint selection. This round prohibits live mainnet
reads; no mainnet inventory rows were added; the mainnet branch of the read
monitor is tested only with synthetic observations. Do not silently use
a devnet observation to pin mainnet or vice versa. Unavailable devnet
identities are represented explicitly. A repo-pinned address may be probed on devnet.
Without a verified devnet binding, the row stays unqualified. The distinct Raydium
mainnet decoder constants are unavailable devnet bindings, not lookup
targets.

The CLI exits zero for reportable states, including disabled and unavailable.
Invalid manifest or CLI arguments exit nonzero with a sanitized diagnostic.
Check the report, not just the exit code: `enabled` means that the
read configuration is active, `stopped` marks an authentication refusal,
and `pinsMatch` is a comparison result, not runtime admission.

The report is JSON, suitable for a private, access-controlled CI
artifact. If authorized, the runner may redirect stdout to its managed
artifact location; the monitor itself never writes files. Do not commit
raw account bytes, full on-chain IDLs, response bodies or endpoint values.
Preserve complete reports (including unavailable rows), revision and
time together. A report is not an attestable proof of chain state;
a configured official endpoint is still a single source.

## Compare the correct bytes

Only the upgradeable loader (loader-v3) is decoded; older direct
executable loaders and other loader types remain unavailable.
For an upgradeable-loader deployment the program account must identify
a ProgramData account. Validate loader, type and flags, then read its
deployed slot and upgrade authority. Executable SHA-256 is over all
ProgramData bytes after the 45-byte metadata header, including any
allocated padding. Do not trim trailing bytes or hash the loader header.
An immutable authority is distinct from unavailable evidence. Unknown
loader formats or invalid account data cannot be considered unchanged.

For Anchor, the monitor reads the canonical IDL account derived from the
program ID. Check its owner, discriminator and declared data length before
inflating the compressed JSON. The comparable full IDL digest uses
SHA-256 of UTF-8 JSON with object keys sorted recursively and arrays
unchanged; whitespace and object-key order are ignored. Duplicate
object members and unsafe or malformed input are refused. All other fields,
including version, instructions, account ordering, type definitions and
the program address, participate in the digest. The separate raw source
artifact hash records provenance, not an interchangeable digest.
Only the legacy Anchor IDL account format is read. Program Metadata
publication and other IDL formats are unsupported. A missing legacy
account does not prove that no IDL is published.
An absent or unsupported IDL stays unavailable; a matching source
version alone does not establish a matching ABI.

Meteora pins come from two verified MIT SDK releases and their notices.
See [Bags IDL provenance](../../packages/bags/idl/README.md). Raydium pins
are from the published release facts in
[venue decoders](../venue-decoders.md) and
[the candidate catalog](../recorded-corpus.md). A full released IDL
with a mainnet address differs from a devnet-address IDL even if their
layouts agree. Do not normalize away that difference or synthesize a new
devnet pin. Where no comparable full source digest or version has been
verified, the corresponding expected field is null.

Astra A08 on the separate round-1 branch observed older devnet IDLs:
DBC 0.2.0 versus SDK IDL 0.2.2, DAMM v2 0.2.1 versus SDK IDL 0.2.5.
The handoff explicitly withheld executable qualification despite
recording payload digests, slots and authority. Those historic reads
are not approved baselines, are not current observations and were not
promoted to expected executable pins here. Pump.fun's earlier Block 0
drift likewise illustrates why a program address, a permissive decoder
tail and a source version do not establish a deployed version.

## Triage and fail closed

A status is evidence for the named program and cluster only. Review all
reason codes and missing fields; changes can coexist. The primary status
prioritizes executable/slot drift, then authority drift, then IDL drift,
then unavailable evidence. Only a complete match is unchanged. Published
observations and the expected pins are separate. Missing data is not
zero, immutable, unchanged, or safe.

| Status | Immediate response |
| --- | --- |
| `unchanged` | The complete compared evidence matches the recorded pins at the read point. Keep any existing pause in place; this does not authorize deployment, execution or automatic resume. Enforce source freshness and all independent qualification gates. |
| `upgraded` | Pause the affected live decoder bindings and dependent routes. Preserve the prior digest and slot, capture fresh independent read evidence, compare reviewed ABI/layout evidence and replay marked synthetic regressions. Even a redeployment with the same digest needs review. |
| `authority-changed` | Pause and escalate to the program/governance reviewer. Verify the previous and current authority independently, including any claimed immutable state. A byte-for-byte executable match is not sufficient. |
| `idl-mismatch` | Pause the affected decoder bindings. Compare the entire permitted pinned IDL with the observation, identify version/layout differences, check whether the published IDL is stale, and add independent synthetic regression coverage. Do not adopt an IDL merely because the program returns it. |
| `unavailable` | Pause or keep unqualified. Check configuration, account ownership/shape, RPC completeness and whether an approved comparison pin exists. An absent IDL or unknown executable hash cannot be waved through. Never substitute a baseline from another cluster or a previous healthy row. |

Follow the A17b pause-registry pattern operationally: bind refusal to
cluster + program + reviewed executable identity, carry a reason and
evidence reference, and retain the last valid historical decoder version
without reclassifying new observations under it. Keep unknown/drifted
program observations quarantined from downstream interpretations.
Do not infer a DAMM action pause bit from this deployment report, or use
a provider-level pause as an economic lock. Preserve gaps and prior
journals. No writes to chain or runtime registry are performed by this tool.

To resume, a separate independent F6/F13 review must bind the executable,
authority, exact ABI, cluster identity and relevant decoder tests to a
new approved pin, account for all dependent programs and reconcile gaps.
See [F6 qualification](../frontier/meteora-raydium-transactions.md) and the
[F15 boundary](../frontier/README.md#f15-small-boundary-items). A single-source report does not establish freshness at later use.
It also cannot exclude changes between account reads. Leave runtime admission and
protected money paths fail closed; no new dispatch is authorized by
this monitor. Missing executable/authority qualification and actual
runtime binding remain frontier work, not a passed live gate.

S115 adds a report-level and per-row `synthetic` boolean. An injected
test transport or synthetic manifest marks the entire report synthetic;
such reports cannot enter the non-synthetic report observation lane.
The offline `scripts/ops-status-metrics.mjs drift <report.json>` exporter
validates the complete current devnet inventory and timestamp before
emitting bounded counts. It requires an explicitly supplied positive safe
integer `--max-age-seconds` limit for report availability; there is no
default. Missing or invalid numeric limits and missing provenance in older
reports emit unavailable without comparison counts, not a clean comparison.
Any manually supplied limit is an observation window only, not an approved
policy. See [alerts](alerts.md) for the synthetic freshness test design and
first actions.
