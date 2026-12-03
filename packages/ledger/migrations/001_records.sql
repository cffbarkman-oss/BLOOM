-- PostgreSQL reference schema; TODO(Q08): datastore selection and production permissions.
-- Entries are externally supplied records. No balance, allocation, carry or settlement calculation.
-- Exact base units are canonical decimal text, avoiding driver floating-point conversion.
BEGIN;

CREATE TABLE ledger_journal_entries (
    id text PRIMARY KEY CHECK (length(btrim(id)) > 0),
    project_id text NOT NULL CHECK (length(btrim(project_id)) > 0),
    debit_account jsonb NOT NULL CHECK (jsonb_typeof(debit_account) = 'object'),
    credit_account jsonb NOT NULL CHECK (jsonb_typeof(credit_account) = 'object'),
    asset jsonb NOT NULL CHECK (jsonb_typeof(asset) = 'object'),
    amount text NOT NULL CHECK (amount ~ '^(0|-?[1-9][0-9]*)$'),
    idempotency_key text NOT NULL UNIQUE CHECK (length(btrim(idempotency_key)) > 0),
    beneficiary jsonb NOT NULL CHECK (jsonb_typeof(beneficiary) = 'object'),
    evidence jsonb NOT NULL CHECK (jsonb_typeof(evidence) = 'object'),
    recorded_at timestamptz NOT NULL,
    synthetic boolean CHECK (synthetic IS TRUE OR synthetic IS NULL)
);

CREATE TABLE ledger_entitlements (
    id text PRIMARY KEY CHECK (length(btrim(id)) > 0),
    project_id text NOT NULL CHECK (length(btrim(project_id)) > 0),
    beneficiary_id text NOT NULL CHECK (length(btrim(beneficiary_id)) > 0),
    accrual_period_id text NOT NULL CHECK (length(btrim(accrual_period_id)) > 0),
    asset jsonb NOT NULL CHECK (jsonb_typeof(asset) = 'object'),
    amount text NOT NULL CHECK (amount ~ '^(0|-?[1-9][0-9]*)$'),
    carried_fraction_millionths text NOT NULL CHECK (carried_fraction_millionths ~ '^(0|-?[1-9][0-9]*)$'),
    evidence jsonb NOT NULL CHECK (jsonb_typeof(evidence) = 'object'),
    recorded_at timestamptz NOT NULL,
    synthetic boolean CHECK (synthetic IS TRUE OR synthetic IS NULL)
);

CREATE TABLE ledger_accrual_periods (
    id text PRIMARY KEY CHECK (length(btrim(id)) > 0),
    project_id text NOT NULL CHECK (length(btrim(project_id)) > 0),
    starts_at timestamptz NOT NULL,
    ends_at timestamptz NOT NULL,
    evidence jsonb NOT NULL CHECK (jsonb_typeof(evidence) = 'object'),
    recorded_at timestamptz NOT NULL,
    synthetic boolean CHECK (synthetic IS TRUE OR synthetic IS NULL)
);

CREATE TABLE ledger_claim_receipts (
    id text PRIMARY KEY CHECK (length(btrim(id)) > 0),
    project_id text NOT NULL CHECK (length(btrim(project_id)) > 0),
    beneficiary_id text NOT NULL CHECK (length(btrim(beneficiary_id)) > 0),
    claim_request_id text NOT NULL CHECK (length(btrim(claim_request_id)) > 0),
    asset jsonb NOT NULL CHECK (jsonb_typeof(asset) = 'object'),
    amount text NOT NULL CHECK (amount ~ '^(0|-?[1-9][0-9]*)$'),
    idempotency_key text NOT NULL UNIQUE CHECK (length(btrim(idempotency_key)) > 0),
    evidence jsonb NOT NULL CHECK (jsonb_typeof(evidence) = 'object'),
    recorded_at timestamptz NOT NULL,
    synthetic boolean CHECK (synthetic IS TRUE OR synthetic IS NULL)
);

CREATE INDEX ledger_journal_project_idx ON ledger_journal_entries (project_id);
CREATE INDEX ledger_receipt_project_beneficiary_idx ON ledger_claim_receipts (project_id, beneficiary_id);

-- References are retained without an insertion-order/settlement policy. A future adapter
-- must validate the domain records and evidence shape; uniqueness here is not payout authority.
COMMIT;
