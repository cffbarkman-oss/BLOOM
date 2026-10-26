# N21 native renderer gutter synchronization

The earlier geometry correction synchronized owned controls and outer resize but missed native price-axis scaling. Independent review reproduced ten real axis drags growing the main gutter from 54 to 80 pixels while study panes retained the old gutter.

The three renderer time scales now subscribe to the admitted public size-change API. One coalesced animation-frame callback measures the widest gutter, applies only necessary minimum-width increases and resynchronizes ranges. Repeated unchanged notifications cause no option mutation. Readiness follows the latest render/presentation promise with a bounded fail-closed settling check. Disposal unsubscribes all three handlers and cancels pending geometry work. No vendor code, formula or financial behavior changes.

Four actual Chromium groups cover initial390px geometry, ten native left-axis drags without calling Fit/resize, desktop resize and logarithmic scale. The native gesture must actually grow the gutter; after it, all visible panes have equal widths and first/interior/last timestamp page coordinates match within0.1CSSpixel. Existing9common-study and16drawing browser groups and28Node tests also pass. Earlier geometry/size/original receipts and PNGs remain unchanged. New `GEOMETRY-GESTURE-*` evidence retains measurements. Independent closure remains pending.
