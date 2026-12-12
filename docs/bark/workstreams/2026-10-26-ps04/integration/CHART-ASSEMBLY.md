# PS04 chart assembly

Frozen component: `a7656796ce704c4919551dc43a4d02eebfdecd20`. This versioned assembly adds the two-pane/focused-mobile workspace to the existing launcher chart entry without changing other runtime contracts. Prior seven manifests remain byte-identical. The new explicit chart source inventory checks both Git candidate and active bytes; it does not claim automatic transitive dependency discovery.

Validation: 19 focused launcher/index tests pass, including mutation controls. One actual launcher → legacy chart → device workspace browser scenario passes on desktop and 390px mobile, with both desktop plots and one keyboard-selected mobile plot. Launched journals/manifests stay unchanged; no external browser requests or console/runtime errors. Screenshots and results are in `phase-a/launchpad/overnight/workspace-index/assembly-ps04-chart/`.

The initial integration runner omitted the carriage-return text from CDP Enter. Its mobile button check timed out. The failed runner is retained; matching the existing trusted-keyboard harness fixed the runner without a runtime edit.

Root integration evidence is not independent acceptance. Physical/native devices, actual screen-reader users, languages, participant criteria and production behavior remain untested here. Full 1/2/4/8 chart scope is not completed by this two-pane slice.
