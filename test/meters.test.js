import test from "node:test";
import assert from "node:assert/strict";
import { METERS, computeMeter, cycleFor, dayList, overageCost } from "../src/meters.js";
import { fillStock, summariseBilling } from "../src/cloudflare.js";
import worker, { makeSession, validSession } from "../src/index.js";

const def = (id) => METERS.find((m) => m.id === id);
const u = (s) => Date.parse(s);
const dec = { start: u("2026-12-01"), end: u("2027-01-01") };

test("cycle handles mid-month and short months", () => {
  assert.deepEqual(cycleFor(u("2026-12-25T10:00Z"), 1), dec);
  assert.deepEqual(cycleFor(u("2026-12-05"), 14), { start: u("2026-11-14"), end: u("2026-12-14") });
  assert.deepEqual(cycleFor(u("2027-03-01"), 31), { start: u("2027-02-28"), end: u("2027-03-31") });
  assert.deepEqual(cycleFor(u("2026-12-25"), "junk"), dec);
});
test("overage rounds up to the next unit", () => {
  assert.equal(overageCost(10_000_000, 10_000_000, 1e6, 0.3), 0);
  assert.equal(overageCost(10_000_001, 10_000_000, 1e6, 0.3), 0.3);
  assert.equal(overageCost(12_000_000, 10_000_000, 1e6, 0.3), 0.6);
  assert.equal(overageCost(900_000, 400_000, 1e6, 12.5), 12.5); // Cloudflare's own Durable Objects example
});
test("flow meter totals and projects", () => {
  const m = computeMeter(def("workers_requests"), { "2026-12-01": 6e6, "2026-12-10": 6e6 }, u("2026-12-16T12:00Z"), dec);
  assert.equal(m.used, 12e6); assert.equal(m.projected, 24e6);
  assert.equal(m.cost.toFixed(2), "0.60"); assert.equal(m.projectedCost.toFixed(2), "4.20");
  assert.deepEqual(m.peak, { date: "2026-12-01", value: 6e6 });
});
test("storage is GB-month and holds the last value for the projection", () => {
  const s = Object.fromEntries(dayList(dec.start, u("2026-12-15")).map((d) => [d, 30e9]));
  const m = computeMeter(def("r2_storage"), s, u("2026-12-15"), dec);
  assert.equal(m.used, 15e9); assert.equal(m.projected, 31e9);
});
test("R2 price follows the announced change", () => {
  const c = { start: u("2027-03-01"), end: u("2027-04-01") };
  assert.equal(computeMeter(def("r2_storage"), {}, u("2027-03-14"), c).price, 0.015);
  assert.equal(computeMeter(def("r2_storage"), {}, u("2027-03-15"), c).price, 0.0185);
});
test("Workers AI allowance is daily and does not roll over", () => {
  const m = computeMeter(def("ai_neurons"), { "2026-12-01": 15_000, "2026-12-02": 0 }, u("2026-12-03"), dec);
  assert.equal(m.cost.toFixed(3), "0.055");
});
test("storage gaps are filled, deleted resources drop out", () => {
  const days = dayList(u("2026-12-01"), u("2026-12-07"));
  const t = fillStock({ live: { "2026-12-01": 5, "2026-12-03": 5, "2026-12-06": 7 }, gone: { "2026-12-01": 100 } }, days);
  assert.deepEqual(days.map((d) => t[d]), [105, 5, 5, 5, 5, 7, 7]);
});
test("billing leaves out earlier periods", () => {
  const rec = (start, charge, n) => ({ ServiceName: "Workers", ContractedCost: n, ConsumedQuantity: n, BillingPeriodStart: `${start}T00:00:00Z`, ChargePeriodStart: `${charge}T00:00:00Z` });
  const b = summariseBilling([rec("2026-11-09", "2026-11-20", 100), rec("2026-12-09", "2026-11-30", 10), rec("2026-12-09", "2026-12-10", 1), rec("2026-12-01", "2026-12-02", 2)], u("2026-12-25"));
  assert.equal(b.total, 3); assert.equal(b.services[0].quantity, 3); assert.equal(b.start, "2026-12-09T00:00:00Z");
  // A new period with no records yet still gives the cycle day, and no old charges.
  const rolled = summariseBilling([rec("2026-12-09", "2026-12-10", 1)], u("2027-01-09"));
  assert.equal(rolled.total, 0); assert.equal(rolled.start, "2026-12-09T00:00:00Z");
  // A 31st anchor starts on 28 February and runs to 31 March.
  assert.equal(summariseBilling([rec("2027-02-28", "2027-03-29", 1)], u("2027-03-30")).total, 1);
});
test("billing records are summed per service", () => {
  const b = summariseBilling([{ ServiceName: "Workers", ContractedCost: 1, ConsumedQuantity: 2, BillingPeriodStart: "2026-12-04T00:00:00Z" }, { ServiceName: "Workers", ContractedCost: 0.5, ConsumedQuantity: 1 }], u("2026-12-25"));
  assert.equal(b.total, 1.5); assert.equal(b.services[0].quantity, 3); assert.equal(b.start, "2026-12-04T00:00:00Z");
});
test("sessions expire and cannot be forged", async () => {
  const s = await makeSession("correct horse battery", 0);
  assert.equal(await validSession("correct horse battery", s, 1), true);
  assert.equal(await validSession("correct horse battery", s, 31 * 86_400_000), false);
  assert.equal(await validSession("another password!", s, 1), false);
  assert.equal(await validSession("correct horse battery", `9${s}`, 1), false);
  assert.equal(await validSession("correct horse battery", undefined, 1), false);
});
test("the API fails closed", async () => {
  const get = (env, path = "/api/usage", init) => worker.fetch(new Request(`https://x.dev${path}`, init), env);
  assert.equal((await get({})).status, 503);
  assert.equal((await get({ DASHBOARD_PASSWORD: "short", CLOUDFLARE_API_TOKEN: "t" })).status, 503);
  const env = { DASHBOARD_PASSWORD: "correct horse battery", CLOUDFLARE_API_TOKEN: "t" };
  assert.equal((await get(env)).status, 401);
  assert.equal((await get(env, "/api/domains")).status, 401);
  assert.equal((await get(env, "/api/login", { method: "POST", body: '{"password":"no"}' })).status, 401);
  assert.match((await get(env, "/api/login", { method: "POST", body: '{"password":"correct horse battery"}' })).headers.get("Set-Cookie"), /HttpOnly; Secure; SameSite=Strict/);
});
