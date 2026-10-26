# N19 operator private-clock correction

26 October 2026. P2 correction to independently inspected `a1f461bb907b4079d0f5d1538ab307283386f0ef`.

The operator policy result previously included the private user clock even though the top-level operator projection omitted it. Current `inspect-policy-v2` results now store a null clock for operators; every operator projection also strips clocks from restored historical results. The strict client projection contract requires null for operator results and retains exact integer clocks for users. User clock and policy verdicts do not change.

Compatibility is explicit: the old `dry-run` reducer retains frozen replay bytes so acknowledged journals reopen without rewrite/reset. Fresh legacy operator calls are refused; an exact acknowledged legacy retry can still return the safe current projection. New UI inspections use v2. Initial state is unchanged.

32 Node tests and 13 actual Chromium groups pass. A real journal is produced using the exact frozen `9b7e1fe` model at manual minute 987, including its old clock-bearing operator check, then reopened under the current harness. Existing log bytes remain identical. GET, exact duplicate, fresh legacy refusal, stale v2 error and new v2 responses all mask the operator clock; user minute 987 remains intact and the old log prefix is preserved after the new append. Browser regression also uses minute 987 and checks operator top-level/result clocks null, unchanged user clock and actual restart. Frozen receipts and captures remain byte-identical; no PNG refreshed. `CLOCK-REVIEW-FIX.json` records sources/results/preservation. Independent verification pending; no policy, financial, dependency or authority expansion. N21 paused during this correction.
