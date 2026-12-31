import test from "node:test";
import assert from "node:assert/strict";
import { mockFetch } from "./mock.js";
import { findSpikes, weekChanges } from "../src/spikes.js";
import { fetchSpikes, fetchUsage } from "../src/cloudflare.js";
import { runAlerts } from "../src/alerts.js";

const days = Array.from({ length: 21 }, (_, i) => `2026-12-${String(i + 1).padStart(2, "0")}`);
const item = (values, metric = "cpuMs") => ({ kind: "Worker", name: "w", metric, values });
const flat = (v) => days.map(() => v);
const now = Date.parse("2026-12-25T12:00:00Z"), account = { id: "acc1", name: "Demo account" };

test("a day far above the usual day is a spike", () => {
  const values = flat(200_000);
  values[18] = 2_000_000;
  assert.deepEqual(findSpikes([item(values)], days, 7), [{ kind: "Worker", name: "w", metric: "cpuMs", date: "2026-12-19", value: 2_000_000, usual: 200_000 }]);
});
test("small, modest or old rises and new arrivals are not spikes", () => {
  const small = flat(1000); small[20] = 50_000;
  const modest = flat(1_000_000); modest[20] = 2_500_000;
  const old = flat(200_000); old[13] = 5_000_000;
  const fresh = days.map((_, i) => (i > 18 ? 5_000_000 : 0));
  assert.deepEqual(findSpikes([small, modest, old, fresh].map((v) => item(v)), days, 7), []);
});
test("weekly changes compare the last 7 days with the 7 before", () => {
  const values = days.map((_, i) => (i >= 14 ? 400_000 : 100_000));
  assert.deepEqual(weekChanges([item(values), item(flat(500_000))]), [{ kind: "Worker", name: "w", metric: "cpuMs", before: 700_000, after: 2_800_000 }]);
});
test("usage reports the spike in the mock data", async () => {
  globalThis.fetch = mockFetch();
  const { activity } = await fetchUsage({ token: "x", accounts: [account], account, billingDay: 1, now });
  assert.equal(activity.spikes[0].name, "image-resize");
  assert.equal(activity.spikes[0].date, "2026-12-18");
  assert.deepEqual(activity.missed, []);
});
test("the weekly view still works on the first days of a cycle", async () => {
  globalThis.fetch = mockFetch();
  const d = await fetchUsage({ token: "x", accounts: [account], account, billingDay: 1, now: Date.parse("2027-01-02T12:00:00Z") });
  assert.equal(d.activity.enoughHistory, true);
  assert.equal(d.scripts[0].daily.length, 2);
});
test("a source that cannot be read is named, not treated as quiet", async () => {
  globalThis.fetch = mockFetch({ deny: ["graphql"] });
  const { spikes, missed } = await fetchSpikes({ token: "x", account, now });
  assert.deepEqual(spikes, []);
  assert.deepEqual(missed.map((m) => m.label), ["Workers", "D1 databases"]);
});
test("the daily alert names a Worker that spiked yesterday, once", async () => {
  const sent = [], mock = mockFetch(), HOOK = "https://hooks.example/x";
  const rows = Array.from({ length: 15 }, (_, i) => new Date(Date.parse("2026-12-10") + i * 86_400_000).toISOString().slice(0, 10))
    .map((date) => ({ dimensions: { date, scriptName: "<runaway>" }, sum: { requests: 1000, cpuTimeUs: (date === "2026-12-24" ? 9e6 : 2e5) * 1000 } }));
  globalThis.fetch = async (url, init) => {
    if (String(url) === HOOK) return sent.push(JSON.parse(init.body).text), new Response("");
    if (String(init?.body).includes("date scriptName")) return Response.json({ data: { viewer: { accounts: [{ rows0: rows }] } }, errors: null });
    return mock(url, init);
  };
  const env = { CLOUDFLARE_API_TOKEN: "x", ALERT_WEBHOOK: HOOK, BILLING_DAY: "1" };
  await runAlerts(env, Date.parse("2026-12-25T06:00:00Z"));
  assert.match(sent[0], /Worker &lt;runaway&gt;: 9M ms of CPU time on 24 Dec, about 45 times its usual day\./);
});
test("a long range is asked for two weeks at a time, in one request, and added up", async () => {
  const mock = mockFetch(), asked = [];
  globalThis.fetch = async (url, init) => {
    const { query = "", variables = {} } = init?.body ? JSON.parse(init.body) : {};
    if (query.includes("account")) asked.push(variables);
    // Cloudflare groups each piece on its own, so a Worker comes back once per piece.
    if (query.includes("dimensions{scriptName}")) {
      const answer = Object.fromEntries(["rows0", "rows1"].map((alias, i) => [alias, [{ dimensions: { scriptName: "w" }, sum: { requests: i + 1, cpuTimeUs: 1000, errors: i } }]]));
      return Response.json({ data: { viewer: { accounts: [answer] } }, errors: null });
    }
    return mock(url, init);
  };
  const d = await fetchUsage({ token: "x", accounts: [account], account, billingDay: 1, now });
  for (const v of asked) {
    for (const [key, from] of Object.entries(v)) {
      const to = key.startsWith("from") && v[key.replace("from", "to")];
      // Calendar-month totals are asked for whole.
      if (to && !(Date.parse(to) - Date.parse(from) < 14 * 86_400_000)) assert.equal(from, "2026-12-01", `${from} to ${to}`);
    }
  }
  assert.ok(asked.some((v) => v.fromDay1 === "2026-12-15"), "the second piece starts where the first ends");
  assert.deepEqual(d.scripts.map((w) => [w.name, w.requests, w.cpuMs, w.errors]), [["w", 3, 2, 1]]);
});
