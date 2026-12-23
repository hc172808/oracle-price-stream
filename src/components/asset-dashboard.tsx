import { useCallback, useEffect, useRef, useState } from "react";
import {
  Activity,
  ChartLine,
  ChevronDown,
  ChevronUp,
  CircleDollarSign,
  Download,
  RefreshCw,
  Search,
  ShieldCheck,
  XCircle,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { assetIdentity, filterAssets, formatPrice, type Feed } from "@/lib/assets";
import {
  historyCsv,
  historyStats,
  historyWindow,
  parseHistory,
  type HistoryPoint,
  type HistoryWindow,
} from "@/lib/price-history";

const DEFAULT_ORACLE_URL = "http://localhost:8787";

function browserOracleUrl(): string {
  if (typeof window === "undefined") return DEFAULT_ORACLE_URL;
  const { hostname, port, protocol, origin } = window.location;
  const loopback = ["localhost", "127.0.0.1", "[::1]", "::1"].includes(hostname);
  // Vite's dev server needs to reach the local oracle directly; when served on
  // 80/443 (nginx) the API is proxied on the same origin.
  if (loopback && port && !["80", "443"].includes(port)) {
    return `${protocol}//${hostname}:8787`;
  }
  return origin;
}

function parseFeeds(value: unknown): Feed[] {
  if (!value || typeof value !== "object" || !("prices" in value) || !Array.isArray(value.prices)) {
    throw new Error("The server did not return an oracle price list.");
  }
  return value.prices.map((item: unknown) => {
    if (
      !item ||
      typeof item !== "object" ||
      !("symbol" in item) ||
      typeof item.symbol !== "string" ||
      !("price" in item) ||
      (item.price !== null && (typeof item.price !== "number" || !Number.isFinite(item.price)))
    ) {
      throw new Error("The server returned an invalid asset report.");
    }
    return item as Feed;
  });
}

function historyError(status: number) {
  if ([401, 403].includes(status))
    return "Access denied. Check your customer API key and allowed assets.";
  if (status === 429) return "Request limit reached. Try again later or check your customer plan.";
  return `The oracle returned an error (${status}) while loading history.`;
}

function TrendChart({ points, symbol }: { points: HistoryPoint[]; symbol: string }) {
  if (!points.length) return null;
  const width = 720;
  const height = 180;
  const padding = 14;
  const prices = points.map((point) => point.price);
  const low = Math.min(...prices);
  const high = Math.max(...prices);
  const range = high - low;
  const coordinates = points.map((point, index) => {
    const x =
      points.length === 1
        ? width / 2
        : padding + (index / (points.length - 1)) * (width - padding * 2);
    const y =
      range === 0 ? height / 2 : padding + ((high - point.price) / range) * (height - padding * 2);
    return { x, y };
  });
  const polyline = coordinates.map(({ x, y }) => `${x},${y}`).join(" ");
  const last = coordinates.at(-1);

  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      preserveAspectRatio="none"
      className="h-40 w-full"
      role="img"
      aria-label={`${symbol} price trend from ${new Date(points[0]?.ts ?? 0).toISOString()} to ${new Date(points.at(-1)?.ts ?? 0).toISOString()}`}
    >
      {[0.25, 0.5, 0.75].map((position) => (
        <line
          key={position}
          x1="0"
          x2={width}
          y1={height * position}
          y2={height * position}
          stroke="var(--color-grid)"
          strokeWidth="1"
          vectorEffect="non-scaling-stroke"
        />
      ))}
      {points.length > 1 && (
        <polyline
          points={polyline}
          fill="none"
          stroke="var(--color-primary)"
          strokeWidth="2.5"
          strokeLinejoin="round"
          strokeLinecap="round"
          vectorEffect="non-scaling-stroke"
        />
      )}
      {last && (
        <circle
          cx={last.x}
          cy={last.y}
          r="5"
          fill="var(--color-primary)"
          stroke="var(--color-card)"
          strokeWidth="2"
          vectorEffect="non-scaling-stroke"
        />
      )}
    </svg>
  );
}

