# Exact ref-fence merge adapter — source candidate

The existing typed CONTROL merge helper is unchanged. Its `clean` requirement
rejects the current App-visible PR23, although the App is eligible to bypass the
separate ref-only rule. This candidate preserves the observed `blocked` value;
it does not rename that value or generally permit blocked pull requests.

GitHub documents a synchronous merge endpoint with a head SHA and an asynchronous
endpoint with `bypass_rules`. The latter can retry in the background, returns a
request UUID and may remain pending; its bypass applies only to rules the caller
may bypass. The synchronous schema has no documented bypass flag. This candidate
retains the original synchronous payload, with no extra flag or automatic async
fallback. Actual acceptance of the App's ref exemption through that endpoint is
still unobserved. [GitHub pull-request API](https://docs.github.com/en/rest/pulls/pulls)

The new local exception requires a separately reviewed, hash-bound proof for the
exact operation/head/base/tree/main. Its fresh owner observation must retain the
classic approval, stale-review, latest-push, three Actions-check, up-to-date and
conversation requirements, with admin bypass disabled. Only App5541072 in the
existing ref rule may be bypassed. Tag access remains denied. Fresh App reads
must match the owner rule version/content and find exactly the three known rules.

Every existing PR identity, independent human review, exact-head six-check,
competing auto-merge, writer hold, immutable tree, ordered parent, merged actor,
target and main verification remains. A failed request is one consumed attempt;
there is no retry, queue, permission update, release or V2 activation. Post-merge
CI still requires actual verification before the hold can be released.

`owner_entry.py` supplies the fixed owner-operated entrypoint. It loads only the
exact pinned original helper/App/publisher/handoff bytes; cached imports cannot
replace them. Before hidden input, it calls the original `load_qualified`
unchanged and verifies a protected additional qualification and policy proof.
They use the existing merge-qualifications and merge-requests directories;
there is no new allocator, queue, credential store or permission grant.

The additional qualification pins the original qualification, this entrypoint,
adapter, public source manifest and exact policy proof, with CONTROL/security/
negative-control acceptance. Missing or stale data stops before credentials.
After the same explicit owner merge phrase, the entry records its admission in
the original per-PR attempts directory, authenticates through the existing App
helper and repeats all original and added source/proof checks. Only then does it
call the adapter's single synchronous operation. A failure records safe metadata
and leaves the per-PR attempt consumed; the token is cleared and no retry occurs.
Future operation and manifest/proof hashes stay null in the public templates
until a concrete PR and its independent qualification are ready. Nothing is
installed or invoked by this source package.

OBSERVED-FACTS.json preserves the distinction between six successful head checks
and zero checks/statuses on the synthetic test-merge commit. The latter is not
rewritten as either a pass or a proven cause of the block. There is no claim that
all possible server-side blocking reasons have been identified. GitHub must
still enforce all classic requirements in the actual merge request.

R2 preserves the original library-only packet under `preserved-r1-library-only`. The 10 library test methods and seven entrypoint methods pass under mocked transport/key/state effects. An initial entry test used shared mutable fixture data for expected and changed source hashes; that test-fixture defect and failed receipt are preserved, and the corrected independent copies now verify rejection. No production source was relaxed for that correction.

R3 additionally requires the actual rule26780130, version2026-11-08T01:42:12.455+01:00: update/deletion restrictions on every branch except the exact integration branch, with no bypass actors. The owner proof and fresh App read must agree on that scope/version, and the App must report no bypass for it. This bounds a retargeted merge away from integration by the saved policy; runtime enforcement is not claimed merely from configuration. The source-only update changes no GitHub rule. R2 is preserved under `preserved-r2-two-rules`. Thirteen adapter methods and seven owner-entry methods pass; the new negative cases cover missing/extra rule, extra exclusions, bypass, version/content changes and retargeting to main.
