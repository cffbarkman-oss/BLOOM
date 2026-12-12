# Helius — SDK 5.0-era read adapter

S111 implements the read-only contract of the dependency-free Helius adapter in
[`packages/venues/src/helius.ts`](../../packages/venues/src/helius.ts). The
2026-12-01 SDK release changed Sender, not the ordinary RPC or DAS read paths.
This change does not adopt the SDK, add a sending transport, enable a money
path or qualify Helius for production. Source context:
[BR-2026-12-04-018](#br-2026-12-04-018).

## Endpoint inventory

At the S111 baseline the only hard-coded host was `mainnet.helius-rpc.com`,
with `POST /` and the `api-key` query parameter. The injected `baseUrl` override
accepted arbitrary hosts and paths and could therefore select obsolete or
submission endpoints. No closed read host was hard-coded. A repository search
found instantiations only in venue tests (`credentials.test.ts`,
`providers.test.ts`, `read-contract.synthetic.test.ts`), not production callers.

The classifications below distinguish provider status from adapter permission.
They come from the report synopsis in the prompt and the public primary sources
linked below; they are documentation evidence, not endpoint probe results.

| Host | Path | Provider status | Adapter policy |
| --- | --- | --- | --- |
| `mainnet.helius-rpc.com` | `/` | ok — standard RPC/DAS | Documented root; offline synthetic configuration only in this batch. No mainnet requests permitted. |
| `devnet.helius-rpc.com` | `/` | ok — standard RPC | Default read root; no sends. |
| `beta.helius-rpc.com` | `/` | ok — documented beta mainnet RPC | Refused by the adapter; outside the read-host allowlist. |
| `staked.helius-rpc.com` | `/` | deprecated — standard mainnet RPC is its documented replacement | Refused. No automatic migration to a mainnet destination. |
| `sender.helius-rpc.com` and regional `*-sender.helius-rpc.com` | Sender paths | closed to new users as of SDK 5.0.0 | Refused, regardless of path; never redirected. |
| Former regional Sender hosts | `/ping` | closed — no replacement in the new Sender gateway | Refused. |
| `mainnet.helius-rpc.com` | `/fast` | ok for authenticated mainnet Sender only, **not a read path** | Refused, as are other non-root paths and submission URLs. |

There is consequently no legitimate regional-host read replacement to install:
select the current ordinary RPC root in configuration instead of repurposing
any Sender URL. No automatic fallback to another host or cluster is allowed.
The provider's documentation of a mainnet root does not grant permission to
contact it.

### Every adapter read path

Ordinary Solana JSON-RPC and DAS use the same HTTP `POST /` path with a query
parameter for authentication; method names are JSON-RPC body fields, not URL
paths.

| Adapter entry | Method(s) | Provider status |
| --- | --- | --- |
| `venue.rpc` | `getSlot`, `getAccountInfo`, `getMultipleAccounts`, `getTransaction`, `getSignaturesForAddress`, `getProgramAccounts`, `getTokenLargestAccounts`, `getTokenAccountBalance`, `getTokenSupply`, `getLatestBlockhash` | ok — standard read calls on ordinary RPC roots; actual availability remains subject to provider/cluster support. |
| `venue.getAssets(ids)` | `getAssetBatch` (no request for an empty ID list) | ok — documented DAS method. |
| `venue.getAssetsByOwner(owner, limit)` | `getAssetsByOwner` | ok — documented DAS method. |

The two DAS contracts are documented at the RPC root; actual authenticated
devnet availability and service behaviour have not been established by S111.
An absent or malformed observation is not evidence of an empty asset inventory.

## Configuration and refusal boundary

Use `HeliusOptions.baseUrl` only for the exact HTTPS standard RPC roots listed
as permitted above, optionally ending with `/`. The default is the devnet
root. Other origins, non-root paths, embedded credentials, pre-existing query
parameters or fragments are invalid. The adapter throws a static configuration
error that does not interpolate the supplied URL. Credentials remain separate:
the caller passes the `apiKey` constructor option, injected from the process
environment at runtime, never a literal real credential, configuration file or a
credential-bearing `baseUrl`. No code reads a Helius key variable today (there is
no production caller), so no variable name is defined in `.env.example` or
[`docs/env.md`](../env.md); a future caller that reads one documents it there in
the same change. A missing or empty key remains
`VenueAuthRequiredError`. `URLSearchParams` encodes the query value rather than
concatenating an unescaped secret into the URL.

Both the RPC and DAS transports retain the same fixed endpoint. Redirects are
forbidden. The Helius-local RPC transport allows only the ten explicit
standard read methods listed above; passing an arbitrary method to the
underlying generic RPC call cannot turn this adapter into a submission client.
This policy is confined to Helius and does not change shared Solana RPC clients.
Existing shared read diagnostics continue to expose bounded, sanitized public
status/code/host information under AUD-113, rather than URL queries, raw
provider prose or credentials. Treat any deliberately enabled private debug
diagnostics as sensitive and never log them automatically.

S111 uses offline synthetic response fixtures only; they are not live provider
recordings or qualification evidence. No provider key was supplied, no mainnet
or devnet RPC request was made and no transaction was constructed, signed or
sent. Synthetic markers stay on the fixture data. A future independently
reviewed, authorized devnet read with an operator-supplied environment credential
would be required to establish live availability, quota and response parity;
that is not supplied or claimed here.

## BR-2026-12-04-018

The private research report is identified by the S111 prompt but its full text
was not made available. The link above refers to this local provenance note,
not a copy of the private report or an invented report URL. Its supplied
endpoint-change synopsis is corroborated by the published v5.0.0 changelog.
The exact comparison against the private report remains unavailable until
Bark Research supplies that report or a verifiable endpoint inventory excerpt.

Public primary references consulted for this inventory (2026-12-06):

- [Helius SDK changelog, pinned v5.0.0](https://github.com/helius-labs/helius-sdk/blob/v5.0.0/CHANGELOG.md) — Sender-specific transition and unchanged other methods.
- [Helius RPC endpoints](https://www.helius.dev/docs/api-reference/endpoints) — current RPC roots and retired staked endpoint policy.
- [Helius authentication](https://www.helius.dev/docs/api-reference/authentication) — query authentication and environment-secret guidance.
- [DAS getAssetBatch](https://www.helius.dev/docs/api-reference/das/getassetbatch) and [DAS getAssetsByOwner](https://www.helius.dev/docs/api-reference/das/getassetsbyowner) — the two read-only DAS contracts.
