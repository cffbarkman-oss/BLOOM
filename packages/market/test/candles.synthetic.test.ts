import assert from "node:assert/strict";
import test from "node:test";
import fc from "fast-check";
import {
  DISPLAY_ONLY, MARKET_INTERVAL_SECONDS, isMarketInterval, MarketDataSeries, MarketDataInputError,
  type MarketInterval, type MarketObservation,
} from "../src/candles.js";

const fixture = { synthetic: true, asset: {chain: "simulation", address: "synthetic-base"}, quote: "synthetic-quote" } as const;
const event = (id: number, blockTime: number, baseSize: bigint, quoteSize: bigint,
  override: Partial<MarketObservation> = {}): MarketObservation & {synthetic:true} => ({
  synthetic:true, id: "synthetic-event-" + id, blockTime, slot: id,
  signature: "synthetic-signature-" + id, source: "bark", transactionIndex: 0, index: 0,
  commitment: "finalized", baseSize, quoteSize, quoteMint: fixture.quote,
  ...override,
});

test("all seven candle intervals align buckets and expose gaps", () => {
  const time = 86_400;
  const series = new MarketDataSeries(fixture.asset);
  series.update([event(1, time + 1, 4n, 5n)]);
  for (const interval of Object.keys(MARKET_INTERVAL_SECONDS) as MarketInterval[]) {
    assert.equal(isMarketInterval(interval), true);
    const seconds = MARKET_INTERVAL_SECONDS[interval];
    const base = interval === "1s" ? time + 1 : time;
    const [before, observed, after] = series.candles(interval, base - seconds, base + seconds * 2);
    for (const gap of [before, after]) {
      assert.equal(gap.status, "no-observations");
      assert.equal(gap.coverage, "unknown");
      assert.equal(gap.finality, "unknown");
      assert.deepEqual([gap.open,gap.high,gap.low,gap.close,gap.volumeBase,gap.volumeQuote,gap.quoteMint],
        [null,null,null,null,null,null,null]);
      assert.equal(gap.trades, 0);
      assert.equal(gap.priceStatus, "no-observations");
    }
    assert.equal(observed.time, base);
    assert.equal(observed.status, "observed");
    assert.equal(observed.coverage, "partial");
    assert.equal(observed.finality, "finalized");
    assert.deepEqual([observed.open, observed.high, observed.low, observed.close], ["1.25","1.25","1.25","1.25"]);
    assert.equal(observed.volumeBase, 4n);
    assert.equal(observed.volumeQuote, 5n);
    assert.equal(observed.quoteMint, fixture.quote);
    assert.equal(observed.trades, 1);
  }
});

test("raw prices and extrema preserve exact bigint ratios beyond Number precision", () => {
  const series = new MarketDataSeries(fixture.asset);
  const n = 9_007_199_254_740_992n;
  series.update([
    event(3, 5, 2n, 3n),
    event(2, 2, n, n + 1n),
    event(1, 1, n, n),
  ]);
  const [candle] = series.candles("1m", 0, 60);
  assert.deepEqual([candle.open, candle.high, candle.low, candle.close], ["1","1.5","1","1.5"]);
  assert.equal(candle.volumeBase, n * 2n + 2n);
  assert.equal(candle.volumeQuote, n * 2n + 4n);
  assert.equal(candle.priceRounding, "exact");
  const separate = new MarketDataSeries(fixture.asset);
  separate.update([event(1, 1, n, n), event(2, 2, n, n + 1n)]);
  const [fine] = separate.candles("1m", 0, 60);
  assert.deepEqual(fine.priceRatios.high, {numerator: (n + 1n).toString(), denominator: n.toString()});
  assert.match(fine.high!, /^1\.0+[1-9]/);
  assert.equal(fine.priceRounding, "exact");
  assert.equal(fine.low, "1");
});

test("recurring decimals carry an explicit half-even rounding marker and retain exact witnesses", () => {
  const series = new MarketDataSeries(fixture.asset);
  series.update([event(1, 1, 3n, 1n), event(2, 2, 3n, 2n)]);
  const [candle] = series.candles("1m", 0, 60);
  assert.equal(candle.priceRounding, "rounded");
  assert.equal(candle.open, "0." + "3".repeat(30));
  assert.equal(candle.close, "0." + "6".repeat(29) + "7");
  assert.deepEqual(candle.priceRatios.open, {numerator: "1", denominator: "3"});
  assert.deepEqual(candle.priceRatios.close, {numerator: "2", denominator: "3"});
  const tiny = new MarketDataSeries(fixture.asset);
  tiny.update([event(1, 1, 10n ** 120n + 3n, 1n)]);
  const [value] = tiny.candles("1s", 1, 2);
  assert.equal(value.priceRounding, "rounded");
  assert.match(value.open!, /^0\.0{119,120}[1-9]/);
});

