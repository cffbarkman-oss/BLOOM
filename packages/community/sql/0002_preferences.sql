-- Q08 reference schema only; not a selected SQL adapter or deployment migration.
-- Private mute/block settings are current-state projections over immutable revisions.
-- A changed instruction appends the next version; an identical setting is a no-op.
-- append-only: community_preference_revisions
-- The application writer must be a non-owner role granted only SELECT and INSERT.
-- Revoke UPDATE, DELETE and TRUNCATE; keep the immutable source history.
BEGIN;

CREATE TABLE community_preference_revisions (
    journal_sequence BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    preference_id TEXT NOT NULL,
    revision_id TEXT NOT NULL UNIQUE,
    version BIGINT NOT NULL CHECK (version > 0),
    recorded_at TIMESTAMP WITH TIME ZONE NOT NULL,
    owner_id TEXT NOT NULL,
    target_id TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('mute', 'block')),
    enabled BOOLEAN NOT NULL,
    UNIQUE (preference_id, version),
    UNIQUE (owner_id, target_id, kind, version),
    CHECK (owner_id <> target_id)
);

REVOKE ALL ON community_preference_revisions FROM PUBLIC;
REVOKE UPDATE, DELETE, TRUNCATE ON community_preference_revisions FROM PUBLIC;

CREATE FUNCTION deny_community_preference_revisions_mutation() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'journal is append-only';
END;
$$;

CREATE TRIGGER community_preference_revisions_immutable_rows
BEFORE UPDATE OR DELETE ON community_preference_revisions
FOR EACH ROW EXECUTE FUNCTION deny_community_preference_revisions_mutation();

CREATE TRIGGER community_preference_revisions_immutable_table
BEFORE TRUNCATE ON community_preference_revisions
FOR EACH STATEMENT EXECUTE FUNCTION deny_community_preference_revisions_mutation();

COMMIT;
