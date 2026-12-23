import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

// Price sources. Each source exposes fetchPrice(symbol) -> { price, volume } or null,
// where volume is the venue's 24h base-asset volume (null when unavailable).
// Symbols are canonical pairs like "BTC/USD".

const TIMEOUT_MS = Number(process.env.SOURCE_TIMEOUT_MS || 4000);

async function getJson(url, headers = {}) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(url, { signal: ctrl.signal, headers });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(t);
  }
}

const num = (v) => {
  const n = typeof v === "string" ? parseFloat(v) : v;
  return Number.isFinite(n) && n > 0 ? n : null;
};

const tick = (price, volume) => {
  const p = num(price);
  return p == null ? null : { price: p, volume: num(volume) };
};

const pair = (symbol) => {
  const [base, quote] = symbol.split("/");
  return { base, quote };
};

export const ASSET_CLASSES = ["crypto", "fx", "equity", "commodity"];

export const ASSET_LABELS = {
  crypto: "Crypto",
  fx: "FX",
  equity: "Equity",
  commodity: "Commodity",
};

// Adapters without an explicit list predate asset classes and only quote crypto.
export const servesClass = (source, assetClass) =>
  (source.assetClasses ?? ["crypto"]).includes(assetClass);

export const sources = [
  {
    id: "coinbase",
    weight: 1,
    assetClasses: ["crypto"],
    async fetchPrice(symbol) {
      const { base, quote } = pair(symbol);
      const d = await getJson(
        `https://api.exchange.coinbase.com/products/${base}-${quote}/ticker`,
        {
          "User-Agent": "oracle-price-feed/1.0",
        },
      );
      return tick(d.price, d.volume);
    },
  },
  {
    id: "kraken",
    weight: 1,
    assetClasses: ["crypto"],
    async fetchPrice(symbol) {
      const { base, quote } = pair(symbol);
      const d = await getJson(`https://api.kraken.com/0/public/Ticker?pair=${base}${quote}`);
      const key = Object.keys(d.result || {})[0];
      if (!key) return null;
      return tick(d.result[key].c?.[0], d.result[key].v?.[1]);
    },
  },
  {
    id: "binance",
    weight: 1,
    assetClasses: ["crypto"],
    async fetchPrice(symbol) {
      const { base, quote } = pair(symbol);
      const q = quote === "USD" ? "USDT" : quote;
      const d = await getJson(`https://api.binance.com/api/v3/ticker/24hr?symbol=${base}${q}`);
      return tick(d.lastPrice, d.volume);
    },
  },
  {
    id: "bitstamp",
    weight: 1,
    assetClasses: ["crypto"],
    async fetchPrice(symbol) {
      const { base, quote } = pair(symbol);
      const d = await getJson(
        `https://www.bitstamp.net/api/v2/ticker/${base.toLowerCase()}${quote.toLowerCase()}/`,
      );
      return tick(d.last, d.volume);
    },
  },
  {
    id: "okx",
    weight: 1,
    assetClasses: ["crypto"],
    async fetchPrice(symbol) {
      const { base, quote } = pair(symbol);
      const q = quote === "USD" ? "USDT" : quote;
      const d = await getJson(`https://www.okx.com/api/v5/market/ticker?instId=${base}-${q}`);
      return tick(d.data?.[0]?.last, d.data?.[0]?.vol24h);
    },
  },
];

const FIAT = new Set([
  "USD",
  "EUR",
  "GBP",
  "JPY",
  "CHF",
  "CAD",
  "AUD",
  "NZD",
  "CNY",
  "HKD",
  "SGD",
  "SEK",
  "NOK",
  "DKK",
  "PLN",
  "CZK",
  "HUF",
  "TRY",
  "ZAR",
  "MXN",
  "BRL",
  "INR",
  "KRW",
  "ILS",
  "THB",
  "IDR",
  "PHP",
]);
const METALS = new Set(["XAU", "XAG", "XPT", "XPD"]);

// Classification for untagged symbols. Equity tickers collide with crypto
// tickers, so equities must always be tagged explicitly (e.g. AAPL/USD:equity).
export function inferAssetClass(symbol) {
  const { base, quote } = pair(symbol);
  if (METALS.has(base)) return "commodity";
  if (FIAT.has(base) && FIAT.has(quote)) return "fx";
  return "crypto";
}

