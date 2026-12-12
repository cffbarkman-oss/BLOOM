# N23 maximum valid text at320px

26 October 2026. Test-only supplement to frozen `6da35fefa9d76537f77f3b8dc93707e12d26ad5f`.

The maximum valid80-character unbroken private name and87-character ID are created without trimming or changing limits. Existing wrapping retains their full text at320×844 with no document overflow; no runtime or CSS change was needed. The final suite passes37 relevant Node tests and10 actual browser groups. Prior14/11/6 N02/N10/route regressions remain the initial freeze's evidence.

`presets-check.mjs --edge-capture` writes only the separate long-text result and320px capture. The prior three preset PNGs and two receipts remain byte-identical. `interface/PRESETS-LONG-TEXT-EVIDENCE.json` records hashes and final results; the320px image was visually inspected. This does not change financial behavior, saved-rule semantics, source limits, publishing scope or authority. Independent review pending.
