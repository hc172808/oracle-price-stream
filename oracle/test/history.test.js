import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, readFileSync, writeFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { HistoryStore } from "../src/history.js";
import { FeedEngine } from "../src/feed.js";

function directory(t) {
  const dir = mkdtempSync(join(tmpdir(), "oracle-history-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test("accepted prices persist across a feed engine restart without becoming fresh reports", async (t) => {
  const historyPath = join(directory(t), "history.json");
  const cfg = {
    historyPath,
    symbols: ["BTC/USD"],
    historySize: 720,
    minSources: 3,
    maxDeviationPct: 5,
    maxJumpPct: 10,
    stalenessMs: 60000,
  };
  const sources = ["a", "b", "c"].map((id) => ({ id, fetchPrice: async () => 100 }));
  const first = new FeedEngine(cfg, null, sources);
  await first.pollSymbol("BTC/USD");
  const restored = new FeedEngine(cfg, null, sources);
  assert.deepEqual(restored.getHistory("BTC/USD"), first.getHistory("BTC/USD"));
  assert.equal(restored.getHistory("BTC/USD")[0].price, 100);
  assert.equal(restored.get("BTC/USD"), null);
  assert.equal(statSync(historyPath).mode & 0o777, 0o600);
});

test("history retention is bounded per symbol, both before and after restart", (t) => {
  const path = join(directory(t), "history.json");
  const store = new HistoryStore(path, ["BTC/USD", "ETH/USD"], 2);
  for (const ts of [1, 2, 3]) store.append("BTC/USD", { ts, price: 100 + ts });
  store.append("ETH/USD", { ts: 1, price: 10 });
  const restored = new HistoryStore(path, ["BTC/USD", "ETH/USD"], 2);
  assert.deepEqual(restored.points.get("BTC/USD"), [
    { ts: 2, price: 102 },
    { ts: 3, price: 103 },
  ]);
  assert.equal(restored.points.get("ETH/USD").length, 1);
  assert.equal(new HistoryStore(path, ["BTC/USD"], 1).points.get("BTC/USD").length, 1);
});

test("corrupt history is not silently overwritten", (t) => {
  const path = join(directory(t), "history.json");
  writeFileSync(path, "broken");
  assert.throws(() => new HistoryStore(path, ["BTC/USD"], 720));
  assert.equal(readFileSync(path, "utf8"), "broken");
});

test("a failed write keeps the old snapshot intact and exposes unhealthy storage", (t) => {
  const dir = directory(t);
  const path = join(dir, "history.json");
  const store = new HistoryStore(path, ["BTC/USD"], 720);
  store.append("BTC/USD", { ts: 1, price: 100 });
  const previous = readFileSync(path, "utf8");
  store.path = join(path, "impossible.json");
  assert.throws(() => store.append("BTC/USD", { ts: 2, price: 101 }));
  assert.equal(store.health().status, "error");
  assert.equal(readFileSync(path, "utf8"), previous);
  store.path = path;
  store.flush();
  assert.equal(store.health().status, "healthy");
});

test("held jumps and failed quorum never become history observations", async (t) => {
  let price = 100;
  const cfg = {
    historyPath: join(directory(t), "history.json"),
    symbols: ["BTC/USD"],
    historySize: 720,
    minSources: 3,
    maxDeviationPct: 5,
    maxJumpPct: 10,
    stalenessMs: 60000,
  };
  const engine = new FeedEngine(
    cfg,
    null,
    ["a", "b", "c"].map((id) => ({ id, fetchPrice: async () => price })),
  );
  await engine.pollSymbol("BTC/USD");
  price = 120;
  await engine.pollSymbol("BTC/USD");
  price = null;
  await engine.pollSymbol("BTC/USD");
  assert.equal(engine.getHistory("BTC/USD").length, 1);
  assert.equal(
    new HistoryStore(cfg.historyPath, cfg.symbols, 720).points.get("BTC/USD")[0].price,
    100,
  );
});
