# Alert dry run

Introducing a system that can page a person by letting it page someone is not a plan. The alerts
command runs a rules file against a recorded event stream and reports what would have been sent,
using a channel that counts and never sends.

This is a historical calibration, not a simulation of arrival order: valid trades are replayed
by ascending block time before any rules are evaluated. Equal timestamps use the shared event
replay order (slot, transaction position, event occurrence), with a deterministic identity
fallback when ordering metadata is missing. The fallback is not proof of chain chronology.

    bark-recon alerts --rules rules.json --store events.jsonl

    alert dry run - no delivery was attempted

      rules  4 from /tmp/rules.json
      events 6 from /tmp/bark-live4/events.jsonl
      would  2 notification(s)

      watch-observed-mint    fired   1   suppressed: 5x event is for another token
      first-touch            fired   1   suppressed: 5x event is for another token
      strict-size            fired   0   suppressed: 1x below the value threshold, 5x event is for another token
      unwatched-mint         fired   0   suppressed: 6x event is for another token

      no event mentions what these rules watch - they were never given a chance:
        unwatched-mint

---

## The distinction the report exists for

| Behaviour | What it means |
| --- | --- |
| fires | the rule would have notified |
| suppressed with a reason | the rule was too strict, or the value too small |
| no fire, only another-token | the rule watched something nobody traded |

The third row is not a tuning problem. A rule that never saw a relevant event has not been tested
by this stream at all, and calling it quiet would be the same mistake as calling an unmeasured
latency fast.

---

## What it will not do

- Send anything. The channel records; the first line of the output says no delivery was attempted.
- Implement trending filters. Such a rule is refused with the evaluator's existing reason: it needs
  an index of criteria that does not exist.
- Hide a malformed store line. Lines without a mint are counted and reported separately; they were
  never evaluated.

---

## Why this shape

A rules file is an opinion about what matters. Running it against a real recorded stream before any
channel exists is the only way to find out whether the opinion matches the data - and it is the same
discipline as the synthetic calibration: decide first, look second, publish both.
