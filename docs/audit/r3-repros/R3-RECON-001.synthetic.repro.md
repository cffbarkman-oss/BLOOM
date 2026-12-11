# R3-RECON-001 · Scope exceptions rely on the candidate commit for their authority

Offline review specification. Profile `test`, evidence marker `{"synthetic": true}`.

Existing synthetic scope test “wave4 exceptions require the exact prompt and path” accepts an exact row with approval and rejects mismatched paths or missing approval. The production readPolicy call selects the candidate revision. This is source and component evidence.

The scope checker obtains exceptions at the revision it judges. Its protected approval establishes that a digest changed on that commit. Neither input establishes that the runner assigned that exception to the prompt. The external runner is presently the independent control.

**Acceptance criterion.** Compare the enforced exception set to an independently approved prompt manifest. An exact path and a valid digest with no matching authorization must be refused. Retain the S84 named exception as the positive control.
