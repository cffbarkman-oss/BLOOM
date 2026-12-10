# G2-r4 — retained F2 boundary disagreement evidence

Synthetic report-only arithmetic note for existing R4-ORACLE-001 and
R4-ORACLE-002, reviewed at `238e80c6` (introducing change `self`).
No native configuration, executed trade or vulnerability reproduction.

Read `docs/oracles/f2-diffs.synthetic.json`, the existing synthetic
cohort `docs/oracles/staged/src/f2-dbc-vectors.synthetic.ts`, and
curve-engine-and-final-fill.md §3 and §5a vector F. The existing
reproduction `check-reported-evidence.synthetic.mjs R4-ORACLE-001`
checks the recorded coordinate mismatch; `R4-ORACLE-002` checks the
registered coverage cohort.

## All 40 terminal disagreements

Let Q=2^64, i∈{0,…,19}, a=6i+3, liquidity L=aQ, start u=Q,
endpoint v=3Q/2 (identical migration bound). The documented equations
give exact segment quote capacity L(v−u)/Q²=a/2=3i+3/2;
rounded consumed principal m=3i+2. The base capacity
L(v−u)/(uv)=a/3=2i+1 is already integral. At zero fee the
exact-cap and partial-excess cases use m, deliver 2i+1 and
finish at the segment endpoint v; any unused cap is unspent.
The report instead has the adapter coordinate
u+floor(mQ/a)=v+floor(Q/(2a)), from treating the rounded boundary
principal as within-segment input. For each i in the stated range,
floor(Q/(2a)) is strictly positive. This proves the direction and
exact size for both differing rows of each of the 20 finite
geometries, with no approximation or tolerance. At i=0,
the stored-coordinate difference is floor(Q/6), the debit is 2
and receipt 1. The read-only report analysis confirmed that these
40 pairs differ only in the sqrt coordinate and exactly match the
derived family. The expected terminal coordinate is v by §3's
lesser-of-boundary rule, not the price inferred from rounded input.
This is a synthetic arithmetic discrepancy, not an observation of
a deployed program.

## All 100 fee-bearing unavailable rows

The same 20 geometries with explicit static input quote fee 10%
(illustrative vector F), no referral or transfer extensions, have
least gross g=ceil(10m/9). For any gross c the net principal is
floor(9c/10); g−1 cannot reach m. For each geometry the five
existing report partitions have the following design expectations:

| Partition | Expected result |
| --- | --- |
| exact-cap | consume g, deliver 2i+1, unused zero |
| exact-out | consume g, deliver 2i+1, unused zero |
| partial-excess | consume g, deliver 2i+1, unused c−g where c is first gross with net > m |
| crossing-exact-in | refuse the crossing, not a partial fill |
| just-below | principal p=floor(9(g−1)/10), sqrt u+floor(pQ/a), receipt floor(a(sqrt−u)/sqrt), refuse if dust |

These finite-family equations cover every unavailable fee case.
The report implementation explicitly supplies
`status: unavailable, reason: zero-trade-fee-only` for all 100,
which was independently checked; no amounts or observed effects
are available to compare, and no zeros are inferred. Not a hundred
confirmed arithmetic errors. Retain all rows as gaps until there
is a comparable fee-stage model and independent evidence for the
pinned provider family. Keep output withheld on unresolved parity;
do not extrapolate the synthetic results to a native configuration.
