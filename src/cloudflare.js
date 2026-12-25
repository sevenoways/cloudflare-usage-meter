import { METERS, NOT_MEASURED, PLAN_FEE, computeMeter, cycleFor, dayList, isoDay } from "./meters.js";

const API = "https://api.cloudflare.com/client/v4";
const CLASS_A = new Set(["ListBuckets", "PutBucket", "ListObjects", "PutObject", "CopyObject", "CompleteMultipartUpload", "CreateMultipartUpload", "LifecycleStorageTierTransition", "ListMultipartUploads", "UploadPart", "UploadPartCopy", "ListParts", "PutBucketEncryption", "PutBucketCors", "PutBucketLifecycleConfiguration"]);
const CLASS_B = new Set(["HeadBucket", "HeadObject", "GetObject", "UsageSummary", "GetBucketEncryption", "GetBucketLocation", "GetBucketCors", "GetBucketLifecycleConfiguration"]);
const MAX_ROWS = 10_000;

export class ApiError extends Error {
  constructor(message, status) { super(message); this.status = status; }
}

export async function cf(token, path, body) {
  const res = await fetch(API + path, {
    method: body ? "POST" : "GET",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || json.success === false || json.errors?.length) {
    const msg = (json.errors || []).map((e) => e.message).filter(Boolean).join("; ") || `HTTP ${res.status}`;
    throw new ApiError(msg, res.status);
  }
  return json;
}

const T = "datetime_geq:$from,datetime_leq:$to";
const D = "date_geq:$fromDay,date_leq:$toDay";
const add = (o, k, v) => { o[k] = (o[k] || 0) + (Number(v) || 0); };

// One entry per analytics dataset. A dataset that fails only blanks its own meters.
const SOURCES = [
  { ids: ["workers_requests", "workers_cpu"], ds: "workersInvocationsAdaptive", f: T, q: "sum{requests cpuTimeUs} dimensions{date}",
    map: (r, s) => { add(s.workers_requests, r.dimensions.date, r.sum.requests); add(s.workers_cpu, r.dimensions.date, r.sum.cpuTimeUs / 1000); } },
  { ids: ["workers_requests"], label: "Pages Functions", ds: "pagesFunctionsInvocationsAdaptiveGroups", f: T, q: "sum{requests} dimensions{date}",
    map: (r, s) => add(s.workers_requests, r.dimensions.date, r.sum.requests) },
  { ids: ["build_minutes"], ds: "workersBuildsBuildMinutesAdaptiveGroups", f: T, q: "sum{buildMinutes} dimensions{date}",
    map: (r, s) => add(s.build_minutes, r.dimensions.date, r.sum.buildMinutes) },
  { ids: ["kv_reads", "kv_writes", "kv_deletes", "kv_lists"], ds: "kvOperationsAdaptiveGroups", f: D, q: "sum{requests} dimensions{date actionType}",
    map: (r, s) => { const k = `kv_${r.dimensions.actionType}s`; if (s[k]) add(s[k], r.dimensions.date, r.sum.requests); } },
  { ids: ["kv_storage"], ds: "kvStorageAdaptiveGroups", f: D, q: "max{byteCount} dimensions{date namespaceId}", stock: (r) => ["kv_storage", r.dimensions.namespaceId, r.max.byteCount] },
  { ids: ["d1_rows_read", "d1_rows_written"], ds: "d1AnalyticsAdaptiveGroups", f: D, q: "sum{rowsRead rowsWritten} dimensions{date}",
    map: (r, s) => { add(s.d1_rows_read, r.dimensions.date, r.sum.rowsRead); add(s.d1_rows_written, r.dimensions.date, r.sum.rowsWritten); } },
  { ids: ["d1_storage"], ds: "d1StorageAdaptiveGroups", f: D, q: "max{databaseSizeBytes} dimensions{date databaseId}", stock: (r) => ["d1_storage", r.dimensions.databaseId, r.max.databaseSizeBytes] },
  { ids: ["r2_class_a", "r2_class_b", "r2_ia_class_a", "r2_ia_class_b"], ds: "r2OperationsAdaptiveGroups", f: T, q: "sum{requests} dimensions{date actionType storageClass}",
    map: (r, s) => {
      const c = CLASS_A.has(r.dimensions.actionType) ? "a" : CLASS_B.has(r.dimensions.actionType) ? "b" : null;
      if (c) add(s[`r2_${r.dimensions.storageClass === "InfrequentAccess" ? "ia_" : ""}class_${c}`], r.dimensions.date, r.sum.requests);
    } },
  { ids: ["r2_storage", "r2_ia_storage"], ds: "r2StorageAdaptiveGroups", f: D, q: "max{payloadSize metadataSize} dimensions{date bucketName storageClass}",
    stock: (r) => [r.dimensions.storageClass === "InfrequentAccess" ? "r2_ia_storage" : "r2_storage", r.dimensions.bucketName, r.max.payloadSize + r.max.metadataSize] },
  { ids: ["do_requests"], ds: "durableObjectsInvocationsAdaptiveGroups", f: T, q: "sum{requests} dimensions{date}", map: (r, s) => add(s.do_requests, r.dimensions.date, r.sum.requests) },
  { ids: ["do_duration", "do_rows_read", "do_rows_written"], ds: "durableObjectsPeriodicGroups", f: D, q: "sum{duration rowsRead rowsWritten} dimensions{date}",
    map: (r, s) => { add(s.do_duration, r.dimensions.date, r.sum.duration); add(s.do_rows_read, r.dimensions.date, r.sum.rowsRead); add(s.do_rows_written, r.dimensions.date, r.sum.rowsWritten); } },
  { ids: ["do_storage"], ds: "durableObjectsSqlStorageGroups", f: D, q: "max{storedBytes} dimensions{date namespaceId}", stock: (r) => ["do_storage", r.dimensions.namespaceId, r.max.storedBytes] },
  { ids: ["queues_ops"], ds: "queueMessageOperationsAdaptiveGroups", f: T, q: "sum{billableOperations} dimensions{date}", map: (r, s) => add(s.queues_ops, r.dimensions.date, r.sum.billableOperations) },
  { ids: ["workflows_steps"], ds: "workflowsAdaptiveGroups", f: T, q: "sum{stepCount} dimensions{date}", map: (r, s) => add(s.workflows_steps, r.dimensions.date, r.sum.stepCount) },
  { ids: ["ai_neurons"], ds: "aiInferenceAdaptiveGroups", f: D, q: "sum{totalNeurons} dimensions{date}", map: (r, s) => add(s.ai_neurons, r.dimensions.date, r.sum.totalNeurons) },
  { ids: ["vectorize_queried"], ds: "vectorizeV2QueriesAdaptiveGroups", f: T, q: "sum{queriedVectorDimensions} dimensions{date}", map: (r, s) => add(s.vectorize_queried, r.dimensions.date, r.sum.queriedVectorDimensions) },
  { ids: ["vectorize_stored"], ds: "vectorizeV2StorageAdaptiveGroups", f: D, q: "max{storedVectorDimensions} dimensions{date indexName}", stock: (r) => ["vectorize_stored", r.dimensions.indexName, r.max.storedVectorDimensions] },
];

/** Storage is reported per resource and can skip days or lag by one or two. Fill those gaps, but let deleted resources drop out. */
export function fillStock(points, days) {
  const total = {};
  for (const byDay of Object.values(points)) {
    const last = days.reduce((l, d, i) => (d in byDay ? i : l), -1);
    let carry = 0;
    days.forEach((d, i) => {
      if (d in byDay) carry = byDay[d];
      else if (i > last && days.length - 1 - last > 2) carry = 0;
      add(total, d, carry);
    });
  }
  return total;
}

export function gqlFor(ds, filter, fields, extra = "") {
  const vars = filter === T ? "$from:Time!,$to:Time!" : "$fromDay:Date!,$toDay:Date!";
  return `query($account:string!,${vars}){viewer{accounts(filter:{accountTag:$account}){rows:${ds}(limit:${MAX_ROWS}${extra},filter:{${filter}}){${fields}}}}}`;
}

async function rows(token, vars, ds, filter, fields, extra) {
  const { account, from, to, fromDay, toDay } = vars;
  const variables = filter === T ? { account, from, to } : { account, fromDay, toDay };
  const r = await cf(token, "/graphql", { query: gqlFor(ds, filter, fields, extra), variables });
  const acct = r.data?.viewer?.accounts?.[0];
  if (!acct) throw new ApiError("The token cannot read analytics for this account", 403);
  return acct.rows || [];
}

const soft = async (p) => { try { return { ok: true, value: await p }; } catch (e) { return { ok: false, error: e.message, status: e.status }; } };

function inCurrentPeriod(r, now) {
  const start = Date.parse(r.BillingPeriodStart);
  if (Number.isNaN(start)) return true;
  if (Date.parse(r.ChargePeriodStart) < start) return false;
  const day = new Date(start).getUTCDate();
  // A period starting on the last day of a month may belong to a 29th-31st anchor, clamped.
  const clamped = day >= 28 && new Date(start + 86_400_000).getUTCDate() === 1;
  return now < cycleFor(start, clamped ? 31 : day).end;
}

/** Cloudflare's own billed figures (Billing Read). This endpoint is marked alpha, so everything here is optional. */
export function summariseBilling(records, now = Date.now()) {
  const services = {};
  let start = null, currency = "USD";
  for (const r of records || []) {
    // The newest period start gives the cycle day, even before the new period has any usage.
    if (r.BillingPeriodStart && (!start || r.BillingPeriodStart > start)) start = r.BillingPeriodStart;
    currency = r.BillingCurrency || currency;
    // The API can return the previous period too, which must not be added to this one.
    if (!inCurrentPeriod(r, now)) continue;
    const name = r.ServiceName || "Other";
    services[name] ||= { name, cost: 0, quantity: 0, unit: r.ConsumedUnit || "" };
    services[name].cost += Number(r.ContractedCost) || 0;
    services[name].quantity += Number(r.ConsumedQuantity) || 0;
  }
  const list = Object.values(services).sort((a, b) => b.cost - a.cost || a.name.localeCompare(b.name));
  return { services: list, total: list.reduce((a, s) => a + s.cost, 0), currency, start };
}

export async function listAccounts(token) {
  const out = [];
  for (let page = 1; page <= 10; page++) {
    const r = await cf(token, `/accounts?per_page=50&page=${page}`);
    out.push(...r.result.map((a) => ({ id: a.id, name: a.name })));
    if (page >= (r.result_info?.total_pages || 1)) break;
  }
  return out;
}

export async function fetchUsage({ token, accounts, account, billingDay, now = Date.now() }) {
  const billingRes = await soft(cf(token, `/accounts/${account.id}/billable-usage`));
  const billing = billingRes.ok ? summariseBilling(billingRes.value.result, now) : null;
  const periodStart = billing?.start ? Date.parse(billing.start) : NaN;
  const fresh = periodStart <= now && now - periodStart < 32 * 86_400_000;
  const cycle = cycleFor(now, fresh ? new Date(periodStart).getUTCDate() : billingDay);
  const days = dayList(cycle.start, now);
  const vars = { account: account.id, from: new Date(cycle.start).toISOString(), to: new Date(now).toISOString(), fromDay: days[0], toDay: days.at(-1) };

  const series = Object.fromEntries(METERS.map((m) => [m.id, {}]));
  const failed = {}, warnings = [];

  const [, scripts, logs] = await Promise.all([
    Promise.all(SOURCES.map(async (src) => {
      const r = await soft(rows(token, vars, src.ds, src.f, src.q));
      if (!r.ok) {
        if (src.label) warnings.push(`${src.label}: ${r.error}`);
        else for (const id of src.ids) failed[id] = r.error;
        return;
      }
      if (r.value.length >= MAX_ROWS) warnings.push(`${src.ds} returned the maximum number of rows, so it may read low.`);
      if (src.map) return r.value.forEach((x) => src.map(x, series));
      const byMeter = {};
      for (const x of r.value) {
        const [id, resource, v] = src.stock(x);
        ((byMeter[id] ||= {})[resource] ||= {})[x.dimensions.date] = Number(v) || 0;
      }
      for (const [id, points] of Object.entries(byMeter)) series[id] = fillStock(points, days);
    })),
    soft(rows(token, vars, "workersInvocationsAdaptive", T, "sum{requests cpuTimeUs errors} dimensions{scriptName}", ",orderBy:[sum_requests_DESC]")),
    soft(cf(token, `/accounts/${account.id}/workers/observability/usage?from=${cycle.start}&to=${now}`)),
  ]);

  if (logs.ok) for (const b of logs.value.result?.breakdown || []) add(series.logs_ingest, String(b.bin).slice(0, 10), b.eventSize);
  else failed.logs_ingest = logs.status === 401 || logs.status === 403 ? `Add Workers Observability: Read to the token (Cloudflare said: ${logs.error}, HTTP ${logs.status})` : logs.error;
  for (const m of METERS) if (m.from) for (const d of Object.keys(series[m.id])) if (d < m.from) delete series[m.id][d];

  // Nothing readable at all means the token is wrong, which is an error and not a page of zeros.
  if (SOURCES.every((s) => s.label || s.ids.every((id) => failed[id]))) throw new ApiError(`Cloudflare analytics refused the token: ${failed.workers_requests}`, 502);

  const meters = METERS.filter((m) => !failed[m.id]).map((m) => computeMeter(m, series[m.id], now, cycle));
  return {
    fetchedAt: new Date(now).toISOString(),
    account, accounts, planFee: PLAN_FEE,
    cycle: { start: isoDay(cycle.start), end: isoDay(cycle.end), source: fresh ? "billing" : "setting", elapsed: Math.min(1, (now - cycle.start) / (cycle.end - cycle.start)) },
    meters,
    unavailable: METERS.filter((m) => failed[m.id]).map((m) => ({ name: `${m.product} ${m.name.toLowerCase()}`, reason: failed[m.id] })),
    warnings, notMeasured: NOT_MEASURED,
    scripts: scripts.ok ? scripts.value.map((r) => ({ name: !r.dimensions.scriptName || r.dimensions.scriptName === "__unknown__" ? "Not named by Cloudflare" : r.dimensions.scriptName, requests: r.sum.requests, cpuMs: r.sum.cpuTimeUs / 1000, errors: r.sum.errors })) : [],
    billing: billing ? { total: billing.total, currency: billing.currency, services: billing.services } : null,
    billingError: billingRes.ok ? null : billingRes.status === 401 || billingRes.status === 403 ? "Add Billing: Read to the token to show what Cloudflare has billed." : billingRes.error,
  };
}

/** Traffic per domain, last 30 days. Kept separate because large accounts need many calls. */
export async function fetchDomains({ token, account, now = Date.now() }) {
  const MAX_PAGES = 6; // 300 domains: 6 list calls + 30 analytics calls stays under the Free plan's 50 subrequests
  const zones = [];
  let total = 0;
  for (let page = 1; page <= MAX_PAGES; page++) {
    const r = await cf(token, `/zones?per_page=50&page=${page}&account.id=${account.id}`);
    zones.push(...r.result.map((z) => ({ id: z.id, name: z.name, plan: z.plan?.name || "" })));
    total = r.result_info?.total_count ?? zones.length;
    if (page >= (r.result_info?.total_pages || 1)) break;
  }
  const query = "query($ids:[string!],$a:Date!,$b:Date!){viewer{zones(filter:{zoneTag_in:$ids}){zoneTag rows:httpRequests1dGroups(limit:31,filter:{date_geq:$a,date_leq:$b}){sum{requests cachedRequests bytes threats}}}}}";
  const batches = [];
  for (let i = 0; i < zones.length; i += 10) batches.push(zones.slice(i, i + 10));
  const stats = {};
  let failedDomains = 0;
  await Promise.all(batches.map(async (b) => {
    const r = await soft(cf(token, "/graphql", { query, variables: { ids: b.map((z) => z.id), a: isoDay(now - 29 * 86_400_000), b: isoDay(now) } }));
    if (!r.ok) { failedDomains += b.length; return; }
    for (const z of r.value.data?.viewer?.zones || []) {
      const s = { requests: 0, cached: 0, bytes: 0, threats: 0 };
      for (const x of z.rows) { s.requests += x.sum.requests; s.cached += x.sum.cachedRequests; s.bytes += x.sum.bytes; s.threats += x.sum.threats; }
      stats[z.zoneTag] = s;
    }
  }));
  return {
    total, shown: zones.length, failed: failedDomains,
    domains: zones.map((z) => ({ name: z.name, plan: z.plan, ...(stats[z.id] || { requests: null, cached: 0, bytes: 0, threats: 0 }) })).sort((a, b) => (b.requests ?? -1) - (a.requests ?? -1) || a.name.localeCompare(b.name)),
  };
}
