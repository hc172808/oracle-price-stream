#!/usr/bin/env node
// Oracle Price Feed server — zero-dependency Node HTTP API.

import http from "node:http";
import { config } from "./config.js";
import { FeedEngine } from "./feed.js";
import { loadSources } from "./sources.js";
import { readFileSync } from "node:fs";
import { Alerter } from "./alerts.js";
import { initSigner, getPublicKey } from "./signer.js";
import { CustomerStore, safeEqual } from "./customers.js";

initSigner(config.signingKeyPath);

const alerter = new Alerter(config);
const engine = new FeedEngine(config, alerter, await loadSources(config.extraSources));
const specYaml = (() => {
  try {
    return readFileSync(new URL("../openapi.yaml", import.meta.url), "utf8");
  } catch {
    return "";
  }
})();
const docsHtml = `<!doctype html><html><head><title>Oracle API</title><link rel="stylesheet" href="https://unpkg.com/swagger-ui-dist@5/swagger-ui.css"></head><body><div id="ui"></div><script src="https://unpkg.com/swagger-ui-dist@5/swagger-ui-bundle.js"></script><script>SwaggerUIBundle({url:"/openapi.yaml",dom_id:"#ui"})</script></body></html>`;
engine.start();

const customers = new CustomerStore(config.customersPath);
setInterval(() => {
  try {
    customers.flush();
  } catch (e) {
    console.error("[oracle] usage save failed", e.message);
  }
}, 30_000).unref();
process.on("SIGHUP", () => {
  try {
    customers.flush();
    customers.reload();
    console.log(`[oracle] reloaded ${customers.count} customers`);
  } catch (e) {
    console.error("[oracle] reload failed", e.message);
  }
});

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
    // Browsers preflight every PATCH/DELETE/POST carrying Authorization, so the
    // methods list is required for the admin console to reach /admin/*.
    "access-control-allow-methods": "GET,POST,PATCH,DELETE,OPTIONS",
    "access-control-allow-headers": "content-type,x-api-key,authorization",
    "access-control-max-age": "600",
    "cache-control": "no-store",
    ...extraHeaders,
  });
  res.end(payload);
}

const apiKeyOf = (req, url) => req.headers["x-api-key"] || url.searchParams.get("api_key") || "";

// Returns { kind: "customer"|"legacy"|"anonymous", customer? } or null when the key is invalid/missing.
function identify(req, url) {
  const key = apiKeyOf(req, url);
  if (key) {
    const c = customers.lookup(key);
    if (c) return { kind: "customer", customer: c };
    if (config.apiKeys.some((k) => safeEqual(k, key))) return { kind: "legacy" };
    return null;
  }
  if (config.requireApiKey || config.apiKeys.length) return null;
  return { kind: "anonymous" };
}
// Alerts are operator data: admin token or a legacy operator key (or open when the feed is fully public).
const authorized = (req) => {
  const u = new URL(req.url, "http://x");
  const tok = (req.headers.authorization || "").replace(/^Bearer\s+/i, "");
  if (config.adminToken && safeEqual(tok, config.adminToken)) return true;
  const id = identify(req, u);
  return id?.kind === "legacy" || (id?.kind === "anonymous" && !customers.count);
};

function readJson(req) {
  return new Promise((resolve, reject) => {
    let b = "";
    req.on("data", (d) => {
      b += d;
      if (b.length > 65536) {
        reject(new Error("body_too_large"));
        req.destroy();
      }
    });
    req.on("end", () => {
      try {
        resolve(b ? JSON.parse(b) : {});
      } catch {
        reject(new Error("invalid_json"));
      }
    });
  });
}

async function admin(req, res, path) {
  if (!config.adminToken) return send(res, 404, { error: "not_found" });
  const tok = (req.headers.authorization || "").replace(/^Bearer\s+/i, "");
  if (!safeEqual(tok, config.adminToken)) return send(res, 401, { error: "unauthorized" });
  const parts = path.split("/").slice(2); // ["customers", id?, "keys"?, keyId?]
  if (parts[0] !== "customers") return send(res, 404, { error: "not_found" });
  const [, id, sub, keyId] = parts;
  try {
    if (!id && req.method === "GET") return send(res, 200, { customers: customers.list() });
    if (!id && req.method === "POST") return send(res, 201, customers.create(await readJson(req)));
    if (!customers.find(id)) return send(res, 404, { error: "customer_not_found" });
    if (!sub && req.method === "GET")
      return send(res, 200, {
        ...customers.public(customers.find(id)),
        ...customers.usage(customers.find(id)),
      });
    if (!sub && req.method === "PATCH")
      return send(res, 200, customers.update(id, await readJson(req)));
    if (!sub && req.method === "DELETE") return send(res, 200, { deleted: customers.remove(id) });
    if (sub === "keys" && !keyId && req.method === "POST")
      return send(res, 201, customers.issueKey(id, (await readJson(req)).label));
    if (sub === "keys" && keyId && req.method === "DELETE")
      return send(res, 200, { revoked: customers.revokeKey(id, keyId) });
    return send(res, 405, { error: "method_not_allowed" });
  } catch (e) {
    return send(res, 400, { error: e.message });
  }
}

const WINDOW_UNITS = { s: 1000, m: 60000, h: 3600000 };
function parseWindow(raw) {
  const m = /^(\d{1,6})([smh])$/.exec(String(raw).trim());
  if (!m) return null;
  const ms = Number(m[1]) * WINDOW_UNITS[m[2]];
  return ms >= 10000 && ms <= 86400000 ? ms : null;
}

