-- Local reference schema convention as in @bark/project. TODO(Q08):
-- independent reviewed role grants, recovery/retention, and transaction policy.
BEGIN;

CREATE FUNCTION deny_market_record_mutation() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'market record history is append-only';
END;
$$;

CREATE TRIGGER market_records_no_update_delete
BEFORE UPDATE OR DELETE ON market_records
FOR EACH ROW EXECUTE FUNCTION deny_market_record_mutation();
CREATE TRIGGER market_records_no_truncate
BEFORE TRUNCATE ON market_records
FOR EACH STATEMENT EXECUTE FUNCTION deny_market_record_mutation();

CREATE TRIGGER market_private_watchlist_records_no_update_delete
BEFORE UPDATE OR DELETE ON market_private_watchlist_records
FOR EACH ROW EXECUTE FUNCTION deny_market_record_mutation();
CREATE TRIGGER market_private_watchlist_records_no_truncate
BEFORE TRUNCATE ON market_private_watchlist_records
FOR EACH STATEMENT EXECUTE FUNCTION deny_market_record_mutation();

COMMIT;
