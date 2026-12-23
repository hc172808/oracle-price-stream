import { test } from "node:test";
import assert from "node:assert/strict";
import { CustomerStore } from "../src/customers.js";

const clock = (t = Date.parse("2026-01-15T12:00:00Z")) => {
  const c = { t, now: () => c.t };
  return c;
};

test("key is shown once, stored hashed, and looks up its customer", () => {
  const s = new CustomerStore("");
  const { apiKey, customer } = s.create({ name: "Acme" });
  assert.equal(s.lookup(apiKey).id, customer.id);
  assert.ok(!JSON.stringify(s.data).includes(apiKey));
  assert.equal(s.lookup("ok_live_wrong"), null);
});

test("revoked key stops working", () => {
  const s = new CustomerStore("");
  const { apiKey, customer } = s.create({ name: "Acme" });
  s.revokeKey(customer.id, customer.keys[0].id);
  assert.equal(s.lookup(apiKey), null);
});

test("per-minute limit blocks then resets after a minute", () => {
  const c = clock();
  const s = new CustomerStore("", c.now);
  const { customer } = s.create({ name: "A", limits: { perMinute: 2 } });
  const cu = s.find(customer.id);
  assert.ok(s.consume(cu).ok);
  assert.ok(s.consume(cu).ok);
  assert.equal(s.consume(cu).reason, "rate_limited");
  c.t += 60_000;
  assert.ok(s.consume(cu).ok);
});

test("daily quota blocks and resets the next UTC day", () => {
  const c = clock();
  const s = new CustomerStore("", c.now);
  const cu = s.find(s.create({ name: "A", limits: { perMinute: 0, perDay: 3 } }).customer.id);
  for (let i = 0; i < 3; i++) assert.ok(s.consume(cu).ok);
  assert.equal(s.consume(cu).reason, "daily_quota_exceeded");
  c.t += 86_400_000;
  assert.ok(s.consume(cu).ok);
});

test("monthly quota blocks; enterprise 0 means unlimited", () => {
  const s = new CustomerStore("");
  const cu = s.find(
    s.create({ name: "A", limits: { perMinute: 0, perDay: 0, perMonth: 1 } }).customer.id,
  );
  assert.ok(s.consume(cu).ok);
  assert.equal(s.consume(cu).reason, "monthly_quota_exceeded");
  const ent = s.find(s.create({ name: "E", plan: "enterprise" }).customer.id);
  assert.equal(ent.limits.perMonth, 0);
});

test("disabled customer and symbol restriction return 403", () => {
  const s = new CustomerStore("");
  const cu = s.find(s.create({ name: "A", symbols: ["BTC/USD"] }).customer.id);
  assert.ok(s.consume(cu, "BTC/USD").ok);
  assert.equal(s.consume(cu, "ETH/USD").reason, "symbol_not_in_plan");
  s.update(cu.id, { disabled: true });
  assert.equal(s.consume(cu).status, 403);
});

test("changing plan applies that plan's limits", () => {
  const s = new CustomerStore("");
  const id = s.create({ name: "A" }).customer.id;
  assert.equal(s.update(id, { plan: "pro" }).limits.perMinute, 300);
});