export const fxSources = [
  {
    id: "frankfurter",
    weight: 1,
    assetClasses: ["fx"],
    async fetchPrice(symbol) {
      const { base, quote } = pair(symbol);
      const d = await getJson(
        `https://api.frankfurter.dev/v1/latest?base=${base}&symbols=${quote}`,
      );
      return tick(d.rates?.[quote], null);
    },
  },
  {
    id: "erapi",
    weight: 1,
    assetClasses: ["fx"],
    async fetchPrice(symbol) {
      const { base, quote } = pair(symbol);
      const d = await getJson(`https://open.er-api.com/v6/latest/${base}`);
      if (d.result !== "success") return null;
      return tick(d.rates?.[quote], null);
    },
  },
];

export const commoditySources = [
  {
    id: "goldapi",
    weight: 1,
    assetClasses: ["commodity"],
    async fetchPrice(symbol) {
      const { base, quote } = pair(symbol);
      if (quote !== "USD") return null;
      const d = await getJson(`https://api.gold-api.com/price/${base}`);
      return d.currency === "USD" ? tick(d.price, null) : null;
    },
  },
];

function keyedSources(env) {
  const list = [];
  if (env.TWELVEDATA_API_KEY) {
    list.push({
      id: "twelvedata",
      weight: 1,
      assetClasses: ["fx", "equity", "commodity"],
      async fetchPrice(symbol, { assetClass } = {}) {
        const { base } = pair(symbol);
        const instrument = assetClass === "equity" ? base : symbol;
        const d = await getJson(
          `https://api.twelvedata.com/price?symbol=${encodeURIComponent(instrument)}&apikey=${encodeURIComponent(env.TWELVEDATA_API_KEY)}`,
        );
        return tick(d.price, null);
      },
    });
  }
  if (env.FINNHUB_API_KEY) {
    list.push({
      id: "finnhub",
      weight: 1,
      assetClasses: ["equity"],
      async fetchPrice(symbol) {
        const { base, quote } = pair(symbol);
        if (quote !== "USD") return null;
        const d = await getJson(
          `https://finnhub.io/api/v1/quote?symbol=${encodeURIComponent(base)}`,
          {
            "X-Finnhub-Token": env.FINNHUB_API_KEY,
          },
        );
        return tick(d.c, null);
      },
    });
  }
  return list;
}

export function validateAdapter(adapter, origin) {
  const problems = [];
  if (!adapter || typeof adapter !== "object") problems.push("is not an object");
  else {
    if (typeof adapter.id !== "string" || !/^[a-z0-9_-]{1,40}$/i.test(adapter.id))
      problems.push("needs an id matching [a-z0-9_-]");
    if (typeof adapter.fetchPrice !== "function") problems.push("needs fetchPrice(symbol, ctx)");
    if (
      !Array.isArray(adapter.assetClasses) ||
      !adapter.assetClasses.length ||
      adapter.assetClasses.some((c) => !ASSET_CLASSES.includes(c))
    )
      problems.push(`needs assetClasses from ${ASSET_CLASSES.join(", ")}`);
    if (adapter.weight != null && !(Number.isFinite(adapter.weight) && adapter.weight >= 0))
      problems.push("weight must be a non-negative number");
  }
  if (problems.length) throw new Error(`adapter from ${origin} ${problems.join("; ")}`);
  return { ...adapter, id: adapter.id.toLowerCase(), weight: adapter.weight ?? 1 };
}

// Operator adapters are local modules listed in EXTRA_SOURCES whose default
// export is one adapter or an array of adapters.
export async function loadSources(modulePaths = [], env = process.env) {
  const loaded = [];
  for (const modulePath of modulePaths) {
    const url = pathToFileURL(resolve(modulePath)).href;
    const mod = await import(url);
    const exported = mod.default ?? mod.sources;
    for (const adapter of Array.isArray(exported) ? exported : [exported])
      loaded.push(validateAdapter(adapter, modulePath));
  }
  const all = [...sources, ...fxSources, ...commoditySources, ...keyedSources(env), ...loaded];
  const seen = new Set();
  for (const s of all) {
    if (seen.has(s.id)) throw new Error(`duplicate source id "${s.id}"`);
    seen.add(s.id);
  }
  return all;
}
