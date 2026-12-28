import { createRemoteJWKSet, jwtVerify } from "jose";
import { AlertError, runAlerts } from "./alerts.js";
import { fetchDomains, fetchPrevious, fetchUsage, listAccounts } from "./cloudflare.js";

const COOKIE = "__Host-usage_meter";
const SESSION_DAYS = 30, CACHE_MS = 5 * 60_000, REFRESH_MS = 30_000, MIN_PASSWORD = 12;
const enc = new TextEncoder();
const cache = new Map(); // per isolate: saves API calls, never holds anything a signed-in user could not see
const keySets = new Map(); // Access signing keys, fetched once per isolate and refreshed by jose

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

// Accepts the team domain with or without https://, and nothing that is not a Cloudflare Access address.
export function teamUrl(value) {
  const host = String(value || "").trim().replace(/^https:\/\//i, "").replace(/\/+$/, "").toLowerCase();
  return /^[a-z0-9-]+\.cloudflareaccess\.com$/.test(host) ? `https://${host}` : null;
}

// Setting either Access value switches the password off, so a half-finished setup shows nothing.
const usesAccess = (env) => Boolean(env.TEAM_DOMAIN || env.POLICY_AUD);

// Access signs every request it lets through. Checking the signature here means a Worker address
// that Access does not cover (switched off, a preview URL, a new route) still shows nothing.
export async function accessUser(req, env, getKey) {
  const issuer = teamUrl(env.TEAM_DOMAIN), token = req.headers.get("Cf-Access-Jwt-Assertion");
  if (!issuer || !env.POLICY_AUD || !token) return null;
  if (!getKey) {
    getKey = keySets.get(issuer);
    if (!getKey) keySets.set(issuer, (getKey = createRemoteJWKSet(new URL(`${issuer}/cdn-cgi/access/certs`))));
  }
  try {
    const { payload } = await jwtVerify(token, getKey, { issuer, audience: env.POLICY_AUD.trim(), algorithms: ["RS256"], requiredClaims: ["exp"] });
    return payload;
  } catch {
    return null;
  }
}

// One IPv6 connection usually holds a whole /64, so count the block rather than each address.
export function visitorKey(ip) {
  if (!ip) return "unknown";
  if (!ip.includes(":") || ip.includes(".")) return ip;
  const [head, tail] = ip.toLowerCase().split("::");
  const a = head ? head.split(":") : [], b = tail ? tail.split(":") : [];
  const groups = tail === undefined ? a : [...a, ...Array(Math.max(0, 8 - a.length - b.length)).fill("0"), ...b];
  return `${groups.slice(0, 4).map((g) => g.replace(/^0+(?=.)/, "")).join(":")}::/64`;
}

async function cached(key, force, load) {
  const hit = cache.get(key), age = hit ? Date.now() - hit.at : Infinity;
  if (hit && age < (force ? REFRESH_MS : CACHE_MS)) return hit.data;
  const data = await load();
  cache.set(key, { at: Date.now(), data });
  return data;
}

export function setupProblem(env) {
  if (usesAccess(env)) {
    if (!env.TEAM_DOMAIN || !env.POLICY_AUD) return "Cloudflare Access needs both TEAM_DOMAIN and POLICY_AUD. Add the missing secret on this Worker.";
    if (!teamUrl(env.TEAM_DOMAIN)) return "TEAM_DOMAIN must look like https://your-team.cloudflareaccess.com. Change the secret on this Worker.";
  }
  else if (!env.DASHBOARD_PASSWORD) return "DASHBOARD_PASSWORD is not set. Add it as a secret on this Worker.";
  else if (env.DASHBOARD_PASSWORD.length < MIN_PASSWORD) return `DASHBOARD_PASSWORD must be at least ${MIN_PASSWORD} characters. Change the secret on this Worker.`;
  if (!env.CLOUDFLARE_API_TOKEN) return "CLOUDFLARE_API_TOKEN is not set. Add it as a secret on this Worker.";
  return null;
}

// Returns the response to send, or null when the visitor is signed in.
async function passwordGate(req, env, url) {
  const pw = env.DASHBOARD_PASSWORD;
  if (url.pathname === "/api/login" && req.method === "POST") {
    // Counted before the password is checked, so a blocked visitor learns nothing from a guess.
    const limit = await env.LOGIN_LIMITER?.limit({ key: visitorKey(req.headers.get("CF-Connecting-IP")) });
    if (limit && !limit.success) return json({ error: "Too many attempts. Wait a minute and try again." }, 429, { "Retry-After": "60" });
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
  return null;
}

let testedAt = 0;

// Sends a message to the owner's webhook on request. The custom header means another website cannot
// make a signed-in browser do it: a cross-site request with that header is refused before it is sent.
async function alertTest(req, env) {
  if (req.headers.get("X-Usage-Meter") !== "alert-test") return json({ error: "Not allowed" }, 403);
  if (Date.now() - testedAt < REFRESH_MS) return json({ error: "A test was just sent. Wait half a minute." }, 429);
  testedAt = Date.now();
  try {
    await runAlerts(env, Date.now(), { test: true });
    return json({ ok: true });
  } catch (e) {
    return json({ error: e instanceof AlertError ? e.message : "The test could not be sent." }, 502);
  }
}

export default {
  async scheduled(controller, env) {
    await runAlerts(env, controller.scheduledTime);
  },

  async fetch(req, env) {
    const url = new URL(req.url);
    if (!url.pathname.startsWith("/api/")) return env.ASSETS.fetch(req);
    const problem = setupProblem(env);
    if (problem) return json({ error: problem, setup: true }, 503);
    const access = usesAccess(env);
    if (access) {
      if (!(await accessUser(req, env))) return json({ error: "Cloudflare Access did not confirm who you are. Check that Access is on for this address, and that TEAM_DOMAIN and POLICY_AUD match it." }, 403);
    } else {
      const answer = await passwordGate(req, env, url);
      if (answer) return answer;
    }
    if (url.pathname === "/api/alert-test" && req.method === "POST") return alertTest(req, env);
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
        return json({ ...data, access, alerts: Boolean(env.ALERT_WEBHOOK), defaultPlan: env.DEFAULT_PLAN === "free" ? "free" : "paid" });
      }
      if (url.pathname === "/api/previous") return json(await cached(`previous:${account.id}`, force, () => fetchPrevious({ token, account, billingDay: env.BILLING_DAY })));
      if (url.pathname === "/api/domains") return json(await cached(`domains:${account.id}`, force, () => fetchDomains({ token, account })));
      return json({ error: "Not found" }, 404);
    } catch (e) {
      return json({ error: `Cloudflare API: ${e.message}` }, 502);
    }
  },
};
