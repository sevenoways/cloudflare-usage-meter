import test from "node:test";
import assert from "node:assert/strict";
import { mockFetch } from "./mock.js";
import { fetchPrevious } from "../src/cloudflare.js";

const account = { id: "acc1", name: "Demo" }, now = Date.parse("2026-12-25T12:00Z");
const run = (o, at = now) => { globalThis.fetch = mockFetch(o); return fetchPrevious({ token: "x", account, billingDay: 1, now: at }); };

test("reads the whole of the cycle before this one", async () => {
  const d = await run();
  assert.deepEqual(d.cycle, { start: "2026-11-01", end: "2026-12-01" });
  const requests = d.meters.find((m) => m.id === "workers_requests");
  assert.equal(requests.daily.length, 30);
  assert.ok(requests.used > 0);
});

test("data that does not reach back far enough is left out, not read low", async () => {
  const d = await run({ kept: { kvOperationsAdaptiveGroups: 32 } });
  assert.ok(!d.meters.some((m) => m.id.startsWith("kv_") && m.id !== "kv_storage"));
  assert.match(d.unavailable.find((u) => u.id === "kv_reads").reason, /keeps 32 days/);
  assert.ok(d.meters.some((m) => m.id === "workers_requests"));
});

test("Workers Logs is compared only when all of last cycle comes back", async () => {
  const later = Date.parse("2027-01-20T12:00Z");
  assert.ok((await run({}, later)).meters.some((m) => m.id === "logs_ingest"));
  assert.ok(!(await run({ logsFrom: "2026-12-15" }, later)).meters.some((m) => m.id === "logs_ingest"));
  assert.ok(!(await run()).meters.some((m) => m.id === "logs_ingest"), "not billed before December 2026");
});

test("comparing stays within the Free plan's 50 subrequests", async () => {
  let calls = 0;
  const mock = mockFetch();
  globalThis.fetch = (...a) => (calls++, mock(...a));
  await fetchPrevious({ token: "x", account, billingDay: 1, now });
  assert.ok(calls + 10 < 50, `${calls} calls, plus up to 10 to list accounts`);
});
