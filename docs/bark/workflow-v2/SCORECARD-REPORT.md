# Evidence-qualified owner scorecard report

The scorecard reads a supplied local export and prints to stdout. JSON remains
the default; request Markdown explicitly:

```bash
python3 scripts/bark_scorecard.py /path/to/export.json
python3 scripts/bark_scorecard.py /path/to/export.json --format json
python3 scripts/bark_scorecard.py /path/to/export.json --format markdown
```

Use the existing scorecard input with `source`, timezone-qualified `retrieved_at`,
`scope` and `tasks`. This is a presentation option, not a task admission or export
conversion tool. Canonical task records require their existing export preparation;
the report does not fetch GitHub or modify records.

The report shows provenance, coverage, supplied task counts and these categories:
Merged & Verified, tasks reported as implementing, Blocked, CONTROL intake/review,
Awaiting Owner Decision and other supplied states. Each task includes its supplied
ID, title, Issue, state, worker/model and acceptance evidence. Verified tasks also
show their required merge SHA and post-merge evidence. CONTROL tasks show supplied
submission time and reviews.

Optional presentation fields are `title`, `acceptance_evidence`, `blockers` for
recorded blocking reasons, and `decision_description` for an Awaiting Owner Decision
task. Export-level `owner_decisions` displays any additional supplied descriptions.
These fields carry supplied text only; the formatter creates no decisions or
reasons. Absent or empty titles, reasons, descriptions and evidence read
**not supplied**. No tasks in a category means only that no such tasks were supplied.

Existing `measure()` validation and arithmetic apply in both modes. Timing and
acceptance metrics include sample counts. Worker usage includes usage sample counts;
actual USD account charges include charge sample counts and supplied sources.
Missing usage/cost samples remain **unavailable**, while a sourced zero remains
zero. List-price estimates are rejected by the existing actual-charge validation.
Partially supplied measurements cover only their samples, not every task.

JSON represents missing actual cost samples as `null`; Markdown displays them as
unavailable. Sourced actual charges retain exact decimal arithmetic and are
represented as decimal strings in JSON, including `"0"` for a sourced zero.
An internal accumulator is never exposed in the measured output. Do not invent
a zero charge for an unknown cost. This corrects the pre-existing missing-cost
serialization finding TASK001-F002 without changing the recorded Task 001 result.

Task order is deterministic by ID and Issue within fixed sections. Displayed charge
sources are sorted by their canonical JSON text, retaining duplicate samples and
leaving measurement order unchanged. Supplied text
is displayed as literal text: punctuation is encoded as character references and
control characters/line breaks become visible escapes. Embedded Markdown, HTML,
links and line breaks cannot create report sections or active links. Structured
values use sorted JSON keys. Supplied evidence references are displayed without
opening them or verifying their claims.

An export does not establish current process activity. “Reported as implementing”
describes a supplied state. Retrieval time and scope describe the supplied snapshot,
not an independently checked freshness or completeness guarantee. Empty or fixture
output never establishes operational throughput. Activity intervals, post-merge
observations, provider charges and actual recovery receipts remain explicit
limitations when unmeasured. The report uses no credentials, network or model calls.

Focused verification:

```bash
python3 -m unittest discover -s tests -p 'test_bark_scorecard.py'
git diff --check
```

The mixed-state fixtures exercise presentation only. Worker checks and self-review
do not establish CONTROL acceptance, exact-integration CI, human approval, merge,
production release or Workflow V2 activation.
