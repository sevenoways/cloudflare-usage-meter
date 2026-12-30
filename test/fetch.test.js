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
test("says which database, bucket and namespace is using it", async () => {
  const [d1, r2, kv] = (await run()).resources;
  assert.deepEqual([d1.product, r2.product, kv.product], ["D1", "R2", "KV"]);
  assert.equal(d1.total, 2); assert.equal(d1.rows[0].values.d1_rows_read, 7.1e8); assert.equal(d1.rows[0].values.d1_storage, 1.9e9 + 24e7);
  assert.deepEqual(r2.rows.map((x) => x.name), ["media", "backups", ""]);
  assert.equal(r2.rows[0].values.r2_class_a, 4.9e5); assert.equal(r2.rows[0].values.r2_class_b, 1.1e7);
  assert.equal(kv.rows[0].values.kv_lists, 3200);
  assert.equal(kv.total, 1); assert.ok(kv.rows[0].values.kv_storage > 0);
});
test("a breakdown that cannot be read shows nothing as zero", async () => {
  const d = await run({ deny: ["d1AnalyticsAdaptiveGroups"] });
  const d1 = d.resources.find((r) => r.product === "D1");
  assert.equal(d1.rows[0].values.d1_rows_read, null); assert.ok(d1.rows[0].values.d1_storage > 0);
  assert.ok(d.warnings.some((w) => w.startsWith("D1 by database:")));
});
test("the usage request stays within the Free plan's 50 subrequests", async () => {
  let calls = 0;
  const mock = mockFetch();
  globalThis.fetch = (...a) => (calls++, mock(...a));
  await fetchUsage({ token: "x", accounts: [account], account, billingDay: 1, now });
  assert.ok(calls + 10 < 50, `${calls} calls, plus up to 10 to list accounts`);
});
test("the page and the demo show the version in package.json", async () => {
  const read = async (f) => JSON.parse(await (await import("node:fs/promises")).readFile(new URL(f, import.meta.url)));
  const { version } = await read("../package.json");
  assert.equal((await run()).version, version);
  assert.equal((await read("../public/demo.json")).usage.version, version, "run: node scripts/make-demo.mjs");
});

test("each Worker has its own figures for every day of the cycle", async () => {
  globalThis.fetch = mockFetch();
  const d = await fetchUsage({ token: "x", accounts: [account], account, billingDay: 1, now });
  const w = d.scripts.find((s) => s.name === "image-resize");
  assert.equal(w.daily.length, d.meters.find((m) => m.id === "workers_requests").daily.length);
  assert.ok(w.daily.every((x) => x.requests > 0 && x.cpuMs > 0));
});
test("if the days per Worker cannot be read they are left out, not shown as zero", async () => {
  const mock = mockFetch();
  globalThis.fetch = (url, init) => (String(init?.body).includes("date scriptName") ? Promise.resolve(Response.json({ data: null, errors: [{ message: "nope" }] })) : mock(url, init));
  const d = await fetchUsage({ token: "x", accounts: [account], account, billingDay: 1, now });
  assert.ok(d.scripts.length);
  assert.ok(d.scripts.every((s) => s.daily === null));
  assert.ok(d.warnings.some((w) => w.startsWith("Workers by day:")));
});
