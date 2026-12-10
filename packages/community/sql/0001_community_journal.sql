-- Q08 reference schema only; not a selected SQL adapter or deployment migration.
-- Shared community announcements/chat/moderation create-only journal.
-- value is a tagged repository payload; domain replay and viewer-scoped reads are required.
-- Duplicate entity IDs are conflicts, never upserts.
-- append-only: community_journal
-- The application writer must be a non-owner role granted only SELECT and INSERT.
-- Revoke UPDATE, DELETE and TRUNCATE; keep the immutable source history.
BEGIN;

CREATE TABLE community_journal (
    journal_sequence BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    entity_id TEXT NOT NULL UNIQUE CHECK (CHAR_LENGTH(entity_id) > 0),
    revision_id TEXT NOT NULL UNIQUE CHECK (CHAR_LENGTH(revision_id) > 0),
    version BIGINT NOT NULL CHECK (version = 1),
    recorded_at TIMESTAMP WITH TIME ZONE NOT NULL,
    value TEXT NOT NULL
);

REVOKE ALL ON community_journal FROM PUBLIC;
REVOKE UPDATE, DELETE, TRUNCATE ON community_journal FROM PUBLIC;

CREATE FUNCTION deny_community_journal_mutation() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'journal is append-only';
END;
$$;

CREATE TRIGGER community_journal_immutable_rows
BEFORE UPDATE OR DELETE ON community_journal
FOR EACH ROW EXECUTE FUNCTION deny_community_journal_mutation();

CREATE TRIGGER community_journal_immutable_table
BEFORE TRUNCATE ON community_journal
FOR EACH STATEMENT EXECUTE FUNCTION deny_community_journal_mutation();

COMMIT;
