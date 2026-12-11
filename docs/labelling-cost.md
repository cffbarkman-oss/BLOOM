# What the 200 labels would cost

The benchmark is blocked on a person. A person deserves a **number**, not an open-ended favour.

---

## The mechanical cost is zero

| Step | Cost |
| --- | --- |
| record a decision | one command: `bark-recon label add <mint> --verdict … --notes …` |
| fields per label | 5, of which **2 are typed** (`--verdict`, `--notes`); the rest are automatic |
| joining to data | `label export`, once at the end |
| checking usability | `label audit`, instant |

Everything around the judgement is automated. **The expense is the judgement itself.**

---

## The judgement, estimated

Looking at one launch honestly means: the chart, the holder distribution, the deployer's history, and a
decision about whether it rugged within the window. A realistic range is **2–5 minutes** per launch,
which puts 200 at **7–17 hours** of focused work.

**This figure is INFERRED, not measured** — and the repo does not put estimates in tables without
saying so.

---

## The estimate becomes a measurement as soon as labels exist

Every label carries a timestamp, so the gap between consecutive decisions is the pace. `label cost`
computes it, excluding breaks:

~~~text
$ bark-recon label cost --file labels.jsonl
labelling cost

  decisions   4 (breaks excluded: 0)
  median      60s per label, from 3 intervals
  p90         60s per label
  remaining   196 labels, about 3.3h at the median

  this measures the pace of whoever labelled the file; with one session it describes one person
~~~

| Rule | Why |
| --- | --- |
| gaps over 30 minutes are **excluded** | a night between two labels is not a slow decision |
| median **and** p90 | the median is the typical case; p90 is the launch that needed a second look |
| "with one session it describes one person" | a pace measured once is a person, not a process |

---

## What this changes about the ask

Before: *"somebody needs to label 200 launches."*
After: **"8 hours of focused work, in two sessions, with the intake and audit already built, and the
per-label pace measured as it goes."**

That is a request someone can accept or decline on its merits — which is the only kind worth making.
