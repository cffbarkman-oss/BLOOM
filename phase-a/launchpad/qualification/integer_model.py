#!/usr/bin/env python3
"""Independent synthetic integer boundary, not a protocol implementation or quote adapter."""
from fractions import Fraction
from math import isqrt

U64 = (1 << 64) - 1
U128 = (1 << 128) - 1
MIN_SQRT_PRICE = 4295048016
MAX_SQRT_PRICE = 79226673521066979257578248091
BPS = 10_000
MIGRATION_BPS = 20
FEE_DENOMINATOR = 1_000_000_000


def integer(value, maximum=U64):
    if type(value) is not int or not 0 <= value <= maximum:
        raise ValueError('Expected bounded nonnegative integer, never float/bool')
    return value


def ceil_div(numerator, denominator):
    if denominator <= 0 or numerator < 0:
        raise ValueError('Invalid rational division')
    return (numerator + denominator - 1) // denominator


def proportional_net(gross, fee_bps=MIGRATION_BPS):
    integer(gross)
    integer(fee_bps, BPS - 1)
    return gross - gross * fee_bps // BPS


def minimum_gross(target, fee_bps=MIGRATION_BPS):
    """Smallest gross with gross-floor(gross*f/D)>=target, not naive ceil division."""
    integer(target)
    integer(fee_bps, BPS - 1)
    if target == 0:
        return 0
    return integer(((target - 1) * BPS) // (BPS - fee_bps) + 1)


def optional_quote_charge(threshold, percentage):
    integer(threshold)
    integer(percentage, 99)
    retained = ceil_div(threshold * (100 - percentage), 100)
    return retained, threshold - retained


def migration(base_budget, quote_threshold, mode, sqrt_price=None, optional_percentage=0):
    """Selected source fee formulas only; no curve generation, deposits, state or transactions."""
    integer(base_budget)
    quote, optional_fee = optional_quote_charge(quote_threshold, optional_percentage)
    quote_fee = quote * MIGRATION_BPS // BPS
    if mode == 'compounding':
        base_fee = base_budget * MIGRATION_BPS // BPS
    elif mode == 'concentrated':
        integer(sqrt_price, U128)
        if not MIN_SQRT_PRICE < sqrt_price < MAX_SQRT_PRICE:
            raise ValueError('Synthetic migration price outside source bounds')
        fee_liquidity = (quote_fee << 128) // (sqrt_price - MIN_SQRT_PRICE)
        integer(fee_liquidity, U128)
        base_fee = fee_liquidity * (MAX_SQRT_PRICE - sqrt_price) // (sqrt_price * MAX_SQRT_PRICE)
    else:
        raise ValueError('Explicit source handler required')
    integer(base_fee)
    if base_fee > base_budget:
        raise ValueError('Protocol deduction exceeds supplied base budget')
    return {'base_fee': base_fee, 'quote_fee': quote_fee, 'optional_quote_fee': optional_fee,
            'base_net': base_budget - base_fee, 'quote_net': quote - quote_fee}


def compounding_transfer_adjust(base_budget, quote_budget, base_after_transfer, quote_after_transfer):
    """Source budget scaling after externally supplied transfer deductions, not mint-fee calculation."""
    for value in (base_budget, quote_budget, base_after_transfer, quote_after_transfer):
        integer(value)
    if not base_budget or not quote_budget or base_after_transfer > base_budget or quote_after_transfer > quote_budget:
        raise ValueError('Invalid supplied transfer-fee budget')
    if base_after_transfer * quote_budget <= quote_after_transfer * base_budget:
        base = base_after_transfer
        quote = quote_budget * base_after_transfer // base_budget
    else:
        base = ceil_div(base_budget * quote_after_transfer, quote_budget)
        quote = quote_after_transfer
    if not base or not quote:
        raise ValueError('Source requires positive deposit amounts')
    return {'base_deposit': base, 'quote_deposit': quote,
            'base_surplus': base_after_transfer - base, 'quote_surplus': quote_after_transfer - quote}


def trading_fee(amount_including_fee, numerator=6_800_000, has_native_host=False, creator_percentage=0):
    integer(amount_including_fee)
    integer(numerator, FEE_DENOMINATOR - 1)
    integer(creator_percentage, 100)
    if type(has_native_host) is not bool:
        raise ValueError('Explicit native host flag required')
    fee = ceil_div(amount_including_fee * numerator, FEE_DENOMINATOR)
    protocol_gross = fee * 20 // 100
    host = protocol_gross * 20 // 100 if has_native_host else 0
    remainder = fee - protocol_gross
    creator = remainder * creator_percentage // 100
    return {'amount_excluding_fee': amount_including_fee - fee, 'total_fee': fee,
            'protocol': protocol_gross - host, 'native_host': host,
            'native_creator': creator, 'partner': remainder - creator}


def inside_service_waterfall():
    """Existing 1,000 quote-unit illustration at six decimals; accounting hypothesis only."""
    fee = trading_fee(1_000_000_000)
    service = 6_000_000
    creator, support = 300_000, 500_000
    cashback = service * 25 // 100
    contribution = service - fee['protocol'] - cashback
    referral = contribution * 15 // 100
    operating = contribution - referral
    return {'total': fee['total_fee'], 'provider': fee['protocol'], 'creator': creator,
            'support': support, 'cashback': cashback, 'direct_referral': referral,
            'operating_before_other_costs': operating}


def sequential_postgraduation(gross_input, pool_bps):
    """Archived fee-order sensitivity, not selected pool configuration or Bark margin."""
    integer(gross_input)
    integer(pool_bps, BPS - 1)
    first = ceil_div(gross_input * 6_800_000, FEE_DENOMINATOR)
    pool_input = gross_input - first
    pool_fee = ceil_div(pool_input * pool_bps, BPS)
    pool_protocol = pool_fee * 20 // 100
    return {'initial_curve_style_charge': first, 'pool_input': pool_input, 'pool_fee': pool_fee,
            'total_user_charge': first + pool_fee, 'pool_protocol': pool_protocol,
            'LP_fee_income_before_compounding': pool_fee - pool_protocol,
            'warning': 'Hypothetical sequential charging basis; LP income is not Bark operating margin; not proof fees are collectable on external trades'}


def cliff_locked_bps(vesting_percentage, cliff_seconds, elapsed_seconds):
    """DBC's single-bucket, zero-period check; not proof of a deployed DAMM lock."""
    integer(vesting_percentage, 100)
    integer(cliff_seconds)
    integer(elapsed_seconds)
    # get_damm_v2_vesting_parameters clamps zero-period cliffs to at least one
    # second when liquidity_per_period is zero, including requested cliff zero.
    cliff_seconds = max(1, cliff_seconds)
    vested = U128 * vesting_percentage // 100
    locked = vested if elapsed_seconds < cliff_seconds else 0
    return locked * BPS // U128


def candidate_a_distribution(liquidity):
    integer(liquidity, U128)
    unlocked = liquidity * 89 // 100
    vested = liquidity * 11 // 100
    return {'partner_unlocked': unlocked, 'partner_vested': vested,
            'creator_unlocked_residual': liquidity - unlocked - vested}


def exact_fraction(value):
    return {'numerator': str(value.numerator), 'denominator': str(value.denominator)}


def report():
    scale = 1_000_000  # Synthetic six-decimal base and quote, not chosen production mints.
    supply, target_base, target_quote = 1_000_000_000 * scale, 200_000_000 * scale, 25_000 * scale
    old = migration(target_base, target_quote, 'compounding')
    base_gross, quote_gross = minimum_gross(target_base), minimum_gross(target_quote)
    recalibrated = migration(base_gross, quote_gross, 'compounding')
    synthetic_price = isqrt((target_quote << 128) // target_base)
    concentrated = migration(target_base, target_quote, 'concentrated', synthetic_price)
    return {'meaning': 'SYNTHETIC arithmetic/source boundary; no provider config, runtime acceptance or selected economic change',
            'decimals': {'base': 6, 'quote': 6, 'status': 'illustrative, not production selection'},
            'old_gross_inventory': old,
            'approved_net_target_recalibration': {'supply_max': supply, 'base_gross_minimal': base_gross,
                'quote_gross_minimal': quote_gross, 'sale_allocation': supply - base_gross,
                'net_result': recalibrated, 'naive_base_ceil_gross': ceil_div(target_base * BPS, BPS - MIGRATION_BPS),
                'base_gross_ideal_rational': exact_fraction(Fraction(target_base * BPS, BPS - MIGRATION_BPS))},
            'concentrated_synthetic_price_fixture': {'sqrt_price': synthetic_price, 'result': concentrated,
                'warning': 'Price selected for formula isolation; no full curve/configuration or available exact preset proven'},
            'transfer_adjustment_example': compounding_transfer_adjust(2_500_000_000, 5_000_000_000, 2_437_500_000, 4_950_000_000),
            'trading_no_host': trading_fee(1_000_000_000),
            'trading_native_host': trading_fee(1_000_000_000, has_native_host=True),
            'native_creator_precision': {'needed_percentage': exact_fraction(Fraction(300_000 * 100, 5_440_000)),
                'at_5_percent': trading_fee(1_000_000_000, creator_percentage=5)['native_creator'],
                'at_6_percent': trading_fee(1_000_000_000, creator_percentage=6)['native_creator'],
                'exact_native_split_qualified': False},
            'preserved_waterfall': inside_service_waterfall(),
            'postgraduation_sensitivities_not_selected': {
                '12bps_pool_after_68bps_charge': sequential_postgraduation(1_000_000_000, 12),
                '15bps_higher_pool_fee_UNAPPROVED': sequential_postgraduation(1_000_000_000, 15)},
            'candidate_a': {'lock_10pct_day_one_bps': cliff_locked_bps(10, 90_000, 86_400),
                'lock_11pct_day_one_bps': cliff_locked_bps(11, 90_000, 86_400),
                'lock_11pct_at_expiry_bps': cliff_locked_bps(11, 90_000, 90_000),
                'distribution_example_liquidity_1001': candidate_a_distribution(1001),
                'expiry_authorizes_private_withdrawal': False, 'protected_holder_or_whole_core_migration_qualified': False},
            'all_production_acceptance': 'NOT RUN'}
