// The daily check behind alerts. Off unless ALERT_WEBHOOK is set, and run by a Cron Trigger the owner
// adds in the dashboard: the trigger is not in wrangler.jsonc, because the Free plan allows only 5 per
// account and an install must not fail for lack of one.
//
// Nothing is stored. Each run compares usage up to the end of yesterday with usage up to the end of the
// day before, so something is reported on the one day it was crossed.
//
// The webhook address usually carries its own password, so it never appears in an error or a log.
import { fetchForAlert, fetchSpikes, listAccounts } from "./cloudflare.js";
import { METERS, PLAN_FEE, computeMeter } from "./meters.js";
import { METRICS } from "./spikes.js";

const DAY = 86_400_000;
const money = (v) => `$${v.toFixed(2)}`;
const shortDay = (ms) => new Date(ms).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
const label = (m) => `${m.product} ${m.name.toLowerCase()}`;

export class AlertError extends Error {}

const amount = (v) => new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 }).format(v);
/** One spike as a sentence. */
export const spikeLine = (s) => `${s.kind} ${s.name}: ${amount(s.value)}${s.metric === "cpuMs" ? " ms of" : ""} ${METRICS[s.metric].name} on ${shortDay(Date.parse(s.date))}${s.usual ? `, about ${Math.round(s.value / s.usual)} times its usual day` : ""}.`;

export function webhookUrl(value) {
  try {
    const url = new URL(String(value || "").trim());
    return url.protocol === "https:" ? url : null;
  } catch { return null; }
}

const budgetOf = (value) => {
  const n = Number(String(value ?? "").trim().replace(/^\$/, ""));
  return Number.isFinite(n) && n > 0 ? n : 0;
};

/** What was crossed during the last day in `data`, as sentences. */
export function crossings({ series, failed, end, cycle }, { plan, budget }) {
  const found = [];
  let now = 0, before = 0;
  for (const def of METERS) {
    if (failed[def.id]) continue;
    const own = def.calendar ? cycle.month : cycle;
    const after = computeMeter(def, series[def.id], end, own);
    const earlier = end - DAY >= own.start ? computeMeter(def, series[def.id], end - DAY, own) : null;
    now += after.cost;
    before += earlier?.cost || 0;
    if (plan === "paid") {
      if (after.cost > 0 && !(earlier?.cost > 0)) found.push(`${label(after)} passed the included allowance (${money(after.cost)} extra so far).`);
    } else if (after.free) {
      const { limit, per, used } = after.free;
      // A daily limit starts again each day, so each day over it is news. The others are reported once.
      if (used > limit && (per === "day" || !(earlier?.free.used > limit))) found.push(`${label(after)} went over the Free plan limit${per === "day" ? ` on ${shortDay(end)}` : ""}.`);
    }
  }
  const total = PLAN_FEE + now;
  const previous = end - DAY >= cycle.start ? PLAN_FEE + before : 0;
  if (plan === "paid" && budget && total >= budget && previous < budget) found.unshift(`Cost so far ${money(total)} has reached your ${money(budget)} budget.`);
  return { found, total };
}

async function send(env, text) {
  const url = webhookUrl(env.ALERT_WEBHOOK);
  if (!url) throw new AlertError("ALERT_WEBHOOK must be an https:// address.");
  // Discord calls the field `content`; Slack and most others call it `text`.
  const discord = /(^|\.)discord(app)?\.com$/.test(url.hostname);
  const body = discord ? { content: text.slice(0, 2000), allowed_mentions: { parse: [] } } : { text: text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;") };
  let res;
  try {
    // A redirect is not followed: the figures go to the address the owner gave and nowhere else.
    res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), redirect: "manual", signal: AbortSignal.timeout(10_000) });
  } catch {
    throw new AlertError("Could not reach the webhook address.");
  }
  if (!res.ok) throw new AlertError(`The webhook answered HTTP ${res.status}.`);
}

async function read(env, now) {
  let accounts = await listAccounts(env.CLOUDFLARE_API_TOKEN);
  const fixed = env.ACCOUNT_ID && env.ACCOUNT_ID !== "auto" ? env.ACCOUNT_ID : null;
  if (fixed) accounts = accounts.filter((a) => a.id === fixed);
  if (!accounts[0]) throw new Error("The token cannot see that account.");
  const token = env.CLOUDFLARE_API_TOKEN, account = accounts[0];
  const [usage, recent] = await Promise.all([fetchForAlert({ token, account, billingDay: env.BILLING_DAY, now }), fetchSpikes({ token, account, now })]);
  return { account, ...usage, ...recent };
}

/** Returns true when a message was sent. `test` sends one whatever the figures say. */
export async function runAlerts(env, now = Date.now(), { test = false } = {}) {
  if (!env.ALERT_WEBHOOK) {
    if (test) throw new AlertError("ALERT_WEBHOOK is not set.");
    return false;
  }
  const plan = env.DEFAULT_PLAN === "free" ? "free" : "paid";
  const budget = budgetOf(env.ALERT_BUDGET);
  let data;
  try {
    data = await read(env, now);
  } catch (e) {
    // Silence would read as "nothing crossed", so a failed check is itself sent.
    await send(env, `Usage Meter could not check your usage: ${e.message}`);
    return true;
  }
  const { found, total } = crossings(data, { plan, budget });
  // A long run of busy Workers is cut to the five that would cost most, so the message stays readable.
  const spikes = data.spikes.slice(0, 5).map(spikeLine);
  if (data.spikes.length > 5) spikes.push(`${data.spikes.length - 5} more: open the dashboard.`);
  if (!test && !found.length && !spikes.length) return false;

  const lines = [`Usage Meter: ${data.account.name}, cycle from ${shortDay(data.cycle.start)}, figures to the end of ${shortDay(data.end)} (UTC)`];
  if (test) {
    lines.push("This is a test. The webhook works.");
    if (plan === "paid") lines.push(`Estimated cost so far: ${money(total)}. ${budget ? `Alert budget: ${money(budget)}.` : "No alert budget: set ALERT_BUDGET to be told about one."}`);
  }
  lines.push(...[...found, ...spikes].map((f) => `• ${f}`));
  const missed = METERS.filter((m) => data.failed[m.id]).map(label);
  if (missed.length) lines.push(`Not checked, because Cloudflare did not return them: ${missed.join(", ")}.`);
  if (data.missed.length) lines.push(`Not checked for spikes: ${data.missed.map((m) => m.label).join(", ")}.`);
  await send(env, lines.join("\n"));
  return true;
}
