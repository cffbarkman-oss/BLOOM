Lossless historical snapshot packaging

RESTORE-MANIFEST.json maps every original repository-relative path to its gzip/base64 payload, exact original size/SHA256 and mode. All original local source files remain unchanged. This avoids duplicating many large near-identical before-state/API tree snapshots inside one bounded publication. No prior committed file is deleted or replaced.

Retrieve payload_path as ordinary UTF-8 through the existing GitHub file connector at the desired immutable commit. Verify payload_sha256, strip its trailing newline, base64.b64decode(...,validate=True), gzip.decompress(...), and verify original_bytes/original_sha256. Restore only to a separate chosen directory at original_path, refusing traversal, symlink parents or overwrite, then chmod original_mode. Python standard-library base64/gzip/hashlib suffice; no new service, package, model or credential is required. Do not print binary payloads or hidden model traces into chat.

Current canonical state and executable evidence-catalog inputs remain plain files. The exact map, payload hashes and original modes preserve historical provenance; a compressed copy is not an operational acceptance claim.
