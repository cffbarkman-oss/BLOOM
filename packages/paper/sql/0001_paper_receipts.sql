-- Q08 reference record shape only; not a durable PaperLedger, balance source,
-- price/settlement authority, or approval for live trading. Paper receipts
-- currently live in memory. An adapter must preserve validated append order,
-- not sort by timestamp/id, and commit both reset receipts in one transaction.
-- append-only: paper_receipts
BEGIN;

CREATE TABLE paper_receipts (
    receipt_id text PRIMARY KEY,
    append_position bigint NOT NULL UNIQUE CHECK (append_position > 0),
    kind text NOT NULL CHECK (kind IN ('founding-allocation', 'order-recorded', 'fill-recorded', 'reset')),
    mode text NOT NULL CHECK (mode = 'paper'),
    account_id text NOT NULL,
    at_ms bigint NOT NULL CHECK (at_ms BETWEEN 0 AND 9007199254740991),
    -- Complete canonical simulation disclosure.
    disclosure_json text NOT NULL,
    -- Conditional identity columns mirror each receipt's nested record.
    founding_account_id text UNIQUE,
    creator_id text,
    root_creator_id text UNIQUE,
    reset_from_account_id text UNIQUE,
    reset_account_id text UNIQUE,
    next_account_id text UNIQUE,
    order_id text UNIQUE,
    fill_id text UNIQUE,
    filled_order_id text UNIQUE,
    quote_request_id text,
    base_asset_id text,
    side text CHECK (side IN ('buy', 'sell')),
    -- Bigints in the domain are not bounded to 78 digits. These exact decimal
    -- text fields must be canonical positive integers, checked by the adapter.
    base_units text,
    quote_units text,
    quote_asset text CHECK (quote_asset = 'paper-usd-cent'),
    CHECK ((kind = 'founding-allocation' AND founding_account_id IS NOT NULL AND founding_account_id = account_id
            AND creator_id IS NOT NULL AND quote_units IS NOT NULL AND quote_asset IS NOT NULL
            AND ((reset_from_account_id IS NULL AND root_creator_id IS NOT NULL AND root_creator_id = creator_id)
                 OR (reset_from_account_id IS NOT NULL AND root_creator_id IS NULL)))
           OR (kind <> 'founding-allocation' AND founding_account_id IS NULL AND creator_id IS NULL
               AND quote_asset IS NULL AND root_creator_id IS NULL AND reset_from_account_id IS NULL)),
    CHECK ((kind = 'reset' AND reset_account_id IS NOT NULL AND reset_account_id = account_id AND next_account_id IS NOT NULL)
           OR (kind <> 'reset' AND reset_account_id IS NULL AND next_account_id IS NULL)),
    CHECK ((kind = 'order-recorded' AND order_id IS NOT NULL)
           OR (kind <> 'order-recorded' AND order_id IS NULL)),
    CHECK ((kind = 'fill-recorded' AND fill_id IS NOT NULL AND filled_order_id IS NOT NULL)
           OR (kind <> 'fill-recorded' AND fill_id IS NULL AND filled_order_id IS NULL)),
    CHECK ((kind IN ('order-recorded', 'fill-recorded') AND
            base_asset_id IS NOT NULL AND side IS NOT NULL AND base_units IS NOT NULL AND quote_request_id IS NOT NULL)
           OR (kind NOT IN ('order-recorded', 'fill-recorded') AND
               base_asset_id IS NULL AND side IS NULL AND base_units IS NULL AND quote_request_id IS NULL)),
    CHECK ((kind IN ('founding-allocation', 'fill-recorded') AND quote_units IS NOT NULL)
           OR (kind NOT IN ('founding-allocation', 'fill-recorded') AND quote_units IS NULL)),
    FOREIGN KEY (account_id) REFERENCES paper_receipts (founding_account_id) DEFERRABLE INITIALLY DEFERRED,
    FOREIGN KEY (next_account_id) REFERENCES paper_receipts (founding_account_id) DEFERRABLE INITIALLY DEFERRED,
    FOREIGN KEY (reset_from_account_id) REFERENCES paper_receipts (founding_account_id),
    FOREIGN KEY (filled_order_id) REFERENCES paper_receipts (order_id)
);

-- A duplicate order/fill id or another fill for an order is a conflict, not
-- an idempotent success. Unique root_creator_id applies only to first accounts.
-- Scope, chronology, reset pairing and current simulation validation remain
-- the adapter's transactional responsibility, not implied by SQL uniqueness.
-- Revoke UPDATE, DELETE and TRUNCATE from the non-owner application role as
-- well as PUBLIC when reviewed grants are provisioned under Q08.
REVOKE ALL ON paper_receipts FROM PUBLIC;
REVOKE UPDATE, DELETE, TRUNCATE ON paper_receipts FROM PUBLIC;

CREATE FUNCTION deny_paper_receipt_mutation() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'paper receipts are append-only';
END;
$$;
CREATE TRIGGER paper_receipts_no_update_delete
BEFORE UPDATE OR DELETE ON paper_receipts
FOR EACH ROW EXECUTE FUNCTION deny_paper_receipt_mutation();
CREATE TRIGGER paper_receipts_no_truncate
BEFORE TRUNCATE ON paper_receipts
FOR EACH STATEMENT EXECUTE FUNCTION deny_paper_receipt_mutation();
COMMIT;
