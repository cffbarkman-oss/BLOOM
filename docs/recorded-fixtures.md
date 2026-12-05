# Public recorded transaction fixtures (F2 / F6)

Wave 3 prompt 58 adds a manual **read-only** capture tool for already-public
transactions. It extends the [wave 2 recorded transaction format](fixtures/recorded-tx.md)
with a version 2 [schema](fixtures/recorded-tx.v2.schema.json) for recorded
observations. Version 1 remains synthetic-only, and its schema, example,
validator and tests are unchanged. Neither version is a parity or settlement
oracle.

## Manual capture (off by default)

Build the workspace first (the script uses existing public-identity and
secret-shape checks). Choose an unauthenticated HTTPS Solana JSON-RPC endpoint
for the specified cluster and an already-public transaction signature. No
private key, wallet, provider credential, signing capability or transaction
submission is required or supported. For example, after setting shell
variables `SIGNATURE`, `PROGRAM_ID` (the first outer instruction's program)
and `PUBLIC_RPC_URL` to the appropriate public values:

```sh
npm run build
mkdir -p /tmp/bark-captures/devnet
BARK_CAPTURE_ENABLED=1 BARK_RPC_URL="$PUBLIC_RPC_URL" \
  node scripts/capture-tx.mjs --cluster devnet --signature "$SIGNATURE" \
  --out "/tmp/bark-captures/devnet/${PROGRAM_ID}-${SIGNATURE:0:12}.json"
node scripts/check-recorded-fixtures.mjs "/tmp/bark-captures/devnet/${PROGRAM_ID}-${SIGNATURE:0:12}.json"
```

The other allowed cluster label is `mainnet-beta`, for public reads only.
`BARK_CAPTURE_ENABLED` must be exactly `1`; missing or disabled opt-in,
missing endpoint, invalid flags, unsupported identity or an unsuitable
endpoint fail before fetching. Use only public endpoints: URLs containing
user information, query strings or fragments are rejected, redirects are
not followed, and the endpoint is never emitted to the fixture or diagnostics.
Only its hostname is retained; known standard Solana endpoint/cluster mismatches
are rejected. A provider that requires authentication or
does not support the required reads is not suitable for this tool.

Only two `getTransaction` queries are made on a successful capture, using
`jsonParsed` and `base64`, requesting finalized commitment and supporting
legacy and version 0 transactions. If the transaction is unavailable, a response is
malformed, the views disagree on checked observations, or a secret-like
observation is encountered, capture fails rather than creating a misleading
fixture. The output is validated before writing and published from a staged complete file;
existing files are not overwritten. Capture is never invoked by tests, build, or CI against a live
endpoint. The cluster is operator-declared; these two calls alone cannot
independently establish the network genesis or deployment.

## Version 2 fields

All fields are required, with closed object shapes and explicit `null`
for unavailable observations. A present empty array means the endpoint
actually returned an empty list; missing data does not become zero or an
empty witness.

| Field | Meaning |
| --- | --- |
| `schemaVersion`, `recorded`, `synthetic` | Constants `2`, `true`, `false`. Recorded observations are not synthetic predictions. |
| `cluster`, `signature`, `slot`, `blockTime` | Declared cluster, public transaction reference, checked canonical decimal slot, signed decimal time or null (Unix seconds). |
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
`<programId>-<first 12 signature characters>.json`. No synthetic-marker
filename is accepted for a recorded fixture. An absent/empty corpus is allowed:
it proves no capture coverage. The [public devnet discovery corpus](recorded-corpus.md) extends
this gate with per-candidate subdirectories, classification wrappers and
manifests. The validator checks the versioned schema,
cluster/filename, row identity, provenance and digest consistency, and
conservative secret-like shapes. It cannot prove the absence of arbitrary
secrets; minimize and review all observations before committing, including
public memo/log content, association data and any evidence permissions.
No raw signed transaction bodies, wallet credentials, secret-bearing RPC URLs,
or private account association belong in the corpus.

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
