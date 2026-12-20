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

export const sources = [
  {
    id: "coinbase",
    weight: 1,
    async fetchPrice(symbol) {
      const { base, quote } = pair(symbol);
      const d = await getJson(`https://api.exchange.coinbase.com/products/${base}-${quote}/ticker`, {
        "User-Agent": "oracle-price-feed/1.0",
      });
      return tick(d.price, d.volume);
    },
  },
  {
    id: "kraken",
    weight: 1,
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
    async fetchPrice(symbol) {
      const { base, quote } = pair(symbol);
      const q = quote === "USD" ? "USDT" : quote;
      const d = await getJson(`https://www.okx.com/api/v5/market/ticker?instId=${base}-${q}`);
      return tick(d.data?.[0]?.last, d.data?.[0]?.vol24h);
    },
  },
];
