# Connector retrieval note

Fetch every file by the immutable preservation commit. TRANSPORT.json enumerates all165textparts and binary/hash metadata. Do not use terminal/read_thread output or chat rendering as the binary transfer channel. Save full connector content directly to local files in a NEW folder. No credentials are copied.

Parts contain ASCII base64 with NO final newline. If a local text-writing tool appends exactly one LF, remove that single tool-added byte ONLY when the resulting bytes match the manifest's exact text length and SHA256; otherwise stop. Do not sanitize or reconstruct source data. REASSEMBLE.py requires exact text hashes and strict base64 and verifies the reconstructed whole binaries plus1084payload files. It never starts Bark or transfers authority.

Fetch the small README/TRANSPORT/REASSEMBLE/RESTORE helpers and PUBLICATION-RECEIPT/PUBLISH-LEDGER first, then each listed part path under this folder. Existing authenticated Git checkout is an alternative only if the owner's normal Git access works; neither cloud native API/Git403 nor Mac Git access was repaired by this preservation task. Use existing account/connector access, no public upload or new service.
