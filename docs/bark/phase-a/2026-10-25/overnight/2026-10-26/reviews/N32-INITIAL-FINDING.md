# N32 P2: unseen saved attachment revision lacks current-context binding

Candidate: `a346a9d7735a1bf7dc6a9d6f8fa17faa9105fd46`. Independent acceptance is pending this correction. Inherited configuration is unchanged; effective settings are not observable.

`appearance-handoff-ui.js` lines 18–19 and 26 validate saved attachment shape and the immutability of already-seen revision numbers, but a fresh revision is not checked against the same response's current study/binding before accepting that workspace response. `app.js` accepts its higher version. This allows a mismatched 200 response to replace the last valid display with contradictory attachment/current-context claims.

Actual reproduction in a disposable checkout:

```sh
node n32-refresh-binding-repro.mjs /tmp/bark-n32-review
```

The script starts the real local server, saves a valid optional attachment at study 1/revision 2, loads the real browser and opens its native dialog. It intercepts only the subsequent `/api/state` response, changes global version and attached revision to 102, and changes the attachment's binding study to 999. The response's actual current study and current binding remain 1. On clicking “Refresh saved context,” the UI accepts version 102 with attachment status CURRENT and says “Saved context refreshed. Inspect a file again before attachment.” The actual journal remains byte-equivalent state. The expected retain-last-valid assertion fails, with original exit status 1 preserved in `N32-REFRESH-OLD-ERROR.txt`.

This is a local display/response-binding defect; no changed journal, financial action, remote attacker or custody bypass was demonstrated. Correcting it should validate current/stale attachment status and context against the complete same-response binding and revision, while preserving legitimate stale attachments, archived metadata and real refreshed states. Do not merely prohibit unseen revisions or trust an echoed digest/higher global version.

Unchanged reproduction SHA-256: `73bee4f5f4e4c56bf1e33259c81f0b84827701c6d4d79127f7cc865ae1673afd`. Actual old JSON SHA-256: `fda537191998c8fe7cce42fe03ffb71426e902bdd90fa12e7c8214d8b6ecbfa9`.

Other completed checks at the candidate: 76 Node tests, 11 handoff browser groups, source verifier (19 sources / 17 files / 53 preserved) and layered N27 source verification all passed. Those passing results do not close this independent finding. Review continues on the remaining checks.
