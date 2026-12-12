# N21 time-axis pixel alignment correction

The independent review found that equal logical time ranges still produced different pixel coordinates because the price, ROC and RSI plots independently sized their numeric-label gutters. At 390px the six-pixel width difference displaced matching samples by up to about 2.17 bars.

All three charts now share the widest renderer-measured right price-scale gutter. After renderer layout the owned scheduling code applies the common minimum width and reapplies the same logical range before declaring rendering settled. No fixed financial value, formula, threshold or vendor code changes. A read-only probe exposes actual pane widths, ranges and first/interior/last sample pixel coordinates.

Eight actual Chromium groups assert equal plot widths and matching page coordinates within 0.1 CSS pixel across 1440/390/320 widths, normal/log scales, one/five-minute intervals and resizing back to desktop. The nine existing study browser groups, three large-legacy-presentation browser groups and 28 Node tests pass. Original captures and receipts, including the size-correction receipt, remain unchanged. `chart-study/GEOMETRY-EVIDENCE.json` pins the new source and measured results; independent closure is pending.
