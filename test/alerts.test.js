import test from "node:test";
import assert from "node:assert/strict";
import { mockFetch } from "./mock.js";
import { crossings, runAlerts, webhookUrl } from "../src/alerts.js";
import { METERS, cycleFor } from "../src/meters.js";
import worker, { makeSession } from "../src/index.js";

const now = Date.parse("2026-12-25T06:00Z"), end = Date.parse("2026-12-25T00:00Z") - 1;
const cycle = { ...cycleFor(end, 1), month: cycleFor(end, 1) };
const data = (series) => ({ series: { ...Object.fromEntries(METERS.map((m) => [m.id, {}])), ...series }, failed: {}, end, cycle });
const HOOK = "https://hooks.example/services/secret-part";
const env = { CLOUDFLARE_API_TOKEN: "x", DASHBOARD_PASSWORD: "a-long-password", ALERT_WEBHOOK: HOOK, BILLING_DAY: "1" };

// Records what is sent to the webhook; everything else goes to the mock Cloudflare API.
function capture(status = 200) {
  const sent = [], mock = mockFetch();
  globalThis.fetch = async (url, init) => {
    if (String(url) !== HOOK) return mock(url, init);
    sent.push({ body: JSON.parse(init.body), redirect: init.redirect });
    return new Response("", { status });
  };
  return sent;
}

test("an allowance is reported only on the day it is passed", () => {
  const paid = { plan: "paid", budget: 0 };
  assert.match(crossings(data({ workers_requests: { "2026-12-23": 9e6, "2026-12-24": 2e6 } }), paid).found[0], /Workers requests passed/);
  assert.deepEqual(crossings(data({ workers_requests: { "2026-12-22": 11e6, "2026-12-24": 2e6 } }), paid).found, []);
});

test("the budget is reported when the cost reaches it, and not again", () => {
  const series = { workers_requests: { "2026-12-23": 20e6, "2026-12-24": 20e6 } }; // $5 + $9 after, $5 + $3 before
  assert.match(crossings(data(series), { plan: "paid", budget: 10 }).found[0], /reached your \$10\.00 budget/);
  assert.ok(!crossings(data(series), { plan: "paid", budget: 7 }).found.some((f) => f.includes("budget")));
});

test("on the Free plan each day over a daily limit is reported", () => {
  const free = { plan: "free", budget: 1 };
  const found = crossings(data({ workers_requests: { "2026-12-23": 200_000, "2026-12-24": 200_000 } }), free).found;
  assert.deepEqual(found, ["Workers requests went over the Free plan limit on 24 Dec."]);
});

test("only an https webhook is accepted", () => {
  assert.equal(webhookUrl("http://hooks.example/x"), null);
  assert.equal(webhookUrl("not a url"), null);
  assert.ok(webhookUrl(" https://hooks.example/x "));
});

test("nothing is asked or sent without a webhook", async () => {
  globalThis.fetch = () => assert.fail("no call expected");
  assert.equal(await runAlerts({ CLOUDFLARE_API_TOKEN: "x" }, now), false);
});

test("a test message is sent, within the Free plan's 50 subrequests", async () => {
  const sent = capture(), inner = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = (...a) => (calls++, inner(...a));
  await runAlerts(env, now, { test: true });
  assert.match(sent[0].body.text, /This is a test/);
  assert.equal(sent[0].redirect, "manual");
  assert.ok(calls + 10 < 50, `${calls} calls`);
});

test("a check that fails says so, without the token or the webhook", async () => {
  const sent = [];
  globalThis.fetch = async (url, init) => (String(url) === HOOK ? (sent.push(JSON.parse(init.body).text), new Response("")) : mockFetch({ deny: ["graphql"] })(url, init));
  await runAlerts(env, now);
  assert.match(sent[0], /could not check/);
  assert.ok(!sent[0].includes("secret-part"));
});

test("a webhook that fails is reported without its address", async () => {
  capture(302);
  await assert.rejects(runAlerts(env, now, { test: true }), (e) => /HTTP 302/.test(e.message) && !e.message.includes("secret-part"));
});

test("the test button needs a session and the custom header", async () => {
  const sent = capture();
  const cookie = `__Host-usage_meter=${await makeSession(env.DASHBOARD_PASSWORD, Date.now())}`;
  const call = (headers) => worker.fetch(new Request("https://meter.example/api/alert-test", { method: "POST", headers }), env);
  assert.equal((await call({ "X-Usage-Meter": "alert-test" })).status, 401);
  assert.equal((await call({ Cookie: cookie })).status, 403);
  assert.equal(sent.length, 0);
  assert.equal((await call({ Cookie: cookie, "X-Usage-Meter": "alert-test" })).status, 200);
  assert.equal(sent.length, 1);
  assert.equal((await call({ Cookie: cookie, "X-Usage-Meter": "alert-test" })).status, 429);
});
