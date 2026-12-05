# AstraSol v1 synthetic contract evaluation summary

This is a local interface exercise for Bark, not an evaluation of the separately
owned AstraSol service or a model trained on real observations. The model version
`synthetic-v1` identifies the contract fake only. Its model cards do not inherit
the historical label counts or holdout results of Bark's existing detectors.

Training and evaluation data windows are unknown (`null` endpoints). The fake
uses constructed observations rather than a trained model or a measured sample
of live service traffic. The response observation timestamp is separate from
these unknown windows. Neither model accuracy nor prospective held-out
validation nor calibration has been established. Synthetic coverage counts refer
only to the example population and do not establish upstream completeness.

The v1 contract and tests cover the discovery, smart-wallets, social, risk,
historical, reasoning, temporal and regime capabilities. The test modes exercise
successful response metadata and distinct partial, degraded, stale and error
conditions. Rejection of invalid metadata is a contract property, not evidence of
predictive quality. The maintained registry gate checks one complete fake model
card per capability, the exact version, the limitations and local link; it does
not certify service/model performance.

Do not use these records for live advice, person attribution, economic
eligibility, transaction authorization, token endorsements or outcome promises.
Q09 still governs actual providers, fields, provenance, coverage and freshness
thresholds, retention, permitted uses and independent evaluation. No real
AstraSol endpoint, credential, service contract, training data or accuracy claim
is implied by this summary.
