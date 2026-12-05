# HTTP API and client data flow

Snapshot: wave 3 through prompt 76 (`2727583`). This is the reference HTTP
server contract; it includes existing legacy routes and optional synthetic
adapters. It is not a claim about a deployed reverse proxy, TLS termination
or a production identity system.

```mermaid
flowchart LR
  subgraph caller["Untrusted caller"]
    C["URL, method, headers, body, cursor"]
    SDK["Typed API client"]
  end
  subgraph host["Trusted host configuration"]
    K["Key store + identity / grant bindings"]
    OPT["Scoped service ports, clock, local paths and policy"]
  end
  subgraph http["Server and transport boundary"]
    G["Global quota, route match"]
    A["Route / principal admission and quota"]
    B["Adapter-specific parsing and current grant checks"]
    D["Dispatch to read model / permitted record service"]
    W["Wire projections and typed errors"]
  end
  subgraph stores["Local state / injected observations"]
    Q["Quota and idempotency stores"]
    H["History, project, ledger, domain repositories"]
    X["Frontier-pending effect stubs"]
  end
  C --> G
  SDK --> G --> A --> B --> D --> W
  W --> C
  W --> SDK
  K --> A
  K --> B
  OPT --> D
  A --> Q
  B --> Q
  D --> H
  D --> X
  W --> T["Best-effort request metrics / structured logs"]
```

| Boundary | Inputs and checks | State / output | Evidence |
| --- | --- | --- | --- |
| Caller → HTTP dispatcher | Parsed request target and route template; explicit method and route match. Separate global and caller budgets; public, key-gated and adapter-specific gates. | Route or unmatched quota state, typed refusal, stable request ID. | [Server](../../../packages/server/src/server.ts), [routes](../../../packages/api/src/routes.ts), [surface tests](../../../packages/server/test/surface-contract.synthetic.test.ts), [every-route scope/rate tests](../../../packages/integration/test/scope-rate-contract.synthetic.test.ts). |
| Credential → identity | Key verification and route scopes; optional host-owned account/principal grants and feature options. Header or supplied ID alone is not a domain identity. Specialized adapters enforce own binding and mode rules. | Caller budget subject and scoped read/write decision; 401 includes Bearer challenge where applicable. | [KeyStore](../../../packages/auth/src/keys.ts), [launchpad identity](../../../packages/server/src/routes/launchpad/identity.ts), [authentication challenge tests](../../../packages/server/test/auth-challenge.synthetic.test.ts), [launchpad read tests](../../../packages/server/test/launchpad-read.test.ts), domain tests in the companion flows. |
| Request body/query → service | Route-specific validation, amount strings, scoped cursors, bounded bodies; no effect authority conferred by passing schema validation. | Parsed command or stable error; local idempotency reservations/results for supported record mutations. | [Launchpad body parser](../../../packages/server/src/routes/launchpad/body.ts), [idempotency](../../../packages/server/src/routes/launchpad/idempotency.ts), [transport property tests](../../../packages/api/test/transport-properties.synthetic.test.ts), [hardening tests](../../../packages/server/test/launchpad-hardening.synthetic.test.ts), [idempotency repository tests](../../../packages/server/test/idempotency-repository.synthetic.test.ts). |
| Dispatch → stores / ports | Injected services and account-specific reads; absent ports do not fabricate observations. The launchpad effect stub is distinct from supported record/draft routes. | Read-model DTOs and draft/record acknowledgement only on those scaffolds; effects return frontier-pending. | [Launchpad ports](../../../packages/server/src/routes/launchpad/ports.ts), [frontier handler](../../../packages/server/src/routes/launchpad/frontier.ts), [frontier tests](../../../packages/server/test/launchpad-frontier.test.ts), [R1/R2 seed and contract tests](../../../packages/integration/test/openapi-contract.synthetic.test.ts). |
| Quota → local storage / diagnostics | Route-policy budgets, bound principal or verified credential, configured optional trusted IP digest; rate windows and abuse thresholds are host policy. | In-memory default or opt-in local file buckets, `Retry-After` on ordinary 429, optional observational signals. | [Policy](../../../packages/api/src/limit-policy.ts), [bucket store](../../../packages/api/src/limits.ts), [server limiter](../../../packages/server/src/rate-limit.ts), [bucket tests](../../../packages/api/test/limits.synthetic.test.ts), [rate and signal tests](../../../packages/server/test/rate-limit.synthetic.test.ts). |
| Output → caller / telemetry | Wire projection and bigint-to-decimal-string encoding; appropriate error and cache metadata. Legacy HTML/SVG response builders attach content policy and nosniff headers. Logs and metrics observe completed request metadata via separate best-effort path. | JSON, HTML/SVG or typed error; template-based request metrics. | [Server response helpers](../../../packages/server/src/server.ts), [page HTML tests](../../../packages/server/test/page-html-contract.test.ts), [observability tests](../../../packages/server/test/observability.synthetic.test.ts). |
| Server → client | Generated route/types/wire schema from declared API contract; injected transport responses untrusted. | Validated response / client errors. | [API client](../../../packages/api-client/src/index.ts), [client response tests](../../../packages/api-client/test/response-contract.synthetic.test.ts), [OpenAPI](../../openapi.json), [contract test suite](../../../packages/integration/test/openapi-contract.synthetic.test.ts). |

## Cross-cutting private data paths

Search, notifications, rights requests, wallet tracking, staff views,
support, creator content, listing and paper options are host-injected
synthetic services (`ServerOptions`). See the companion domain diagrams;
the [privacy map](../../privacy-data-map.md) enumerates stores and personal
fields. Rights requests go to the local compliance service and explicit
per-store adapter ports, not a generic database dump. The
[privacy HTTP tests](../../../packages/server/test/privacy-http.synthetic.test.ts)
pin own-scoped bundles, expiry, grant rechecks and unavailable/retained
outcomes. Deletion does not rewrite original immutable histories.
Product telemetry is a separate synthetic consent pipeline, not a default
HTTP collector; see [product analytics](../../product-analytics.md) and
[consent/ingestion tests](../../../packages/telemetry/test/product-analytics.synthetic.test.ts).

## Review limits

A route declaration and response schema do not guarantee its implementation's
authorization or real provider behavior. Local receipt/idempotency state is
not an authoritative effect reconciliation fence. Single-process quota
defaults and optional local-file state are not distributed abuse controls.
See [API contract verification](../../handoff/wave3-55-api-fuzz-contract.md),
[ops verification](../../handoff/wave3-56-verify-ops-cli-supplychain.md),
[quota policy](../../rate-limits.md) and
[privacy STOP disposition](../../handoff/wave3-74-privacy-export-delete.md).
TLS, infrastructure, live host identity and legal-data policy remain outside
these local tests (Q02/Q05/Q08).
