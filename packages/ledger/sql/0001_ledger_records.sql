-- Q08 standalone reference alternative to the existing migrations directory.
-- Records only; no account balances, claim decisions, amounts or settlement derived.
BEGIN;

-- append-only: ledger_records
CREATE TABLE ledger_records (
    store_id TEXT NOT NULL,
    record_kind TEXT NOT NULL CHECK (record_kind IN (
        'journalEntry', 'entitlement', 'accrualPeriod', 'claimReceipt'
    )),
    id TEXT NOT NULL,
    project_id TEXT NOT NULL,
    -- One ordering across ALL four kinds, independent of supplied event time.
    append_position BIGINT NOT NULL CHECK (append_position > 0),
    recorded_at TEXT NOT NULL,
    idempotency_key TEXT,
    asset TEXT,
    amount TEXT CHECK (amount ~ '^(0|-?[1-9][0-9]*)$'),
    carried_fraction_millionths TEXT CHECK (carried_fraction_millionths ~ '^(0|-?[1-9][0-9]*)$'),
    debit_account TEXT,
    credit_account TEXT,
    beneficiary TEXT,
    beneficiary_id TEXT,
    accrual_period_id TEXT,
    starts_at TEXT,
    ends_at TEXT,
    claim_request_id TEXT,
    evidence TEXT NOT NULL,
    synthetic BOOLEAN CHECK (synthetic IS TRUE OR synthetic IS NULL),
    PRIMARY KEY (store_id, record_kind, id),
    UNIQUE (store_id, record_kind, idempotency_key),
    UNIQUE (store_id, append_position),
    CHECK ((record_kind IN ('journalEntry', 'claimReceipt') AND idempotency_key IS NOT NULL) OR
           (record_kind IN ('entitlement', 'accrualPeriod') AND idempotency_key IS NULL)),
    CHECK ((record_kind = 'accrualPeriod' AND amount IS NULL AND asset IS NULL) OR
           (record_kind <> 'accrualPeriod' AND amount IS NOT NULL AND asset IS NOT NULL)),
    CHECK ((record_kind = 'entitlement' AND carried_fraction_millionths IS NOT NULL) OR
           (record_kind <> 'entitlement' AND carried_fraction_millionths IS NULL)),
    CHECK ((record_kind = 'journalEntry' AND debit_account IS NOT NULL AND credit_account IS NOT NULL AND beneficiary IS NOT NULL) OR
           (record_kind <> 'journalEntry' AND debit_account IS NULL AND credit_account IS NULL AND beneficiary IS NULL)),
    CHECK ((record_kind IN ('entitlement', 'claimReceipt') AND beneficiary_id IS NOT NULL) OR
           (record_kind NOT IN ('entitlement', 'claimReceipt') AND beneficiary_id IS NULL)),
    CHECK ((record_kind = 'entitlement' AND accrual_period_id IS NOT NULL) OR
           (record_kind <> 'entitlement' AND accrual_period_id IS NULL)),
    CHECK ((record_kind = 'accrualPeriod' AND starts_at IS NOT NULL AND ends_at IS NOT NULL) OR
           (record_kind <> 'accrualPeriod' AND starts_at IS NULL AND ends_at IS NULL)),
    CHECK ((record_kind = 'claimReceipt' AND claim_request_id IS NOT NULL) OR
           (record_kind <> 'claimReceipt' AND claim_request_id IS NULL))
);

CREATE INDEX ledger_records_project_idx ON ledger_records (store_id, project_id);
CREATE INDEX ledger_records_beneficiary_idx ON ledger_records (store_id, project_id, beneficiary_id);

-- Adapter uses validated ledger codec with decimal TEXT quantities, lossless
-- opaque identifiers and evidence variants. Compare exact semantic content for
-- duplicate IDs; reject changed fields or same kind/key with another ID.
-- No cross-kind key restriction and no assumed reference-insertion ordering.
-- Runtime role must be a non-owner with only required read/insert grants.
REVOKE UPDATE, DELETE, TRUNCATE ON ledger_records FROM PUBLIC;

CREATE FUNCTION deny_ledger_record_mutation() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'ledger record history is append-only';
END;
$$;

CREATE TRIGGER ledger_records_no_update_delete
BEFORE UPDATE OR DELETE ON ledger_records
FOR EACH ROW EXECUTE FUNCTION deny_ledger_record_mutation();

CREATE TRIGGER ledger_records_no_truncate
BEFORE TRUNCATE ON ledger_records
FOR EACH STATEMENT EXECUTE FUNCTION deny_ledger_record_mutation();

COMMIT;
