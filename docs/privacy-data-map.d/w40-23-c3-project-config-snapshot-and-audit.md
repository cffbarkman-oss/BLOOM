# w40-23-c3-project-config-snapshot-and-audit: validate one snapshot of a configuration

`validate.ts` now copies the launchpad configuration, and a supplied team vesting policy, before it
checks them. The copy lives only during one `validateProjectConfig` call. A local map links each caller
object to its copy, so a shared or cyclic object is copied only once. Nothing is kept between calls.

The copy holds the fields that the checks already read before. They are synthetic or creator-supplied
project settings. No new subject, field or file is added, and nothing is written to disk or logged.
Issues still contain only a field path and a fixed message, never a value. A path can name an
unexpected field, as before. So the `project` group and its retention key still fit.

| Store group(s) | Reviewed source | Storage-surface fingerprint |
| --- | --- | --- |
| `project` | `packages/project/src/validate.ts` | `ab180f636081b5b3-0208ed62960da934-1f184eb0d2d767b6-395783efac0db031` |
