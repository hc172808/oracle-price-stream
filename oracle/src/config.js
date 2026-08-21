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
  historySize: int(process.env.HISTORY_SIZE, 720),
  apiKeys: (process.env.API_KEYS || "").split(",").map((s) => s.trim()).filter(Boolean),
  rateLimitPerMin: int(process.env.RATE_LIMIT_PER_MIN, 120),
  signingKeyPath: process.env.SIGNING_KEY_PATH || "/var/lib/oracle-feed/ed25519.pem",
  corsOrigin: process.env.CORS_ORIGIN || "*",
};
