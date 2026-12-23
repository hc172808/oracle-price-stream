import { test } from "node:test";
import assert from "node:assert/strict";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { weightedMedian, vwap, aggregate, twap } from "../src/aggregate.js";
import { initSigner } from "../src/signer.js";
import { FeedEngine } from "../src/feed.js";

initSigner(join(tmpdir(), `oracle-weighting-${process.pid}.pem`));

test("weighted median matches median for equal weights and shifts with weight", () => {
  assert.equal(weightedMedian([{ price: 1 }, { price: 2 }, { price: 3 }, { price: 4 }]), 2.5);
  assert.equal(
    weightedMedian([
      { price: 1, weight: 1 },
      { price: 2, weight: 1 },
      { price: 3, weight: 5 },
    ]),
    3,
  );
});

test("vwap weights by volume and requires quorum on volume", () => {
  const pts = [
    { price: 100, volume: 1 },
    { price: 110, volume: 3 },
  ];
  assert.equal(vwap(pts), 107.5);
  assert.equal(
    vwap(
      [
        { price: 100, volume: 1 },
        { price: 110, volume: null },
      ],
      2,
    ),
    null,
  );
});

test("aggregate falls back to median when too few sources report volume", () => {
  const pts = [
    { source: "a", price: 100, volume: 10 },
    { source: "b", price: 101, volume: null },
    { source: "c", price: 102, volume: null },
  ];
  const r = aggregate(pts, { minSources: 3, method: "vwap" });
  assert.equal(r.method, "median");
  assert.equal(r.price, 101);
  const full = aggregate(
    pts.map((p) => ({ ...p, volume: 1 })),
    { minSources: 3, method: "vwap" },
  );
  assert.equal(full.method, "vwap");
  assert.equal(full.price, 101);
});

test("twap holds each price until the next point and seeds from before the window", () => {
  const pts = [
    { ts: 0, price: 100 },
    { ts: 50, price: 200 },
  ];
  assert.deepEqual(twap(pts, 0, 100), { price: 150, samples: 1, coveredMs: 100 });
  // A 1-tick spike barely moves the average.
  const spike = [
    { ts: 0, price: 100 },
    { ts: 99, price: 1000 },
  ];
  assert.equal(twap(spike, 0, 100).price, 109);
  // Window entirely after the last point still uses the seed price.
  assert.equal(twap(pts, 200, 300).price, 200);
  assert.equal(twap([], 0, 100), null);
});

const cfg = {
  symbols: ["BTC/USD"],
  minSources: 3,
  maxDeviationPct: 5,
  maxJumpPct: 50,
  historySize: 50,
  stalenessMs: 60000,
  pollIntervalMs: 1000,
  alertRejectRatio: 0.4,
  reputationAlpha: 0.5,
  reputationFloor: 0.1,
  sourceWeights: { a: 2 },
};

test("reputation drops for outliers and failures, and weights come from config", async () => {
  const srcs = [
    { id: "a", fetchPrice: async () => ({ price: 100, volume: 5 }) },
    { id: "b", fetchPrice: async () => 100.2 },
    { id: "c", fetchPrice: async () => 99.8 },
    { id: "liar", fetchPrice: async () => 200 },
    {
      id: "down",
      fetchPrice: async () => {
        throw new Error("timeout");
      },
    },
  ];
  const engine = new FeedEngine(cfg, null, srcs);
  await engine.pollSymbol("BTC/USD");
  await engine.pollSymbol("BTC/USD");
  const h = engine.sourceHealth;
  assert.equal(h.get("a").weight, 2);
  assert.equal(h.get("a").reputation, 1);
  assert.equal(h.get("liar").reputation, 0.25);
  assert.equal(h.get("liar").rejected, 2);
  assert.equal(h.get("down").reputation, 0.25);
  assert.equal(engine.effectiveWeight("a"), 2);
  assert.equal(engine.effectiveWeight("liar"), 0.25);
  assert.equal(engine.get("BTC/USD").method, "median");
});

test("getTwap signs the result over trailing history", async () => {
  let p = 100;
  const srcs = ["a", "b", "c"].map((id) => ({ id, fetchPrice: async () => p }));
  const engine = new FeedEngine({ ...cfg, sourceWeights: {} }, null, srcs);
  await engine.pollSymbol("BTC/USD");
  const t = engine.getTwap("BTC/USD", 60000, Date.now() + 1000);
  assert.equal(t.twap, 100);
  assert.equal(t.samples, 1);
  assert.ok(t.coveragePct > 0 && t.coveragePct < 100);
  assert.equal(typeof t.signature, "string");
  assert.equal(engine.getTwap("BTC/USD", 60000, 0), null);
});
