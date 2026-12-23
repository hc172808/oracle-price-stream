import { ASSET_CLASSES, inferAssetClass } from "./sources.js";

const int = (v, d) => (v == null || v === "" ? d : Number(v));

// SYMBOLS entries are "BASE/QUOTE" with an optional ":class" tag, e.g. "AAPL/USD:equity".
export function parseSymbols(raw) {
  const entries = [];
  for (const item of raw
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)) {
    const [sym, tag] = item.split(":");
    const symbol = sym.trim().toUpperCase();
    if (!/^[A-Z0-9.]{1,15}\/[A-Z0-9]{1,10}$/.test(symbol))
      throw new Error(`invalid symbol "${item}" in SYMBOLS`);
    const assetClass = tag ? tag.trim().toLowerCase() : inferAssetClass(symbol);
    if (!ASSET_CLASSES.includes(assetClass))
      throw new Error(
        `unknown asset class "${tag}" for ${symbol}; use ${ASSET_CLASSES.join(", ")}`,
      );
    if (entries.some((e) => e.symbol === symbol))
      throw new Error(`duplicate symbol ${symbol} in SYMBOLS`);
    entries.push({ symbol, assetClass });
  }
  return entries;
}

const symbolEntries = parseSymbols(process.env.SYMBOLS || "BTC/USD,ETH/USD,SOL/USD");

export const config = {
  port: int(process.env.PORT, 8787),
  host: process.env.HOST || "127.0.0.1",
  symbols: symbolEntries.map((e) => e.symbol),
  assetClasses: Object.fromEntries(symbolEntries.map((e) => [e.symbol, e.assetClass])),
  minSourcesByClass: Object.fromEntries(
    ASSET_CLASSES.filter((c) => c !== "crypto").map((c) => [
      c,
      int(process.env[`MIN_SOURCES_${c.toUpperCase()}`], 2),
    ]),
  ),
  extraSources: (process.env.EXTRA_SOURCES || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean),
  pollIntervalMs: int(process.env.POLL_INTERVAL_MS, 10000),
  stalenessMs: int(process.env.STALENESS_MS, 60000),
  minSources: int(process.env.MIN_SOURCES, 3),
  maxDeviationPct: int(process.env.MAX_DEVIATION_PCT, 5),
  maxJumpPct: int(process.env.MAX_JUMP_PCT, 10),
  aggregation: /^vwap$/i.test(process.env.AGGREGATION || "") ? "vwap" : "median",
  sourceWeights: Object.fromEntries(
    (process.env.SOURCE_WEIGHTS || "")
      .split(",")
      .map((s) => s.trim().split(":"))
      .filter(([id, w]) => id && Number.isFinite(Number(w)) && Number(w) >= 0)
      .map(([id, w]) => [id.toLowerCase(), Number(w)]),
  ),
  reputationAlpha: Number(process.env.REPUTATION_ALPHA || 0.1),
  reputationFloor: Number(process.env.REPUTATION_FLOOR || 0.1),
  historySize: int(process.env.HISTORY_SIZE, 720),
  historyPath: process.env.HISTORY_PATH || "/var/lib/oracle-feed/history.json",
  apiKeys: (process.env.API_KEYS || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean),
  rateLimitPerMin: int(process.env.RATE_LIMIT_PER_MIN, 120),
  signingKeyPath: process.env.SIGNING_KEY_PATH || "/var/lib/oracle-feed/ed25519.pem",
  customersPath: process.env.CUSTOMERS_PATH || "/var/lib/oracle-feed/customers.json",
  adminToken: process.env.ADMIN_TOKEN || "",
  requireApiKey: /^(1|true|yes)$/i.test(process.env.REQUIRE_API_KEY || ""),
  corsOrigin: process.env.CORS_ORIGIN || "*",
  alertWebhookUrl: process.env.ALERT_WEBHOOK_URL || "",
  alertEmailTo: (process.env.ALERT_EMAIL_TO || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean),
  alertEmailFrom: process.env.ALERT_EMAIL_FROM || "oracle@localhost",
  alertMinIntervalMs: int(process.env.ALERT_MIN_INTERVAL_MS, 300000),
  alertRejectRatio: Number(process.env.ALERT_REJECT_RATIO || 0.4),
  smtpHost: process.env.SMTP_HOST || "",
  smtpPort: int(process.env.SMTP_PORT, 587),
  smtpUser: process.env.SMTP_USER || "",
  smtpPass: process.env.SMTP_PASS || "",
};
