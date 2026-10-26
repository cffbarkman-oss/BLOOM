# N37 drawing edit locks — implementer checkpoint

26 October 2026. Offline chart presentation only; independent review pending. Source base `c4c7122c678b85b861693e02fffa2c886f15ef8c`.

Implemented only CH14 drawing edit locks. Individually named Lock drawing edits / Unlock drawing edits controls expose pressed state and a visible lock label. The model rejects locked geometry/text/style/type edits and deletion even when disabled DOM controls are bypassed. Viewing, hiding and duplication remain possible; copies preserve the lock and explain explicit unlocking. Undo/redo retains the existing drawing history. The UI states that these locks are editing conveniences, not security, financial protection or immutable rights. Explicit reviewed layout import retains its existing replacement meaning.

Layout v4 adds a required per-drawing boolean. Older valid v1/v2/v3 layouts default unlocked and retain their exact original fields/values. Existing raw limits stay 65,536/65,560/65,591 bytes. The new field adds at most 15 bytes per actual drawing. Raw and canonical v4 checks enforce that count-specific allowance, plus the unchanged stripped legacy-content guards and 1,000-row structural bound. The absolute envelope is 80,591 bytes; it cannot be used as unrelated content allowance. Actual exact-maximum 300-row old fixtures become 70,091 bytes. No 300-row customer cap, new anchor limit or economic decision was introduced.

[Source, integration and test records](../../../../../../phase-a/launchpad/overnight/chart-study/drawing-lock-2026-10-26/README.md) retain N35/N36 historical manifests and exact pre-edit source. New runtime pins and explicit compatibility-test updates identify v4; no original source hash was relabelled. Renderer, data, study math, source-use notices, server and existing infrastructure remain unchanged.

50 Node tests pass. Six actual Chromium groups cover keyboard/pressed labels, forced UI edit/delete refusal, trusted emulated touch, hidden/copied locks, unlock/edit/history, explicit save/reload/export/import, pending older file invalidation and exact maxima for all three old layout versions. Three new desktop/mobile/320px captures are separate from old evidence. All 16 existing drawing/import/startup browser regression groups also pass. All financial/study datasets remain unchanged in the browser checks. Independent review, physical devices, assistive technology and production qualification are not established.

No new package, provider/data query, financial operation, signing, deployment, merge, protected-project change or stage activation occurred. Added authorized external spend remains $0; exact existing compute cost is not observable here. Stop after the frozen candidate and await the existing independent review.

## Independent-review focus correction

The original `5957f00` checkpoint remains historical. Native Enter on a locked row previously selected it but attempted to focus its disabled editor, leaving BODY focused after the list was replaced. Selection now focuses the enabled Unlock drawing edits action and announces the locked state; unlocked selection retains editor focus. Hide/Show also retains row focus after its button is replaced. The model, bounds, layout and saved-data behavior are unchanged.

Separate evidence under `drawing-lock-2026-10-26/focus-correction/` retains the unchanged `073b271` reviewer reproduction and passing result, three focused browser groups, 320px capture, 50 passing Node tests and a separate full six-group browser rerun. New app/test source pins extend the existing manifest without rewriting earlier acceptance evidence. Independent closure remains pending.
