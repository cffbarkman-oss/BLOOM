# R4 precise safe failure evidence

Root identified that the original caller printed only HTTPError, losing actual
402/403 and durable operation phase. R3 was never installed or executed. Its exact
38 files and manifest2f34ccd4b2b39afe4b84214255485f758f7fb3dcf0687d067ec21e0dd4d0409a
are preserved under superseded-r3-failure-telemetry-gap.

R4 adds fixed protected FAILURE.json and optional CLEANUP-FAILURE.json. They record
only bounded operation/task/worker identity, accepted binding pin, safe exception
class, actual numeric HTTPError.code if available, controlled phase, source-call
attempt count and no-retry state. An entered/uncertain call is not proof that a
server received or billed it. Absent transport status remains UNKNOWN.

No exception body, header, message, token, raw model output or URL argument is
read/persisted. Primary HTTP status survives secondary cleanup failures. A failed
failure-record write returns an explicit unconfirmed receipt flag and safe record
error class while retaining the original status in terminal telemetry; it does
not retry the write or provider call. Uncertain child cleanup remains fenced.

All prior67 tests remain. Four new methods exercise402/403, unknown transport,
failure-record write error, safe terminal output and the actual execute-path
primary402 plus secondary cleanup fault. All71 offline methods pass. Their errors
and files are public in-memory mocks; no actual HTTP, key, native client, owned
home scan, installation, permission, canonical task or V2 activation occurred.
