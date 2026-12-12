# N37 P3 locked-object keyboard selection loses focus

Candidate `5957f00c254f8f5d5abb4549edca2437522c9c41`. The object-title click handler runs `loadEditor(d)`, rebuilds the object list, then calls `drawing-type.focus()`. For a locked object the new code disables that field, so no replacement element receives focus after the old title is removed.

Actual reproduction: create and lock drawing-1; create drawing-2; focus the actual object-tree button `#drawing-objects button[data-drawing-id="drawing-1"]`; dispatch native Enter. The selected object becomes drawing-1 and `drawing-type.disabled` is true, but `document.activeElement` becomes BODY. Next Tab returns to drawing-1's title. This is lost focus/selection feedback, not a whole-page navigation jump or model-lock bypass.

The unchanged final reproduction is `n37-locked-selection-repro.mjs`, SHA-256 `b8b0638d40fb1f707540c3e875b27bbc92ebb745efcfe838ae49539d127f373f`, invoked with a disposable candidate root and the exact admitted bundle path. Its expected row-focus assertion exits1, preserved in `N37-LOCKED-SELECTION-OLD-ERROR.txt`; actual output is preserved separately. A preliminary fixture selector was narrowed to the object-tree button before freezing, because the same data attribute also exists on SVG drawing marks. The frozen script tests the real control.

A narrow correction can focus the selected locked row or its Unlock control after rerender while retaining the existing editor focus for unlocked selections. Independent acceptance remains pending this P3. Existing50Node and6browser groups passed; model/schema review continues. No financial, permission or production-security effect is inferred.
