# PS10-P01 failed fixed-pane recovery correction

Original frozen candidate: `96ac348d4415be917931950e287160dc57fb024f`. Its source, resource samples and screenshots remain unchanged. P04 project-reader work was preserved and paused for this correction.

An actual failed `/pane-c` navigation produced an opaque error document. Unprotected property reads then made capture/snapshot/save throw and the failed frame survived explicit retry. The correction treats inaccessible documents as unavailable, removes only the failed owned frame/map/assignment on mount rejection, and permits a later explicit fixed-route remount. Existing valid views/saved bytes survive. No route, CSP, parser, store, data or financial authority changed.

Controller SHA256: `f0ca90bb75e47146cde170cc94a08d28e4ce8f30b64611b03ae1cd57c17419f3` → `99b5a240f3f91543372f5018cae3e849a53b9fd275cd499b664d077f4da83c6d`. Server SHA256 remains `3a6d4c64d7fd3b99e398d15b016d77e0cfe0a768751a9bc2b84135724e2e733e`.

The independent unchanged `p01-failed-mount-retry.mjs` (SHA256 `dac94c4b950a79d30bdbe65cf169c1927c4cbc13db41a5b0a04a973c4511b9dc`) now exits0: retained valid2 snapshot, successful Save revision1 of2 panes, explicit retry4, one healthy C frame and no duplicate. Original reviewer failure remains the historical failure, not relabelled.

Existing two held-mount/device-generation regression groups also pass. Their runner gained only an explicit separate evidence-directory option; old output was not overwritten. Eighteen PS12 warm2/8 readiness/focus/resize samples were freshly collected against29 exact unchanged-through-run source pins, using the existing metrics helper/browser. Those are local emulation observations without thresholds, production/native claims, or GPU/process memory coverage. Original cold/visual evidence applies to96ac348; the new resource supplement binds this controller.

Independent acceptance is pending. Exact test/source/evidence hashes are adjacent. P04 remains conditional on this correction and own review.
