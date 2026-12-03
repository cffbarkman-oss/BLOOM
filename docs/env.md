# Environment and credentials

`.env.example` lists the application environment variables currently read by the checkout. It
contains only empty placeholders. `.env` and other `.env.*` files are ignored (except the example).
The scripts do not implicitly load a dotenv file; supply environment values explicitly at runtime.
Use localnet/devnet for development and leave values unset for offline verification. An RPC URL
may itself contain a credential; never track actual values or put them in logs or examples.

## Application environment

| Variable | Reader | Unset behaviour |
| --- | --- | --- |
| `SOLANA_RPC_URL` | `packages/cli/src/main.ts` (`parseArgs`, RPC client construction) | `--rpc` overrides it. Commands that need RPC otherwise use the existing public RPC default; provide a localnet/devnet endpoint for development. |
| `BARK_RPC_URL` | `scripts/fetcher-rpc.mjs` | Fetcher import throws if it or `BARK_ADDRESS` is missing or empty, before constructing the client. |
| `BARK_ADDRESS` | `scripts/fetcher-rpc.mjs` | Same required-config check; this is a public address to observe, not a private key. |
| `E2E_RPC_URL` | `scripts/e2e.mjs` (explicit `--live` branch) | The existing live mode defaults to a public RPC when unset. The default offline e2e run does not read this variable or call the network. |
| `BARK_ENV` | `scripts/seed.mjs` | The offline synthetic seed refuses writes in production; an unset value is not a production safety designation. |
| `BARK_DATA_DIR` | `scripts/seed.mjs` | Seed refuses a missing or empty target. Supply an explicit dedicated synthetic directory under an existing parent; only recognized synthetic data may be replaced. |

The blank `E2E_RPC_URL` placeholder is not a usable URL. Do not run live mode for offline verification.

## Host, CI and test environment

These are supplied by the host/test runner, not application credential configuration.

| Variable | Reader | Purpose / unset behaviour |
| --- | --- | --- |
| `USER` | `packages/cli/src/main.ts` (label record creation) | Verifier provenance; defaults to `unknown`. |
| `UPDATE_GOLDEN` | `packages/cli/test/page-contract.test.ts`, `packages/cli/test/page-html-golden.test.ts` | Only `1` opts into rewriting golden files; otherwise tests compare with existing fixtures. Leave unset for normal verification. |
| `GITHUB_ACTIONS` | `scripts/unverified.mjs` | Enables CI reporting if set. |
| `GITHUB_STEP_SUMMARY` | `scripts/unverified.mjs`, `scripts/validator.mjs` | Optional CI summary path. |
| `PATH` | `scripts/verify-chain.mjs` (child process environment) | Inherited host search path with the validator binary path prepended. |

## Key-gated integrations

Provider adapters currently accept credentials through explicit constructor options, not direct
`process.env` reads. No unused provider variable names are invented in the example. A deployment
must inject credentials explicitly; an absent or empty key must not be replaced by a fake key or
an empty/healthy result.

| Integration | Code that accepts credentials | Missing-key behaviour |
| --- | --- | --- |
| Helius | `packages/venues/src/helius.ts` (`HeliusVenue`, `apiKey`) | Constructor throws `VenueAuthRequiredError`. |
| Birdeye | `packages/venues/src/birdeye.ts` (`BirdeyeVenue`, `apiKey`) | Key-gated request throws `VenueAuthRequiredError`. |
| Fomo | `packages/venues/src/fomo.ts` (`FomoVenue`, `apiKey`) | Key-gated request throws `VenueAuthRequiredError`. |
| Pump.fun | `packages/venues/src/pumpfun.ts` (`PumpFunVenue`, `apiKey`) | Key-gated request throws `VenueAuthRequiredError`. Reference venue only (Q01 undecided). |
| Bark HTTP API | `packages/server/src/server.ts` (`ServerOptions.keys`, injected key store) | Protected routes refuse absent/invalid credentials with HTTP 401 and the typed `unauthorized` envelope. |

These existing guards are covered by provider and server tests. No keys are needed to run the offline
suite. The example contains no signing or wallet credentials; do not add any private keys or seed
phrases to the repository.
