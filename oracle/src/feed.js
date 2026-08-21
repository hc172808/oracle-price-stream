// Feed engine: polls every source on an interval, aggregates, keeps history.

import { sources } from "./sources.js";
import { aggregate } from "./aggregate.js";
import { signPayload } from "./signer.js";

export class FeedEngine {
  constructor(config) {
    this.config = config;
    this.state = new Map(); // symbol -> latest report
    this.history = new Map(); // symbol -> [{ts, price}]
    this.sourceHealth = new Map(); // sourceId -> {ok, fail, lastError, lastLatencyMs}
    this.round = 0;
    this.timer = null;
    for (const s of sources) this.sourceHealth.set(s.id, { ok: 0, fail: 0, lastError: null, lastLatencyMs: null });
  }

  start() {
    if (this.timer) return;
    const tick = () => this.pollAll().catch((e) => console.error("[feed] poll error", e));
    tick();
    this.timer = setInterval(tick, this.config.pollIntervalMs);
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  async pollSymbol(symbol) {
    const results = await Promise.all(
      sources.map(async (s) => {
        const started = Date.now();
        const health = this.sourceHealth.get(s.id);
        try {
          const price = await s.fetchPrice(symbol);
          health.lastLatencyMs = Date.now() - started;
          if (price == null) throw new Error("no price");
          health.ok += 1;
          return { source: s.id, price };
        } catch (err) {
          health.fail += 1;
          health.lastError = String(err?.message || err);
          return { source: s.id, price: null, error: health.lastError };
        }
      }),
    );

    const agg = aggregate(results, {
      minSources: this.config.minSources,
      maxDeviationPct: this.config.maxDeviationPct,
    });

    const previous = this.state.get(symbol);
    const ts = Date.now();

    if (agg.price == null) {
      if (previous) {
        this.state.set(symbol, { ...previous, stale: true, lastAttemptAt: ts, lastError: agg.reason });
      } else {
        this.state.set(symbol, { symbol, price: null, stale: true, lastAttemptAt: ts, lastError: agg.reason });
      }
      return;
    }

    // Circuit breaker: refuse a jump larger than the configured deviation limit
    // unless it persists for two consecutive rounds.
    if (previous?.price) {
      const jumpPct = Math.abs((agg.price - previous.price) / previous.price) * 100;
      if (jumpPct > this.config.maxJumpPct && !previous.pendingJump) {
        this.state.set(symbol, { ...previous, pendingJump: true, lastAttemptAt: ts, lastError: "jump_guard" });
        console.warn(`[feed] ${symbol} jump ${jumpPct.toFixed(2)}% held for confirmation`);
        return;
      }
    }

    const body = {
      symbol,
      price: Number(agg.price.toFixed(8)),
      decimals: 8,
      confidence: Number((agg.confidence ?? 0).toFixed(4)),
      spreadPct: Number((agg.spreadPct ?? 0).toFixed(4)),
      sources: agg.used,
      rejected: agg.rejected,
      round: ++this.round,
      timestamp: ts,
    };

    const report = { ...body, pendingJump: false, stale: false, signature: signPayload(body) };
    this.state.set(symbol, report);

    const hist = this.history.get(symbol) ?? [];
    hist.push({ ts, price: body.price });
    while (hist.length > this.config.historySize) hist.shift();
    this.history.set(symbol, hist);
  }

  async pollAll() {
    await Promise.all(this.config.symbols.map((s) => this.pollSymbol(s)));
  }

  get(symbol) {
    const r = this.state.get(symbol);
    if (!r) return null;
    const age = Date.now() - (r.timestamp ?? r.lastAttemptAt ?? 0);
    return { ...r, ageMs: age, stale: r.stale || age > this.config.stalenessMs };
  }

  all() {
    return this.config.symbols.map((s) => this.get(s)).filter(Boolean);
  }

  getHistory(symbol) {
    return this.history.get(symbol) ?? [];
  }

  health() {
    const feeds = this.all();
    const healthy = feeds.filter((f) => f.price != null && !f.stale).length;
    return {
      status: healthy === this.config.symbols.length ? "healthy" : healthy > 0 ? "degraded" : "down",
      feeds: this.config.symbols.length,
      healthyFeeds: healthy,
      round: this.round,
      sources: Object.fromEntries(this.sourceHealth),
      uptimeSec: Math.floor(process.uptime()),
    };
  }
}
