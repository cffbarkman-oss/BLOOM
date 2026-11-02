# Workflow scorecard owner report

- Source: CONTROL synthetic supplied export
- Retrieved at: 2026&#45;11&#45;01T19&#58;00&#58;00Z
- Coverage: synthetic&#44; no operational throughput
- Supplied task count: 3

States and evidence are supplied export claims. The export does not prove a process is currently running.
Empty or fixture data does not establish operational throughput.

## Merged & Verified

- Task: 001; title: not supplied
  - Issue: https&#58;&#47;&#47;example&#46;test&#47;1
  - Supplied state: Merged &#38; Verified
  - Worker: worker; model: model
  - Supplied acceptance evidence: not supplied
  - Merge SHA: aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
  - Post-merge evidence: synthetic&#45;proof

## Tasks reported as implementing

- Task: 002; title: not supplied
  - Issue: https&#58;&#47;&#47;example&#46;test&#47;2
  - Supplied state: Implementing
  - Worker: worker; model: model
  - Supplied acceptance evidence: not supplied

## Blocked tasks

- Task: 003; title: not supplied
  - Issue: https&#58;&#47;&#47;example&#46;test&#47;3
  - Supplied state: Blocked
  - Worker: worker; model: model
  - Supplied acceptance evidence: not supplied
  - Recorded reasons: not supplied

## CONTROL intake and review

No tasks supplied in this category.

## Outstanding owner decisions

No tasks supplied in this category.
Additional supplied owner decisions: not supplied

## Other supplied task states

No tasks supplied in this category.

## Measured metrics

- Accepted tasks: 1
- Supplied status counts: &#123;&#34;Blocked&#34;&#58; 1&#44; &#34;Implementing&#34;&#58; 1&#44; &#34;Merged &#38; Verified&#34;&#58; 1&#125;
- Mean assignment to verified (seconds): unavailable; samples: 0
- Mean review duration (seconds): unavailable; samples: 0
- First-pass acceptance (fraction): unavailable; samples: 0
- Maximum CONTROL queue age (seconds): unavailable; samples: 0

### Worker measurements

- Worker: worker; model: model
  - Tasks: 3; accepted: 1
  - Provider tokens: unavailable; usage samples: 0
  - Actual account cost (USD): 0&#46;6; sourced charge samples: 9
  - Charge sources: &#91;&#34;duplicate&#34;&#44; &#34;duplicate&#34;&#44; &#34;duplicate&#34;&#44; &#34;duplicate&#34;&#44; &#34;duplicate&#34;&#44; &#34;duplicate&#34;&#44; &#34;receipt&#45;0&#34;&#44; &#34;receipt&#45;1&#34;&#44; &#34;receipt&#45;2&#34;&#93;

## Limitations

Input coverage and evidence determine validity. Empty or fixture data does not establish operational throughput.
Missing titles, reasons and decision descriptions are not supplied. Missing usage or charges are unavailable.
Account charges include only supplied sourced actual charges; list-price estimates are not actual charges.
Supplied evidence is displayed without fetching or independently verifying it. Partial samples do not cover all tasks.
- Unmeasured: utilization without activity intervals
- Unmeasured: regressions without post&#45;merge observations
- Unmeasured: unknown provider charges
- Unmeasured: recovery without actual receipts
