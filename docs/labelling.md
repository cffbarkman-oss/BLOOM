# Labelling: the one task code cannot do

Ledger item #25 is `partial-human`. It needs 200 launches judged by a person, and nothing here
pretends otherwise. What this intake does is make the judgement **auditable and counted** instead of
living in a spreadsheet.

~~~bash
bark-recon label add <mint> --verdict rug --notes "price hit zero within four hours"
bark-recon label status
~~~

~~~text
labels /tmp/labels.jsonl

  labelled  1 of 200 (199 to go)
  verdicts  rug 1, survivor 0, unclear 0
  unclear   0% of decisions
~~~

---

## The record

| Field | Why it is required |
| --- | --- |
| `mint` | the subject, not a symbol that can be reused |
| `verdict` | `rug`, `survivor` or `unclear` - the third exists so nobody is forced to guess |
| `verifier` | **a label without a person is not evidence** |
| `labelledAt` | when the decision was made, not when the token launched |
| `notes` | what the verifier actually looked at |

A duplicate mint is **refused**, not overwritten: two contradictory labels for one token with no
record of which is newer is worse than one label.

---

## What the progress line is really saying

- **`labelled 0 of 200`** - the benchmark is blocked on this file, not on code.
- **`unclear` above 20%** - the definition of "rug" needs sharpening before more time is spent; the
  tool says so instead of letting a vague label set harden into a benchmark.

---

## What it does not do

No auto-labelling, no suggested verdicts, no import from a token list. A model that guesses rugs and
then scores itself on its own guesses is the failure mode this whole benchmark exists to avoid. The
`--notes` field is where a person's reasoning goes; nothing generates it.
