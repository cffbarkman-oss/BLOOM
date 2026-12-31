# p6-m3-c4-paper-simulated-bridge-choice: PaperRecords keeps practice bridge transfers

`PaperRecords` has one new map, from a paper account to its bridge practice. A practice holds the units that each
asset started with, the simulated transfers, and the time of the last event. A transfer has the paper account
ID, a request ID from the caller, two public token addresses on test networks, amounts, both quoted offers,
and its status changes with their times. The wallet addresses in a quote are not kept. There is no key,
signature or transaction in it.

This is simulated history of one paper account, as its orders already are, so `paper-records` still fits.
The retention key is the same. The map lives in process memory and is kept after a reset, like the retired
orders. A purge of `PaperRecords` has to cover this map too.

The second new map holds one balance while it is added up, and is gone when the call returns. The new file
`simulated-bridge-choice.ts` keeps nothing and has no storage signal. `simulator.ts` keeps its digest.

| Store group(s) | Reviewed source | Storage-surface fingerprint |
| --- | --- | --- |
| `paper-records` | `packages/paper/src/records.ts` | `dcf322524ff6295a-81d94eed6527a14d-3d5cb91712cba7ff-a2339b5b438ee974` |
