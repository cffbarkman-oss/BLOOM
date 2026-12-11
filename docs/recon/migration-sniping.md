# Migration sniping: a planner whose thresholds are policy, not edge

**Confidence:** BUILT (planner and tests) / INFERRED (the thresholds). No backtest, no sender.

## What competitors document

Axiom advertises in-house migration sniping and GMGN surfaces migration status; both act on the moment a
bonding curve graduates into a pool. The product claim is speed and a preconfigured buy, not a published edge.

## Bark's version

`planMigrationSnipe(event, config)` takes what an indexer can observe at graduation - mint, venue, timestamp,
liquidity in USD, holder count, and whether the creator is recorded as sold - and returns either a skip with the
rule that fired, or a **buy intent** carrying the mint, venue and a capped quote amount.

Rules: disabled planner, liquidity below a floor, holder count above a cap, and creator-sold all skip; the reasons
are returned in order so a reader can disagree with the rule rather than with a verdict.

Two tests cover a passing migration and each skip rule.

## What is deliberately not claimed

- The thresholds are **policy, not measurement**. This project has not backtested migration sniping, and saying
  otherwise would be the exact failure the benchmark work exists to avoid.
- The planner **does not sign or send**. It produces an intent; the gates and a sender would consume it.
- The event fields must come from an indexer that records creator sales; that pipeline is not built.

The honest next step is a backtest: take labelled migrations, apply the policy, and report precision and recall
against the labels - the same treatment the holder detectors received.