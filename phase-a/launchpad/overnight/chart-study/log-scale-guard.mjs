export const LOG_MODE = 'log';
export const LINEAR_MODE = 'linear';
export const NO_PRICE_DATA_REASON = 'no price data';
export const NON_POSITIVE_REASON = 'non-positive or non-finite price values';

// Log scale needs strictly positive, finite prices. Candle/bar rows contribute open, high, low and close;
// line rows contribute value. Volume and study series are never passed in. Nothing is clamped, offset,
// dropped or invented, and the input is never mutated: a bad value refuses log instead of being repaired.
function priceFields(row) {
	if (row === null || typeof row !== 'object') return [undefined];
	if ('open' in row || 'high' in row || 'low' in row || 'close' in row) return [row.open, row.high, row.low, row.close];
	return [row.value];
}

export function evaluateLogScale(requestedMode, values) {
	if (requestedMode !== LOG_MODE) return {mode: LINEAR_MODE, refused: false, reason: null};
	if (!Array.isArray(values) || values.length === 0) return {mode: LINEAR_MODE, refused: true, reason: NO_PRICE_DATA_REASON};
	let count = 0, firstIndex = -1, min = null;
	for (let index = 0; index < values.length; index++) {
		for (const price of priceFields(values[index])) {
			if (typeof price === 'number' && Number.isFinite(price) && price > 0) continue;
			count++;
			if (firstIndex < 0) firstIndex = index;
			if (typeof price === 'number' && Number.isFinite(price) && (min === null || price < min)) min = price;
		}
	}
	if (count === 0) return {mode: LOG_MODE, refused: false, reason: null};
	return {mode: LINEAR_MODE, refused: true, reason: NON_POSITIVE_REASON, offending: {count, firstIndex, min}};
}
