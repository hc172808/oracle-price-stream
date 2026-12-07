import { test } from "node:test";
import assert from "node:assert/strict";
import { parseHistory, historyWindow, historyStats, historyCsv } from "./price-history.ts";

test("15-minute trend includes only observations in the recent 15 minutes", () => {
  const points = [
    { ts: 0, price: 100 },
    { ts: 900_000, price: 110 },
    { ts: 1_800_000, price: 105 },
  ];
  assert.deepEqual(historyWindow(points, "15m", 1_800_000), points.slice(1));
  assert.equal(historyWindow(points, "all", 1_800_000).length, 3);
});
test("trend change, high and low use actual retained observations", () => {
  assert.deepEqual(
    historyStats([
      { ts: 1, price: 100 },
      { ts: 2, price: 120 },
      { ts: 3, price: 110 },
    ]),
    {
      low: 100,
      high: 120,
      changePct: 10,
    },
  );
  assert.equal(historyStats([]), null);
});
test("history validates observations and CSV exports their UTC timestamps", () => {
  assert.throws(() => parseHistory({ points: [{ ts: 0, price: null }] }));
  assert.deepEqual(
    parseHistory({
      points: [
        { ts: 2, price: 2 },
        { ts: 1, price: 1 },
      ],
    })[0],
    { ts: 1, price: 1 },
  );
  assert.equal(
    historyCsv([{ ts: 0, price: 100 }]),
    "timestamp_utc,price\n1970-01-01T00:00:00.000Z,100",
  );
});
