import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FeedEngine } from "../src/feed.js";
import { inferAssetClass, loadSources, validateAdapter } from "../src/sources.js";
import { parseSymbols } from "../src/config.js";
import { createPublicKey, verify } from "node:crypto";
import { initSigner, getPublicKey, canonicalize } from "../src/signer.js";

const verifyPayload = (payload, signature) =>
  verify(
    null,
    Buffer.from(canonicalize(payload)),
    createPublicKey(getPublicKey()),
    Buffer.from(signature, "base64"),
  );

const dir = (t) => {
  const d = mkdtempSync(join(tmpdir(), "oracle-assets-"));
  t.after(() => rmSync(d, { recursive: true, force: true }));
  return d;
};

const fixed = (id, assetClasses, price) => ({ id, assetClasses, fetchPrice: async () => price });

test("untagged symbols are classified, equities need an explicit tag", () => {
  assert.equal(inferAssetClass("BTC/USD"), "crypto");
  assert.equal(inferAssetClass("EUR/USD"), "fx");
  assert.equal(inferAssetClass("XAU/USD"), "commodity");
  assert.deepEqual(parseSymbols("btc/usd, AAPL/USD:equity ,eur/jpy"), [
    { symbol: "BTC/USD", assetClass: "crypto" },
    { symbol: "AAPL/USD", assetClass: "equity" },
    { symbol: "EUR/JPY", assetClass: "fx" },
  ]);
  assert.throws(() => parseSymbols("AAPL/USD:stock"), /unknown asset class/);
  assert.throws(() => parseSymbols("BTC/USD,BTC/USD"), /duplicate/);
  assert.throws(() => parseSymbols("BTC-USD"), /invalid symbol/);
});

test("each symbol is only quoted by adapters that serve its class", async (t) => {
  initSigner(join(dir(t), "key.pem"));
  const calls = [];
  const spy = (id, assetClasses, price) => ({
    id,
    assetClasses,
    fetchPrice: async (symbol, ctx) => (calls.push([id, symbol, ctx.assetClass]), price),
  });
  const cfg = {
    symbols: ["BTC/USD", "EUR/USD", "AAPL/USD"],
    assetClasses: { "BTC/USD": "crypto", "EUR/USD": "fx", "AAPL/USD": "equity" },
    minSources: 3,
    minSourcesByClass: { fx: 2, equity: 2, commodity: 2 },
    maxDeviationPct: 5,
    maxJumpPct: 10,
    historySize: 10,
    stalenessMs: 60000,
    alertRejectRatio: 0.4,
    historyPath: join(dir(t), "history.json"),
  };
  const engine = new FeedEngine(cfg, null, [
    spy("c1", ["crypto"], 100),
    spy("c2", ["crypto"], 101),
    spy("c3", ["crypto"], 99),
    spy("fx1", ["fx"], 1.07),
    spy("fx2", ["fx"], 1.071),
    spy("multi", ["fx", "equity"], 200),
    spy("eq", ["equity"], 201),
  ]);
  await engine.pollAll();

  const servedBy = (symbol) =>
    calls
      .filter(([, s]) => s === symbol)
      .map(([id]) => id)
      .sort();
  assert.deepEqual(servedBy("BTC/USD"), ["c1", "c2", "c3"]);
  assert.deepEqual(servedBy("AAPL/USD"), ["eq", "multi"]);
  assert.ok(calls.every(([, s, c]) => c === cfg.assetClasses[s]));

  const btc = engine.get("BTC/USD");
  assert.equal(btc.assetClass, "crypto");
  assert.equal(btc.assetType, "Crypto");
  const aapl = engine.get("AAPL/USD");
  assert.equal(aapl.assetType, "Equity");
  assert.equal(aapl.price, 200.5);

  // EUR/USD sees fx1, fx2 and "multi" (200); MAD rejects the misrouted outlier.
  const eur = engine.get("EUR/USD");
  assert.equal(eur.assetType, "FX");
  assert.deepEqual(eur.rejected, ["multi"]);

  const { signature, assetType, pendingJump, stale, ageMs, ...signed } = eur;
  assert.ok(verifyPayload(signed, signature), "report body verifies");
  assert.ok(
    !verifyPayload({ ...signed, assetClass: "crypto" }, signature),
    "assetClass is covered by the signature",
  );
});

test("a class without quorum goes stale but keeps its label", async (t) => {
  const cfg = {
    symbols: ["XAU/USD"],
    assetClasses: { "XAU/USD": "commodity" },
    minSources: 3,
    minSourcesByClass: { commodity: 2 },
    maxDeviationPct: 5,
    maxJumpPct: 10,
    historySize: 10,
    stalenessMs: 60000,
    alertRejectRatio: 0.4,
    historyPath: join(dir(t), "history.json"),
  };
  const engine = new FeedEngine(cfg, null, [
    fixed("gold", ["commodity"], 3650),
    fixed("c1", ["crypto"], 1),
  ]);
  await engine.pollAll();
  const xau = engine.get("XAU/USD");
  assert.equal(xau.price, null);
  assert.equal(xau.stale, true);
  assert.equal(xau.assetType, "Commodity");
});

test("operator adapters load from EXTRA_SOURCES modules and are validated", async (t) => {
  const d = dir(t);
  const good = join(d, "good.mjs");
  writeFileSync(
    good,
    `export default [{ id: "MyDesk", assetClasses: ["equity"], fetchPrice: async () => 42 }];`,
  );
  const list = await loadSources([good], {});
  const desk = list.find((s) => s.id === "mydesk");
  assert.ok(desk);
  assert.equal(desk.weight, 1);
  assert.ok(list.some((s) => s.id === "frankfurter"));
  assert.ok(!list.some((s) => s.id === "twelvedata"), "keyed adapters stay off without a key");
  assert.ok(
    (await loadSources([], { TWELVEDATA_API_KEY: "k" })).some((s) => s.id === "twelvedata"),
  );

  const dup = join(d, "dup.mjs");
  writeFileSync(
    dup,
    `export default { id: "kraken", assetClasses: ["crypto"], fetchPrice: async () => 1 };`,
  );
  await assert.rejects(loadSources([dup], {}), /duplicate source id "kraken"/);

  assert.throws(
    () => validateAdapter({ id: "x", assetClasses: ["bonds"], fetchPrice() {} }, "m"),
    /assetClasses/,
  );
  assert.throws(() => validateAdapter({ id: "x", assetClasses: ["fx"] }, "m"), /fetchPrice/);
});
