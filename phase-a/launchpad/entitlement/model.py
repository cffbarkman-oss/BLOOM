"""Finite synthetic earned-fee/entitlement arithmetic. No custody, authentication or claims service."""
from copy import deepcopy
from fractions import Fraction
import hashlib
import importlib.util
import json
from pathlib import Path
import re
import sys

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]


def need(condition, reason):
    if not condition:
        raise ValueError(reason)


def fingerprint(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True, separators=(',', ':'), allow_nan=False).encode()).hexdigest()


def units(value):
    need(isinstance(value, str) and re.fullmatch(r'0|[1-9][0-9]{0,38}', value), 'Exact base-unit string required')
    return int(value)


def asset(value):
    need(type(value) is dict and set(value) == {'chain', 'mint', 'program', 'decimals'}, 'Exact asset identity required')
    need(all(isinstance(value[key], str) and value[key].startswith('mock-') for key in ['chain', 'mint', 'program']), 'Synthetic asset identities only')
    need(type(value['decimals']) is int and 0 <= value['decimals'] <= 12, 'Explicit decimals required')
    return (value['chain'], value['mint'], value['program'], value['decimals'])


def pinned_sources():
    proposal = json.loads((HERE / 'REUSE-PROPOSAL.json').read_text())
    for entry in proposal['source_evidence']:
        path = (ROOT / entry['path']).resolve()
        need(path.is_relative_to(ROOT.resolve()), 'Source path escapes repository')
        need(hashlib.sha256(path.read_bytes()).hexdigest() == entry['sha256'], 'Pinned source changed: ' + entry['path'])
    return proposal


def accepted_native_fee(amount, creator_percentage=0):
    pinned_sources()  # Check accepted helper bytes before loading project code.
    path = ROOT / 'phase-a/launchpad/qualification/integer_model.py'
    spec = importlib.util.spec_from_file_location('accepted_source_arithmetic', path)
    module = importlib.util.module_from_spec(spec)
    previous = sys.dont_write_bytecode
    try:
        sys.dont_write_bytecode = True  # Read-only source namespace, including cache side effects.
        spec.loader.exec_module(module)
    finally:
        sys.dont_write_bytecode = previous
    return module.trading_fee(amount, creator_percentage=creator_percentage)


def fee_asset(direction, collection, base_asset, quote_asset):
    asset(base_asset)
    asset(quote_asset)
    need(direction in {'buy', 'sell'} and collection in {'QuoteToken', 'OutputToken'}, 'Explicit source fee mode required')
    if direction == 'buy' and collection == 'OutputToken':
        return {'asset': deepcopy(base_asset), 'fee_context': 'BASE_OUTPUT', 'funds_quote_entitlements_without_conversion': False}
    return {'asset': deepcopy(quote_asset), 'fee_context': 'QUOTE_INPUT' if direction == 'buy' else 'QUOTE_OUTPUT',
            'funds_quote_entitlements_without_conversion': True}


def preview(amount='1000000000'):
    raw = (HERE / 'FEE-PREVIEW-FIXTURES.json').read_bytes()
    receipt = json.loads((HERE / 'CAPTURE-OUTPUT-SOURCE.json').read_text())
    need(hashlib.sha256(raw).hexdigest() == receipt['sha256'], 'Frozen preview changed')
    fixtures = json.loads(raw)
    return deepcopy(next(row for row in fixtures['fixtures'] if row['input']['grossUnits'] == amount))


def entitlement_fit(amount='1000000000', creator_percentage=5, native_outcome='settled', fee_asset_matches=True):
    row = preview(amount)
    displayed = row['preview']
    native = accepted_native_fee(units(amount), creator_percentage)
    accrued = {name: units(displayed[field]) for name, field in {
        'mock-creator': 'creatorRetainedUnits', 'mock-holder': 'holderOwedUnits',
        'mock-charity': 'charityOwedUnits', 'mock-creator-dust': 'creatorDustOwedUnits',
        'mock-support': 'supportUnits', 'mock-cashback': 'cashbackOwedUnits',
        'mock-referral': 'referralOwedUnits', 'mock-operations-provisional': 'operationsUnits'}.items()}
    result = {'accrued': accrued, 'native': native, 'actual_owed_total': sum(accrued.values()),
              'mechanism': 'CONDITIONAL_UNQUALIFIED_RESTRICTED_EARNED_FEE_CLAIM_ARRANGEMENT',
              'real_claim_rights_proven': False, 'production_rounding_selected': False}
    if not fee_asset_matches:
        return {**result, 'fit': False, 'reason': 'FEE_ASSET_CANNOT_FUND_OTHER_ASSET_NO_CONVERSION'}
    if native_outcome != 'settled':
        return {**result, 'fit': False, 'reason': 'NATIVE_PAYOUT_UNRESOLVED_NO_TOPUP', 'native_paid': 0}
    paid = native['native_creator']
    if paid > accrued['mock-creator']:
        return {**result, 'fit': False, 'reason': 'UNCONTROLLED_CREATOR_OVERPAYMENT_NO_CLAWBACK',
                'unrecoverable_overpayment': paid - accrued['mock-creator']}
    remaining = deepcopy(accrued)
    remaining['mock-creator'] -= paid
    residual = native['total_fee'] - units(displayed['totalFeeUnits'])
    need(residual >= 0, 'Fixture versus native fee shortfall requires explicit reconciliation')
    available = native['partner'] - residual
    return {**result, 'fit': available >= sum(remaining.values()), 'remaining_owed': remaining,
            'native_paid': paid, 'creator_topup': remaining['mock-creator'],
            'partner_settled_required': native['partner'], 'unallocated_restricted_residual': residual,
            'partner_available_after_restricted_residual': available,
            'reason': 'ARITHMETIC_FITS_IF_SAME_ASSET_ACTUAL_EARNED_FEES_AND_RIGHTS' if available >= sum(remaining.values()) else 'INSUFFICIENT_PARTNER_FUNDING'}


