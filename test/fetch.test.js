import test from "node:test";
import assert from "node:assert/strict";
import { mockFetch } from "./mock.js";
import { fetchDomains, fetchUsage } from "../src/cloudflare.js";
const account = { id: "acc1", name: "Demo" }, now = Date.parse("2026-12-25T12:00Z");
const run = (o) => { globalThis.fetch = mockFetch(o); return fetchUsage({ token: "x", accounts: [account], account, billingDay: 1, now }); };
const get = (d, id) => d.meters.find((m) => m.id === id);

test("reads every source and totals it", async () => {
  const d = await run();
  assert.equal(d.unavailable.length, 0); assert.equal(d.warnings.length, 0);
  assert.equal(get(d, "workers_requests").daily.length, 25);
  assert.ok(get(d, "workers_requests").used > 10e6);
  assert.ok(get(d, "r2_class_a").used > 0 && get(d, "r2_class_a").used < 1e6);
  assert.equal(get(d, "do_requests").used, 0);
  assert.equal(d.billing, null); assert.match(d.billingError, /Billing: Read/);
});
test("one missing permission blanks only its own meters", async () => {
  const d = await run({ deny: ["logs", "d1AnalyticsAdaptiveGroups"] });
  assert.deepEqual(d.unavailable.map((u) => u.name), ["Workers Logs data ingested", "D1 rows read", "D1 rows written"]);
  assert.ok(get(d, "workers_requests").used > 0);
  assert.match(d.unavailable[0].reason, /Cloudflare said: .+, HTTP 40[13]/);
});
test("a refused token is an error, not zeros", async () => { await assert.rejects(run({ deny: ["graphql"] }), /refused the token/); });
test("billing sets the cycle start", async () => {
  const d = await run({ billing: [{ ServiceName: "Workers Standard", ContractedCost: 0.6, ConsumedQuantity: 12e6, BillingPeriodStart: "2026-12-09T00:00:00Z" }] });
  assert.equal(d.cycle.start, "2026-12-09"); assert.equal(d.cycle.source, "billing"); assert.equal(d.billing.total, 0.6);
});
test("domains without data are kept and marked", async () => {
  globalThis.fetch = mockFetch();
  const d = await fetchDomains({ token: "x", account, now });
  assert.equal(d.domains.length, 5); assert.equal(d.domains.at(-1).requests, null);
});