function AssetTrend({ feed, baseUrl, apiKey }: { feed: Feed; baseUrl: string; apiKey: string }) {
  const [points, setPoints] = useState<HistoryPoint[]>([]);
  const [window, setWindow] = useState<HistoryWindow>("1h");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const request = useRef<AbortController | null>(null);
  const identity = assetIdentity(feed);

  const load = useCallback(async () => {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    const timeout = setTimeout(() => controller.abort(), 15000);
    setLoading(true);
    setError(null);
    try {
      const path = feed.symbol.replace("/", "-");
      const response = await fetch(`${baseUrl}/v1/history/${encodeURIComponent(path)}`, {
        headers: apiKey ? { "x-api-key": apiKey } : {},
        signal: controller.signal,
        cache: "no-store",
      });
      if (response.status === 404) {
        if (request.current === controller) setPoints([]);
        return;
      }
      if (!response.ok) throw new Error(historyError(response.status));
      const next = parseHistory(await response.json());
      if (request.current === controller) setPoints(next);
    } catch (err) {
      if (request.current !== controller) return;
      setError(
        controller.signal.aborted
          ? "The history request took too long. Try again."
          : err instanceof TypeError
            ? "Could not reach the oracle history endpoint. Check its address and CORS settings."
            : err instanceof Error
              ? err.message
              : "Could not load price history.",
      );
    } finally {
      clearTimeout(timeout);
      if (request.current === controller) {
        request.current = null;
        setLoading(false);
      }
    }
  }, [apiKey, baseUrl, feed.symbol]);

  useEffect(() => {
    void load();
    return () => request.current?.abort();
  }, [load]);

  const visible = historyWindow(points, window, Date.now());
  const stats = historyStats(visible);
  const first = visible[0];
  const last = visible.at(-1);

  const download = () => {
    if (!visible.length) return;
    const blob = new Blob([historyCsv(visible)], { type: "text/csv;charset=utf-8" });
    const href = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = href;
    anchor.download = `${feed.symbol.replace("/", "-").toLowerCase()}-${window}-history.csv`;
    anchor.click();
    URL.revokeObjectURL(href);
  };

  return (
    <div
      role="region"
      className="border-t border-border bg-secondary/35 px-4 py-5 sm:px-5"
      aria-label={`${identity.name} recent price trend`}
    >
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 sm:flex sm:flex-wrap sm:justify-between">
        <div className="min-w-0">
          <p className="truncate font-mono text-xs text-primary">SAVED PRICE HISTORY</p>
          <p className="mt-1 text-xs text-muted-foreground">
            Accepted oracle observations, retained across restarts
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void load()}
            disabled={loading}
            aria-label={`Refresh ${identity.name} history`}
          >
            <RefreshCw className={loading ? "animate-spin motion-reduce:animate-none" : ""} />
            <span className="hidden sm:inline">Refresh</span>
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={download}
            disabled={!visible.length}
          >
            <Download />
            <span className="hidden sm:inline">CSV</span>
            <span className="sr-only">Download {identity.name} history as CSV</span>
          </Button>
        </div>
      </div>

      <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
        <div
          className="flex rounded-md border border-border bg-background p-0.5"
          aria-label="History time range"
        >
          {(["15m", "1h", "all"] as const).map((option) => (
            <button
              key={option}
              type="button"
              aria-pressed={window === option}
              onClick={() => setWindow(option)}
              className={`min-h-8 rounded px-3 font-mono text-xs transition-colors ${window === option ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-accent hover:text-foreground"}`}
            >
              {option === "all" ? "All retained" : option}
            </button>
          ))}
        </div>
        <span className="font-mono text-xs text-muted-foreground">
          {visible.length} observation{visible.length === 1 ? "" : "s"}
        </span>
      </div>

      {error && (
        <p role="alert" className="mt-4 flex items-start gap-2 text-sm text-destructive">
          <XCircle className="mt-0.5 size-4 shrink-0" />
          {error}
        </p>
      )}
      {loading && !points.length && (
        <div
          aria-live="polite"
          className="grid h-40 place-items-center text-sm text-muted-foreground"
        >
          Loading saved observations…
        </div>
      )}
      {!loading && !error && !visible.length && (
        <div className="mt-4 grid h-32 place-items-center border border-dashed border-border px-5 text-center text-sm text-muted-foreground">
          No observations in this time range. Choose a longer range or refresh.
        </div>
      )}
      {visible.length > 0 && (
        <>
          <div className="mt-4 overflow-hidden rounded-md border border-border bg-background px-2 py-3">
            <TrendChart points={visible} symbol={feed.symbol} />
          </div>
          <div className="mt-2 flex flex-wrap justify-between gap-2 font-mono text-[11px] text-muted-foreground">
            <span>{first ? new Date(first.ts).toLocaleString() : "—"}</span>
            <span>{last ? new Date(last.ts).toLocaleString() : "—"}</span>
          </div>
          {stats && (
            <dl className="mt-4 grid grid-cols-3 gap-3 border-t border-border pt-4">
              <div>
                <dt className="text-[11px] uppercase tracking-wide text-muted-foreground">Low</dt>
                <dd className="mt-1 break-all font-mono text-sm tabular-nums">
                  {formatPrice({ ...feed, price: stats.low })}
                </dd>
              </div>
              <div>
                <dt className="text-[11px] uppercase tracking-wide text-muted-foreground">High</dt>
                <dd className="mt-1 break-all font-mono text-sm tabular-nums">
                  {formatPrice({ ...feed, price: stats.high })}
                </dd>
              </div>
              <div>
                <dt className="text-[11px] uppercase tracking-wide text-muted-foreground">
                  Change
                </dt>
                <dd
                  className={`mt-1 font-mono text-sm tabular-nums ${stats.changePct > 0 ? "text-signal" : stats.changePct < 0 ? "text-destructive" : ""}`}
                >
                  {stats.changePct >= 0 ? "+" : ""}
                  {stats.changePct.toFixed(2)}%
                </dd>
              </div>
            </dl>
          )}
        </>
      )}
    </div>
  );
}

