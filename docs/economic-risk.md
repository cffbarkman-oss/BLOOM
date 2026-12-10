# Economic risk: the checklist an audit cannot answer

Raydium's own audit page lists what audits miss - **economic design flaws, game-theoretic
manipulation, integration bugs** (F58). Every risk this research identified as *the* risk is in that
second list:

| Risk | Finding | Why an audit misses it |
| --- | --- | --- |
| coordinated early buyers | F46 | game-theoretic, not a code defect |
| sandwiching against protected flow | F47 | ordering and integration |
| migration fee-key reassignment | F25 | governance inside the audit's assumptions |

So a launch flow that requires an audit is requiring the wrong half. This is the other half, as
checks a configuration can fail.

---

## Six machine checks

assessLaunchRisk(config, migration) returns findings ordered by severity. Each is a **question** and
a statement of what the configuration actually does - never a score.

| Check | Severity | The question |
| --- | --- | --- |
| reserve-single-round | **high** | does the entire reserve unlock in one round? |
| no-liquidity-lock | **high** | can the creator withdraw liquidity after graduation? |
| fee-does-not-decay | medium | does the first block cost the same as the thousandth? |
| reserve-front-loaded | medium | does the first unlock hand over more than half the reserve? |
| platform-owned-fee-key | medium | who owns the fee stream after migration? |
| creator-fee-at-ceiling | medium | is the creator taking the maximum on every trade? |

The two high-severity checks are the ones that end a launch's life for its buyers: a single-round
dump, and a pool that can be drained.

---

## What it deliberately does not decide

- **Whether a flagged choice is wrong.** A flat fee with a small reserve may be a deliberate design.
  The finding is a question, and the creator answers it in public.
- **Anything about price.** This is a configuration review, not a forecast.
- **The remaining economic questions**, which need data rather than config:
  - Who are the first ten buyers, and how did they hear about it? (F46's method: funding trees)
  - What share of volume comes from one cluster? (the wash-trade signal)
  - How much of the reserve will be sold into the same liquidity the buyers created?

Those are answerable after the fact, from the indexer, and belong on the token page rather than in a
launch form.

---

## Why this is the differentiator

Every venue ships an audit or a badge. None publishes a mechanism review a buyer can read before
participating. Meteora showed how cheap the audit half is - PDFs in a public repo, indexed by
version. The economic half is cheaper still: it is a function of the configuration Bark already
validates.

---

## Tests

Seven tests cover a clean configuration, a flat fee, a single-round reserve at the highest severity,
a front-loaded unlock, an unlocked pool plus a platform-owned fee stream, a ceiling creator fee, and
severity ordering.
