# 10wh-candle-append: appended trades extend a candle instead of rebuilding it

No new stored data. `history-read.ts` gains one in-memory map per mint and
interval, made only once a bucket holds 16 or more trades. Its key is a bucket
start time. Its value is a reference to a public trade row the index already
retains and the latest trade time in that bucket. The map lives and dies with
the read index and is rebuilt from the journal, so the group still fits.

| Store group(s) | Reviewed source | Storage-surface fingerprint |
| --- | --- | --- |
| `runner-events` | `packages/runner/src/history-read.ts` | `9f05b14608b25bf2-5b8f1618c528aaa6-68129582f709b446-b4684a6701763b12` |
