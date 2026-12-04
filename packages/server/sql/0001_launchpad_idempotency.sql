-- Q08 reference only; preserve the local reservation port. No effect authority,
-- no expiry/retry/release logic, no selected production database.
BEGIN;

-- append-only: launchpad_idempotency_reservations
CREATE TABLE launchpad_idempotency_reservations (
    namespace_key TEXT PRIMARY KEY,
    fingerprint TEXT NOT NULL,
    UNIQUE (namespace_key, fingerprint)
);

-- append-only: launchpad_idempotency_completions
CREATE TABLE launchpad_idempotency_completions (
    namespace_key TEXT PRIMARY KEY,
    fingerprint TEXT NOT NULL,
    response_status INTEGER NOT NULL,
    -- Only the allowlisted response, never raw requests or credentials.
    -- Preserve the exact JSON response including unknowns and decimal strings.
    response_body TEXT NOT NULL,
    FOREIGN KEY (namespace_key, fingerprint)
        REFERENCES launchpad_idempotency_reservations (namespace_key, fingerprint)
);

-- A reservation without a completion is pending for ANY fingerprint. Future
-- begin must serialize reservation and observation; no automatic re-execution.
-- complete inserts at most one matching result; exact replay reads that result.
-- Runtime grants must be limited to a non-owner role, no mutation rights.
REVOKE ALL ON launchpad_idempotency_reservations FROM PUBLIC;
REVOKE ALL ON launchpad_idempotency_completions FROM PUBLIC;
REVOKE UPDATE, DELETE, TRUNCATE ON launchpad_idempotency_reservations FROM PUBLIC;
REVOKE UPDATE, DELETE, TRUNCATE ON launchpad_idempotency_completions FROM PUBLIC;

CREATE FUNCTION deny_launchpad_idempotency_mutation() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'launchpad idempotency records are append-only';
END;
$$;

CREATE TRIGGER launchpad_reservations_no_update_delete
BEFORE UPDATE OR DELETE ON launchpad_idempotency_reservations
FOR EACH ROW EXECUTE FUNCTION deny_launchpad_idempotency_mutation();
CREATE TRIGGER launchpad_reservations_no_truncate
BEFORE TRUNCATE ON launchpad_idempotency_reservations
FOR EACH STATEMENT EXECUTE FUNCTION deny_launchpad_idempotency_mutation();
CREATE TRIGGER launchpad_completions_no_update_delete
BEFORE UPDATE OR DELETE ON launchpad_idempotency_completions
FOR EACH ROW EXECUTE FUNCTION deny_launchpad_idempotency_mutation();
CREATE TRIGGER launchpad_completions_no_truncate
BEFORE TRUNCATE ON launchpad_idempotency_completions
FOR EACH STATEMENT EXECUTE FUNCTION deny_launchpad_idempotency_mutation();

COMMIT;
