# N43 P2 — inspection watermark is isolated from newer saved metadata

Candidate: `23ffeb5d2f0bd0359ecabf7db410edf11f43ef23`. Acceptance held pending correction.

`legacy-inspection-ui.js` retains only its own `known` watermark, and receives no current normal draft-metadata or acknowledged-save observation. Its valid prior receipt can therefore be replayed below an already accepted normal metadata revision.

The unchanged reproduction uses the exact retained curve fixture and a genuine first inspection response at metadata version 2/curve revision 1. A normal valid local save then replaces the selected slot at metadata version 3/curve revision 2. `studioDraftProbe.refresh()` accepts that newer normal metadata. The real opt-in inspection GET correctly returns 503 because the startup baseline was invalidated. Replaying only the previously genuine response body and headers nevertheless makes `studioLegacyProbe.inspect()` return true, presenting the former revision 1 as the selected persisted slot and enabling recovery download.

This is a replay below already observed current state, not a claim that a local digest authenticates a completely forged first message. The server, journal and valid editor remain correct; no invalid editor load or financial mutation is involved. The inspector must incorporate trusted current saved-metadata/write observations or fail closed on that known invalidation, while retaining the exact legacy bytes and replay semantics.

Actual initial validation: all 44 Node tests and six supplied browser groups pass. Those cases cover inspection-to-inspection watermarks but omit the normal-metadata-to-inspection transition. `n43-stale-metadata-repro.mjs`, `N43-STALE-OLD.json` and `N43-STALE-OLD-ERROR.txt` preserve the independent failure (exit 1). No implementer files were changed; only disposable test journals were written. Settings unchanged/unobservable.
