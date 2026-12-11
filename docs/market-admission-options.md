# Marketplace admission options (Q07 remains open)

This is a decision register, not an admission, eligibility, trading, or
publication policy. The marketplace is a discovery and routing-preview surface,
not a venue. The options below are the open alternatives in
[frontier design Q07](frontier/ui.md#2-blocking-questions-and-options) and
[the frontier decision register](frontier/README.md). No alternative is
selected by this document.

| Option | Catalog scope | Tradeoffs / prerequisites for an owner and counsel decision |
| --- | --- | --- |
| A — Bark-launched only | Projects with evidence of Bark launch origin | Narrower catalog; still requires qualified origin evidence, operational review, delisting/appeal rules, and permitted public wording. |
| B — Reviewed external tokens | Bark projects plus external projects admitted by review | Broader discovery; increased evidence acquisition, verification, moderation and appeal workload. Decide review authority, criteria and evidence retention before enabling. |
| C — Broad automated listing | Catalog built using counsel-approved automated listing rules | Larger coverage; stronger source qualification, operations, correction, monitoring and abuse-handling requirements. Decide rule versioning, review/override conditions and delisting/appeal handling first. |

The existing `AdmissionPolicy` interface remains the seam. Its **scaffold
default**, `barkOnlyAdmission`, records admitted only for explicitly observed
Bark launch origin; observed external origin is refused and missing or
unavailable origin is pending. TODO(Q07): the final catalog and eligibility
policy, re-admission, grounds for removal, review authority, appeals and public
visibility require a decision. Neither a project ID nor a provider label is
origin evidence. Admission records an administrative decision, not a token
quality assessment or permission to trade.

Cross-cutting open constraints:

- Q05 / [F14](frontier/compliance.md): approved eligibility/terms, wording,
  audience, permitted processing and retention, correction and rights access.
- Q08: production identity, storage/permissions, atomic idempotency, operation
  and audit policy; the local reference stores do not settle these questions.
- Q09: approved source, binding, coverage and freshness for admission and
  ongoing observations; a source outage is not proof of token quality.
- Delisting removes discovery/search visibility, retains the administrative
  history and does not initiate an effect; history access remains subject to
  the applicable policy. The synthetic [listing workflow](listing-workflow.md) records appeals without
  implicitly reopening a listing or selecting a wider policy.

No escrow, order book, OTC desk, seller scoring, listing charge or paid ranking
mechanism is implemented. Venue preview fields remain observations supplied by
the venue; admission does not introduce creator/support fee fields or provide
consent. See [marketplace contract](market.md).
