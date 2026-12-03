-- Follow the append-only reference convention in @bark/project.
-- TODO(Q08): isolated non-owner database roles; DDL/admin access and deployment are outside this schema.
BEGIN;

CREATE FUNCTION deny_ledger_record_mutation() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'ledger record history is append-only';
END;
$$;

CREATE TRIGGER ledger_journal_entries_no_update_delete
BEFORE UPDATE OR DELETE ON ledger_journal_entries
FOR EACH ROW EXECUTE FUNCTION deny_ledger_record_mutation();
CREATE TRIGGER ledger_journal_entries_no_truncate
BEFORE TRUNCATE ON ledger_journal_entries
FOR EACH STATEMENT EXECUTE FUNCTION deny_ledger_record_mutation();

CREATE TRIGGER ledger_entitlements_no_update_delete
BEFORE UPDATE OR DELETE ON ledger_entitlements
FOR EACH ROW EXECUTE FUNCTION deny_ledger_record_mutation();
CREATE TRIGGER ledger_entitlements_no_truncate
BEFORE TRUNCATE ON ledger_entitlements
FOR EACH STATEMENT EXECUTE FUNCTION deny_ledger_record_mutation();

CREATE TRIGGER ledger_accrual_periods_no_update_delete
BEFORE UPDATE OR DELETE ON ledger_accrual_periods
FOR EACH ROW EXECUTE FUNCTION deny_ledger_record_mutation();
CREATE TRIGGER ledger_accrual_periods_no_truncate
BEFORE TRUNCATE ON ledger_accrual_periods
FOR EACH STATEMENT EXECUTE FUNCTION deny_ledger_record_mutation();

CREATE TRIGGER ledger_claim_receipts_no_update_delete
BEFORE UPDATE OR DELETE ON ledger_claim_receipts
FOR EACH ROW EXECUTE FUNCTION deny_ledger_record_mutation();
CREATE TRIGGER ledger_claim_receipts_no_truncate
BEFORE TRUNCATE ON ledger_claim_receipts
FOR EACH STATEMENT EXECUTE FUNCTION deny_ledger_record_mutation();

REVOKE UPDATE, DELETE, TRUNCATE ON
    ledger_journal_entries, ledger_entitlements, ledger_accrual_periods, ledger_claim_receipts
FROM PUBLIC;

COMMIT;
