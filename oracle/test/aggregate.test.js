import { test } from "node:test";
import assert from "node:assert/strict";
import { median, aggregate } from "../src/aggregate.js";

test("median of odd and even sets", () => {
  assert.equal(median([3, 1, 2]), 2);
  assert.equal(median([1, 2, 3, 4]), 2.5);
});

test("rejects a 50% outlier and uses the rest", () => {
  const r = aggregate(
    [
      { source: "a", price: 100 },
      { source: "b", price: 100.1 },
      { source: "c", price: 99.9 },
      { source: "d", price: 150 },
    ],
    { minSources: 3, maxDeviationPct: 5 },
  );
  assert.ok(Math.abs(r.price - 100) < 0.2);
  assert.equal(r.rejected.length >= 1, true);
});

test("returns no price when fewer than minSources", () => {
  const r = aggregate([{ source: "a", price: 100 }], { minSources: 3, maxDeviationPct: 5 });
  assert.equal(r.price, null);
});
