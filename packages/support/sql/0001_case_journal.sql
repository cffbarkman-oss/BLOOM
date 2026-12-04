-- Q08 reference schema only; not a selected SQL adapter or deployment migration.
-- Per-case optimistic revisions, immutable entries including observations and intended notifications.
-- entry_id uniqueness is case-local; tagged TEXT value preserves decimal-string bigint base units.
-- Domain validation including secret filtering, contiguous versions and chronology precedes append.
-- append-only: support_case_revisions
-- The application writer must be a non-owner role granted only SELECT and INSERT.
-- Revoke UPDATE, DELETE and TRUNCATE; keep the immutable source history.
BEGIN;

CREATE TABLE support_case_revisions (
    journal_sequence BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    case_id TEXT NOT NULL,
    entry_id TEXT NOT NULL,
    revision_id TEXT NOT NULL UNIQUE,
    version BIGINT NOT NULL CHECK (version > 0),
    recorded_at TIMESTAMP WITH TIME ZONE NOT NULL,
    value TEXT NOT NULL,
    UNIQUE (case_id, version),
    UNIQUE (case_id, entry_id)
);

REVOKE ALL ON support_case_revisions FROM PUBLIC;
REVOKE UPDATE, DELETE, TRUNCATE ON support_case_revisions FROM PUBLIC;

CREATE FUNCTION deny_support_case_revisions_mutation() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'journal is append-only';
END;
$$;

CREATE TRIGGER support_case_revisions_immutable_rows
BEFORE UPDATE OR DELETE ON support_case_revisions
FOR EACH ROW EXECUTE FUNCTION deny_support_case_revisions_mutation();

CREATE TRIGGER support_case_revisions_immutable_table
BEFORE TRUNCATE ON support_case_revisions
FOR EACH STATEMENT EXECUTE FUNCTION deny_support_case_revisions_mutation();

COMMIT;
