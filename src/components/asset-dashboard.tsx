import { useCallback, useEffect, useRef, useState } from "react";
import { Activity, CircleDollarSign, RefreshCw, Search, ShieldCheck, XCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { assetIdentity, filterAssets, formatPrice, type Feed } from "@/lib/assets";

function parseFeeds(value: unknown): Feed[] {
  if (!value || typeof value !== "object" || !("prices" in value) || !Array.isArray(value.prices)) {
    throw new Error("The server did not return an oracle price list.");
  }
  return value.prices.map((item: unknown) => {
    if (!item || typeof item !== "object" || !("symbol" in item) || typeof item.symbol !== "string" ||
      !("price" in item) || (item.price !== null && (typeof item.price !== "number" || !Number.isFinite(item.price)))) {
      throw new Error("The server returned an invalid asset report.");
    }
    return item as Feed;
  });
}

export function AssetDashboard() {
  const [url, setUrl] = useState("http://localhost:8787");
  const [apiKey, setApiKey] = useState("");
  const [feeds, setFeeds] = useState<Feed[]>([]);
  const [search, setSearch] = useState("");
  const [type, setType] = useState("all");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [auto, setAuto] = useState(false);
  const [updatedAt, setUpdatedAt] = useState<number | null>(null);
  const [connectedUrl, setConnectedUrl] = useState<string | null>(null);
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
      if (!["http:", "https:"].includes(base.protocol) || base.username || base.password || base.search || base.hash) {
        throw new Error("Enter a base URL without credentials, a query, or a fragment.");
      }
      if (apiKey && base.protocol !== "https:" && !["localhost", "127.0.0.1", "[::1]"].includes(base.hostname)) {
        throw new Error("Use an HTTPS address when connecting with a customer key.");
      }
      const endpoint = base.toString().replace(/\/+$/, "");
      const response = await fetch(`${endpoint}/v1/prices`, {
        headers: apiKey ? { "x-api-key": apiKey.trim() } : {},
        signal: controller.signal,
        cache: "no-store",
      });
      if (!response.ok) {
        if ([401, 403].includes(response.status)) throw new Error("Access denied. Check your customer API key and allowed assets.");
        if (response.status === 429) throw new Error("Request limit reached. Try again later or check your customer plan.");
        throw new Error(`The oracle returned an error (${response.status}).`);
      }
      const next = parseFeeds(await response.json());
      if (request.current !== controller) return;
      setFeeds(next);
      setConnectedUrl(endpoint);
      setUpdatedAt(Date.now());
    } catch (err) {
      if (request.current !== controller) return;
      setError(err instanceof TypeError ? "Could not reach the oracle. Check its address, HTTPS, and CORS settings." :
        controller.signal.aborted ? "The oracle took too long to respond. Try again." :
        err instanceof Error ? err.message : "Could not load assets.");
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
    if (!auto) return;
    const id = setInterval(() => { if (!request.current) void probe(); }, 10000);
    return () => clearInterval(id);
  }, [auto, probe]);

  const types = [...new Set(feeds.map((feed) => assetIdentity(feed).type))];
  const visible = filterAssets(feeds, search, type);
  const fresh = feeds.filter((feed) => feed.price != null && !feed.stale && !feed.pendingJump).length;
  const inputClass = "h-10 min-w-0 rounded-md border border-input bg-background px-3 text-sm text-foreground outline-none focus-visible:ring-1 focus-visible:ring-ring";

  return (
    <section aria-labelledby="asset-heading" className="mx-auto max-w-5xl px-5 pb-14 pt-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="font-mono text-xs text-primary">MARKET OVERVIEW</p>
          <h2 id="asset-heading" className="mt-2 text-3xl font-semibold">Asset prices</h2>
        </div>
        <div aria-live="polite" className="flex items-center gap-2 font-mono text-xs text-muted-foreground">
          <span className={`size-2 rounded-full ${error ? "bg-destructive" : updatedAt ? "bg-signal" : "bg-muted-foreground"}`} />
          {error ? "Connection error" : updatedAt ? `Updated ${new Date(updatedAt).toLocaleTimeString()}` : "Not connected"}
        </div>
      </div>

      <form onSubmit={(event) => { event.preventDefault(); void probe(); }} className="mt-6 grid gap-3 border-y border-border py-5 sm:grid-cols-[minmax(0,1fr)_minmax(0,0.65fr)_auto]">
        <label className="grid gap-2 text-xs text-muted-foreground">
          Oracle URL
          <input type="url" required aria-label="Oracle base URL" value={url} onChange={(event) => { setUrl(event.target.value); setAuto(false); }} className={`${inputClass} font-mono`} />
        </label>
        <label className="grid gap-2 text-xs text-muted-foreground">
          Customer API key (optional)
          <input type="password" autoComplete="off" aria-label="Customer API key" value={apiKey} onChange={(event) => { setApiKey(event.target.value); setAuto(false); }} className={inputClass} />
        </label>
        <Button type="submit" disabled={loading} className="h-10 self-end"><RefreshCw className={loading ? "animate-spin motion-reduce:animate-none" : ""} />{loading ? "Connecting…" : "Connect / refresh"}</Button>
      </form>
      {error && <p role="alert" className="mt-4 flex items-start gap-2 text-sm text-destructive"><XCircle className="mt-0.5 size-4 shrink-0" />{error}{updatedAt ? " Previously loaded prices remain below; they are not a live update." : ""}</p>}

      <div className="grid grid-cols-3 divide-x divide-border border-b border-border py-6">
        {[
          { label: "Tracked assets", value: updatedAt ? feeds.length : "—", icon: CircleDollarSign },
          { label: "Fresh feeds", value: updatedAt ? fresh : "—", icon: ShieldCheck },
          { label: "Asset types", value: updatedAt ? types.length : "—", icon: Activity },
        ].map((stat) => <div key={stat.label} className="px-3 first:pl-0 sm:px-6"><div className="flex items-center gap-2 text-xs text-muted-foreground"><stat.icon className="hidden size-4 sm:block" />{stat.label}</div><p className="mt-2 font-mono text-2xl tabular-nums">{stat.value}</p></div>)}
      </div>

      <div className="my-5 flex flex-wrap items-center gap-3">
        <div className="relative min-w-0 flex-1 basis-48"><Search className="absolute left-3 top-3 size-4 text-muted-foreground" /><input aria-label="Search assets" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search assets" className={`${inputClass} w-full pl-9`} /></div>
        <select aria-label="Asset type" value={type} onChange={(event) => setType(event.target.value)} className={inputClass}><option value="all">All types</option>{types.map((item) => <option key={item} value={item}>{item}</option>)}</select>
        <label className="flex h-10 items-center gap-2 text-xs text-muted-foreground"><input type="checkbox" checked={auto} disabled={!updatedAt || loading} onChange={(event) => setAuto(event.target.checked)} className="accent-primary" />Auto refresh · 10s</label>
      </div>

      <div className="overflow-hidden rounded-md border border-border">
        <div className="hidden grid-cols-[2fr_1fr_1.5fr_1fr_1fr] gap-4 border-b border-border bg-secondary px-5 py-3 text-xs text-muted-foreground sm:grid"><span>Asset / pair</span><span>Type</span><span className="text-right">Price / value</span><span className="text-right">Sources / confidence</span><span className="text-right">Freshness</span></div>
        {visible.map((feed) => {
          const identity = assetIdentity(feed);
          const state = error ? "Unverified" : feed.pendingJump ? "Held" : feed.price == null ? "Unavailable" : feed.stale ? "Stale" : "Fresh";
          return <article key={feed.symbol} aria-label={`${identity.name} ${feed.symbol}`} className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] items-center gap-x-4 gap-y-3 border-b border-border px-4 py-5 last:border-b-0 sm:grid-cols-[2fr_1fr_1.5fr_1fr_1fr] sm:px-5">
            <div className="flex min-w-0 items-center gap-3"><span className="flex size-9 shrink-0 items-center justify-center rounded-full border border-border bg-secondary font-mono text-xs text-primary" aria-hidden="true">{identity.ticker.slice(0, 3)}</span><div className="min-w-0"><h3 className="break-words text-sm font-medium">{identity.name}</h3><p className="mt-1 break-all font-mono text-xs text-muted-foreground">{feed.symbol}</p></div></div>
            <span className="order-3 text-xs text-muted-foreground sm:order-none">{identity.type}</span>
            <div className="text-right"><p className="break-all font-mono text-base tabular-nums text-primary">{formatPrice(feed)}</p><p className="mt-1 text-xs text-muted-foreground">{identity.quote}</p></div>
            <div className="order-4 text-right text-xs sm:order-none"><p>{feed.sources?.length ?? 0} sources</p><p className="mt-1 text-muted-foreground">{feed.confidence == null ? "—" : `${(feed.confidence * 100).toFixed(1)}%`}</p></div>
            <div className="order-5 col-span-2 flex items-center justify-between text-xs sm:order-none sm:col-span-1 sm:block sm:text-right"><span className={state === "Fresh" ? "text-signal" : "text-warn"}>{state}</span><p className="sm:mt-1 text-muted-foreground">{feed.ageMs == null ? "—" : `${Math.round(feed.ageMs / 1000)}s old at refresh`}</p></div>
          </article>;
        })}
        {visible.length === 0 && <div className="flex min-h-48 flex-col items-center justify-center gap-3 px-5 text-center"><CircleDollarSign className="size-7 text-muted-foreground" /><p className="text-sm text-muted-foreground">{updatedAt ? feeds.length ? "No assets match your filters." : "No asset reports returned by this oracle." : "No prices loaded"}</p></div>}
      </div>
      {connectedUrl && <p className="mt-3 break-all font-mono text-xs text-muted-foreground">{visible.length} of {feeds.length} assets · {connectedUrl}</p>}
    </section>
  );
}
