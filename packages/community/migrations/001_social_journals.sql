-- Local PostgreSQL-flavoured reference only. TODO(Q08): datastore/role selection,
-- single-writer transaction contract, retention and recovery qualification.
-- Each namespace is a create-only CommunityRepository. The host validates the
-- domain payload and projects it for the actual viewer, never exports raw rows.
BEGIN;

CREATE TABLE social_journal (
    journal_sequence bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    entity_id text NOT NULL UNIQUE CHECK (length(btrim(entity_id)) > 0),
    revision_id text NOT NULL UNIQUE CHECK (length(revision_id) > 0),
    version bigint NOT NULL CHECK (version = 1),
    recorded_at timestamptz NOT NULL,
    value jsonb NOT NULL CHECK (jsonb_typeof(value) = 'array')
);

COMMENT ON TABLE social_journal IS
    'Private ordered social domain history: profiles, wallet visibility, relationships, preferences, posts and content revisions.';

CREATE TABLE social_moderation_journal (
    journal_sequence bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    entity_id text NOT NULL UNIQUE CHECK (length(btrim(entity_id)) > 0),
    revision_id text NOT NULL UNIQUE CHECK (length(revision_id) > 0),
    version bigint NOT NULL CHECK (version = 1),
    recorded_at timestamptz NOT NULL,
    value jsonb NOT NULL CHECK (jsonb_typeof(value) = 'array')
);

CREATE TABLE social_consent_journal (
    journal_sequence bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    entity_id text NOT NULL UNIQUE CHECK (length(btrim(entity_id)) > 0),
    revision_id text NOT NULL UNIQUE CHECK (length(revision_id) > 0),
    version bigint NOT NULL CHECK (version = 1),
    recorded_at timestamptz NOT NULL,
    value jsonb NOT NULL CHECK (jsonb_typeof(value) = 'array')
);

COMMENT ON TABLE social_consent_journal IS
    'Private per-post revision promotional reuse instructions and revocations, not eligibility or permission to publish.';

REVOKE ALL ON social_journal FROM PUBLIC;
REVOKE ALL ON social_moderation_journal FROM PUBLIC;
REVOKE ALL ON social_consent_journal FROM PUBLIC;

COMMIT;
