-- No update, delete or truncate path in the reference schema.
-- TODO(Q08): production permissions, backup, locking and deployment policy.
BEGIN;

CREATE FUNCTION deny_launchpad_record_mutation() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'launchpad record history is append-only';
END;
$$;

CREATE TRIGGER launchpad_records_no_update_delete
BEFORE UPDATE OR DELETE ON launchpad_records
FOR EACH ROW EXECUTE FUNCTION deny_launchpad_record_mutation();

CREATE TRIGGER launchpad_records_no_truncate
BEFORE TRUNCATE ON launchpad_records
FOR EACH STATEMENT EXECUTE FUNCTION deny_launchpad_record_mutation();

COMMIT;