class ReceiptBook:
    """In-memory supplied-data conservation example; labels are not real authority proofs."""
    def __init__(self, batch, asset_ref, mode, owed, restricted_residual='0', native_creator_required='0', fee_context='QUOTE_INPUT'):
        need(isinstance(batch, str) and batch.startswith('mock-'), 'Synthetic batch required')
        self.asset = asset(asset_ref)
        need(mode in {'demo', 'practice', 'event_paper'}, 'Synthetic mode required')
        need(fee_context in {'QUOTE_INPUT', 'QUOTE_OUTPUT', 'BASE_OUTPUT'}, 'Explicit fee basis required')
        need(all(isinstance(key, str) and key.startswith('mock-') for key in owed), 'Synthetic recipients required')
        self.batch, self.mode = batch, mode
        self.fee_context = fee_context
        self.owed = {key: units(value) for key, value in owed.items()}
        self.paid = {key: 0 for key in owed}
        self.external_paid = {key: 0 for key in owed}
        self.native_required = units(native_creator_required)
        self.native_state = 'uncollected' if self.native_required else 'not_required'
        self.restricted = units(restricted_residual)
        self.funded = 0
        self.funding_events = {}
        self.receipts = {}
        self.attempts = {}

    def _scope(self, row):
        need(row.get('synthetic') is True and row.get('batch') == self.batch, 'Synthetic batch mismatch')
        need(asset(row['asset']) == self.asset and row.get('mode') == self.mode, 'Asset/program/decimals/mode mismatch')
        need(row.get('fee_context') == self.fee_context, 'Fee input/output basis mismatch')

    def _replay(self, receipt):
        key = receipt['receipt_id']
        need(isinstance(key, str) and key.startswith('mock-'), 'Synthetic receipt ID required')
        digest = fingerprint(receipt)
        if key in self.receipts:
            need(self.receipts[key] == digest, 'Receipt ID reused with different data')
            return True
        return False

    def fund(self, receipt):
        self._scope(receipt)
        need(receipt.get('funding_kind') == 'earned_fee', 'LP principal/customer deposits/subsidy are not earned-fee funding')
        if self._replay(receipt):
            return 'replay'
        amount = units(receipt['amount'])
        outcome = receipt['outcome']
        need(outcome in {'settled', 'unknown', 'failed_nonexecution'}, 'Explicit funding outcome required')
        event = receipt['event_key']
        need(isinstance(event, str) and event.startswith('mock-'), 'Synthetic economic event key required')
        previous = self.funding_events.get(event)
        need(not previous or previous['outcome'] != 'settled', 'Economic funding event already credited')
        # Unknown/failed observations contribute zero spendable funds.
        if outcome == 'settled':
            self.funded += amount
        self.funding_events[event] = {'outcome': outcome, 'amount': amount}
        self.receipts[receipt['receipt_id']] = fingerprint(receipt)
        return outcome

    def native_creator_receipt(self, receipt):
        self._scope(receipt)
        need(receipt.get('funding_kind') == 'native_creator_earned_fee' and receipt.get('recipient') == 'mock-creator', 'Native payout source/recipient mismatch')
        if self._replay(receipt):
            return 'replay'
        need(self.native_state != 'settled', 'Native creator entitlement already credited')
        outcome = receipt['outcome']
        need(outcome in {'settled', 'unknown', 'failed_nonexecution'}, 'Explicit native outcome required')
        amount = units(receipt['amount'])
        if outcome == 'settled':
            need(amount == self.native_required, 'Native payout differs from supplied exact source expectation')
            need(amount <= self.owed['mock-creator'], 'Uncontrolled native overpayment cannot be clawed back')
            self.external_paid['mock-creator'] = amount
        else:
            need(amount == 0, 'Unconfirmed native payout is not paid')
        self.native_state = outcome
        self.receipts[receipt['receipt_id']] = fingerprint(receipt)
        return outcome

    def available(self):
        reserved = sum(row['requested'] - row['paid'] for row in self.attempts.values() if not row['closed'])
        return max(0, self.funded - sum(self.paid.values()) - self.restricted - reserved)

    def request(self, claim_id, recipient, amount):
        value = units(amount)
        need(isinstance(claim_id, str) and claim_id.startswith('mock-'), 'Synthetic claim ID required')
        if claim_id in self.attempts:
            row = self.attempts[claim_id]
            need(row['recipient'] == recipient and row['requested'] == value, 'Claim ID reused with different data')
            return 'replay'
        need(recipient in self.owed and value > 0, 'Known recipient and positive claim required')
        if recipient == 'mock-creator':
            need(self.native_state in {'settled', 'not_required'}, 'Verify native payout before top-up')
        need(not any(row['recipient'] == recipient and not row['closed'] for row in self.attempts.values()), 'Unresolved prior attempt; reconcile before retry')
        need(value <= self.owed[recipient] - self.paid[recipient] - self.external_paid[recipient], 'Claim exceeds owed entitlement')
        need(value <= self.available(), 'Claim exceeds actual settled unrestricted earned-fee funding')
        self.attempts[claim_id] = {'recipient': recipient, 'requested': value, 'paid': 0, 'closed': False, 'state': 'submitted'}
        return 'submitted'

    def resolve(self, receipt):
        self._scope(receipt)
        if self._replay(receipt):
            return 'replay'
        need(receipt['claim_id'] in self.attempts, 'Unknown claim correlation')
        row = self.attempts[receipt['claim_id']]
        need(not row['closed'] and receipt['recipient'] == row['recipient'], 'Closed attempt or wrong recipient')
        paid = units(receipt['cumulative_paid'])
        need(row['paid'] <= paid <= row['requested'], 'Paid amount outside bound or regressed')
        outcome = receipt['outcome']
        need(outcome in {'unknown', 'partial', 'settled', 'failed_nonexecution'}, 'Explicit claim outcome required')
        conclusive = receipt.get('remainder_conclusive_nonexecution') is True
        if outcome in {'unknown', 'failed_nonexecution'}:
            need(paid == row['paid'], 'No invented payment from unresolved/failed receipt')
        if outcome == 'failed_nonexecution':
            need(paid == 0, 'Cannot erase confirmed partial payment as failed')
        if outcome == 'settled':
            need(paid == row['requested'], 'Settled requires requested amount; partial is separate')
        delta = paid - row['paid']
        need(self.paid[row['recipient']] + self.external_paid[row['recipient']] + delta <= self.owed[row['recipient']], 'Double payment exceeds entitlement')
        self.paid[row['recipient']] += delta
        row['paid'] = paid
        row['closed'] = outcome in {'settled', 'failed_nonexecution'} or outcome == 'partial' and conclusive
        row['state'] = outcome
        self.receipts[receipt['receipt_id']] = fingerprint(receipt)
        return outcome

    def summary(self):
        unpaid = sum(self.owed.values()) - sum(self.paid.values()) - sum(self.external_paid.values())
        eligible = 0
        for recipient, owed in self.owed.items():
            blocked = recipient == 'mock-creator' and self.native_state not in {'settled', 'not_required'}
            blocked = blocked or any(row['recipient'] == recipient and not row['closed'] for row in self.attempts.values())
            if not blocked:
                eligible += owed - self.paid[recipient] - self.external_paid[recipient]
        return {'accrued_owed': sum(self.owed.values()),
                'actual_supplied_settled_funding': self.funded + sum(self.external_paid.values()),
                'actual_supplied_settled_partner_funding': self.funded,
                'actual_supplied_settled_native_funding': sum(self.external_paid.values()),
                'paid': sum(self.paid.values()) + sum(self.external_paid.values()), 'owed_remaining': unpaid,
                'native_paid': sum(self.external_paid.values()), 'native_state': self.native_state,
                'uncollected_shortfall': max(0, unpaid + self.restricted - (self.funded - sum(self.paid.values()))),
                'claimable_now_global_cap': min(eligible, self.available()),
                'restricted_unknown_rounding_residual': self.restricted,
                'unresolved_attempts': sum(not row['closed'] for row in self.attempts.values()),
                'real_chain_authentication_or_claim_rights_proven': False}


def rational_carry(amounts):
    """Conditional arithmetic only: not a production rounding policy or payable entitlement."""
    exact = sum((Fraction(units(value) * 3, 10000) for value in amounts), Fraction())
    return {'creator_exact_numerator': str(exact.numerator), 'creator_exact_denominator': str(exact.denominator),
            'whole_atomic_units_if_policy_qualified': exact.numerator // exact.denominator,
            'selected_production_policy': False, 'funding_and_rounding_rights_qualified': False}