export function AssetDashboard() {
  const [url, setUrl] = useState(DEFAULT_ORACLE_URL);
  const [urlEdited, setUrlEdited] = useState(false);
  const [apiKey, setApiKey] = useState("");
  const [feeds, setFeeds] = useState<Feed[]>([]);
  const [search, setSearch] = useState("");
  const [type, setType] = useState("all");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [auto, setAuto] = useState(false);
  const [updatedAt, setUpdatedAt] = useState<number | null>(null);
  const [connectedUrl, setConnectedUrl] = useState<string | null>(null);
  const [connectedApiKey, setConnectedApiKey] = useState("");
  const [selected, setSelected] = useState<string | null>(null);
  const request = useRef<AbortController | null>(null);

  const probe = useCallback(async () => {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    const timeout = setTimeout(() => controller.abort(), 15000);
    setLoading(true);
    setError(null);
    try {
      const base = new URL(url.trim());
      if (
        !["http:", "https:"].includes(base.protocol) ||
        base.username ||
        base.password ||
        base.search ||
        base.hash
      ) {
        throw new Error("Enter a base URL without credentials, a query, or a fragment.");
      }
      if (
        apiKey &&
        base.protocol !== "https:" &&
        !["localhost", "127.0.0.1", "[::1]"].includes(base.hostname)
      ) {
        throw new Error("Use an HTTPS address when connecting with a customer key.");
      }
      const endpoint = base.toString().replace(/\/+$/, "");
      const key = apiKey.trim();
      const response = await fetch(`${endpoint}/v1/prices`, {
        headers: key ? { "x-api-key": key } : {},
        signal: controller.signal,
        cache: "no-store",
      });
      if (!response.ok) {
        if ([401, 403].includes(response.status))
          throw new Error("Access denied. Check your customer API key and allowed assets.");
        if (response.status === 429)
          throw new Error("Request limit reached. Try again later or check your customer plan.");
        throw new Error(`The oracle returned an error (${response.status}).`);
      }
      const next = parseFeeds(await response.json());
      if (request.current !== controller) return;
      setFeeds(next);
      setConnectedUrl(endpoint);
      setConnectedApiKey(key);
      setUpdatedAt(Date.now());
      setSelected((current) =>
        current && next.some((feed) => feed.symbol === current) ? current : null,
      );
    } catch (err) {
      if (request.current !== controller) return;
      setError(
        err instanceof TypeError
          ? "Could not reach the oracle. Check its address, HTTPS, and CORS settings."
          : controller.signal.aborted
            ? "The oracle took too long to respond. Try again."
            : err instanceof Error
              ? err.message
              : "Could not load assets.",
      );
      setAuto(false);
    } finally {
      clearTimeout(timeout);
      if (request.current === controller) {
        request.current = null;
        setLoading(false);
      }
    }
  }, [url, apiKey]);

  useEffect(() => () => request.current?.abort(), []);
  useEffect(() => {
    if (!urlEdited) setUrl(browserOracleUrl());
  }, [urlEdited]);
  useEffect(() => {
    if (!auto) return;
    const id = setInterval(() => {
      if (!request.current) void probe();
    }, 10000);
    return () => clearInterval(id);
  }, [auto, probe]);

  const types = [...new Set(feeds.map((feed) => assetIdentity(feed).type))];
  const visible = filterAssets(feeds, search, type);
  const fresh = feeds.filter(
    (feed) => feed.price != null && !feed.stale && !feed.pendingJump,
  ).length;
  const inputClass =
    "h-10 min-w-0 rounded-md border border-input bg-background px-3 text-sm text-foreground outline-none focus-visible:ring-1 focus-visible:ring-ring";

  return (
    <section aria-labelledby="asset-heading" className="mx-auto max-w-5xl px-4 pb-14 pt-8 sm:px-5">
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-end gap-4 sm:flex sm:flex-wrap sm:justify-between">
        <div className="min-w-0">
          <p className="font-mono text-xs text-primary">MARKET OVERVIEW</p>
          <h2 id="asset-heading" className="mt-2 truncate text-2xl font-semibold sm:text-3xl">
            Asset prices
          </h2>
        </div>
        <div
          aria-live="polite"
          className="flex shrink-0 items-center gap-2 font-mono text-[11px] text-muted-foreground sm:text-xs"
        >
          <span
            className={`size-2 shrink-0 rounded-full ${error ? "bg-destructive" : updatedAt ? "bg-signal" : "bg-muted-foreground"}`}
          />
          {error
            ? "Connection error"
            : updatedAt
              ? `Updated ${new Date(updatedAt).toLocaleTimeString()}`
              : "Not connected"}
        </div>
      </div>

      <form
        onSubmit={(event) => {
          event.preventDefault();
          void probe();
        }}
        className="mt-6 grid gap-3 border-y border-border py-5 sm:grid-cols-[minmax(0,1fr)_minmax(0,0.65fr)_auto]"
      >
        <label className="grid gap-2 text-xs text-muted-foreground">
          Oracle URL
          <input
            type="url"
            required
            aria-label="Oracle base URL"
            value={url}
            onChange={(event) => {
              setUrlEdited(true);
              setUrl(event.target.value);
              setAuto(false);
            }}
            className={`${inputClass} font-mono`}
          />
        </label>
        <label className="grid gap-2 text-xs text-muted-foreground">
          Customer API key (optional)
          <input
            type="password"
            autoComplete="off"
            aria-label="Customer API key"
            value={apiKey}
            onChange={(event) => {
              setApiKey(event.target.value);
              setAuto(false);
            }}
            className={inputClass}
          />
        </label>
        <Button type="submit" disabled={loading} className="h-10 self-end">
          <RefreshCw className={loading ? "animate-spin motion-reduce:animate-none" : ""} />
          {loading ? "Connecting…" : "Connect / refresh"}
        </Button>
      </form>
      {error && (
        <p role="alert" className="mt-4 flex items-start gap-2 text-sm text-destructive">
          <XCircle className="mt-0.5 size-4 shrink-0" />
          {error}
          {updatedAt ? " Previously loaded prices remain below; they are not a live update." : ""}
        </p>
      )}

      <div className="grid grid-cols-3 divide-x divide-border border-b border-border py-6">
        {[
          {
            label: "Tracked assets",
            value: updatedAt ? feeds.length : "—",
            icon: CircleDollarSign,
          },
          { label: "Fresh feeds", value: updatedAt ? fresh : "—", icon: ShieldCheck },
          { label: "Asset types", value: updatedAt ? types.length : "—", icon: Activity },
        ].map((stat) => (
          <div key={stat.label} className="min-w-0 px-3 first:pl-0 sm:px-6">
            <div className="flex items-center gap-2 text-[11px] text-muted-foreground sm:text-xs">
              <stat.icon className="hidden size-4 shrink-0 sm:block" />
              {stat.label}
            </div>
            <p className="mt-2 font-mono text-2xl tabular-nums">{stat.value}</p>
          </div>
        ))}
      </div>

      <div className="my-5 grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 sm:flex sm:flex-wrap">
        <div className="relative col-span-2 min-w-0 sm:col-span-1 sm:flex-1 sm:basis-48">
          <Search className="absolute left-3 top-3 size-4 text-muted-foreground" />
          <input
            aria-label="Search assets"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Search assets"
            className={`${inputClass} w-full pl-9`}
          />
        </div>
        <select
          aria-label="Asset type"
          value={type}
          onChange={(event) => setType(event.target.value)}
          className={inputClass}
        >
          <option value="all">All types</option>
          {types.map((item) => (
            <option key={item} value={item}>
              {item}
            </option>
          ))}
        </select>
        <label className="flex h-10 items-center gap-2 text-xs text-muted-foreground">
          <input
            type="checkbox"
            checked={auto}
            disabled={!updatedAt || loading}
            onChange={(event) => setAuto(event.target.checked)}
            className="accent-primary"
          />
          Auto refresh · 10s
        </label>
      </div>

      <div className="overflow-hidden rounded-md border border-border">
        <div className="hidden grid-cols-[2fr_1fr_1.5fr_1fr_1fr] gap-4 border-b border-border bg-secondary px-5 py-3 text-xs text-muted-foreground sm:grid">
          <span>Asset / pair</span>
          <span>Type</span>
          <span className="text-right">Price / value</span>
          <span className="text-right">Sources / confidence</span>
          <span className="text-right">Freshness / trend</span>
        </div>
        {visible.map((feed) => {
          const identity = assetIdentity(feed);
          const state = error
            ? "Unverified"
            : feed.pendingJump
              ? "Held"
              : feed.price == null
                ? "Unavailable"
                : feed.stale
                  ? "Stale"
                  : "Fresh";
          const expanded = selected === feed.symbol;
          const trendId = `trend-${feed.symbol.replace(/[^a-z0-9]/gi, "-")}`;
          return (
            <article
              key={feed.symbol}
              aria-label={`${identity.name} ${feed.symbol}`}
              className="grid grid-cols-2 items-center gap-x-4 gap-y-4 border-b border-border px-4 py-5 last:border-b-0 sm:grid-cols-[2fr_1fr_1.5fr_1fr_1fr] sm:px-5"
            >
              <div className="flex min-w-0 items-center gap-3 sm:order-1">
                <span
                  className="flex size-9 shrink-0 items-center justify-center rounded-full border border-border bg-secondary font-mono text-xs text-primary"
                  aria-hidden="true"
                >
                  {identity.ticker.slice(0, 3)}
                </span>
                <div className="min-w-0">
                  <h3 className="break-words text-sm font-medium">{identity.name}</h3>
                  <p className="mt-1 break-all font-mono text-xs text-muted-foreground">
                    {feed.symbol}
                  </p>
                </div>
              </div>
              <div className="min-w-0 text-right sm:order-3">
                <span className="mb-1 block text-[11px] uppercase tracking-wide text-muted-foreground sm:hidden">
                  Price / value
                </span>
                <p className="break-all font-mono text-base tabular-nums text-primary">
                  {formatPrice(feed)}
                </p>
                <p className="mt-1 text-xs text-muted-foreground">{identity.quote}</p>
              </div>
              <div className="order-3 min-w-0 text-xs sm:order-2">
                <span className="mb-1 block text-[11px] uppercase tracking-wide text-muted-foreground sm:hidden">
                  Asset type
                </span>
                <span className="text-foreground sm:text-muted-foreground">{identity.type}</span>
              </div>
              <div className="order-4 min-w-0 text-right text-xs sm:order-4">
                <span className="mb-1 block text-[11px] uppercase tracking-wide text-muted-foreground sm:hidden">
                  Sources / confidence
                </span>
                <p>{feed.sources?.length ?? 0} sources</p>
                <p className="mt-1 text-muted-foreground">
                  {feed.confidence == null ? (
                    "—"
                  ) : (
                    <>
                      {(feed.confidence * 100).toFixed(1)}%
                      <span className="hidden sm:inline"> confidence</span>
                    </>
                  )}
                </p>
              </div>
              <div className="order-5 col-span-2 min-w-0 text-xs sm:order-5 sm:col-span-1 sm:text-right">
                <span className="mb-1 block text-[11px] uppercase tracking-wide text-muted-foreground sm:hidden">
                  Freshness
                </span>
                <div className="flex items-center justify-between gap-3 sm:block">
                  <span className={state === "Fresh" ? "text-signal" : "text-warn"}>{state}</span>
                  <p className="text-muted-foreground sm:mt-1">
                    {feed.ageMs == null ? "—" : `${Math.round(feed.ageMs / 1000)}s old at refresh`}
                  </p>
                </div>
                {connectedUrl && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    aria-expanded={expanded}
                    aria-controls={trendId}
                    onClick={() => setSelected(expanded ? null : feed.symbol)}
                    className="mt-3 h-8 w-full text-xs sm:mt-2"
                  >
                    <ChartLine />
                    Trend{expanded ? <ChevronUp /> : <ChevronDown />}
                  </Button>
                )}
              </div>
              {expanded && connectedUrl && (
                <div id={trendId} className="order-6 col-span-2 -mx-4 -mb-5 sm:col-span-5 sm:-mx-5">
                  <AssetTrend feed={feed} baseUrl={connectedUrl} apiKey={connectedApiKey} />
                </div>
              )}
            </article>
          );
        })}
        {visible.length === 0 && (
          <div className="flex min-h-48 flex-col items-center justify-center gap-3 px-5 text-center">
            <CircleDollarSign className="size-7 text-muted-foreground" />
            <p className="text-sm text-muted-foreground">
              {updatedAt
                ? feeds.length
                  ? "No assets match your filters."
                  : "No asset reports returned by this oracle."
                : "No prices loaded"}
            </p>
          </div>
        )}
      </div>
      {connectedUrl && (
        <p className="mt-3 break-all font-mono text-xs text-muted-foreground">
          {visible.length} of {feeds.length} assets · {connectedUrl}
        </p>
      )}
    </section>
  );
}
