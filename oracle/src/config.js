const int = (v, d) => (v == null || v === "" ? d : Number(v));

export const config = {
  port: int(process.env.PORT, 8787),
  host: process.env.HOST || "127.0.0.1",
  symbols: (process.env.SYMBOLS || "BTC/USD,ETH/USD,SOL/USD")
    .split(",")
    .map((s) => s.trim().toUpperCase())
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
  apiKeys: (process.env.API_KEYS || "").split(",").map((s) => s.trim()).filter(Boolean),
  rateLimitPerMin: int(process.env.RATE_LIMIT_PER_MIN, 120),
  signingKeyPath: process.env.SIGNING_KEY_PATH || "/var/lib/oracle-feed/ed25519.pem",
  customersPath: process.env.CUSTOMERS_PATH || "/var/lib/oracle-feed/customers.json",
  adminToken: process.env.ADMIN_TOKEN || "",
  requireApiKey: /^(1|true|yes)$/i.test(process.env.REQUIRE_API_KEY || ""),
  corsOrigin: process.env.CORS_ORIGIN || "*",
  alertWebhookUrl: process.env.ALERT_WEBHOOK_URL || "",
  alertEmailTo: (process.env.ALERT_EMAIL_TO || "").split(",").map((s) => s.trim()).filter(Boolean),
  alertEmailFrom: process.env.ALERT_EMAIL_FROM || "oracle@localhost",
  alertMinIntervalMs: int(process.env.ALERT_MIN_INTERVAL_MS, 300000),
  alertRejectRatio: Number(process.env.ALERT_REJECT_RATIO || 0.4),
  smtpHost: process.env.SMTP_HOST || "",
  smtpPort: int(process.env.SMTP_PORT, 587),
  smtpUser: process.env.SMTP_USER || "",
  smtpPass: process.env.SMTP_PASS || "",
};
