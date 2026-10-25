#!/usr/bin/env python3
"""Finite source/arithmetic qualification, not vendor or production acceptance."""
import hashlib
import json
from pathlib import Path
import shutil
import tempfile
import unittest
from check import HERE, encoded_report, verify_sources
from integer_model import (BPS, MAX_SQRT_PRICE, MIN_SQRT_PRICE, U64,
    candidate_a_distribution, cliff_locked_bps, compounding_transfer_adjust,
    inside_service_waterfall, migration, minimum_gross, optional_quote_charge,
    proportional_net, report, sequential_postgraduation, trading_fee)


class QualificationTests(unittest.TestCase):
    def test_original_200m_gross_is_not_200m_net(self):
        result = migration(200_000_000_000_000, 25_000_000_000, 'compounding')
        self.assertEqual(result['base_net'], 199_600_000_000_000)
        self.assertEqual(result['quote_net'], 24_950_000_000)

    def test_approved_recalibration_preserves_net_and_fixed_supply(self):
        result = report()['approved_net_target_recalibration']
        self.assertEqual(result['base_gross_minimal'], 200_400_801_603_206)
        self.assertEqual(result['sale_allocation'], 799_599_198_396_794)
        self.assertEqual(result['base_gross_minimal'] + result['sale_allocation'], result['supply_max'])
        self.assertEqual(result['net_result']['base_net'], 200_000_000_000_000)
        self.assertEqual(result['net_result']['quote_net'], 25_000_000_000)
        self.assertEqual(result['naive_base_ceil_gross'] - result['base_gross_minimal'], 1)
        # The old literal sale plus this gross reserve cannot fit, but the approved recalibration can.
        self.assertGreater(800_000_000_000_000 + result['base_gross_minimal'], result['supply_max'])

    def test_minimum_gross_boundary_and_small_unit_plateaus(self):
        for target in list(range(1, 1200)) + [25_000_000_000, 200_000_000_000_000]:
            gross = minimum_gross(target)
            self.assertGreaterEqual(proportional_net(gross), target)
            self.assertLess(proportional_net(gross - 1), target)
        self.assertEqual(minimum_gross(0), 0)
        self.assertEqual(proportional_net(499), 499)
        self.assertEqual(proportional_net(500), 499)

    def test_zero_optional_config_charge_does_not_remove_protocol_fee(self):
        no_optional = migration(1_000_000, 1_000_000, 'compounding')
        optional = migration(1_000_000, 1_000_001, 'compounding', optional_percentage=1)
        self.assertEqual(no_optional['optional_quote_fee'], 0)
        self.assertEqual(no_optional['quote_fee'], 2000)
        self.assertEqual(optional_quote_charge(101, 1), (100, 1))
        self.assertEqual(optional['quote_fee'] + optional['quote_net'] + optional['optional_quote_fee'], 1_000_001)

    def test_concentrated_fee_is_price_quote_derived_not_independent_base_percent(self):
        price = report()['concentrated_synthetic_price_fixture']['sqrt_price']
        first = migration(200_000_000_000_000, 25_000_000_000, 'concentrated', price)
        doubled = migration(400_000_000_000_000, 25_000_000_000, 'concentrated', price)
        self.assertEqual(first['base_fee'], doubled['base_fee'])
        self.assertNotEqual(first['base_fee'], 200_000_000_000_000 * 20 // BPS)
        self.assertEqual(first['quote_fee'], 50_000_000)
        tiny = migration(1_000, 499, 'concentrated', price)
        self.assertEqual((tiny['base_fee'], tiny['quote_fee']), (0, 0))
        # This integer dust case is not evidence for a zero-fee production target route.

    def test_transfer_scaling_conserves_budgets_and_price_bound(self):
        for base, quote in [(101, 203), (2_500_000_000, 5_000_000_000)]:
            for base_kept, quote_kept in [(100, 100), (99, 98), (97, 99), (100, 99)]:
                retained_base, retained_quote = base * base_kept // 100, quote * quote_kept // 100
                result = compounding_transfer_adjust(base, quote, retained_base, retained_quote)
                self.assertLessEqual(result['base_deposit'], retained_base)
                self.assertLessEqual(result['quote_deposit'], retained_quote)
                self.assertEqual(result['base_deposit'] + result['base_surplus'], retained_base)
                self.assertEqual(result['quote_deposit'] + result['quote_surplus'], retained_quote)
                self.assertLessEqual(result['quote_deposit'] * base, quote * result['base_deposit'])

    def test_protocol_host_share_conserves_fee_and_never_stacks(self):
        plain, host = trading_fee(1_000_000_000), trading_fee(1_000_000_000, has_native_host=True)
        self.assertEqual(plain['total_fee'], 6_800_000)
        self.assertEqual(plain['protocol'], 1_360_000)
        self.assertEqual(plain['partner'], 5_440_000)
        self.assertEqual(host['native_host'], 272_000)
        self.assertEqual(host['protocol'] + host['native_host'], plain['protocol'])
        for amount in [1, 147, 148, 499, 1000, 1_000_000_000]:
            result = trading_fee(amount, has_native_host=True, creator_percentage=6)
            self.assertEqual(sum(result[key] for key in ['protocol', 'native_host', 'native_creator', 'partner']), result['total_fee'])
            self.assertEqual(result['amount_excluding_fee'] + result['total_fee'], amount)

    def test_native_creator_precision_not_assumed_to_equal_entitlement(self):
        result = report()['native_creator_precision']
        self.assertEqual(result['at_5_percent'], 272_000)
        self.assertEqual(result['at_6_percent'], 326_400)
        self.assertLess(result['at_5_percent'], 300_000)
        self.assertGreater(result['at_6_percent'], 300_000)
        self.assertFalse(result['exact_native_split_qualified'])

    def test_preserved_waterfall_pays_liabilities_without_extra_user_charge(self):
        result = inside_service_waterfall()
        self.assertEqual(result['direct_referral'], 471_000)
        self.assertEqual(result['operating_before_other_costs'], 2_669_000)
        self.assertEqual(sum(value for key, value in result.items() if key != 'total'), result['total'])
        self.assertEqual(result['total'], 6_800_000)

    def test_postgraduation_basis_sensitivity_is_sequential_and_LP_not_margin(self):
        standard = sequential_postgraduation(1_000_000_000, 12)
        higher = sequential_postgraduation(1_000_000_000, 15)
        self.assertEqual(standard['total_user_charge'], 7_991_840)
        self.assertEqual(standard['LP_fee_income_before_compounding'], 953_472)
        self.assertEqual(higher['total_user_charge'], 8_289_800)
        self.assertNotEqual(standard['total_user_charge'], 8_000_000)
        self.assertEqual(standard['pool_fee'], standard['pool_protocol'] + standard['LP_fee_income_before_compounding'])

    def test_cliff_day_one_and_expiry_do_not_prove_principal_authority(self):
        self.assertEqual(cliff_locked_bps(10, 90_000, 86_400), 999)
        self.assertEqual(cliff_locked_bps(11, 90_000, 86_400), 1099)
        self.assertEqual(cliff_locked_bps(11, 86_400, 86_400), 0)
        self.assertEqual(cliff_locked_bps(11, 90_000, 89_999), 1099)
        self.assertEqual(cliff_locked_bps(11, 90_000, 90_000), 0)
        self.assertFalse(report()['candidate_a']['expiry_authorizes_private_withdrawal'])

    def test_zero_period_zero_cliff_uses_source_one_second_minimum(self):
        self.assertEqual(cliff_locked_bps(11, 0, 0), 1099)
        self.assertEqual(cliff_locked_bps(11, 0, 1), 0)
        self.assertEqual(cliff_locked_bps(11, 1, 0), 1099)
        self.assertEqual(cliff_locked_bps(11, 1, 1), 0)

    def test_candidate_a_allocation_rounding_exposes_creator_residual(self):
        self.assertEqual(candidate_a_distribution(1000)['creator_unlocked_residual'], 0)
        self.assertEqual(candidate_a_distribution(1001)['creator_unlocked_residual'], 1)
        for liquidity in [1, 99, 100, 101, 1001, (1 << 128) - 1]:
            distribution = candidate_a_distribution(liquidity)
            self.assertEqual(sum(distribution.values()), liquidity)
            self.assertIn(distribution['creator_unlocked_residual'], [0, 1])

    def test_false_configuration_and_unsafe_inputs_rejected(self):
        for value in [True, 1.0, -1, U64 + 1, '1000']:
            with self.assertRaises(ValueError): minimum_gross(value)
        for mode, price in [('unknown', None), ('concentrated', MIN_SQRT_PRICE), ('concentrated', MAX_SQRT_PRICE)]:
            with self.assertRaises(ValueError): migration(1000, 1000, mode, price)
        with self.assertRaises(ValueError): migration(1000, 1000, 'compounding', optional_percentage=100)
        with self.assertRaises(ValueError): compounding_transfer_adjust(1000, 1000, 1001, 1000)
        with self.assertRaises(ValueError): compounding_transfer_adjust(1000, 1000, 0, 1000)

    def test_portable_excerpt_checks_and_corruption_rejection(self):
        self.assertEqual(verify_sources()['excerpts'], 33)
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp) / 'capsule'
            shutil.copytree(HERE, root, ignore=shutil.ignore_patterns('__pycache__'))
            source = json.loads((root / 'SOURCE-EVIDENCE.json').read_text())['sources'][0]['excerpts'][0]
            path = root / source['local']
            data = bytearray(path.read_bytes()); data[0] ^= 1; path.write_bytes(data)
            with self.assertRaisesRegex(ValueError, 'Excerpt drift'): verify_sources(root)

    def test_record_is_reproducible_and_money_integers_are_strings(self):
        first, second = encoded_report(), encoded_report()
        self.assertEqual(first, second)
        self.assertIsInstance(json.loads(first)['approved_net_target_recalibration']['base_gross_minimal'], str)
        self.assertEqual((HERE / 'MODEL-RESULTS.json').read_bytes(), first)


if __name__ == '__main__':
    unittest.main(verbosity=2)
