# Research evidence

`@bark/evidence` is a read-only adapter layer over the existing MIT workspace
outputs. It neither fetches market data nor evaluates whether a user should
trade. Nothing in its output grants, denies or authorizes an order. Paid
placement, promotion and provider ranking are not inputs to the layer.

## Contract

Each `Evidence<T>` has a kind (fact, interpretation, risk or prediction),
state, value, source, observation time, method, coverage, confidence and
model card where relevant. The source is the caller's provenance; the method
names the existing operation that produced the output. Observation times and
bundle `asOf` are Unix **seconds**. A launch record's millisecond creation
time is converted at the developer adapter boundary.

| State | Meaning | Value |
| --- | --- | --- |
| unknown | No observation established, or a result cannot establish the asserted measurement | null |
| unavailable | Source or observation cannot be supplied (including a withheld output) | null |
| observed | A supplied observation, including a genuine zero or false | typed value |

Metadata nulls mean not established. A nullable subfield in an observed
upstream record remains unknown independently of the larger observation,
for example an absent liquidity measurement or graduation state. Use an
explicit `Input<T>` at every adapter boundary; do not coerce a missing source
result to an empty array, zero or false.

`coverage.examined` and `coverage.total` count the same population, window
and unit for that observation. Pass the count and timestamp from the source,
not from the number of values printed. An unknown denominator is null; no
ratio or total is inferred. Counts from different measurements are not
added. In a snapshot, examined is the source's covered token accounts (not
people); in a skipped-account full scan the denominator may still be unknown.
A capped snapshot with an asserted equal denominator is deliberately reduced
to an unknown denominator. A concentration report's supply denominator is
not the number of holders, and may itself be the observed subset of supply.
Pass the original snapshot to the concentration adapter if applicable.
Never supply a complete population count for a subset.

Confidence, when known, records a source-reported claim score or an upstream
heuristic level, **not** a calibrated outcome probability. Displayed
source-derived measures retain their upstream units and meaning (bigint
amounts are base units).

## Adapters

All adapters project data without calling the detector, changing thresholds
or scoring weights, editing labels or obtaining data over the network.

| Input / adapter | Evidence | Important limitation |
| --- | --- | --- |
| RiskAssessment / `adaptTokenRisk` | risk contributions | no overall score, level, aggregate creator rating or verdict; empty factors are unknown |
| HolderSnapshot / `adaptHolderSnapshot` | observed balances and cap flag | account coverage, possibly unresolved owners |
| FullHolderSet / `adaptFullHolders` | reported holder scan | skipped accounts may limit completeness |
| ConcentrationReport / `adaptConcentration` | interpreted concentration measures | supply denominator and exclusions depend on source, top rows are bounded upstream |
| BundleReport / `adaptBundles` | timing/funding association | no overall score; upstream reason and confidence are heuristic |
| WalletCluster[] / `adaptFundingClusters` | interpreted clustering | transitive association is not a person; aggregate funded amount omitted because absent edge amounts can default to zero |
| TokenMetrics / `adaptTradeMetrics` | indexed trade counts and window | attribution figures are source-reported; net trader balances are not holder census data, quote totals may have zero defaults |
| LookalikeMatch[] / `adaptLookalikes` | similarity and reasons | no common ownership or intent inference |
| SentimentSummary / `adaptSentiment` | lexicon summary | unvalidated; no authors means unknown |
| BeliefSplit / `adaptBeliefSplit` | participation counts | no participants means percentage unknown |
| OriginResult / `adaptOrigin` | observed history walk | bounded walk; no transaction can mean programs unknown |
| LabelRecord / `adaptLabel` | attributed claim | claim confidence is source-reported; no identity proof |
| Resolution / `adaptLabelResolution` | selected and conflicting claims, source stale flag | no selected claim means unknown; no new TTL |
| eval LabelRecord / `adaptHistoricalLabel` | historical classification | label time is decision time, not launch time |
| eval LabelProgress / `adaptLabelProgress` | benchmark category counts | not probabilities or performance |
| TokenPage.flow / `adaptFlow` | supplied flow summary | actual observation required; no derived fairness conclusion |
| TokenPage.concentration / `adaptPageConcentration` | supplied concentration summary | no additional holder scan |
| TokenPage.risks / `adaptPageRisks` | individual supplied risk factors | no overall score, free-form concern sentence or highest-risk summary |
| TokenPage / `adaptTokenPage` | above three typed observations | separate per-section attestation required; absent section is unknown, not page default zero; generatedAt is composition time |
| BelieveCoinRecord / `adaptBelieveMarket` | backend-reported market measurements | null fields preserved, no product health, badge or verification output |
| LaunchRecord[] / `adaptDeveloperHistory` | bounded prior-project outcomes | no history reputation, rate, flag or aggregate developer profile |
| WalletAttribution / `adaptWalletAttribution` | separate interpretation | opaque caller-supplied claim reference and independent confidence, not an inferred association |

