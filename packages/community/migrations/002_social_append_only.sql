-- Reference append-only protection; no runtime adapter or DDL execution.
BEGIN;

CREATE FUNCTION deny_social_journal_mutation() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'social journal is append-only';
END;
$$;

CREATE TRIGGER social_journal_no_update_delete
BEFORE UPDATE OR DELETE ON social_journal
FOR EACH ROW EXECUTE FUNCTION deny_social_journal_mutation();
CREATE TRIGGER social_journal_no_truncate
BEFORE TRUNCATE ON social_journal
FOR EACH STATEMENT EXECUTE FUNCTION deny_social_journal_mutation();

CREATE TRIGGER social_moderation_no_update_delete
BEFORE UPDATE OR DELETE ON social_moderation_journal
FOR EACH ROW EXECUTE FUNCTION deny_social_journal_mutation();
CREATE TRIGGER social_moderation_no_truncate
BEFORE TRUNCATE ON social_moderation_journal
FOR EACH STATEMENT EXECUTE FUNCTION deny_social_journal_mutation();

CREATE TRIGGER social_consent_no_update_delete
BEFORE UPDATE OR DELETE ON social_consent_journal
FOR EACH ROW EXECUTE FUNCTION deny_social_journal_mutation();
CREATE TRIGGER social_consent_no_truncate
BEFORE TRUNCATE ON social_consent_journal
FOR EACH STATEMENT EXECUTE FUNCTION deny_social_journal_mutation();

COMMIT;
