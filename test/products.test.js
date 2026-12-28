import test from "node:test";
import assert from "node:assert/strict";
import { mockFetch } from "./mock.js";
import { fetchPrevious, fetchUsage } from "../src/cloudflare.js";
import { METERS, computeMeter, cycleFor } from "../src/meters.js";

const account = { id: "acc1", name: "Demo" }, now = Date.parse("2026-12-25T12:00Z");
const def = (id) => METERS.find((m) => m.id === id);
const cycle = cycleFor(now, 1);
const one = (id, series) => computeMeter(def(id), series, now, cycle);

test("charges Containers above the included hours", () => {
  assert.equal(one("containers_cpu", { "2026-12-01": 375 * 60 + 1000 }).cost.toFixed(4), "0.0200");
  assert.equal(one("containers_memory", { "2026-12-01": (25 * 3600 + 1000) * 2 ** 30 }).cost.toFixed(4), "0.0025");
  assert.equal(one("containers_disk", { "2026-12-01": (200 * 3600 + 1e6) * 1e9 }).cost.toFixed(2), "0.07");
});

test("Images uses the running monthly total rather than adding the days up", () => {
  const m = one("images_transforms", { "2026-12-20": 6000, "2026-12-24": 6500 });
  assert.equal(m.used, 6500);
  assert.equal(m.cost, 1);
});

test("a Free-only meter costs nothing", () => {
  const m = one("hyperdrive_queries", { "2026-12-25": 5 });
  assert.equal(m.onPaid, false); assert.equal(m.cost, 0); assert.equal(m.free.used, 5);
});

test("data out is split by region and Images is counted from the 1st", async () => {
  const asked = [], mock = mockFetch();
  globalThis.fetch = (url, init) => { if (init?.body?.includes("imagesUnique")) asked.push(JSON.parse(init.body).variables.fromDay); return mock(url, init); };
  const d = await fetchUsage({ token: "x", accounts: [account], account, billingDay: 9, now });
  assert.deepEqual(asked, ["2026-12-01"]);
  const used = (id) => d.meters.find((m) => m.id === id).used;
  assert.ok(used("containers_egress") > used("containers_egress_oc") && used("containers_egress_oc") > used("containers_egress_other"));
  assert.equal(used("images_transforms"), 25 * 260);
});

test("a calendar-month figure is not compared with a cycle starting mid-month", async () => {
  globalThis.fetch = mockFetch();
  const d = await fetchPrevious({ token: "x", account, billingDay: 9, now });
  assert.match(d.unavailable.find((u) => u.id === "images_transforms").reason, /calendar month/);
});
