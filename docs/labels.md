# Wallet labels with provenance

Every terminal sells "smart money" and none of them says where the label came from. That is the
weakness worth attacking: an unexplained badge is indistinguishable from a rumour, and the study of
coordinated groups (F46) shows how confidently wrong such signals can be.

packages/labels makes the justification structural rather than editorial.

---

## The rule: a label without a source is not a label

Every record carries four things:

| Field | Why |
| --- | --- |
| source | who asserts it - a detector, a provider, a reviewer, a community source |
| confidence | 0..1, and anything at **0.9 or above must carry evidence** |
| observedAt | when the claim was observed, not when it was stored |
| evidence | a link or transaction signature supporting the claim |

The evidence threshold is the important one. A high-confidence label with nothing behind it is
exactly the artefact that turns a heuristic into a rumour with a percentage sign.

---

## Resolution is deterministic and shows disagreement

Order: confidence, then recency, then source name. The same inputs always produce the same badge,
because a resolver that reorders between renders is a bug users notice and cannot explain.

Conflicts are surfaced rather than hidden: when two labels for the same address sit within **0.2
confidence** of each other and disagree, both are reported. A wallet that one detector calls a team
wallet and another calls a distributor is genuinely uncertain, and the UI should say so.

Staleness is a first-class state: a label older than its TTL is flagged in the description rather
than silently trusted.

---

## What it deliberately does not do

- **Infer.** It stores and resolves claims; it does not derive new ones. Inference belongs to the
  clusterer, which should emit its findings as labels with a named source.
- **De-anonymise.** A label says "this address funded many wallets", not "this is a person". The
  map's own evidence (F46) is that raw clustering collapses into one giant component, so confident
  identity claims would be unsupported.
- **Enforce completeness.** Nothing requires every address to be labelled; unlabelled is a valid,
  honest state and resolves to "unlabelled".

---

## Tests

Ten tests cover validation of all six failure modes including the evidence threshold, confidence
then recency ordering, the unlabelled case, conflict detection within the band, the clear-winner
case, staleness flagging, and the description carrying source and confidence.

---

## Persistence, and the first real source

Two additions turned item 13 from a validator into something that can hold data:

**FileLabelStore** appends labels to JSONL following the same pattern as the event store - append
only, torn lines tolerated - because a second storage idiom in one repository is a second thing to
get wrong. Validation happens **on write and on read**, so imported rows must also satisfy the
provenance rules. Loading accepts the current unversioned record format, skips invalid or
unsupported rows without rewriting the file, and reports their line numbers and reasons through
`loadProblems()`.

**labelsFromLaunches** is the cheapest honest source Bark has: the wallet that created a mint is the
creator, the evidence is the mint address, and confidence is 1 because it is not an inference. The
label names the token so a creator with thirty launches is distinguishable from one with thirty
clones of the same name.

~~~ts
labelsFromLaunches([{ mint, symbol?, creator, observedAt }]) -> LabelRecord[]
~~~

That is one real source wired end to end: a launch goes in, a sourced label comes out, and the
resolver treats it like any other claim.


---

## A second source, and the conflict bug it exposed

**labelsFromTrades** labels the earliest distinct buyers of each mint: first explicit buy per trader,
ordered by time then trade id, with confidence decaying from 0.9 at rank 1 to 0.5 at the limit. Only
trades with `side: "buy"` qualify; sells and unknown sides are ignored. Even callers with prefiltered
buy-only input must explicitly supply `side: "buy"`. The evidence is the buy's trade id, so the claim
is checkable.

Adding it exposed a bug in the resolver. Conflicts were computed across **all** labels, so a creator
label and an early-buyer label for the same wallet were reported as a disagreement. They are not:
"creator of X" and "early buyer of X" are different facts about one address, and surfacing them as a
conflict **invents a controversy**.

Conflicts are now scoped to the same **kind**, and a behavioural kind was added so the distinction is
structural rather than editorial:

| Same kind, different text | Different kinds |
| --- | --- |
| two creator claims about different mints | creator + early buyer - both true |
| **reported as a conflict** | **both listed, no conflict** |

Two tests pin the pair: creator + behaviour produces zero conflicts, and two creator labels more than
0.2 apart in confidence - or with different text - produce one.

---

## What it does not do

- **No clustering.** One label per trader per mint; a wallet trading twenty tokens gets twenty
  behavioural labels, which is correct and noisy.
- **No insider inference.** Rank is participation order, not funding source; the label says "early",
  never "insider".
- **No decay over time.** A rank-1 label from a year ago still says rank 1; staleness is the
  resolver's job, not the source's.