const symbolFromPath = (path) => {
  const m = path.match(/^\/v1\/(?:price|history|twap)\/([A-Za-z0-9]+)[-/]?([A-Za-z0-9]*)$/);
  return m ? `${m[1]}/${m[2] || "USD"}`.toUpperCase() : null;
};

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
    lines.push(`oracle_source_rejected_total{source="${id}"} ${h.rejected}`);
    lines.push(`oracle_source_reputation{source="${id}"} ${h.reputation}`);
    lines.push(`oracle_source_effective_weight{source="${id}"} ${engine.effectiveWeight(id)}`);
    if (h.lastLatencyMs != null)
      lines.push(`oracle_source_latency_ms{source="${id}"} ${h.lastLatencyMs}`);
  }
  return lines.join("\n") + "\n";
}

const server = http.createServer(async (req, res) => {
  const ip = (
    req.headers["x-forwarded-for"]?.split(",")[0] ||
    req.socket.remoteAddress ||
    "?"
  ).trim();
  const url = new URL(req.url, `http://${req.headers.host || "localhost"}`);
  const path = url.pathname.replace(/\/+$/, "") || "/";

  if (req.method === "OPTIONS") return send(res, 204, {});

  if (path === "/health" || path === "/healthz") return send(res, 200, engine.health());

  if (path === "/metrics") {
    res.writeHead(200, { "content-type": "text/plain; version=0.0.4" });
    return res.end(prometheus());
  }

  if (path === "/openapi.yaml") {
    res.writeHead(200, {
      "content-type": "application/yaml",
      "access-control-allow-origin": config.corsOrigin,
    });
    return res.end(specYaml);
  }
  if (path === "/docs") {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    return res.end(docsHtml);
  }
  if (path === "/v1/alerts" && authorized(req))
    return send(res, 200, { alerts: alerter.recent(50) });

  if (path === "/pubkey")
    return send(res, 200, { algorithm: "ed25519", publicKey: getPublicKey() });

  if (path.startsWith("/admin/")) return admin(req, res, path);

  const who = identify(req, url);
  if (!who) return send(res, 401, { error: "unauthorized" });
  let quotaHeaders = {};
  if (who.kind === "customer") {
    const r = customers.consume(who.customer, symbolFromPath(path));
    if (!r.ok)
      return send(
        res,
        r.status,
        { error: r.reason },
        { ...r.headers, ...(r.retryAfter ? { "retry-after": String(r.retryAfter) } : {}) },
      );
    quotaHeaders = r.headers;
  } else if (rateLimited(ip))
    return send(res, 429, { error: "rate_limited" }, { "retry-after": "60" });
  const reply = (status, body) => send(res, status, body, quotaHeaders);

  if (path === "/v1/usage") {
    if (who.kind !== "customer") return reply(400, { error: "usage_requires_customer_key" });
    return reply(200, customers.usage(who.customer));
  }

  if (path === "/" || path === "/v1") {
    return reply(200, {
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
        "GET /v1/twap/:symbol?window=5m",
        "GET /v1/usage           (customer keys)",
      ],
    });
  }

  if (path === "/v1/prices") return reply(200, { prices: engine.all(), timestamp: Date.now() });

  const priceMatch = path.match(/^\/v1\/price\/([A-Za-z0-9]+)[-/]?([A-Za-z0-9]*)$/);
  if (priceMatch) {
    const symbol = `${priceMatch[1]}/${priceMatch[2] || "USD"}`.toUpperCase();
    const feed = engine.get(symbol);
    if (!feed) return reply(404, { error: "unknown_symbol", symbol, supported: config.symbols });
    return reply(feed.price == null ? 503 : 200, feed);
  }

  const histMatch = path.match(/^\/v1\/history\/([A-Za-z0-9]+)[-/]?([A-Za-z0-9]*)$/);
  if (histMatch) {
    const symbol = `${histMatch[1]}/${histMatch[2] || "USD"}`.toUpperCase();
    const points = engine.getHistory(symbol);
    if (!points.length) return reply(404, { error: "no_history", symbol });
    return reply(200, { symbol, points });
  }

  const twapMatch = path.match(/^\/v1\/twap\/([A-Za-z0-9]+)[-/]?([A-Za-z0-9]*)$/);
  if (twapMatch) {
    const symbol = `${twapMatch[1]}/${twapMatch[2] || "USD"}`.toUpperCase();
    if (!config.symbols.includes(symbol))
      return reply(404, { error: "unknown_symbol", symbol, supported: config.symbols });
    const windowMs = parseWindow(url.searchParams.get("window") ?? "5m");
    if (windowMs == null)
      return reply(400, { error: "invalid_window", allowed: "10s to 24h, e.g. 30s, 5m, 1h" });
    const result = engine.getTwap(symbol, windowMs);
    if (!result) return reply(404, { error: "no_history", symbol });
    return reply(200, result);
  }

  return reply(404, { error: "not_found", path });
});

server.listen(config.port, config.host, () => {
  console.log(`[oracle] listening on http://${config.host}:${config.port}`);
  console.log(`[oracle] feeds: ${config.symbols.join(", ")} @ ${config.pollIntervalMs}ms`);
});

for (const sig of ["SIGINT", "SIGTERM"]) {
  process.on(sig, () => {
    console.log(`[oracle] ${sig} received, shutting down`);
    engine.stop();
    try {
      customers.flush();
    } catch {}
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 5000).unref();
  });
}
