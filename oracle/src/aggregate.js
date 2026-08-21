// Aggregation math: median, weighted mean, MAD-based outlier rejection.

export function median(values) {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

export function mad(values, med) {
  if (!values.length) return 0;
  return median(values.map((v) => Math.abs(v - med))) ?? 0;
}

/**
 * Reject outliers using median absolute deviation, then take the median of
 * the survivors. Returns null when too few sources agree.
 *
 * @param {{source:string, price:number}[]} points
 * @param {{minSources?:number, maxDeviationPct?:number}} opts
 */
export function aggregate(points, opts = {}) {
  const minSources = opts.minSources ?? 3;
  const maxDeviationPct = opts.maxDeviationPct ?? 5;

  const clean = points.filter((p) => Number.isFinite(p.price) && p.price > 0);
  if (clean.length < minSources) {
    return { price: null, reason: "insufficient_sources", used: [], rejected: clean.map((p) => p.source) };
  }

  const prices = clean.map((p) => p.price);
  const med = median(prices);
  const deviation = mad(prices, med);
  // Robust sigma estimate; fall back to a percentage band when MAD is ~0.
  const band = Math.max(deviation * 3, (med * maxDeviationPct) / 100);

  const used = clean.filter((p) => Math.abs(p.price - med) <= band);
  const rejected = clean.filter((p) => Math.abs(p.price - med) > band).map((p) => p.source);

  if (used.length < minSources) {
    return { price: null, reason: "sources_disagree", used: [], rejected: clean.map((p) => p.source) };
  }

  const finalPrices = used.map((p) => p.price);
  const finalMedian = median(finalPrices);
  const spread = (Math.max(...finalPrices) - Math.min(...finalPrices)) / finalMedian;

  return {
    price: finalMedian,
    reason: "ok",
    used: used.map((p) => p.source),
    rejected,
    spreadPct: spread * 100,
    confidence: Math.max(0, 1 - spread * 20) * Math.min(1, used.length / clean.length),
  };
}
