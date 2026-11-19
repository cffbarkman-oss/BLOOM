# What the ledger's statuses actually measure

The map's final synthesis claims the top ten are "almost entirely integration and measurement". This
round tested that claim and, while testing it, found something more useful.

---

## The measurement

    OLD=$(git log --format=%h -n 31 | tail -1)      # 6bfa53f, thirty commits back
    git show $OLD:docs/claims.json > /tmp/old.json
    # diff statuses per rank against HEAD

    changed: 0
    top-10 changed: []

**Not one of the twenty-five statuses moved in thirty commits** - the span that built the RPC
client, the scheduler wiring, serve, the basis/chain/series commands, the labelling pipeline, the
alerts stack and the CLI harness.

---

## Why that is not a contradiction

The status vocabulary is coarse on purpose: built, partial-code, partial-deploy, partial-human.
Everything above happened **inside** items already marked partial, because partial means "some of
this exists and the rest needs a resource". Adding an RPC client to a partial indexer makes the
indexer better without making it finished.

So the ledger answers one question well - **how close is this to done** - and cannot answer
**how much moved this month**. Those are different questions and now they are written down as
different questions.

---

## The claim, tested

| Rank | Item | Status |
| --- | --- | --- |
| 1 | #24 indexer | partial-code |
| 2 | #18 server | partial-code |
| 3 | #11 chart | partial |
| 4 | #3 launch spec | built |
| 5 | #10 order entry | partial |
| 6 | #2 managed slice | partial-deploy |
| 7 | #13 labels | partial |
| 8 | #19 honeypot | partial-deploy |
| 9 | #20 latency | partial-deploy |
| 10 | #25 benchmark | partial-human |

Nine of the ten are still partial, and the one that is built is a specification. The claim holds:
the top of the ranking is integration and measurement, not invention.

---

## What would move a status

Every one of the ten needs something from outside the repository: a key, a deployment, a funded
wallet, a human labeller, or a program that does not exist yet. That is the same five-resource list
docs/unverified.json records, seen from the work side instead of the claim side.

The one honest gap this measurement exposes: there is no record of **progress within a partial**.
The commits are the record, but nobody can ask them a question. If that matters, the fix is a
per-item progress note committed with the work, not a finer status vocabulary - a sixth status from
partial to partial would say less than one sentence.
