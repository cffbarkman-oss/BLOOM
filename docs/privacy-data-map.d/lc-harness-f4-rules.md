# lc-harness-f4-rules: remember which synthetic launches already graduated

The model of the F4 property harness gains `graduated`, a Set of launch ids. The harness reads it to
refuse a launch that graduates twice. It can only hold the two hardcoded synthetic launch names of the
harness. It starts empty for each command sequence and goes with it. Nothing is written to disk or
logged. The harness is a development-only entry that no runtime code imports. It adds no subject,
stored field or file, so the group, its fields and its retention key do not change.

| Store group(s) | Reviewed source | Storage-surface fingerprint |
| --- | --- | --- |
| `lifecycle` | `packages/lifecycle/src/harness.ts` | `a98d3093750d12ad-c43c2eb1240c8198-bf0b8fed70357efb-ec51b7b8f2edc963` |
