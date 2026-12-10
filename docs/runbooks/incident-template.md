# Incident record template (Q06 open)

Use a restricted incident record for an operational, privacy, security,
provenance or data-integrity problem. This is a blank template for
synthetic/local work; no incident is asserted. Do not enter incident
payloads, credentials, signed material, wallet/user identifiers, private
message contents or raw provider URLs into the repository. Keep restricted
evidence references separate and redact the record before sharing.
Q05 retention/access and Q06 operating responsibility are unresolved;
this template neither authorizes retention/disclosure nor establishes
response times or production policies.

## Summary

| Field | Value |
| --- | --- |
| Local incident reference | |
| First detected (UTC timestamp; unknown if unavailable) | |
| Last observation / update (UTC) | |
| Reported state, affected package/run/store scope | |
| Observed symptoms / measurable evidence (sanitized) | |
| Expected behavior / relevant contract | |
| Impact observed / potential / unknown (distinguish) | |
| Synthetic-only or unqualified data boundary | |
| Current containment and unresolved risk | |

## Responsibility (not assigned)

| Role | Owner |
| --- | --- |
| Incident coordinator | TODO(Q06) |
| Technical investigation / containment | TODO(Q06) |
| Security and independent review coordination (F13) | TODO(Q06) |
| Support / escalation and moderation / appeal (where applicable) | TODO(Q06) |
| Privacy / compliance coordination (Q05) | TODO(Q06) |
| Communications approval | TODO(Q06) |
| Recovery / closure review | TODO(Q06) |

Owner selection, escalation rosters, severity classification, SLA targets,
approval policy and external communication procedures are not established
by this document. See the [decision register](../frontier/decisions.json)
and [blocking-question index](../frontier/README.md). Do not assign an
unconfirmed role, grant authority or claim a policy decision.

## Response log

| UTC time | Action or observation (sanitized) | Outcome / unknown | Restricted evidence reference |
| --- | --- | --- | --- |
| | | | |

Keep a chronological, append-only response log. Distinguish observations
from hypotheses and keep conflicting evidence visible. Preserve independent
originals under authorized access, not by copying raw records into this
template. If a problem affects local data processing, stop the affected
writer or consumer rather than acknowledge uncertain work. Use the
[serve](serve.md), [indexer](indexer.md), [replay](replay.md),
[metrics](metrics.md), [secret-scan](secret-scan.md) or
[licence gate](licence-gate.md) playbook as appropriate.

## Recovery and follow-up

- Containment action and observed result:
- Evidence scope, gaps and integrity/replay review:
- Corrective change and source commit or prompt reference:
- Named regression tests, exit codes and observed counts:
- Outstanding protected/frontier boundary, audit ID or policy blocker:
- Privacy/retention and authorized-disclosure review status:
- Independent review disposition (unknown until recorded):
- Decision required before resuming service or closing:
- Recovery/closure owner and timestamp: TODO(Q06)

Unknown finality, history or obligations remain unknown; do not close
them through a support action or by editing an authoritative record.
There is no authorization here to move funds, invoke payments, approve
compensation, repair in place, release a product or declare security
clearance. A local passing verification is only evidence that the
specified checks passed. Code written, tests passing, independent review
and production readiness are separate states.