No wash detector, lens stack or upstream grading output is implemented in
this checkout. The TODO(Q09) local interfaces in `adapters/pending.ts` cannot
manufacture observed values. The flow adapter is not a wash detector.
Unrelated parser, ingestion, rendering and transport functions are not
evidence detectors. No token page UI, cost/fee data, verification flag, badge
or product verdict is reused here.

Example, using existing outputs from an already observed source:

```ts
import {
  adaptHolderSnapshot, adaptConcentration, createEvidenceBundle, renderPlain,
  type Context,
} from "@bark/evidence";

// snapshot and concentrationReport are existing market-intel outputs.
// Caller knows the source measured 20 accounts; full count is unknown.
const context: Context = {
  source: "observed-holder-feed",
  observedAt: 1000,
  coverage: { examined: 20, total: null },
  confidence: null,
};
const snapshotEvidence = adaptHolderSnapshot({ state: "observed", value: snapshot }, context);
const concentration = adaptConcentration(
  { state: "observed", value: concentrationReport }, context, snapshot,
);
const bundle = createEvidenceBundle(
  { kind: "token", mint }, [snapshotEvidence, concentration], 1200,
);
const text = renderPlain(bundle);
```

If a source did not run, use `{state: "unknown"}`; if it failed or refused,
use `{state: "unavailable"}`. If source data exists but its metadata is
missing, null metadata explicitly records the gap rather than assigning
an artificial observation time or confidence.

## Developer history and attribution

Pass prior launch records with an explicit cutoff and current mint (or null
for a wallet-only history). The adapter excludes the current project,
orders by creation time descending and displays **at most three** distinct
prior projects. Ambiguous duplicate records or invalid creation times are unavailable; no prior
records supplied is unknown. The history's coverage records the number
displayed and the known total where appropriate, not a claim that the full
history was recovered. The bundle accepts at most one observed history; it
refuses to concatenate multiple histories or guess which window takes precedence. Peak/current market caps are copied as bigint and
optional graduation and liquidity fields remain unknown if absent.

Attribution of a wallet to a person is its own interpretation, with its
own source claim reference and confidence. A label or funding cluster
does not produce that attribution. No identity data collection, discovery
or service is implemented. **TODO(Q05)**: legal review before using or
displaying developer history and wallet attribution; consent, permitted
fields, authorization, retention and attribution policy remain undecided.

## Research grade and display

`createEvidenceBundle` groups observations for a token or developer wallet.
`ResearchGrade` keeps separate dimensions: counts by data state, method and
source per observation, coverage per observation, and freshness per
observation. There is no combined grade, overall risk rating or rank.
A complete coverage reading concerns only the declared population.
Missing evidence or history never implies a positive reputation.

`renderPlain` includes state, age in seconds (or unknown), metadata and
model-card limitations. Future observation timestamps relative to the
bundle clock yield unknown age, not a negative/fresh age. There is no
selected freshness threshold; when a source itself marks a label stale the
stale flag and age are shown. `serializeBundle` emits JSON with bigint
base-unit values represented as exact decimal strings. It recomputes the
grade from the displayed entries; it does not serialize uncalibrated
prediction entries. These are local display contracts, not a provider
wire protocol. Library adapters expose projected fields, never entire
arbitrary provider objects.

The lexical output guard rejects listed verdict terms, including in dynamic
keys and strings, instead of echoing them; a withheld value becomes
unavailable, and a withheld source becomes unknown provenance. A rejected
caller-constructed bundle cannot be serialized or rendered. This is a
conservative vocabulary guard, not a comprehensive semantic text classifier.
The allowed structured fields are the principal protection. Label claims
and references are attributed, not endorsed. No general-purpose verdict
field is implemented.

## Model limitations and TODOs

`ModelCard` is attached by method and available as the `MODEL_CARDS`
registry; the bundle binds cards to their catalogued methods, not to caller-supplied
ratings. All cards carry the benchmark snapshot (282 rules-based labels:
213 rug, 47 unclear, 22 survivor), heavily skewed and not a representative
sample. There is no established held-out validation for these methods:
historical exploratory checks on small groups do not establish validation.
235 rows are decidable, 63 remain unscored, 27 are untimed and the blind
human audit is outstanding. See [evaluation](evaluation.md) and
[benchmark checkpoint](recon/resume-checkpoint.md). The benchmark does not
measure each detector's accuracy. No calibrated outcome probability is
published. Score/ratio/claim-confidence fields are not event forecasts.
The type requires horizon seconds and calibration reference on an observed
prediction; **all predictions are currently suppressed** in bundles and
rendering until validation and calibration are established.

- **Q09:** data provider/field contracts, retention, field cost, freshness
  and confidence thresholds, missing wash/lens/upstream-grade output
  bindings, evaluation and calibration references. `EvidenceFieldPolicy`
  is a type only, with no chosen values.
- **Q09:** `AstraSolClient` is a local interface only. It accepts a research
  subject and returns explicit observation availability. A test-only
  in-memory synthetic fake exercises the states. There are no endpoints,
  client implementation, private SDK imports, keys or network effects.
- **Q05:** developer history and attribution legal review, as described above.

No production readiness or independent review is established by the package
tests. All new test data is synthetic and offline.
