# @bark/frontier-settlement

## Purpose

Assess the F10 destination of a single synthetic controller project on an isolated localnet.

## Public API

The `@bark/frontier-settlement/localnet` subpath exports `localFeeDestination`, which takes a reconciled localnet receipt and returns an F8 destination port. Its single-bank assessment binds the receipt to the supplied project, journal, asset, intake, beneficiary and remaining units.

## Stability

Experimental fixture. Production activation and public-cluster use require owner decisions and G8 review.

## Frontier markers

`ASSUME-SETTLEMENT-OPTION-3` covers the fixture. The entry point requires the test execution profile. The receipt carries the localnet cluster label.

## Tests

The workspace test checks refusal of incomplete receipts. With the validator installed, `BARK_LOCALNET=1 npm run test:localnet` exercises both pinned programs and reconciles the creator claim with F5.
