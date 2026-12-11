-- EvidenceBundle is a detached read snapshot, not a repository. This is a
-- reference shape for storing an individual captured bundle as an immutable
-- receipt, NOT a selection of persistence, retention or deletion policy.
-- Q08/Q09: no adapter, durable snapshot identity, retention or provider selected.
-- A future host would assign a receipt-local id, distinct from subject identity;
-- multiple captures of the same subject/time are not automatically duplicates.
-- append-only: evidence_bundle_receipts
BEGIN;

CREATE TABLE evidence_bundle_receipts (
    receipt_id text PRIMARY KEY,
    subject_kind text NOT NULL CHECK (subject_kind IN ('token', 'developer')),
    subject_id text NOT NULL,
    as_of_seconds numeric NOT NULL CHECK (as_of_seconds >= 0),
    -- serializeBundle() preserves unknown/unavailable as explicit nulls and
    -- bigint amounts as decimal strings; not a generic typed-object decoder.
    bundle_json text NOT NULL
);

-- Q08 must separately approve caller receipt identity/replay and erasure
-- semantics before any store accepts data. No update path is defined here.
-- Revoke UPDATE, DELETE and TRUNCATE from the non-owner application role as
-- well as PUBLIC when reviewed role grants are provisioned under Q08.
REVOKE ALL ON evidence_bundle_receipts FROM PUBLIC;
REVOKE UPDATE, DELETE, TRUNCATE ON evidence_bundle_receipts FROM PUBLIC;
CREATE FUNCTION deny_evidence_bundle_receipts_mutation() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'evidence_bundle_receipts is append-only';
END;
$$;
CREATE TRIGGER evidence_bundle_receipts_no_update_delete
BEFORE UPDATE OR DELETE ON evidence_bundle_receipts
FOR EACH ROW EXECUTE FUNCTION deny_evidence_bundle_receipts_mutation();
CREATE TRIGGER evidence_bundle_receipts_no_truncate
BEFORE TRUNCATE ON evidence_bundle_receipts
FOR EACH STATEMENT EXECUTE FUNCTION deny_evidence_bundle_receipts_mutation();

COMMIT;
