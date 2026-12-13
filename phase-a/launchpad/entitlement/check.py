"""Finite reproducibility check; default never refreshes results or executes Node/vendor code."""
import argparse
import hashlib
import json
from pathlib import Path
import subprocess
from model import (HERE, ReceiptBook, entitlement_fit, fee_asset, pinned_sources,
                   preview, rational_carry, units)

QUOTE = {'chain': 'mock-solana', 'mint': 'mock-quote', 'program': 'mock-spl', 'decimals': 6}
BASE = {**QUOTE, 'mint': 'mock-base', 'program': 'mock-token2022'}


def row(identifier, **extra):
    return {'synthetic': True, 'batch': 'mock-batch', 'asset': QUOTE, 'mode': 'practice',
            'fee_context': 'QUOTE_INPUT', 'receipt_id': 'mock-' + identifier, **extra}


def verify_files(root=HERE, cache=None):
    pinned_sources()
    inputs = (root / 'PREVIEW-INPUTS.json').read_bytes()
    assert hashlib.sha256(inputs).hexdigest() == json.loads((root / 'CAPTURE-INPUT-SOURCE.json').read_text())['sha256'], 'Capture input drift'
    output = (root / 'FEE-PREVIEW-FIXTURES.json').read_bytes()
    assert hashlib.sha256(output).hexdigest() == json.loads((root / 'CAPTURE-OUTPUT-SOURCE.json').read_text())['sha256'], 'Captured preview drift'
    original = json.loads(inputs)['inputs']
    fixtures = json.loads(output)['fixtures']
    assert len(fixtures) == len(original) == 12
    for item, source in zip(fixtures, original):
        assert item['id'] == source['id'] and item['input'] == source['input']
        body = {key: value for key, value in item['preview'].items() if key != 'integrity'}
        canonical = json.dumps(body, sort_keys=True, separators=(',', ':'), ensure_ascii=False)
        assert hashlib.sha256(canonical.encode()).hexdigest() == item['preview']['integrity'], 'Bark preview integrity mismatch'
    source = json.loads((root / 'FEE-ASSET-SOURCE.json').read_text())
    assert hashlib.sha256(source['excerpt'].encode()).hexdigest() == source['excerpt_sha256']
    if cache:
        raw = subprocess.check_output(['git', '--git-dir', str(cache), 'show', source['commit'] + ':' + source['source']])
        assert hashlib.sha256(raw).hexdigest() == source['source_sha256']
        assert hashlib.sha1(f'blob {len(raw)}\0'.encode() + raw).hexdigest() == source['git_blob_sha1']
        assert source['excerpt'] in raw.decode()
    for text in ['(CollectFeeMode::OutputToken, TradeDirection::QuoteToBase) => (false, true)',
                 '(CollectFeeMode::QuoteToken, TradeDirection::QuoteToBase) => (true, false)',
                 '(CollectFeeMode::QuoteToken, TradeDirection::BaseToQuote) => (false, false)']:
        assert text in source['excerpt'], 'Source fee-mode evidence drift'
    return {'pinned_sources': 10, 'trusted_preview_fixtures': 12,
            'cached_fee_mode_source_verified': cache is not None, 'vendor_or_Node_execution_in_check': False}


def results():
    fit = entitlement_fit()
    b = ReceiptBook('mock-batch', QUOTE, 'practice', {key: str(value) for key, value in fit['accrued'].items()}, native_creator_required='272000')
    states = {'accrued_uncollected': b.summary()}
    b.fund(row('uncollected', funding_kind='earned_fee', event_key='mock-provider-fee', amount='5168000', outcome='unknown'))
    states['unknown_funding'] = b.summary()
    b.fund(row('funded', funding_kind='earned_fee', event_key='mock-provider-fee', amount='5168000', outcome='settled'))
    states['partner_claimable_native_still_uncollected'] = b.summary()
    b.native_creator_receipt(row('native', funding_kind='native_creator_earned_fee', recipient='mock-creator', amount='272000', outcome='settled'))
    states['native_settled_before_topup'] = b.summary()
    for index, (recipient, amount) in enumerate(fit['remaining_owed'].items()):
        if amount:
            key = 'mock-claim-' + str(index)
            b.request(key, recipient, str(amount))
            b.resolve(row('paid-' + str(index), claim_id=key, recipient=recipient, cumulative_paid=str(amount), outcome='settled'))
    states['all_supplied_earned_fee_obligations_paid'] = b.summary()
    rounding = []
    for item in json.loads((HERE / 'FEE-PREVIEW-FIXTURES.json').read_text())['fixtures']:
        amount = item['input']['grossUnits']
        result = entitlement_fit(amount, creator_percentage=0)
        rounding.append({'gross_atomic_units': amount, 'preview_component_floor_total': item['preview']['totalFeeUnits'],
                         'native_total_ceiling': result['native']['total_fee'],
                         'restricted_owner_unqualified_residual': result['unallocated_restricted_residual'],
                         'production_rounding_selected': False})
    return {'meaning': 'SYNTHETIC finite supplied-receipt accounting; no real funding, custody, authentication, claim authority or deployed mechanism proven',
            'fit_native_5percent': fit, 'fit_native_6percent_uncontrolled': entitlement_fit(creator_percentage=6),
            'unknown_native_no_topup': entitlement_fit(native_outcome='unknown'),
            'output_base_fee_cannot_fund_quote': entitlement_fit(fee_asset_matches=False),
            'supplied_receipt_lifecycle': states, 'small_unit_rounding': rounding,
            'fee_asset_contexts': {direction + '_' + collection: fee_asset(direction, collection, BASE, QUOTE)
                                   for direction in ['buy', 'sell'] for collection in ['QuoteToken', 'OutputToken']},
            'conditional_subatomic_carry_10000_one_unit_inputs': rational_carry(['1'] * 10000),
            'preferred_qualification_direction': 'Segregated restricted earned-fee claim arrangement with exact owed entitlements and recipient control, not an arbitrary operator ledger or selected custody model',
            'all_actual_holder_claim_conversion_and_production_acceptance': 'UNQUALIFIED / NOT RUN'}


def encoded_results():
    def strings(value):
        if type(value) is int:
            return str(value)
        if isinstance(value, dict):
            return {key: strings(item) for key, item in value.items()}
        if isinstance(value, list):
            return [strings(item) for item in value]
        return value
    return (json.dumps(strings(results()), indent=2) + '\n').encode()


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument('--write', action='store_true')
    mode.add_argument('--verify', action='store_true')
    parser.add_argument('--cache', type=Path, help='Existing cached Git objects only; never fetches')
    args = parser.parse_args()
    checked = verify_files(cache=args.cache)
    expected = encoded_results()
    target = HERE / 'RESULTS.json'
    if args.write:
        target.write_bytes(expected)
    else:
        assert target.read_bytes() == expected, 'Result drift; investigate before explicit --write'
    print(json.dumps({**checked, 'results_sha256': hashlib.sha256(expected).hexdigest(),
                      'mode': 'write' if args.write else 'verify'}, indent=2))
