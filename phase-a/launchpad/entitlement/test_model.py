import copy
import hashlib
import json
from pathlib import Path
import shutil
import tempfile
import unittest
from fractions import Fraction
from model import (HERE, ReceiptBook, asset, entitlement_fit, fee_asset, pinned_sources,
                   preview, rational_carry, units)

QUOTE = {'chain': 'mock-solana', 'mint': 'mock-quote', 'program': 'mock-spl', 'decimals': 6}
BASE = {**QUOTE, 'mint': 'mock-base', 'program': 'mock-token2022'}


def receipt(identifier, **fields):
    return {'synthetic': True, 'batch': 'mock-batch', 'asset': copy.deepcopy(QUOTE), 'mode': 'practice',
            'fee_context': 'QUOTE_INPUT', 'receipt_id': 'mock-' + identifier, **fields}


def funding(amount='5168000', identifier='fund', **patch):
    return receipt(identifier, funding_kind='earned_fee', event_key='mock-earned-fee-event', amount=amount, outcome='settled', **patch)


def book():
    fit = entitlement_fit()
    return ReceiptBook('mock-batch', QUOTE, 'practice', {key: str(value) for key, value in fit['accrued'].items()},
                       native_creator_required='272000')


def native(identifier='native', outcome='settled', amount='272000'):
    return receipt(identifier, funding_kind='native_creator_earned_fee', recipient='mock-creator', outcome=outcome, amount=amount)


def claim(identifier, claim_id='mock-claim', recipient='mock-creator', paid='28000', outcome='settled', **patch):
    return receipt(identifier, claim_id=claim_id, recipient=recipient, cumulative_paid=paid, outcome=outcome, **patch)


