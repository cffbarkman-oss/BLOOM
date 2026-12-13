# N13 startup restoration correction

26 October 2026. Follow-up to independent review of `ca2a113811735a79eb3bb50b1e17dbe71253e626`.

Initial automatic restoration now captures the presentation-intent generation before its first renderer await. If a user changes controls or creates/edits a drawing during startup, the older browser save is not applied afterward. Saved bytes remain untouched; the existing import/edit/restore generation fence continues to govern later interactions.

16 actual Chromium groups pass, including a new regression that holds the initial renderer animation frames, creates `NEW_USER_DRAWING` with native keyboard Enter, releases the frames and verifies startup does not replace it with `OLDER_SAVED_PRESENTATION`. Original saved bytes are also checked unchanged. The pure presentation model did not change, so its prior 17 passing Node tests are retained rather than rerun. Syntax and diff checks pass. Original PNGs, receipts and prior correction evidence remain byte-identical; no capture was refreshed. See `chart-study/STARTUP-REVIEW-FIX.json`. Independent verification pending. N15 was paused for this correction; no financial, vendor or authority changes.
