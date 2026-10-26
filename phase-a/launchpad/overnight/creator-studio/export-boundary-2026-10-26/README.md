# Export-boundary compatibility addendum

New N28 integration review, not a relabel of N11/N18/N24 acceptance.

The original validator accepts a short Unicode URL and returns its encoded canonical URL without checking the resulting length. A104-character example becomes744 characters. A prior direct N24 save can therefore acknowledge that normalized value, and its old journal replays it correctly, while revalidating that serialized appearance already fails the existing300-character schema limit.

Changing the validator would reject the original request during replay and risk invalidating an acknowledged historical draft. The validator and draft reducer remain byte-identical. `exportAppearance()` alone now revalidates its produced appearance and requires an identical roundtrip before returning a file. An unroundtrippable export is refused with a specific canonical-link/schema explanation; nothing is truncated, reset, migrated or granted. Existing valid canonical URLs and both fixture paths remain unchanged.

`INTEGRATION.json` binds the original model at its Git pin, the changed export-only model hash, and unchanged validator/reducer hashes. N18 startup verifies current model against this explicit addendum and still verifies validator against its original receipt hash. Historical N18 REUSE bytes remain intact. N18/N24 compatibility tests verify both the historical model and current addendum; neither simply exempts the changed runtime from hashing. This candidate requires new independent acceptance.

`compatibility.test.mjs` verifies original source/prefix, normal and supported Unicode URL idempotence on both paths, precise export rejection, byte-preserved acknowledged legacy journal replay, and actual N18 startup refusal when model/validator reads are deliberately corrupted in an isolated child process. No source file is corrupted or rewritten by those controls. The legacy fictional journal/evidence is retained in `../import-evidence/LEGACY-URL-COMPATIBILITY.json` and its referenced log/manifest. Legacy state is not silently loaded, imported or shortened.
