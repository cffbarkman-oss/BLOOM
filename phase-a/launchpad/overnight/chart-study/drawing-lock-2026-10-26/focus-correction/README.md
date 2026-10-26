# N37 locked-selection focus correction

The original `5957f00c254f8f5d5abb4549edca2437522c9c41` candidate tried to focus a disabled editor after selecting a locked row. Re-rendering had already removed the prior button, leaving focus on BODY. The exact reviewer reproduction from `073b27105b814fc2007647346916f25067d830d8` is preserved as `reviewer-repro.mjs` and now passes unchanged.

Locked selection now focuses its enabled, individually named Unlock drawing edits control and announces the selected locked state. Unlocked selection retains the prior editor focus. Visibility changes also retain focus on the replacement Show/Hide control in the affected row. Existing lock/duplicate focus remains in the selected row. No model, schema, limits, saved layout, financial or study data changed.

Fifty Node tests pass. Three focused Chromium groups verify native keyboard locked/unlocked selection, lock/visibility toggles and older held-import completion without focus loss. A separate 320px capture is retained. The full original N37 browser source also passes six groups using byte-identical source from a temporary sibling directory; its new captures/results are separate from the original checkpoint.

`INTEGRATION.json` supplies the explicit current app hash and before/after compatibility-test hashes; previous manifests remain unchanged and their bytes are verified at the original Git commit. Independent closure remains pending. No physical-device or production claim follows.
