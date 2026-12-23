import { test } from "node:test";
import assert from "node:assert/strict";
import { assetIdentity, filterAssets, formatPrice } from "./assets.ts";

test("current oracle assets are cryptocurrencies with their quote currency", () => {
  assert.deepEqual(assetIdentity({ symbol: "BTC/USD", price: 100 }), {
    ticker: "BTC",
    quote: "USD",
    name: "Bitcoin",
    type: "Crypto",
  });
});
test("every returned asset is retained, including unfamiliar tickers", () => {
  const feeds = [
    { symbol: "BTC/USD", price: 100 },
    { symbol: "NEW/USD", price: 0.01 },
  ];
  assert.equal(filterAssets(feeds, "", "all").length, 2);
  assert.equal(filterAssets(feeds, "bitcoin", "all")[0]?.symbol, "BTC/USD");
});
test("missing prices are not displayed as zero, small prices keep precision", () => {
  assert.equal(formatPrice({ symbol: "BTC/USD", price: null }), "—");
  assert.equal(formatPrice({ symbol: "NEW/USD", price: 0.00001234 }), "$0.00001234");
});
