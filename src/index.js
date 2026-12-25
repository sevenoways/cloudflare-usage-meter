import { fetchDomains, fetchUsage, listAccounts } from "./cloudflare.js";

const COOKIE = "__Host-usage_meter";
const SESSION_DAYS = 30, CACHE_MS = 5 * 60_000, REFRESH_MS = 30_000, MIN_PASSWORD = 12;
const enc = new TextEncoder();
const cache = new Map(); // per isolate: saves API calls, never holds anything a signed-in user could not see

const json = (data, status = 200, headers = {}) => Response.json(data, { status, headers: { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", ...headers } });
const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");

async function hmac(secret, text) {
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return hex(await crypto.subtle.sign("HMAC", key, enc.encode(text)));
}
function sameHex(a, b) { // both are fixed-length digests
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}
export async function makeSession(password, now) {
  const exp = String(now + SESSION_DAYS * 86_400_000);
  return `${exp}.${await hmac(password, `session:${exp}`)}`;
}
export async function validSession(password, value, now) {
  const [exp, sig] = String(value || "").split(".");
  return /^\d+$/.test(exp) && Boolean(sig) && Number(exp) > now && sameHex(sig, await hmac(password, `session:${exp}`));
}
const readCookie = (req) => (req.headers.get("Cookie") || "").split(/;\s*/).find((c) => c.startsWith(`${COOKIE}=`))?.slice(COOKIE.length + 1);

async function cached(key, force, load) {
  const hit = cache.get(key), age = hit ? Date.now() - hit.at : Infinity;
  if (hit && age < (force ? REFRESH_MS : CACHE_MS)) return hit.data;
  const data = await load();
  cache.set(key, { at: Date.now(), data });
  return data;
}

export function setupProblem(env) {
  if (!env.DASHBOARD_PASSWORD) return "DASHBOARD_PASSWORD is not set. Add it as a secret on this Worker.";
  if (env.DASHBOARD_PASSWORD.length < MIN_PASSWORD) return `DASHBOARD_PASSWORD must be at least ${MIN_PASSWORD} characters. Change the secret on this Worker.`;
  if (!env.CLOUDFLARE_API_TOKEN) return "CLOUDFLARE_API_TOKEN is not set. Add it as a secret on this Worker.";
  return null;
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (!url.pathname.startsWith("/api/")) return env.ASSETS.fetch(req);
    const problem = setupProblem(env);
    if (problem) return json({ error: problem, setup: true }, 503);
    const pw = env.DASHBOARD_PASSWORD;

    if (url.pathname === "/api/login" && req.method === "POST") {
      const body = await req.json().catch(() => ({}));
      const [a, b] = await Promise.all([hmac(pw, String(body?.password ?? "")), hmac(pw, pw)]);
      if (!sameHex(a, b)) {
        await new Promise((r) => setTimeout(r, 1000));
        return json({ error: "That password is not right." }, 401);
      }
      return json({ ok: true }, 200, { "Set-Cookie": `${COOKIE}=${await makeSession(pw, Date.now())}; Path=/; Max-Age=${SESSION_DAYS * 86400}; HttpOnly; Secure; SameSite=Strict` });
    }
    if (url.pathname === "/api/logout" && req.method === "POST") return json({ ok: true }, 200, { "Set-Cookie": `${COOKIE}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Strict` });
    if (!(await validSession(pw, readCookie(req), Date.now()))) return json({ error: "Sign in to continue.", login: true }, 401);
    if (req.method !== "GET") return json({ error: "Method not allowed" }, 405);

    try {
      const token = env.CLOUDFLARE_API_TOKEN;
      let accounts = await cached("accounts", false, () => listAccounts(token));
      const fixed = env.ACCOUNT_ID && env.ACCOUNT_ID !== "auto" ? env.ACCOUNT_ID : null;
      if (fixed) accounts = accounts.filter((a) => a.id === fixed);
      const wanted = url.searchParams.get("account");
      const account = wanted ? accounts.find((a) => a.id === wanted) : accounts[0];
      if (!account) return json({ error: "The token cannot see that account." }, 404);
      const force = url.searchParams.has("refresh");
      if (url.pathname === "/api/usage") {
        const data = await cached(`usage:${account.id}`, force, () => fetchUsage({ token, accounts, account, billingDay: env.BILLING_DAY }));
        return json({ ...data, defaultPlan: env.DEFAULT_PLAN === "free" ? "free" : "paid" });
      }
      if (url.pathname === "/api/domains") return json(await cached(`domains:${account.id}`, force, () => fetchDomains({ token, account })));
      return json({ error: "Not found" }, 404);
    } catch (e) {
      return json({ error: `Cloudflare API: ${e.message}` }, 502);
    }
  },
};