test("unknown or mixed quote denominations and invalid denominators cannot yield prices", () => {
  const series = new MarketDataSeries(fixture.asset);
  series.update([
    event(1, 1, 2n, 4n),
    event(2, 2, 3n, 9n, {quoteMint: "synthetic-other-quote"}),
    event(3, 61, 2n, 4n, {quoteMint: undefined}),
    event(4, 121, 0n, 2n),
    event(5, 181, 2n, 0n),
    event(6, 241, 2n, 4n, {quoteMint: "unknown"}),
  ]);
  const candles = series.candles("1m",0,300);
  assert.deepEqual(candles.map(c => c.priceStatus),
    ["mixed-denomination","unknown-denomination","invalid-amount","invalid-amount","unknown-denomination"]);
  assert.deepEqual(candles.map(c => c.volumeBase),[5n,2n,0n,2n,2n]);
  assert.deepEqual(candles.map(c => c.volumeQuote),[null,null,2n,0n,null]);
  for (const candle of candles) {
    assert.equal(candle.status, "observed");
    assert.equal(candle.priceRounding, "unavailable");
    assert.deepEqual([candle.open,candle.high,candle.low,candle.close], [null,null,null,null]);
    assert.deepEqual(Object.values(candle.priceRatios), [null,null,null,null]);
  }
});

test("same-slot open and close require established transaction or same-source occurrence order", () => {
  const a = event(1, 1, 1n, 2n, {slot: 17, transactionIndex: undefined});
  const b = event(2, 1, 1n, 1n, {slot: 17, transactionIndex: undefined});
  const unknown = new MarketDataSeries(fixture.asset);
  unknown.update([a,b]);
  const [unresolved] = unknown.candles("1s",1,2);
  assert.equal(unresolved.orderingUncertain, true);
  assert.deepEqual([unresolved.open,unresolved.high,unresolved.low,unresolved.close], [null,"2","1",null]);
  const knownTx = new MarketDataSeries(fixture.asset);
  knownTx.update([{...b,transactionIndex: 0}, {...a,transactionIndex: 1}]);
  const [ordered] = knownTx.candles("1s",1,2);
  assert.equal(ordered.orderingUncertain,false);
  assert.deepEqual([ordered.open,ordered.close], ["1","2"]);
  const knownEvent = new MarketDataSeries(fixture.asset);
  knownEvent.update([{...b, signature:a.signature, index:1}, {...a,index:0}]);
  const [inTx] = knownEvent.candles("1s",1,2);
  assert.equal(inTx.orderingUncertain,false);
  assert.deepEqual([inTx.open,inTx.close], ["2","1"]);
  const crossSource = new MarketDataSeries(fixture.asset);
  crossSource.update([{...b, signature:a.signature, source:"pumpswap", index:1}, {...a,index:0}]);
  assert.equal(crossSource.candles("1s",1,2)[0].orderingUncertain,true);
});

test("contradictory time metadata is uncertain; observed slot order never becomes append order", () => {
  const reversed = new MarketDataSeries(fixture.asset);
  reversed.update([event(2, 1, 1n, 7n),event(1, 2, 1n, 2n)]);
  const [candle] = reversed.candles("1m",0,60);
  assert.equal(candle.orderingUncertain,true);
  assert.deepEqual([candle.open,candle.close],["2","7"]);
  const conflictingSlot = new MarketDataSeries(fixture.asset);
  conflictingSlot.update([
    event(1,1,1n,2n,{slot:17,transactionIndex:undefined}),
    event(2,2,1n,4n,{slot:17,transactionIndex:undefined}),
  ]);
  const [sameSlot] = conflictingSlot.candles("1m",0,60);
  assert.equal(sameSlot.orderingUncertain,true);
  assert.deepEqual([sameSlot.open,sameSlot.close],[null,null]);
});

test("incremental late events recompute only affected windows, and finalization is idempotent", () => {
  const series = new MarketDataSeries(fixture.asset, 120);
  const a = event(1,61,2n,6n,{commitment:"confirmed"});
  const b = event(2,119,3n,6n,{commitment:"confirmed"});
  const c = event(3,121,4n,8n);
  series.update([b,c,b]);
  const before = series.candles("1m",60,180);
  assert.equal(before[0].open,"2");
  assert.equal(before[0].finality,"provisional");
  series.update([a]);
  const after = series.candles("1m",60,180);
  assert.equal(after[0].open,"3");
  assert.equal(after[0].close,"2");
  assert.equal(after[0].volumeBase,5n);
  assert.deepEqual(after[1],before[1]);
  series.update([{...a,commitment:"finalized"},{...b,commitment:"finalized"},b,a]);
  const final = series.candles("1m",60,180);
  assert.equal(final[0].finality,"finalized");
  assert.equal(final[0].trades,2);
  assert.equal(final[0].volumeBase,5n);
});

test("too-late changes and conflicting observations reject atomically while duplicates remain idempotent", () => {
  const series = new MarketDataSeries(fixture.asset,10);
  const first = event(1,2,2n,6n);
  const last = event(2,50,5n,10n,{commitment:"confirmed"});
  series.update([first,last]);
  const before = series.candles("1m",0,60);
  series.update([first]);
  assert.throws(() => series.update([event(3,51,1n,1n),event(4,39,1n,1n)]), /reorder window exceeded/);
  assert.throws(() => series.update([event(3,52,1n,1n),{...last,quoteSize:999n}]), /conflicting/);
  assert.throws(() => series.update([{...last,commitment:"finalized",quoteMint:"synthetic-conflict"}]), /conflicting/);
  assert.deepEqual(series.candles("1m",0,60),before);
  series.update([event(4,40,1n,1n)]); // exactly on the reorder boundary
  assert.equal(series.candles("1m",0,60)[0].trades,3);
});

