// Feed engine: polls every source on an interval, aggregates, keeps history.

import { sources, servesClass, inferAssetClass, ASSET_LABELS } from "./sources.js";
import { aggregate, twap } from "./aggregate.js";
import { signPayload } from "./signer.js";
import { HistoryStore } from "./history.js";

export class FeedEngine {
  constructor(config, alerter = null, srcs = sources) {
    this.config = config;
    this.alerter = alerter;
    this.sources = srcs;
    this.rejectStats = new Map(); // symbol -> {rounds, rejected}
    this.state = new Map(); // symbol -> latest report
    this.historyStore = new HistoryStore(config.historyPath, config.symbols, config.historySize);
    this.history = this.historyStore.points; // restored history is not a fresh signed report
    this.sourceHealth = new Map(); // sourceId -> {ok, fail, lastError, lastLatencyMs}
    this.round = 0;
    this.timer = null;
    for (const s of srcs) {
      this.sourceHealth.set(s.id, {
        ok: 0,
        fail: 0,
        rejected: 0,
        lastError: null,
        lastLatencyMs: null,
        reputation: 1,
        weight: this.#weightOf(s),
        assetClasses: s.assetClasses ?? ["crypto"],
      });
    }
  }

  #weightOf(source) {
    return this.config.sourceWeights?.[source.id] ?? source.weight ?? 1;
  }

  // EWMA of per-round outcomes: 1 when accepted, 0 when failing or rejected as an
  // outlier. The floor keeps a recovering venue in the pool so it can earn trust back.
  #score(health, outcome) {
    const alpha = this.config.reputationAlpha ?? 0.1;
    health.reputation = Number((health.reputation * (1 - alpha) + outcome * alpha).toFixed(6));
  }

  effectiveWeight(sourceId) {
    const health = this.sourceHealth.get(sourceId);
    if (!health) return 0;
    return health.weight * Math.max(this.config.reputationFloor ?? 0.1, health.reputation);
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

  assetClassOf(symbol) {
    return this.config.assetClasses?.[symbol] ?? inferAssetClass(symbol);
  }

  #minSourcesFor(assetClass) {
    return assetClass === "crypto"
      ? this.config.minSources
      : (this.config.minSourcesByClass?.[assetClass] ?? this.config.minSources);
  }

  #classFields(symbol) {
    const assetClass = this.assetClassOf(symbol);
    return { assetClass, assetType: ASSET_LABELS[assetClass] };
  }

  async pollSymbol(symbol) {
    const assetClass = this.assetClassOf(symbol);
    const results = await Promise.all(
      this.sources
        .filter((s) => servesClass(s, assetClass))
        .map(async (s) => {
          const started = Date.now();
          const health = this.sourceHealth.get(s.id);
          try {
            const result = await s.fetchPrice(symbol, { assetClass });
            health.lastLatencyMs = Date.now() - started;
            const { price, volume = null } =
              typeof result === "number" ? { price: result } : (result ?? {});
            if (price == null) throw new Error("no price");
            health.ok += 1;
            return { source: s.id, price, volume, weight: this.effectiveWeight(s.id) };
          } catch (err) {
            health.fail += 1;
            health.lastError = String(err?.message || err);
            this.#score(health, 0);
            return { source: s.id, price: null, error: health.lastError };
          }
        }),
    );

    const agg = aggregate(results, {
      minSources: this.#minSourcesFor(assetClass),
      maxDeviationPct: this.config.maxDeviationPct,
      method: this.config.aggregation,
    });

    const rejectedIds = new Set(agg.rejected ?? []);
    for (const r of results) {
      if (r.price == null) continue;
      const health = this.sourceHealth.get(r.source);
      if (rejectedIds.has(r.source)) health.rejected += 1;
      // Rounds without quorum say nothing about which venue was wrong.
      if (agg.price != null) this.#score(health, rejectedIds.has(r.source) ? 0 : 1);
    }

    const previous = this.state.get(symbol);
    const ts = Date.now();

    if (agg.price == null) {
      if (previous) {
        this.state.set(symbol, {
          ...previous,
          stale: true,
          lastAttemptAt: ts,
          lastError: agg.reason,
        });
      } else {
        this.state.set(symbol, {
          symbol,
          ...this.#classFields(symbol),
          price: null,
          stale: true,
          lastAttemptAt: ts,
          lastError: agg.reason,
        });
      }
      this.#alert(`stale:${symbol}`, "critical", `${symbol} feed has no valid price`, {
        reason: agg.reason,
      });
      return;
    }

    // Outlier rate over the last 20 rounds
    const rs = this.rejectStats.get(symbol) ?? { rounds: 0, rejected: 0 };
    rs.rounds += 1;
    rs.rejected += agg.rejected?.length ? 1 : 0;
    if (rs.rounds >= 20) {
      if (rs.rejected / rs.rounds > this.config.alertRejectRatio)
        this.#alert(
          `outliers:${symbol}`,
          "warning",
          `${symbol} outlier rejection rate ${Math.round((rs.rejected / rs.rounds) * 100)}%`,
          { rejected: agg.rejected },
        );
      rs.rounds = 0;
      rs.rejected = 0;
    }
    this.rejectStats.set(symbol, rs);

    // Circuit breaker: refuse a jump larger than the configured deviation limit
    // unless it persists for two consecutive rounds.
    if (previous?.price) {
      const jumpPct = Math.abs((agg.price - previous.price) / previous.price) * 100;
      if (jumpPct > this.config.maxJumpPct && !previous.pendingJump) {
        this.state.set(symbol, {
          ...previous,
          pendingJump: true,
          lastAttemptAt: ts,
          lastError: "jump_guard",
        });
        console.warn(`[feed] ${symbol} jump ${jumpPct.toFixed(2)}% held for confirmation`);
        this.#alert(
          `breaker:${symbol}`,
          "critical",
          `${symbol} circuit breaker tripped (${jumpPct.toFixed(2)}% jump)`,
          { previous: previous.price, candidate: agg.price },
        );
        return;
      }
    }

    const body = {
      symbol,
      assetClass,
      price: Number(agg.price.toFixed(8)),
      decimals: 8,
      method: agg.method,
      confidence: Number((agg.confidence ?? 0).toFixed(4)),
      spreadPct: Number((agg.spreadPct ?? 0).toFixed(4)),
      sources: agg.used,
      rejected: agg.rejected,
      round: ++this.round,
      timestamp: ts,
    };

    const report = {
      ...body,
      assetType: ASSET_LABELS[assetClass],
      pendingJump: false,
      stale: false,
      signature: signPayload(body),
    };
    this.state.set(symbol, report);

    try {
      this.historyStore.append(symbol, { ts, price: body.price });
    } catch (err) {
      console.error("[feed] history save failed", err.message);
      this.#alert("history:storage", "critical", "Price history could not be saved", {
        reason: err.message,
      });
    }
  }

  async pollAll() {
    await Promise.all(this.config.symbols.map((s) => this.pollSymbol(s)));
    for (const f of this.all()) {
      if (f.stale && f.price != null)
        this.#alert(
          `stale:${f.symbol}`,
          "warning",
          `${f.symbol} feed is stale (${Math.round(f.ageMs / 1000)}s old)`,
          { ageMs: f.ageMs },
        );
    }
  }

  #alert(key, severity, title, detail) {
    this.alerter?.notify({ key, severity, title, detail });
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

  /** Signed TWAP over the trailing window, or null without enough history. */
  getTwap(symbol, windowMs, now = Date.now()) {
    const from = now - windowMs;
    const result = twap(this.getHistory(symbol), from, now);
    if (!result || result.coveredMs === 0) return null;
    const body = {
      symbol,
      twap: Number(result.price.toFixed(8)),
      decimals: 8,
      windowMs,
      from,
      to: now,
      coveragePct: Number(((result.coveredMs / windowMs) * 100).toFixed(2)),
      samples: result.samples,
    };
    return { ...body, signature: signPayload(body) };
  }

  health() {
    const feeds = this.all();
    const healthy = feeds.filter((f) => f.price != null && !f.stale).length;
    return {
      status:
        healthy === this.config.symbols.length && !this.historyStore.lastError
          ? "healthy"
          : healthy > 0
            ? "degraded"
            : "down",
      historyPersistence: this.historyStore.health(),
      feeds: this.config.symbols.length,
      healthyFeeds: healthy,
      round: this.round,
      sources: Object.fromEntries(this.sourceHealth),
      uptimeSec: Math.floor(process.uptime()),
    };
  }
}
