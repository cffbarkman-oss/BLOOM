# Unverified claims

Every other check in this repository asserts something that **is** true. This one states, in one
place, the four claims that are not - each with the blocker that would settle it.

~~~text
$ node scripts/unverified.mjs
unverified claims: 4
  write-path ....... blocked on: solana-test-validator
  provider-keys .... blocked on: one API key
  latency .......... blocked on: a deployment
  detector-accuracy  blocked on: 200 hand-labelled launches
~~~

The list lives in `docs/unverified.json`, is validated in CI (`--check`), and is written into the
GitHub run summary when running in Actions.

---

## Why this exists

A green pipeline is an **invitation to assume everything passed**. The honest response is to name
the exceptions where someone is already looking - the run summary - rather than in a document they
would have to open.

It is the same reasoning as `indexer: null` in `/health`: "not verified" and "verified fine" must
never look alike.

---

## Four fields, each load-bearing

| Field | Why it is required |
| --- | --- |
| `claim` | the sentence someone might wrongly believe after a green build |
| `blocker` | what would unblock it - a tool, a key, a deployment, a person |
| `settles` | the specific action that turns it into a verified claim |
| `evidence` | a path that must exist: an unverified claim pointing at nothing is worse than none |

The `--check` mode fails if any field is missing, if an id repeats, or if the evidence path does not
exist. Four claims that drift individually are four claims nobody can trust collectively.

---

## What it does not do

- **It does not track progress.** A claim stays listed until someone removes it after verifying it;
  the editor of this file is the only mechanism, and that is deliberate - the list should only
  shrink because a claim was settled, never because it aged.
- **It does not fail the build.** An unverified claim is a fact about the project, not an error in it.
  The warning and the summary are the enforcement.

---

## The two documents check each other

Each claim now names the **ledger items it blocks**, and the check runs in both directions:

| Direction | Rule | Failure |
| --- | --- | --- |
| claim → ledger | every `items` entry exists and is **not** marked built | a claim about something that is supposedly shipped |
| ledger → claims | every `partial-deploy` item is claimed **or explicitly exempted** | an item blocked by nothing named |

That second direction is the one worth having. Before it, an item could sit at `partial-deploy`
forever with no stated blocker - the ledger said "blocked" and nothing said "on what".

One item is exempt, and the reason is a category difference rather than an oversight:

| Item | Exemption |
| --- | --- |
| #22 embedded wallets | **a procurement decision, not a verification claim**: choosing a vendor cannot be verified, only made |

Mutation-tested: emptying a claim's item list now fails twice - once for the claim, once for the
orphaned ledger item.


---

## An exemption is a decision with a date

The exemption is the one place a human can silence the check, which makes it the most important
thing to audit. It now carries two fields beyond the reason:

| Field | Rule |
| --- | --- |
| `reviewedAt` | must parse, must not be in the future, and must be **within 180 days** |
| `itemStatusAtReview` | must still match the item's status, because the world moved if it did not |

Two failures, both mutation-tested:

```text
exemption for item 22 is 1053 days old; review it (max 180)
exemption for item 22 was made when it was partial-code but it is now partial-deploy; re-justify or remove it
```

**An exemption nobody has to revisit is a permanent exception with extra steps.** The date and the
status snapshot make it expire and make it re-justify itself, without adding a person's name as
theatre.

