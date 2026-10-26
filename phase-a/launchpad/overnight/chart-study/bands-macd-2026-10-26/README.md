# N35 — optional Bollinger and MACD fixture studies

This is a local synthetic chart study. Both studies default off. It adds no live feed, financial authority, order, recommendation or new library. Existing source-use limitations and TradingView attribution remain.

## Calculation contract

- Bollinger: 20 completed contiguous closes, middle = SMA20, upper/lower = middle ± 2 × population standard deviation. Integer sum/sum-of-squares form the variance numerator before binary64 conversion. First value is the twentieth close.
- MACD: SMA-seeded EMA12 minus independently SMA-seeded EMA26; signal is SMA-seeded EMA9 of available differences; histogram is difference minus signal. First line is the twenty-sixth close, first signal/histogram the thirty-fourth.
- Missing, invalid or incomplete bars and unexpected timestamp intervals reset the span and full warm-up. Unavailable values remain unavailable, never zero or a line across gaps. Inputs are the existing fixed synthetic bars at scale 10,000.
- Recurrences/deviation use binary64, without intermediate decimal rounding. Bands display four decimals; MACD displays six. The periods and multiplier are technical fixtures, not selected production defaults or a trading signal.

The accessible table includes all six new values regardless of plot visibility. Histogram colors are neutral. Plot geometry shares the widest price-axis gutter and logical range. An invisible, autoscale-excluded series carrying actual completed-close timestamps preserves MACD's time domain even when every study value is unavailable; it does not supply displayed zero values or fabricated prices.

## Layout compatibility

Presentation v3 adds only `bollinger` and `macd`. Valid v1/v2 payloads normalize with those flags false. The exact previous byte limits remain admitted: v1 65,536 bytes and v2 65,560 bytes. V3 allows their deterministic extra serialized fields, at most 65,591 bytes. Drawings, controls and existing storage key remain unchanged. Old stored bytes stay unchanged until explicit Save; export/import is still needed across origins. The tests use actual maximum-size files, retain all 300 fixture drawings and exercise delayed-import rejection after a newer checkbox intent.

## Reproduce

```sh
node --test phase-a/launchpad/overnight/chart-study/*.test.mjs phase-a/launchpad/overnight/chart-study/bands-macd-2026-10-26/*.test.mjs
node phase-a/launchpad/overnight/chart-study/bands-macd-2026-10-26/browser-check.mjs /absolute/path/to/already-admitted/lightweight-charts.standalone.production.js
```

The browser runner requires the existing exact admitted bundle; it never downloads or installs it. It writes only this new evidence directory. `SOURCE-RECORD.json` records pre-edit sources at the exact base. `INTEGRATION.json` binds the current runtime additions; original evidence stays historical and unchanged.

39 Node tests, seven browser groups, eight geometry samples and three new captures passed at the implementer checkpoint. This is not independent acceptance, native-device/assistive-technology qualification, provider validation or production indicator performance evidence.
