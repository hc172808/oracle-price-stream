import { test } from "node:test";
import assert from "node:assert/strict";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initSigner } from "../src/signer.js";
import { FeedEngine } from "../src/feed.js";

initSigner(join(tmpdir(), `oracle-test-${process.pid}.pem`));

const cfg = {
  symbols: ["BTC/USD"],
  minSources: 3,
  maxDeviationPct: 5,
  maxJumpPct: 10,
  historySize: 10,
  stalenessMs: 60000,
  pollIntervalMs: 1000,
  alertRejectRatio: 0.4,
};
const mk = (getPrice) => ["a", "b", "c"].map((id) => ({ id, fetchPrice: async () => getPrice() }));

test("circuit breaker holds a >10% jump and fires an alert", async () => {
  let p = 100;
  const alerts = [];
  const engine = new FeedEngine(
    cfg,
    { notify: (a) => alerts.push(a) },
    mk(() => p),
  );
  await engine.pollSymbol("BTC/USD");
  assert.equal(engine.get("BTC/USD").price, 100);
  p = 120;
  await engine.pollSymbol("BTC/USD");
  assert.equal(engine.get("BTC/USD").price, 100);
  assert.ok(alerts.some((a) => a.key === "breaker:BTC/USD"));
  await engine.pollSymbol("BTC/USD");
  assert.equal(engine.get("BTC/USD").price, 120);
});

test("all sources failing raises a critical stale alert", async () => {
  const alerts = [];
  const engine = new FeedEngine(
    cfg,
    { notify: (a) => alerts.push(a) },
    mk(() => {
      throw new Error("down");
    }),
  );
  await engine.pollSymbol("BTC/USD");
  assert.equal(engine.get("BTC/USD").price, null);
  assert.ok(alerts.some((a) => a.key === "stale:BTC/USD" && a.severity === "critical"));
});
