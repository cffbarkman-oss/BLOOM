# p4-m2-c4-replay-live-detection-window: hold recent market events for live detection

`createEventWindow` in `packages/eval/src/dataset.ts` keeps the market events that the next decisions about
a token can use. It has one map by event id, one map by token and one list in time order. Each value is the public chain
event that the caller handed over, with the trader address that a trade payload can hold.

The window lives in memory for one run. Events leave it when they are older than the policy's window, or when
there are more than `maxEvents` of them. A short list of time ranges says where events are missing.

The module writes no file. It returns lines that the caller appends to its own capture, as the capture
writer already did. A line holds the event, or a mark with a time. A decision mark also holds the token, and
the mark for a refused event also holds that event's own time.

The `eval-cache` group still fits. It covers label and dataset inputs with token identifiers.
Its retention key and purge rule stay the same.

| Store group(s) | Reviewed source | Storage-surface fingerprint |
| --- | --- | --- |
| `eval-cache` | `packages/eval/src/dataset.ts` | `fde44d087726170b-ffb9ff4cecf27007-616b49ce9287b876-bc5a15d491078387` |
