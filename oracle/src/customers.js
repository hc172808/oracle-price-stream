// Customer API-key store with per-customer usage limits.
// Keys are shown once at creation; only their SHA-256 hash is saved to disk.
import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { readFileSync, writeFileSync, renameSync, mkdirSync, existsSync } from "node:fs";
import { dirname } from "node:path";

export const PLANS = {
  free: { perMinute: 30, perDay: 5_000, perMonth: 100_000 },
  pro: { perMinute: 300, perDay: 200_000, perMonth: 5_000_000 },
  enterprise: { perMinute: 3000, perDay: 5_000_000, perMonth: 0 }, // 0 = unlimited
};

const hash = (k) => createHash("sha256").update(k).digest("hex");
const dayKey = (t) => new Date(t).toISOString().slice(0, 10);
const monthKey = (t) => new Date(t).toISOString().slice(0, 7);

export class CustomerStore {
  constructor(path = "", now = () => Date.now()) {
    this.path = path;
    this.now = now;
    this.data = { customers: [] };
    this.minute = new Map(); // customerId -> { count, reset }
    this.dirty = false;
    this.reload();
  }

  reload() {
    if (this.path && existsSync(this.path)) this.data = JSON.parse(readFileSync(this.path, "utf8"));
  }

  get count() {
    return this.data.customers.length;
  }

  save() {
    if (!this.path) return;
    mkdirSync(dirname(this.path), { recursive: true });
    const tmp = `${this.path}.tmp`;
    writeFileSync(tmp, JSON.stringify(this.data, null, 2), { mode: 0o600 });
    renameSync(tmp, this.path);
    this.dirty = false;
  }
  flush() {
    if (this.dirty) this.save();
  }

  public(c) {
    const { keys, ...rest } = c;
    return { ...rest, keys: keys.map(({ hash: _h, ...k }) => k) };
  }

  create({ name, email = "", plan = "free", limits = {}, symbols = [] }) {
    if (!name) throw new Error("name is required");
    if (!PLANS[plan]) throw new Error(`unknown plan: ${plan}`);
    const c = {
      id: `cus_${randomUUID().slice(0, 8)}`,
      name,
      email,
      plan,
      limits: { ...PLANS[plan], ...limits },
      symbols,
      disabled: false,
      createdAt: this.now(),
      keys: [],
      usage: { day: "", dayCount: 0, month: "", monthCount: 0, total: 0, lastUsedAt: null },
    };
    this.data.customers.push(c);
    const key = this.issueKey(c.id);
    return { customer: this.public(c), apiKey: key.apiKey };
  }

  find(id) {
    return this.data.customers.find((c) => c.id === id);
  }
  list() {
    return this.data.customers.map((c) => this.public(c));
  }

  update(id, patch) {
    const c = this.find(id);
    if (!c) return null;
    if (patch.plan) {
      if (!PLANS[patch.plan]) throw new Error(`unknown plan: ${patch.plan}`);
      c.plan = patch.plan;
      c.limits = { ...PLANS[patch.plan] };
    }
    if (patch.limits) c.limits = { ...c.limits, ...patch.limits };
    for (const f of ["name", "email", "symbols", "disabled"])
      if (patch[f] !== undefined) c[f] = patch[f];
    this.save();
    return this.public(c);
  }

  remove(id) {
    const n = this.data.customers.length;
    this.data.customers = this.data.customers.filter((c) => c.id !== id);
    if (n !== this.data.customers.length) {
      this.save();
      return true;
    }
    return false;
  }

  issueKey(id, label = "default") {
    const c = this.find(id);
    if (!c) return null;
    const apiKey = `ok_live_${randomBytes(24).toString("base64url")}`;
    const k = {
      id: `key_${randomUUID().slice(0, 8)}`,
      label,
      prefix: apiKey.slice(0, 12),
      hash: hash(apiKey),
      createdAt: this.now(),
      revokedAt: null,
    };
    c.keys.push(k);
    this.save();
    return { apiKey, key: { ...k, hash: undefined } };
  }

  revokeKey(id, keyId) {
    const k = this.find(id)?.keys.find((x) => x.id === keyId);
    if (!k) return false;
    k.revokedAt = this.now();
    this.save();
    return true;
  }

  lookup(apiKey) {
    if (!apiKey || !apiKey.startsWith("ok_")) return null;
    const h = Buffer.from(hash(apiKey), "hex");
    for (const c of this.data.customers)
      for (const k of c.keys)
        if (!k.revokedAt && timingSafeEqual(Buffer.from(k.hash, "hex"), h)) return c;
    return null;
  }

  // Counts one request. Returns { ok, reason?, headers, retryAfter? }.
  consume(c, symbol = null) {
    if (c.disabled) return { ok: false, status: 403, reason: "customer_disabled", headers: {} };
    if (symbol && c.symbols.length && !c.symbols.includes(symbol))
      return { ok: false, status: 403, reason: "symbol_not_in_plan", headers: {} };
    const t = this.now();
    const u = c.usage;
    if (u.day !== dayKey(t)) {
      u.day = dayKey(t);
      u.dayCount = 0;
    }
    if (u.month !== monthKey(t)) {
      u.month = monthKey(t);
      u.monthCount = 0;
    }
    let m = this.minute.get(c.id);
    if (!m || t >= m.reset) {
      m = { count: 0, reset: t + 60_000 };
      this.minute.set(c.id, m);
    }
    const L = c.limits;
    const over = (n, lim) => lim > 0 && n >= lim;
    const headers = {
      "x-ratelimit-limit": String(L.perMinute),
      "x-ratelimit-remaining": String(Math.max(0, L.perMinute - m.count - 1)),
      "x-quota-day-remaining": String(
        L.perDay > 0 ? Math.max(0, L.perDay - u.dayCount - 1) : "unlimited",
      ),
    };
    if (over(m.count, L.perMinute))
      return {
        ok: false,
        status: 429,
        reason: "rate_limited",
        retryAfter: Math.ceil((m.reset - t) / 1000),
        headers,
      };
    if (over(u.dayCount, L.perDay))
      return {
        ok: false,
        status: 429,
        reason: "daily_quota_exceeded",
        retryAfter: Math.ceil((Date.parse(u.day) + 86_400_000 - t) / 1000),
        headers,
      };
    if (over(u.monthCount, L.perMonth))
      return { ok: false, status: 429, reason: "monthly_quota_exceeded", headers };
    m.count++;
    u.dayCount++;
    u.monthCount++;
    u.total++;
    u.lastUsedAt = t;
    this.dirty = true;
    return { ok: true, headers };
  }

  usage(c) {
    const m = this.minute.get(c.id);
    return {
      customer: c.id,
      plan: c.plan,
      limits: c.limits,
      usage: { ...c.usage, minuteCount: m && this.now() < m.reset ? m.count : 0 },
    };
  }
}

export const safeEqual = (a = "", b = "") => {
  const x = Buffer.from(String(a)),
    y = Buffer.from(String(b));
  return x.length === y.length && timingSafeEqual(x, y);
};
