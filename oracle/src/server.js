#!/usr/bin/env node
// Oracle Price Feed server — zero-dependency Node HTTP API.

import http from "node:http";
import { config } from "./config.js";
import { FeedEngine } from "./feed.js";
import { readFileSync } from "node:fs";
import { Alerter } from "./alerts.js";
import { initSigner, getPublicKey } from "./signer.js";

initSigner(config.signingKeyPath);

const alerter = new Alerter(config);
const engine = new FeedEngine(config, alerter);
const specYaml = (() => { try { return readFileSync(new URL("../openapi.yaml", import.meta.url), "utf8"); } catch { return ""; } })();
const docsHtml = `<!doctype html><html><head><title>Oracle API</title><link rel="stylesheet" href="https://unpkg.com/swagger-ui-dist@5/swagger-ui.css"></head><body><div id="ui"></div><script src="https://unpkg.com/swagger-ui-dist@5/swagger-ui-bundle.js"></script><script>SwaggerUIBundle({url:"/openapi.yaml",dom_id:"#ui"})</script></body></html>`;
engine.start();

// --- simple in-memory rate limiter ------------------------------------------
const buckets = new Map();
function rateLimited(ip) {
  const now = Date.now();
  const b = buckets.get(ip) ?? { count: 0, reset: now + 60000 };
  if (now > b.reset) {
    b.count = 0;
    b.reset = now + 60000;
  }
  b.count += 1;
  buckets.set(ip, b);
  return b.count > config.rateLimitPerMin;
}
setInterval(() => {
  const now = Date.now();
  for (const [k, v] of buckets) if (now > v.reset) buckets.delete(k);
}, 60000).unref();

function send(res, status, body, extraHeaders = {}) {
  const payload = JSON.stringify(body, null, 2);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "access-control-allow-origin": config.corsOrigin,
    "access-control-allow-headers": "content-type,x-api-key",
    "cache-control": "no-store",
    ...extraHeaders,
  });
  res.end(payload);
}

function authorized(req) {
  if (!config.apiKeys.length) return true;
  const key = req.headers["x-api-key"] || new URL(req.url, "http://x").searchParams.get("api_key");
  return config.apiKeys.includes(key);
}

function prometheus() {
  const lines = ["# HELP oracle_price Latest aggregated price", "# TYPE oracle_price gauge"];
  for (const f of engine.all()) {
    if (f.price == null) continue;
    lines.push(`oracle_price{symbol="${f.symbol}"} ${f.price}`);
    lines.push(`oracle_price_age_ms{symbol="${f.symbol}"} ${f.ageMs}`);
    lines.push(`oracle_price_confidence{symbol="${f.symbol}"} ${f.confidence ?? 0}`);
    lines.push(`oracle_price_stale{symbol="${f.symbol}"} ${f.stale ? 1 : 0}`);
  }
  for (const [id, h] of engine.sourceHealth) {
    lines.push(`oracle_source_success_total{source="${id}"} ${h.ok}`);
    lines.push(`oracle_source_failure_total{source="${id}"} ${h.fail}`);
    if (h.lastLatencyMs != null) lines.push(`oracle_source_latency_ms{source="${id}"} ${h.lastLatencyMs}`);
  }
  return lines.join("\n") + "\n";
}

const server = http.createServer((req, res) => {
  const ip = (req.headers["x-forwarded-for"]?.split(",")[0] || req.socket.remoteAddress || "?").trim();
  const url = new URL(req.url, `http://${req.headers.host || "localhost"}`);
  const path = url.pathname.replace(/\/+$/, "") || "/";

  if (req.method === "OPTIONS") return send(res, 204, {});

  if (path === "/health" || path === "/healthz") return send(res, 200, engine.health());

  if (path === "/metrics") {
    res.writeHead(200, { "content-type": "text/plain; version=0.0.4" });
    return res.end(prometheus());
  }

  if (path === "/openapi.yaml") {
    res.writeHead(200, { "content-type": "application/yaml", "access-control-allow-origin": config.corsOrigin });
    return res.end(specYaml);
  }
  if (path === "/docs") {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    return res.end(docsHtml);
  }
  if (path === "/v1/alerts" && authorized(req)) return send(res, 200, { alerts: alerter.recent(50) });

  if (path === "/pubkey") return send(res, 200, { algorithm: "ed25519", publicKey: getPublicKey() });

  if (rateLimited(ip)) return send(res, 429, { error: "rate_limited" }, { "retry-after": "60" });
  if (!authorized(req)) return send(res, 401, { error: "unauthorized" });

  if (path === "/" || path === "/v1") {
    return send(res, 200, {
      service: "oracle-price-feed",
      version: "1.0.0",
      symbols: config.symbols,
      pollIntervalMs: config.pollIntervalMs,
      endpoints: [
        "GET /health",
        "GET /metrics",
        "GET /pubkey",
        "GET /v1/prices",
        "GET /v1/price/:symbol   (e.g. /v1/price/BTC-USD)",
        "GET /v1/history/:symbol",
      ],
    });
  }

  if (path === "/v1/prices") return send(res, 200, { prices: engine.all(), timestamp: Date.now() });

  const priceMatch = path.match(/^\/v1\/price\/([A-Za-z0-9]+)[-/]?([A-Za-z0-9]*)$/);
  if (priceMatch) {
    const symbol = `${priceMatch[1]}/${priceMatch[2] || "USD"}`.toUpperCase();
    const feed = engine.get(symbol);
    if (!feed) return send(res, 404, { error: "unknown_symbol", symbol, supported: config.symbols });
    return send(res, feed.price == null ? 503 : 200, feed);
  }

  const histMatch = path.match(/^\/v1\/history\/([A-Za-z0-9]+)[-/]?([A-Za-z0-9]*)$/);
  if (histMatch) {
    const symbol = `${histMatch[1]}/${histMatch[2] || "USD"}`.toUpperCase();
    const points = engine.getHistory(symbol);
    if (!points.length) return send(res, 404, { error: "no_history", symbol });
    return send(res, 200, { symbol, points });
  }

  return send(res, 404, { error: "not_found", path });
});

server.listen(config.port, config.host, () => {
  console.log(`[oracle] listening on http://${config.host}:${config.port}`);
  console.log(`[oracle] feeds: ${config.symbols.join(", ")} @ ${config.pollIntervalMs}ms`);
});

for (const sig of ["SIGINT", "SIGTERM"]) {
  process.on(sig, () => {
    console.log(`[oracle] ${sig} received, shutting down`);
    engine.stop();
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 5000).unref();
  });
}