test("24h reporting is half-open, base-denominated, partial, and USD is unavailable", () => {
  const series = new MarketDataSeries(fixture.asset);
  const to = 100_000, from = to - 86_400;
  series.update([
    event(1,from - 1,1000n,100n),
    event(2,from,3n,2n),
    event(3,from + 8000,7n,5n,{quoteMint:undefined}),
    event(4,to - 1,2n,22n,{commitment:"confirmed"}),
    event(5,to,999n,7n),
  ]);
  assert.deepEqual(series.stats24h(to), {
    asset:fixture.asset,from,to,volumeBase:12n,trades:3,finality:"provisional",
    coverage:"partial",usd:"unavailable",disclosure:DISPLAY_ONLY,
  });
  assert.deepEqual(series.stats24h(1), {
    asset:fixture.asset,from:0,to:1,volumeBase:null,trades:0,finality:"unknown",
    coverage:"unknown",usd:"unavailable",disclosure:DISPLAY_ONLY,
  });
  series.update([{...event(4,to - 1,2n,22n,{commitment:"confirmed"}),commitment:"finalized"}]);
  assert.equal(series.stats24h(to).finality,"finalized");
});

test("detached outputs and malformed queries/observations do not mutate the series", () => {
  const asset = {chain: fixture.asset.chain as string, address: fixture.asset.address as string};
  const series = new MarketDataSeries(asset);
  const observation = event(1,1,2n,4n);
  series.update([observation]);
  asset.address = "other";
  Object.assign(observation, {quoteSize:999n});
  const [out] = series.candles("1s",1,2);
  Object.assign(out,{open:"wrong"});
  Object.assign(out.priceRatios.open!,{numerator:"bad"});
  assert.equal(series.candles("1s",1,2)[0].open,"2");
  assert.equal(series.candles("1s",1,2)[0].priceRatios.open?.numerator,"4");
  assert.deepEqual(series.stats24h(2).asset,fixture.asset);
  for (const invalid of [null, {...event(2,2,1n,1n),baseSize:-1n},
    {...event(2,2,1n,1n),quoteSize:10n ** 128n},
    {...event(2,2,1n,1n),blockTime:NaN}, {...event(2,2,1n,1n),index:-1},
    {...event(2,2,1n,1n),quoteMint:fixture.asset.address}]) {
    assert.throws(() => series.update([invalid as MarketObservation]),MarketDataInputError);
  }
  for (const [interval,from,to] of [
    ["toString",0,1], ["1m",1,60], ["1m",0,61], ["1s",1,1], ["1s",1,1002], ["1s",0,Infinity],
  ] as const) {
    assert.throws(() => series.candles(interval as MarketInterval,from,to),MarketDataInputError);
  }
  assert.throws(() => series.stats24h(Infinity),MarketDataInputError);
  assert.throws(() => new MarketDataSeries(fixture.asset,-1),MarketDataInputError);
});

test("association across valid chunking, reordered arrival and commitment replay", () => {
  const arb = fc.array(fc.record({
    time: fc.integer({min:1,max:119}),
    base: fc.bigInt({min:1n,max:10_000_000_000_000_000_000n}),
    quote: fc.bigInt({min:1n,max:10_000_000_000_000_000_000n}),
    mint: fc.constantFrom("synthetic-quote","synthetic-other-quote",undefined),
    finalized: fc.boolean(),
    split: fc.integer({min:1,max:5}),
  }), {minLength:1,maxLength:16});
  fc.assert(fc.property(arb, rows => {
    const history = rows.map((row,index) =>
      event(index + 1,row.time,row.base,row.quote,{quoteMint:row.mint,commitment:row.finalized?"finalized":"confirmed"}));
    // Duplicate retries and finalized upgrades can occur anywhere within the
    // valid reorder window. Compare arbitrary chunks against one full batch.
    const replay = history.flatMap(value => value.commitment === "finalized" ?
      [{...value,commitment:"confirmed" as const},value,value] : [value,value]);
    const full = new MarketDataSeries(fixture.asset,120);
    full.update(replay);
    const reversed = new MarketDataSeries(fixture.asset,120);
    const shuffled = [...replay].reverse();
    for (let i = 0; i < shuffled.length;) {
      const size = rows[i % rows.length].split;
      reversed.update(shuffled.slice(i,i+size));
      i += size;
    }
    for (const interval of Object.keys(MARKET_INTERVAL_SECONDS) as MarketInterval[]) {
      const seconds = MARKET_INTERVAL_SECONDS[interval];
      const to = Math.ceil(120/seconds)*seconds;
      assert.deepEqual(reversed.candles(interval,0,to),full.candles(interval,0,to));
    }
    assert.deepEqual(reversed.stats24h(120),full.stats24h(120));
  }), {seed: 70123, numRuns: 100});
});
