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
- **`scripts 282 more labels, not counted`** - scripts wrote these labels, so they do not move the
  target. The other lines cover only the labels by a person. A label counts as a script's when its
  `verifier` starts with `dexscreener-`, or ends in `-sample` or `+decay`; `label add` writes your
  user name instead. The line is left out when the file has no such labels. `label cost` does not
  make this split yet: it still counts every label in the file.
- **`unclear` above 20%** - the definition of "rug" needs sharpening before more time is spent; the
  tool says so instead of letting a vague label set harden into a benchmark.

---

## What it does not do

No auto-labelling, no suggested verdicts, no import from a token list. A model that guesses rugs and
then scores itself on its own guesses is the failure mode this whole benchmark exists to avoid. The
`--notes` field is where a person's reasoning goes; nothing generates it.

---

## Joining labels to observations

    bark-recon label export --store events.jsonl --labels labels.jsonl --out dataset.jsonl

    dataset /tmp/bark-live4/events.jsonl + /tmp/demo-labels.jsonl

      rows            1 (rug 0, survivor 1)
      labels w/o data 1
      unlabelled      5
      unclear         0
      malformed store 0 line(s)

      a label naming a mint the store never saw is not a data point:
        So1111...1112

A row needs both halves. Everything dropped is named: labels with no stored trades, store mints
without a label (the backlog), unclear verdicts, and malformed lines. Exit 1 when a label has no
observation, so a file that looks fine but is half-empty cannot pass as a dataset.

---

## Is the dataset usable yet?

    $ bark-recon label audit --dataset /tmp/dataset.jsonl
    dataset audit /tmp/dataset.jsonl

      rows       1
      classes    rug 0, survivor 1
      timestamps 0 of 1 present

      not ready:
        - only 1 of 40 rows: label 39 more
        - only 0 rug rows: a precision estimate needs at least 10
        - only 1 survivor rows: a recall estimate needs at least 10
        - 1 row(s) have no lastTradeAt: record timestamps in the store before scoring
    (exit 1)

The thresholds are conservative and stated: 40 rows, 10 per class, and every row timed. Smaller
files are not errors - they are earlier - but they are not scoreable, and the tool says which gap to
close next. Exit 1 when anything blocks, so a dataset cannot look finished by being small.

---

## Where the timestamp actually lives

The first export reported "timestamps 0 of 1 present" against a real store, and the fault was the
reader, not the store: events carry blockTime on the envelope, and the reader was looking for a
payload.timestamp that the decoder never writes.

Fixed to read blockTime first with payload.timestamp as a fallback. The same dataset now reports
"timestamps 1 of 1 present", and the only remaining blockers are the honest ones: one row, one class.

This is worth recording because the audit did its job twice: it flagged a real defect, and the defect
turned out to be in the newest code rather than the oldest.