class EntitlementTests(unittest.TestCase):
    def test_ten_pinned_sources_and_frozen_trusted_preview(self):
        self.assertEqual(len(pinned_sources()['source_evidence']), 10)
        output = json.loads((HERE / 'CAPTURE-OUTPUT-SOURCE.json').read_text())
        self.assertEqual(hashlib.sha256((HERE / 'FEE-PREVIEW-FIXTURES.json').read_bytes()).hexdigest(), output['sha256'])
        self.assertEqual(output['node_invocations'], 1)
        self.assertEqual(preview()['preview']['operationsUnits'], '2669000')

    def test_five_percent_creator_exact_same_asset_topup_and_allocation(self):
        fit = entitlement_fit()
        self.assertTrue(fit['fit'])
        self.assertEqual(fit['native_paid'], 272000)
        self.assertEqual(fit['creator_topup'], 28000)
        self.assertEqual(sum(fit['remaining_owed'].values()), 5168000)
        self.assertEqual(fit['native']['protocol'] + fit['native_paid'] + fit['partner_settled_required'], 6800000)
        self.assertFalse(fit['real_claim_rights_proven'])

    def test_six_percent_uncontrolled_creator_overpayment_fails_without_clawback(self):
        fit = entitlement_fit(creator_percentage=6)
        self.assertFalse(fit['fit'])
        self.assertEqual(fit['unrecoverable_overpayment'], 26400)
        b = book(); before = b.summary()
        with self.assertRaises(ValueError): b.native_creator_receipt(native(amount='326400'))
        self.assertEqual(before, b.summary())

    def test_native_unconfirmed_or_wrong_fee_asset_never_passes_fit(self):
        for outcome in ['unknown', 'failed_nonexecution', 'uncollected']:
            self.assertFalse(entitlement_fit(native_outcome=outcome)['fit'])
        self.assertFalse(entitlement_fit(fee_asset_matches=False)['fit'])

    def test_native_payment_verified_once_before_topup_and_doubleclaim_rejected(self):
        b = book(); b.fund(funding())
        self.assertEqual(b.summary()['claimable_now_global_cap'], 5140000)
        with self.assertRaisesRegex(ValueError, 'Verify native'): b.request('mock-claim', 'mock-creator', '28000')
        b.native_creator_receipt(native('pending-native', 'unknown', '0'))
        with self.assertRaisesRegex(ValueError, 'Verify native'): b.request('mock-claim', 'mock-creator', '28000')
        b.native_creator_receipt(native()); self.assertEqual(b.native_creator_receipt(native()), 'replay')
        with self.assertRaises(ValueError): b.native_creator_receipt(native(identifier='another-native'))
        with self.assertRaises(ValueError): b.request('mock-too-much', 'mock-creator', '300000')
        b.request('mock-claim', 'mock-creator', '28000'); b.resolve(claim('paid'))
        self.assertEqual(b.summary()['native_paid'], 272000)
        self.assertEqual(b.summary()['paid'], 300000)
        with self.assertRaises(ValueError): b.request('mock-double-creator', 'mock-creator', '1')

    def test_all_obligations_settle_without_unearned_margin_or_duplicate_funding(self):
        fit = entitlement_fit(); b = book(); b.fund(funding()); b.native_creator_receipt(native())
        for index, (recipient, amount) in enumerate(fit['remaining_owed'].items()):
            if not amount: continue
            key = 'mock-payment-' + str(index); b.request(key, recipient, str(amount))
            b.resolve(claim('receipt-' + str(index), key, recipient, str(amount)))
        summary = b.summary()
        self.assertEqual(summary['paid'], summary['accrued_owed'])
        self.assertEqual(summary['actual_supplied_settled_funding'], summary['paid'])
        self.assertEqual(summary['owed_remaining'], 0)
        self.assertEqual(b.available(), 0)
        self.assertFalse(summary['real_chain_authentication_or_claim_rights_proven'])

    def test_no_lp_principal_customer_deposit_or_subsidy_funding(self):
        for kind in ['lp_principal', 'customer_deposit', 'operator_subsidy', 'protected_reserve']:
            b = book(); row = funding(); row['funding_kind'] = kind
            with self.assertRaisesRegex(ValueError, 'not earned-fee'): b.fund(row)
            self.assertEqual(b.summary()['actual_supplied_settled_funding'], 0)

    def test_unknown_funding_not_claimable_later_receipt_credited_once(self):
        b = book(); row = funding(); row['outcome'] = 'unknown'; b.fund(row)
        self.assertEqual(b.summary()['claimable_now_global_cap'], 0)
        self.assertGreater(b.summary()['uncollected_shortfall'], 0)
        b.fund(funding(identifier='later-settled'))
        self.assertEqual(b.fund(funding(identifier='later-settled')), 'replay')
        with self.assertRaises(ValueError): b.fund(funding(identifier='same-event-new-receipt'))

    def test_partial_unknown_reserves_rest_and_conclusive_remainder_preserves_debt(self):
        b = book(); b.fund(funding()); b.request('mock-cb', 'mock-cashback', '1500000')
        partial = claim('partial', 'mock-cb', 'mock-cashback', '500000', 'partial'); b.resolve(partial)
        b.resolve(claim('same-cumulative', 'mock-cb', 'mock-cashback', '500000', 'partial'))
        self.assertEqual(b.summary()['paid'], 500000)
        self.assertEqual(b.summary()['owed_remaining'], 4940000)
        with self.assertRaisesRegex(ValueError, 'Unresolved'): b.request('mock-retry', 'mock-cashback', '1000000')
        b.resolve(claim('partial-final', 'mock-cb', 'mock-cashback', '500000', 'partial', remainder_conclusive_nonexecution=True))
        b.request('mock-retry', 'mock-cashback', '1000000')
        b.resolve(claim('retry-paid', 'mock-retry', 'mock-cashback', '1000000'))
        self.assertEqual(b.paid['mock-cashback'], 1500000)

    def test_unknown_claim_cannot_retry_and_failure_does_not_erase_owed(self):
        b = book(); b.fund(funding()); b.request('mock-cb', 'mock-cashback', '100000')
        row = claim('unknown', 'mock-cb', 'mock-cashback', '0', 'unknown'); b.resolve(row)
        before = b.summary(); self.assertEqual(b.resolve(row), 'replay'); self.assertEqual(b.summary(), before)
        with self.assertRaises(ValueError): b.request('mock-cb-retry', 'mock-cashback', '100000')
        b.resolve(claim('failed', 'mock-cb', 'mock-cashback', '0', 'failed_nonexecution'))
        self.assertEqual(b.summary()['owed_remaining'], before['owed_remaining'])
        b.request('mock-cb-retry', 'mock-cashback', '100000')

    def test_insufficient_actual_funding_and_reservation_race_fail(self):
        b = book(); b.fund(funding('100000')); b.request('mock-first', 'mock-cashback', '100000')
        with self.assertRaisesRegex(ValueError, 'actual settled'): b.request('mock-second', 'mock-support', '1')
        self.assertEqual(b.summary()['paid'], 0)
        self.assertEqual(b.summary()['claimable_now_global_cap'], 0)

    def test_asset_program_decimal_mode_basis_and_recipient_mismatches_reject(self):
        for key, value in [('mint', 'mock-other'), ('program', 'mock-token2022'), ('decimals', 9), ('chain', 'mock-otherchain')]:
            b = book(); row = funding(); row['asset'][key] = value
            with self.assertRaises(ValueError): b.fund(row)
        for key, value in [('mode', 'demo'), ('fee_context', 'QUOTE_OUTPUT'), ('batch', 'mock-other')]:
            b = book(); row = funding(); row[key] = value
            with self.assertRaises(ValueError): b.fund(row)
        b = book(); b.fund(funding()); b.request('mock-cb', 'mock-cashback', '1')
        with self.assertRaises(ValueError): b.resolve(claim('bad', 'mock-cb', 'mock-referral', '1'))

    def test_buy_sell_fee_asset_mode_mapping_requires_explicit_conversion(self):
        self.assertEqual(fee_asset('buy', 'QuoteToken', BASE, QUOTE)['fee_context'], 'QUOTE_INPUT')
        self.assertEqual(fee_asset('sell', 'QuoteToken', BASE, QUOTE)['fee_context'], 'QUOTE_OUTPUT')
        self.assertEqual(fee_asset('sell', 'OutputToken', BASE, QUOTE)['asset'], QUOTE)
        result = fee_asset('buy', 'OutputToken', BASE, QUOTE)
        self.assertEqual(result['asset'], BASE)
        self.assertFalse(result['funds_quote_entitlements_without_conversion'])
        with self.assertRaises(ValueError): fee_asset('buy', 'unknown', BASE, QUOTE)

    def test_small_trade_unknown_rounding_residual_is_restricted_not_profit(self):
        fit = entitlement_fit('147', creator_percentage=0)
        self.assertEqual(fit['unallocated_restricted_residual'], 1)
        self.assertEqual(fit['accrued']['mock-operations-provisional'], 0)
        b = ReceiptBook('mock-batch', QUOTE, 'practice', {'mock-operations-provisional': '0'}, restricted_residual='1')
        b.fund(funding('1')); self.assertEqual(b.available(), 0)
        with self.assertRaises(ValueError): b.request('mock-dust-profit', 'mock-operations-provisional', '1')

    def test_fractional_carry_is_only_conditional_not_selected_rounding(self):
        result = rational_carry(['1'] * 10000)
        self.assertEqual(result['whole_atomic_units_if_policy_qualified'], 3)
        self.assertFalse(result['selected_production_policy'])
        self.assertFalse(result['funding_and_rounding_rights_qualified'])
        with self.assertRaises(ValueError): units('0.0003')

    def test_invalid_money_and_changed_replay_rejected_without_state_change(self):
        for value in [True, 1, 1.0, '-1', '01', '1.2']:
            with self.assertRaises(ValueError): units(value)
        b = book(); row = funding(); b.fund(row); before = b.summary()
        altered = copy.deepcopy(row); altered['amount'] = '1'
        with self.assertRaises(ValueError): b.fund(altered)
        self.assertEqual(b.summary(), before)

    def test_changed_frozen_preview_rejected(self):
        from check import verify_files
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp) / 'fixture-copy'
            shutil.copytree(HERE, root, ignore=shutil.ignore_patterns('__pycache__'))
            file = root / 'FEE-PREVIEW-FIXTURES.json'
            data = json.loads(file.read_text()); data['fixtures'][-2]['preview']['operationsUnits'] = '9999999'
            file.write_text(json.dumps(data))
            with self.assertRaisesRegex(AssertionError, 'Captured preview drift'): verify_files(root)

    def test_saved_results_are_exact_and_reproducible_without_new_Node(self):
        from check import encoded_results, verify_files
        self.assertEqual(verify_files()['trusted_preview_fixtures'], 12)
        self.assertEqual(encoded_results(), encoded_results())
        self.assertEqual((HERE / 'RESULTS.json').read_bytes(), encoded_results())


if __name__ == '__main__':
    unittest.main(verbosity=2)
