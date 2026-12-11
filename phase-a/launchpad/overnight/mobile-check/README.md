# Trusted browser-emulated touch supplement

N31 checks five narrowly scoped existing prototype flows. It changes no product, frozen browser helper, financial model, dependency or authorization. It reuses installed Chromium, the existing single-origin CDP helper and admitted local harnesses. No real account/device/provider is involved.

```sh
node --test phase-a/launchpad/overnight/mobile-check/source.test.mjs
node phase-a/launchpad/overnight/mobile-check/check.mjs
```

The default run requires actual runtime source files to match explicit baseline commit `ff8d1e87328d19c33966bf71e37720de9fbcdbba` before starting a harness. Immutable source provenance always resolves recorded Git blobs; it does not pretend mutable current files must forever equal that baseline. For a separately admitted and reviewed later assembly, the coordinator can explicitly provide a full runtime commit and separate output name:

```sh
node phase-a/launchpad/overnight/mobile-check/check.mjs --runtime-commit FULL_40_CHARACTER_ADMITTED_COMMIT --evidence-subdir assembly-name
```

That command verifies actual tested files against the selected Git commit and emits every source hash into the separate run's `RESULTS.json`. A changed assembly requires separate evidence output. No automatic admission, hash refresh or old-result relabelling occurs; original baseline artifacts remain. Unit tests verify immutable source provenance and injected active-file corruption rejection without asserting that later admitted application files must retain obsolete hashes.

The driver enables mobile metrics at390×844 and one touch point. Controls are reached using trusted CDP touch scrolling, with vertical positioning before horizontal table panning. It checks rendered `elementFromPoint` hits and verifies that touchstart/end, touch pointerdown/up and click events are trusted and match the intended target. Scroll gestures must produce trusted touchmove and no unintended click. A stationary endpoint avoids a fling being mistaken for a control tap. No `.click()` or `requestSubmit()` is used by the test to claim touch interaction.

`RESULTS.json` separates setup from touch actions. Scripted field/selector assignments and admitted mock API scenario setup are explicitly **not touch typing or trading**. The five flows are:

1. Creator review/consent/unknown recovery and trader review/consent/unknown reconciliation. The historical creator fixture is not qualified Configuration A. Unknown preserves balances/reservations; one manual confirmation applies its recorded synthetic quote once.
2. Request cancellation of a supplied partial/unknown order, then record its explicit cumulative canceled outcome. Four filled units remain; six unknown units stay reserved until reconciliation. No actual monitoring, cancellation or atomic OCO is established.
3. Appearance-only save/load with an explicit native confirmation dialog. Unsaved text is replaced deliberately; economic/permission context and all five disclosures remain unchanged.
4. Preview and close an unsent support draft for the exact supplied unknown trade. Missing actual debit stays null; model, log and acknowledged manifest are byte-identical afterward. No case, export, payment or transaction retry occurs.
5. Toggle/apply/reset an optional discovery feed filter. Feed results match fixture metadata; pending financial state, identity universe and warning boundaries remain intact.

Two source tests and all five flows passed on the frozen baseline. Raw event/hit records, actual runtime hashes, fixture setup and six captures are retained. Fresh run cleanup is serial and closes browser profiles/harnesses, then removes only disposable synthetic directories. The accepted source/model suites are not rerun for new financial counts.

This is implementer evidence pending independent review of the event path and underlying feature candidates. **Physical devices, native applications, screen-reader users and pilot participants: not run.** No production mobile, custody, key security, participant comprehension/retention or launch readiness claim follows. Same nine-hour/$0 window; no additional task, budget or stage is activated.
