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
