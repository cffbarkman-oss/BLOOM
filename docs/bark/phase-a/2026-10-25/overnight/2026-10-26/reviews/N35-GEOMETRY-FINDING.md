# N35 all-unavailable pane alignment gap

Frozen candidate `cac617b097157eaf06c980dadc7e8a87cd3daf35`; recorded source base `1f30b0972905b21244f8c5793a047f07843fb190`. This is inherited ROC/RSI behavior, not a regression in the new MACD formula or its hidden carrier. The N35 report nevertheless says all four visible plots preserve equal timestamp coordinates; that does not hold for the selectable 15-minute state. Acceptance of that geometry claim remains pending.

At 390x844, enable RSI/MACD/Bollinger and choose 15 minutes. There are eight bars, so these studies are in warm-up. Actual renderer geometry:

- Price: logical range 0..7; first timestamp x=17.125.
- New MACD: logical range 0..7; first timestamp x=17.125. Its actual-close hidden carrier works.
- ROC: range -1..6; first timestamp x=53.375, a full bar (36.25 pixels) to the right.
- RSI: range and every timestamp coordinate are null. Its DOM pane is visible.

The identical generic reproduction on source base1f30 fails for ROC/RSI too. Their prior result is separately preserved; this review does not relabel the defect a new regression. The supplied N35 browser runner records eight geometry samples but does not call its alignment assertion after selecting 15 minutes. Its all-unavailable assertions cover MACD's observed index and availability only.

Command: `node n35-geometry.mjs ROOT EXACT_ADMITTED_BUNDLE`. Script SHA-256: `51d5385b269674681fba2cba170f16dc43ac1a58d70a2524e3a37839e11beae9`. Both original and candidate outputs and exit-1 assertion errors are preserved beside this report.

A bounded correction can retain complete observed timestamp domains for every visible all-unavailable pane, with actual finite/equal pixel checks at15minutes. If left unchanged, the inherited gap needs an explicit open limitation and the all-four geometry claim must be narrowed. No chart value, financial state, signal, order or production qualification defect is inferred here. 39 Node and seven supplied browser groups pass at this candidate; independent math/compatibility review continues.
