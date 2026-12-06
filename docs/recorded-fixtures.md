# Public recorded transaction fixtures (F2 / F6)

Wave 3 prompt 58 adds a manual **read-only** capture tool for already-public
transactions. It extends the [wave 2 recorded transaction format](fixtures/recorded-tx.md)
with a version 2 [schema](fixtures/recorded-tx.v2.schema.json) for recorded
observations. Version 1 remains synthetic-only, and its schema, example,
validator and tests are unchanged. Neither version is a parity or settlement
oracle.

## Manual capture (off by default)

Build the workspace first (the script uses existing public-identity and
secret-shape checks). Choose the official unauthenticated public HTTPS Solana
JSON-RPC root for the specified cluster and an already-public transaction signature. No
private key, wallet, provider credential, signing capability or transaction
submission is required or supported. For example, after setting shell
variables `SIGNATURE`, `PROGRAM_ID` (the first outer instruction's program)
and `PUBLIC_RPC_URL` to the appropriate public values (for devnet,
`https://api.devnet.solana.com/`):

```sh
npm run build
mkdir -p /tmp/bark-captures/devnet
BARK_CAPTURE_ENABLED=1 BARK_RPC_URL="$PUBLIC_RPC_URL" \
  node scripts/capture-tx.mjs --cluster devnet --signature "$SIGNATURE" \
  --out "/tmp/bark-captures/devnet/${PROGRAM_ID}-${SIGNATURE:0:12}.recorded.json"
node scripts/check-recorded-fixtures.mjs "/tmp/bark-captures/devnet/${PROGRAM_ID}-${SIGNATURE:0:12}.recorded.json"
```

The supported cluster labels are `devnet` and `mainnet-beta` for public reads
only. `BARK_CAPTURE_ENABLED` must be exactly `1`; the canonical runner
`BARK_MAINNET_READ` permission must also be exactly `1` for a
mainnet-beta read. Round-3 work remains devnet-only for live observation;
no mainnet requests were made for S99. An unset, missing or disabled opt-in,
missing endpoint, invalid flags, unsupported identity or unsuitable
endpoint fails before fetching.

Capture and discovery use the same exact public-root policy. The only
accepted devnet root is `https://api.devnet.solana.com/`; the corresponding
mainnet-beta root is `https://api.mainnet-beta.solana.com/`, and either permits
one optional trailing slash. Custom hosts, paths (including paths URL
normalization might remove), ports, user information, query strings and
fragments are refused. Redirects are not followed and the supplied endpoint
is never emitted to the fixture or diagnostics. Only its pinned hostname
is retained. An independent cluster binding would be necessary before
admitting another provider; a caller's declaration is insufficient.

Only two `getTransaction` queries are made on a successful capture, using
`jsonParsed` and `base64`, requesting finalized commitment and supporting
legacy and version 0 transactions. If the transaction is unavailable, a response is
malformed, the views disagree on checked observations, or a secret-like
observation is encountered, capture fails rather than creating a misleading
fixture. The output path must have the declared cluster directory and
canonical recorded filename; the primary program must match the captured
observation. It is validated before writing and published from a staged complete file;
existing files are not overwritten. Capture is never invoked by tests, build, or CI against a live
endpoint. The cluster is bound to the pinned public endpoint, but these two
calls alone cannot independently establish the network genesis or deployment.

## Version 2 fields

All fields are required, with closed object shapes and explicit `null`
for unavailable observations. A present empty array means the endpoint
actually returned an empty list; missing data does not become zero or an
empty witness.

| Field | Meaning |
| --- | --- |
| `schemaVersion`, `recorded`, `synthetic` | Constants `2`, `true`, `false`. Recorded observations are not synthetic predictions. |
| `cluster`, `captureProfile`, `signature`, `slot`, `blockTime` | Cluster and its corresponding explicit read-only capture profile (`devnet-read-only` or `mainnet-read-only`), public transaction reference, checked canonical decimal slot, signed decimal time or null (Unix seconds). |
| `programId`, `programIds` | First outer instruction program and unique observed instruction program identities, in first-occurrence order (outer, then inner). Not a venue classification. |
| `preTokenBalances`, `postTokenBalances` | Version 1 row format: account, mint, token program, scale, exact canonical integer-string amount. Account indices are resolved using parsed account keys, including lookup-table keys. Incomplete rows are rejected; no guessed token program or amount. |
| `providerIntegers` | Null; native provider integer observations or predictions are not produced by this capture. |
| `outerInstructions`, `innerInstructions` | Ordered instruction metadata; inner groups preserve parent instruction index and order. Each row retains program ID, account references when present, stack height when present, parsed instruction type when present, and SHA-256 of the opaque base58 data text when present. No opaque payload bytes or arbitrary parsed instruction bodies are retained. |
| `logMessages` | Ordered RPC log strings or null. Opaque program data/return lines are replaced by explicit omission markers containing a SHA-256 digest of the original line. Other suspicious text is refused, not copied to diagnostics. |
| `rawAccountDataHashes` | Null: getTransaction provides transaction metadata, not historical pre/post account data bytes. Token balance numbers and raw transaction bytes are **not** substitutes for those account-data hashes. |
| `capturedAt`, `sourceHost`, `source`, `licenceNote` | UTC timestamp, hostname only, capture method and licensing note. |
| `provenance` | Method, both encodings, requested commitment, transaction digest and fixture integrity digest. |

Digests use SHA-256 with a `sha256:` prefix and lowercase hex. The raw
transaction digest is over decoded base64 bytes, not the encoded text. The
bytes are discarded; neither a raw signed wire body nor the parsed signature
array is retained. A public transaction signature reference is not signing
material. The fixture digest covers the captured fields and other provenance
fields, excluding only the fixture digest itself. It hashes UTF-8 JSON with
recursively sorted object keys, preserving array order. It can be recomputed
offline; the transaction, instruction and omitted-log digests cannot be independently
recomputed without their separately available public source observations.
A matching fixture digest indicates internal consistency, not authenticity
or an independent attestation.

## Offline gate and corpus policy

```sh
node scripts/check-recorded-fixtures.mjs
node --test scripts/capture-tx.synthetic.test.mjs
```

The default gate checks the recorded corpus under `fixtures/recorded/`
and supports checking individual paths as shown above. Single-signature v2 recorded files belong
directly under `fixtures/recorded/devnet/` or
`fixtures/recorded/mainnet-beta/`, named
`<programId>-<first 12 signature characters>.recorded.json`. The marker
remains visible outside the corpus directory. No synthetic-marker or
unmarked filename is accepted for a recorded fixture. An absent/empty corpus is allowed:
it proves no capture coverage. The [public devnet discovery corpus](recorded-corpus.md) extends
this gate with per-candidate subdirectories, classification wrappers and
manifests. The validator checks the versioned schema,
cluster/profile/hostname/filename agreement, row identity, provenance and digest consistency, and
conservative secret-like shapes. It cannot prove the absence of arbitrary
secrets; minimize and review all observations before committing, including
public memo/log content, association data and any evidence permissions.
No raw signed transaction bodies, wallet credentials, secret-bearing RPC URLs,
or private account association belong in the corpus.

**S99 legacy intake:** The v2 transaction shape and v1 corpus wrapper/manifest
family are retained, but their admission contracts are stricter. No earlier
recorded files are committed here. An unmarked basename or missing explicit
capture profile (including in older same-version artifacts) is not admitted
by the current offline checker. Preserve any externally retained legacy
material separately as unqualified; do not rename, fill missing provenance or
recompute hashes to promote it. Recapture from a permitted pinned endpoint
under the current contract if fresh observation is required.

Tests use invented RPC replies, never make a network request, and do not
commit recorded outputs from the stubs. No real public signatures were
provided for this prompt, so the corpus remains empty and no chain data
was captured. Future committed captures require an explicitly permitted public
signature or [opt-in devnet discovery](recorded-corpus.md) and scoped review, including the repository secret
scan (which deliberately treats some public references and digests as
credential-shaped).

## Licence and evidence limitations

Public chain data is captured here, **not program source**. No program
repository, binary or SDK code is included or assumed licensed by the
public visibility of a transaction. Existing original synthetic example
licensing is unchanged. Check third-party data and redistribution permissions
before retaining any capture.

The [F2 corpus](frontier/curve-engine-and-final-fill.md#5a-test-specification)
and [F6 qualification](frontier/meteora-raydium-transactions.md#5a-test-specification)
require matched, independently qualified evidence including deployment,
genesis, historical raw state, execution context, exact provider integers,
native/economic witnesses, independent comparison and review. None is
established by passing this gate; requesting finalized commitment is
not a verified settlement result. Historical account hashes and full
provider qualification remain unavailable through the allowed RPC method.
Do not infer fee, fill, migration, success, or authority from these
transport observations. Mainnet observation is not a substitute for
approved localnet/devnet executed qualification, and this tool never
initiates an execution.
