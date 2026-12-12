# N20 P2: successful actor response is not bound to requested role

Exact candidate `40318003c2f58c9ef3dcc1d2ab2df107451056a2`. Seed a supplied nomination, load uninvolved reviewer, substitute its valid200 `/api/view` JSON for a requested observer load. Actual result: load returns true, selected observer, snapshot actor reviewer, review fieldset enabled, ready true. Actual server observer capabilities.review is false. The reducer/backend still refuses observer review; this is UI role/context fidelity, not a financial or backend authority bypass.

`load()` checks its local epoch/actor variables but never binds response.actor.id or capability/shape data to requested actor. Failed HTTP correctly leaves authoring disabled; a mismatched successful response is the failing case. Match/validate before enabling controls, retaining a consistent prior context or fail-closed unavailable view. Add malformed/stale/capability mismatch controls, preserving fixed unfunded state and historical artifacts.

Reproduction `node n20-actor-repro.mjs /tmp/bark-n20-review` exits1; script SHA256 `03f70d196618a7ae12a1f852ca19e105556585ccf855b8507bab9b1c5e103b35`. Exact old output preserved. Root notified; no acceptance yet.
