// Aggregation math: median, weighted median, VWAP, MAD-based outlier rejection.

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
 * Weighted median. When the cumulative weight lands exactly on half the total
 * the two neighbouring prices are averaged, so equal weights reproduce median().
 * @param {{price:number, weight?:number}[]} points
 */
export function weightedMedian(points) {
  const rows = points
    .map((p) => ({ price: p.price, weight: p.weight ?? 1 }))
    .filter((p) => p.weight > 0)
    .sort((a, b) => a.price - b.price);
  if (!rows.length) return null;
  const half = rows.reduce((sum, p) => sum + p.weight, 0) / 2;
  let cumulative = 0;
  for (let i = 0; i < rows.length; i++) {
    cumulative += rows[i].weight;
    if (Math.abs(cumulative - half) < 1e-12)
      return rows[i + 1] ? (rows[i].price + rows[i + 1].price) / 2 : rows[i].price;
    if (cumulative > half) return rows[i].price;
  }
  return rows[rows.length - 1].price;
}

/**
 * Volume-weighted average price, scaled by each source's weight. Returns null
 * when fewer than `minSources` points report a usable volume.
 * @param {{price:number, volume?:number|null, weight?:number}[]} points
 */
export function vwap(points, minSources = 1) {
  const rows = points.filter(
    (p) => Number.isFinite(p.volume) && p.volume > 0 && (p.weight ?? 1) > 0,
  );
  if (rows.length < minSources) return null;
  let numerator = 0;
  let denominator = 0;
  for (const p of rows) {
    const w = p.volume * (p.weight ?? 1);
    numerator += p.price * w;
    denominator += w;
  }
  return denominator > 0 ? numerator / denominator : null;
}

/**
 * Reject outliers using median absolute deviation, then combine the survivors
 * with a weighted median (default) or VWAP. Returns null when too few sources agree.
 *
 * @param {{source:string, price:number, volume?:number|null, weight?:number}[]} points
 * @param {{minSources?:number, maxDeviationPct?:number, method?:"median"|"vwap"}} opts
 */
export function aggregate(points, opts = {}) {
  const minSources = opts.minSources ?? 3;
  const maxDeviationPct = opts.maxDeviationPct ?? 5;
  const method = opts.method ?? "median";

  const clean = points.filter((p) => Number.isFinite(p.price) && p.price > 0);
  if (clean.length < minSources) {
    return {
      price: null,
      reason: "insufficient_sources",
      used: [],
      rejected: clean.map((p) => p.source),
    };
  }

  const prices = clean.map((p) => p.price);
  const med = median(prices);
  const deviation = mad(prices, med);
  // Robust sigma estimate; fall back to a percentage band when MAD is ~0.
  const band = Math.max(deviation * 3, (med * maxDeviationPct) / 100);

  const used = clean.filter((p) => Math.abs(p.price - med) <= band);
  const rejected = clean.filter((p) => Math.abs(p.price - med) > band).map((p) => p.source);

  if (used.length < minSources) {
    return {
      price: null,
      reason: "sources_disagree",
      used: [],
      rejected: clean.map((p) => p.source),
    };
  }

  const finalPrices = used.map((p) => p.price);
  const centre = weightedMedian(used);
  // VWAP needs quorum on volume too; otherwise fall back rather than trusting one venue.
  const volumePrice = method === "vwap" ? vwap(used, minSources) : null;
  const price = volumePrice ?? centre;
  const spread = (Math.max(...finalPrices) - Math.min(...finalPrices)) / centre;

  return {
    price,
    method: volumePrice != null ? "vwap" : "median",
    reason: "ok",
    used: used.map((p) => p.source),
    rejected,
    spreadPct: spread * 100,
    confidence: Math.max(0, 1 - spread * 20) * Math.min(1, used.length / clean.length),
  };
}

/**
 * Time-weighted average price over [from, to]. Each point holds its price until
 * the next point; the last point before `from` seeds the start of the window.
 * @param {{ts:number, price:number}[]} points sorted oldest first
 */
export function twap(points, from, to) {
  if (!(to > from)) return null;
  let seed = null;
  const inside = [];
  for (const p of points) {
    if (p.ts <= from) seed = p;
    else if (p.ts <= to) inside.push(p);
  }
  const steps = seed ? [{ ts: from, price: seed.price }, ...inside] : inside;
  if (!steps.length) return null;
  let area = 0;
  for (let i = 0; i < steps.length; i++) {
    const end = i + 1 < steps.length ? steps[i + 1].ts : to;
    area += steps[i].price * (end - steps[i].ts);
  }
  const coveredMs = to - steps[0].ts;
  if (coveredMs <= 0)
    return { price: steps[steps.length - 1].price, samples: inside.length, coveredMs: 0 };
  return { price: area / coveredMs, samples: inside.length, coveredMs };
}
