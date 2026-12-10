# Support case, attachment, audit and export data flow

Snapshot: wave 3 through prompt 76 (`2727583`). The support model allows
local case records and reporting, not payment/compensation execution,
qualified reconciliation or approval of real-data retention/deletion.

```mermaid
flowchart LR
  subgraph requester["Untrusted case input"]
    R["Requester / operator content, attachment input"]
  end
  subgraph host["Trusted local host"]
    G["Principal/role binding, service port, clock"]
    SL["SLA, routing, retention policy"]
  end
  subgraph domain["Support service boundary"]
    HTTP["Synthetic support HTTP adapter"]
    VAL["Case validation and secret screening"]
    ATT["Attachment metadata validation"]
    WR["Support workspace"]
    SC["Process-local attachment / routing state"]
    C["Append-only case repository"]
    V["Replay / routing / status / SLA"]
    EX["Redacted scoped export"]
    DENY["Payment and deletion frontier stubs"]
  end
  R --> HTTP --> WR
  R --> VAL --> C
  WR --> ATT --> SC
  G --> HTTP
  SL --> WR
  C --> WR --> SC
  C --> V
  SC --> V --> EX --> HTTP
  V --> DENY
  HTTP --> R
```

Input-to-validation arrows also cover the domain library call path.
The HTTP extension accepts a narrower injected service interface than
the full case library. Host code must bind owners and role grants
before invoking domain operations. The support HTTP adapter does not create
case journal entries: it reads the configured case repository and updates
process-local attachment/routing sidecars using expected versions.

| Boundary | Data / checks | Stores and output | Evidence |
| --- | --- | --- | --- |
| Requester/staff → service | Explicit synthetic host binding, owner/staff decision and read scope; route dispatch for support metadata/reporting with no external payment service. | Scoped response or denial. | [Support HTTP](../../../packages/server/src/routes/support/http.ts), [support workspace](../../../packages/support/src/workspace.ts), [workspace tests](../../../packages/support/test/workspace.synthetic.test.ts), [every-route scope checks](../../../packages/integration/test/scope-rate-contract.synthetic.test.ts). |
| Case input → persistent journal | Case category, record references, status, history, reason and timestamp; entry validation and secret screening. | In-memory or host-path file case journal; replayed case state, redacted log helper. | [Case](../../../packages/support/src/case.ts), [journal](../../../packages/support/src/repository.ts), [validator](../../../packages/support/src/validate.ts), [secret screening](../../../packages/support/src/secrets.ts), [secret boundary tests](../../../packages/support/test/secret-boundary.test.ts), [state/store tests](../../../packages/support/test/state-store-properties.synthetic.test.ts). |
| Attachment → metadata | Bounded supported content/encoding; decoded bytes/hash and allowlisted metadata, text screening. | Metadata record including byte count, content type and digest; no raw attachment bytes in the metadata result. | [Attachment descriptor](../../../packages/support/src/attachments.ts), [attachment tests](../../../packages/support/test/attachments.synthetic.test.ts). |
| Case state → routing / SLA | Recorded history, assignment versions, configured response policy and clock. | Process-local queue and assignment state, explicit unknown reporting where facts missing; no payment effect from routing/status. | [Routing](../../../packages/support/src/routing.ts), [SLA](../../../packages/support/src/sla.ts), [SLA report](../../../packages/support/src/sla-report.ts), [routing tests](../../../packages/support/test/routing.synthetic.test.ts), [SLA report tests](../../../packages/support/test/sla-report.synthetic.test.ts). |
| Journal → export / retention | Requester ownership or host admin and validated synthetic history; retention policy remains explicit and may be unavailable. | Redacted bounded case export; no raw underlying payloads; retention review disposition rather than deletion. | [Export](../../../packages/support/src/export.ts), [export tests](../../../packages/support/test/export.synthetic.test.ts). |
| Financial case → effect boundary | Supplied payment, finance or reconciliation references remain case facts. History-sensitive disposition does not constitute settled funds. | Pending financial resolution; `approvePayment` and `executePayment` throw typed frontier errors. | [Case replay](../../../packages/support/src/case.ts), [payments](../../../packages/support/src/payments.ts), [payment denial tests](../../../packages/support/test/payment-boundaries.synthetic.test.ts), [audit tests](../../../packages/support/test/audit.test.ts). |

## Review limits

Secret screening is tested for selected inputs, not proof that arbitrary text
or binary contains no sensitive material. A digest or case reference can be
linkable; a metadata record does not establish safe content scanning or legal
retention. Files are local reference stores, not proof of deployment isolation,
backups, transactional operation or external audit immutability. F10/F15 and
Q06 own authoritative settlement/payment roles and effects; F14/Q05 own real
retention, holds, rights handling and publication. See
[support hardening](../../handoff/wave3-50-harden-community-support.md),
[support extension handoff](../../handoff/wave3-68-support-extensions.md)
and [privacy map](../../privacy-data-map.md).
