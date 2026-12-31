import pkg from "../package.json" with { type: "json" };
import { METERS, NOT_MEASURED, PLAN_FEE, computeMeter, cycleFor, dayList, isoDay } from "./meters.js";
import { USUAL_DAYS, findSpikes, weekChanges } from "./spikes.js";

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
      const c = r2Class(r.dimensions.actionType);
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
  { ids: ["containers_cpu", "containers_memory", "containers_disk", "containers_egress", "containers_egress_oc", "containers_egress_other"], ds: "containersUsageAdaptiveGroups", f: D, q: "sum{cpuTimeSec allocatedMemory allocatedDisk txBytes} dimensions{date region}",
    map: (r, s) => {
      const { date, region } = r.dimensions;
      add(s.containers_cpu, date, r.sum.cpuTimeSec); add(s.containers_memory, date, r.sum.allocatedMemory); add(s.containers_disk, date, r.sum.allocatedDisk);
      add(s[egressMeter(region)], date, r.sum.txBytes);
    } },
  { ids: ["browser_time"], ds: "browserRenderingBrowserTimeUsageAdaptiveGroups", f: D, q: "sum{totalSessionDurationMs} dimensions{date}", map: (r, s) => add(s.browser_time, r.dimensions.date, r.sum.totalSessionDurationMs) },
  { ids: ["images_transforms"], ds: "imagesUniqueTransformationsAccumulatedSinceStartOfMonth", f: D, q: "date transformations", month: true, map: (r, s) => add(s.images_transforms, r.date, r.transformations) },
  { ids: ["stream_minutes"], ds: "streamMinutesViewedAdaptiveGroups", f: D, q: "sum{minutesViewed} dimensions{date}", map: (r, s) => add(s.stream_minutes, r.dimensions.date, r.sum.minutesViewed) },
  { ids: ["hyperdrive_queries"], ds: "hyperdriveQueriesAdaptiveGroups", f: D, q: "count dimensions{date}", map: (r, s) => add(s.hyperdrive_queries, r.dimensions.date, r.count) },
];

// Containers data out is priced by where it leaves from.
function egressMeter(region) {
  const r = String(region || "").toLowerCase();
  if (["enam", "wnam", "eeur", "weur"].includes(r)) return "containers_egress";
  return r === "oc" ? "containers_egress_oc" : "containers_egress_other";
}

const r2Class = (action) => (CLASS_A.has(action) ? "a" : CLASS_B.has(action) ? "b" : null);

// Which database, bucket or namespace the usage belongs to. Grouped without dates, so the row count stays small,
// and kept apart from SOURCES so a problem here cannot change a meter.
const BREAKDOWNS = [
  { product: "D1", label: "D1 by database", ds: "d1AnalyticsAdaptiveGroups", f: D, dim: "databaseId", q: "sum{rowsRead rowsWritten} dimensions{databaseId}",
    ops: ["d1_rows_read", "d1_rows_written"], stock: ["d1_storage"], stored: "d1_storage",
    map: (r) => [["d1_rows_read", r.sum.rowsRead], ["d1_rows_written", r.sum.rowsWritten]] },
  { product: "R2", label: "R2 by bucket", ds: "r2OperationsAdaptiveGroups", f: T, dim: "bucketName", q: "sum{requests} dimensions{bucketName actionType}",
    ops: ["r2_class_a", "r2_class_b"], stock: ["r2_storage", "r2_ia_storage"], stored: "r2_storage",
    map: (r) => (r2Class(r.dimensions.actionType) ? [[`r2_class_${r2Class(r.dimensions.actionType)}`, r.sum.requests]] : []) },
  { product: "KV", label: "KV by namespace", ds: "kvOperationsAdaptiveGroups", f: D, dim: "namespaceId", q: "sum{requests} dimensions{namespaceId actionType}",
    ops: ["kv_reads", "kv_writes", "kv_deletes", "kv_lists"], stock: ["kv_storage"], stored: "kv_storage",
    map: (r) => [[`kv_${r.dimensions.actionType}s`, r.sum.requests]] },
];
const RESOURCE_ROWS = 10;

// A resource's size now. Like fillStock, one that stopped reporting more than two days ago counts as gone.
function storedNow(byDay, days) {
  const last = days.reduce((l, d, i) => (d in byDay ? i : l), -1);
  return last >= 0 && days.length - 1 - last <= 2 ? byDay[days[last]] : 0;
}

const workerName = (name) => (!name || name === "__unknown__" ? "Not named by Cloudflare" : name);
const DAY_MS = 86_400_000;
const WORKERS_BY_DAY = ["workersInvocationsAdaptive", T, "sum{requests cpuTimeUs} dimensions{date scriptName}"];
const D1_BY_DAY = ["d1AnalyticsAdaptiveGroups", D, "sum{rowsRead rowsWritten} dimensions{date databaseId}"];
const METRIC_FIELDS = { Worker: { cpuMs: (s) => s.cpuTimeUs / 1000, requests: (s) => s.requests }, "D1 database": { rowsRead: (s) => s.rowsRead, rowsWritten: (s) => s.rowsWritten } };

// One list of daily values per Worker or database and measure. Days with no row count as none used.
function dailyItems(kind, idField, result, days) {
  const found = new Map();
  for (const r of result) {
    const i = days.indexOf(r.dimensions.date);
    if (i < 0) continue;
    const name = kind === "Worker" ? workerName(r.dimensions[idField]) : r.dimensions[idField] || "Not named by Cloudflare";
    for (const [metric, read] of Object.entries(METRIC_FIELDS[kind])) {
      const key = `${metric} ${name}`;
      if (!found.has(key)) found.set(key, { kind, name, metric, values: days.map(() => 0) });
      found.get(key).values[i] += Number(read(r.sum)) || 0;
    }
  }
  return [...found.values()];
}

// Spikes and weekly changes over whole days, ending yesterday. A source that fails, or comes back cut off,
// is named in `missed`: reading it as quiet would be saying all is well without having looked.
function activity(sources, days, lookback) {
  const items = [], missed = [];
  for (const { label, kind, idField, result } of sources) {
    if (!result.ok || result.value.cut) missed.push({ label, reason: result.ok ? "there are too many rows to read in one go" : result.error });
    else items.push(...dailyItems(kind, idField, result.value, days));
  }
  return { spikes: findSpikes(items, days, lookback), changes: weekChanges(items), missed, enoughHistory: items.some((x) => x.values.slice(-lookback - USUAL_DAYS, -lookback).filter(Boolean).length >= 7) };
}

/** A null value means "could not be read", which the page shows as a dash and never as zero. */
function breakdown(b, result, stock, failed, days) {
  const columns = [...b.ops, b.stored];
  const readable = (id) => (id === b.stored ? !failed[id] : result.ok);
  const found = new Map();
  const entry = (name) => {
    // The KV storage data writes a namespace ID with dashes and the operations data without, so match them up.
    const key = !name || name === "__unknown__" ? "" : b.product === "KV" ? name.replace(/-/g, "") : name;
    if (!found.has(key)) found.set(key, { name: key, values: Object.fromEntries(columns.map((id) => [id, readable(id) ? 0 : null])) });
    return found.get(key);
  };
  if (result.ok) for (const r of result.value) for (const [id, v] of b.map(r)) {
    const e = entry(r.dimensions[b.dim]);
    if (id in e.values) add(e.values, id, v);
  }
  if (readable(b.stored)) for (const id of b.stock) for (const [name, byDay] of Object.entries(stock[id] || {})) {
    const v = storedNow(byDay, days);
    if (v) add(entry(name).values, b.stored, v);
  }
  // Largest first by what the usage would cost at list price, so one column of small numbers cannot hide a big bill.
  const weight = (e) => columns.reduce((a, id) => { const m = METERS.find((x) => x.id === id); return a + ((e.values[id] || 0) / m.paid.unit) * m.paid.price; }, 0);
  const all = [...found.values()].filter((e) => columns.some((id) => e.values[id])).sort((x, y) => weight(y) - weight(x) || x.name.localeCompare(y.name));
  return { product: b.product, columns, total: all.length, rows: all.slice(0, RESOURCE_ROWS) };
}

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

export function gqlFor(ds, filter, fields, extra = "", count = 1) {
  const ids = count > 1 ? [...Array(count).keys()] : [""];
  const [a, b, type] = filter === T ? ["from", "to", "Time"] : ["fromDay", "toDay", "Date"];
  const vars = ids.map((i) => `$${a}${i}:${type}!,$${b}${i}:${type}!`).join(",");
  const nodes = ids.map((i) => `rows${i}:${ds}(limit:${MAX_ROWS}${extra},filter:{${filter.replace(/\$\w+/g, `$&${i}`)}}){${fields}}`).join(" ");
  return `query($account:string!,${vars}){viewer{accounts(filter:{accountTag:$account}){${nodes}}}}`;
}

// Cloudflare estimates these figures from samples, and samples a long range more coarsely: asked for three
// weeks at once, D1 rows read came back at under half what the same days gave two weeks at a time.
const PIECE_DAYS = 14;

function pieces({ from, to, fromDay, toDay }) {
  const days = dayList(Date.parse(fromDay), Date.parse(toDay));
  const out = [];
  for (let i = 0; i < days.length; i += PIECE_DAYS) {
    const first = days[i], last = i + PIECE_DAYS >= days.length;
    const end = days[Math.min(i + PIECE_DAYS, days.length) - 1];
    out.push({ fromDay: first, toDay: end, from: i ? `${first}T00:00:00.000Z` : from, to: last ? to : `${end}T23:59:59.999Z` });
  }
  return out;
}

// A long range is asked for in pieces, all in one request, so it costs no more of the subrequest limit.
// Rows from the pieces come back in one list: without a date in the grouping, a name can appear once per piece.
// `cut` says that a piece reached the row limit. `whole` is for a total that must not be split.
async function rows(token, vars, ds, filter, fields, extra = "", whole = false) {
  const parts = whole ? [vars] : pieces(vars);
  const id = (i) => (parts.length > 1 ? i : "");
  const keys = filter === T ? ["from", "to"] : ["fromDay", "toDay"];
  const variables = { account: vars.account };
  parts.forEach((p, i) => keys.forEach((k) => { variables[k + id(i)] = p[k]; }));
  const r = await cf(token, "/graphql", { query: gqlFor(ds, filter, fields, extra, parts.length), variables });
  const acct = r.data?.viewer?.accounts?.[0];
  if (!acct) throw new ApiError("The token cannot read analytics for this account", 403);
  const lists = parts.map((_, i) => acct[`rows${id(i)}`] || []);
  return Object.assign(lists.flat(), { cut: lists.some((l) => l.length >= MAX_ROWS) });
}

// The Workers table, busiest first, with the pieces of a long cycle added together.
function scriptTotals(result) {
  const found = new Map();
  for (const r of result) {
    const name = r.dimensions.scriptName;
    if (!found.has(name)) found.set(name, { name, requests: 0, cpuTimeUs: 0, errors: 0 });
    const s = found.get(name);
    for (const k of ["requests", "cpuTimeUs", "errors"]) s[k] += r.sum[k];
  }
  return [...found.values()].sort((a, b) => b.requests - a.requests);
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

// The billing cycle containing `now`, from billing when the token can read it.
async function findCycle(token, account, billingDay, now) {
  const billingRes = await soft(cf(token, `/accounts/${account.id}/billable-usage`));
  const billing = billingRes.ok ? summariseBilling(billingRes.value.result, now) : null;
  const periodStart = billing?.start ? Date.parse(billing.start) : NaN;
  const fresh = periodStart <= now && now - periodStart < 32 * 86_400_000;
  const anchor = fresh ? new Date(periodStart).getUTCDate() : billingDay;
  return { billingRes, billing, fresh, anchor, cycle: cycleFor(now, anchor) };
}

const logsError = (r) => (r.status === 401 || r.status === 403 ? `Add Workers Observability: Read to the token (Cloudflare said: ${r.error}, HTTP ${r.status})` : r.error);

// Daily values for every meter between two moments. `skip` gives a reason not to ask for a dataset at all.
async function collect({ token, account, start, end, skip = () => "" }) {
  const days = dayList(start, end);
  const vars = { account: account.id, from: new Date(start).toISOString(), to: new Date(end).toISOString(), fromDay: days[0], toDay: days.at(-1) };
  const series = Object.fromEntries(METERS.map((m) => [m.id, {}]));
  const failed = {}, warnings = [], stock = {};
  const [logs] = await Promise.all([
    soft(cf(token, `/accounts/${account.id}/workers/observability/usage?from=${start}&to=${end}`)),
    Promise.all(SOURCES.map(async (src) => {
      const why = skip(src.ds);
      // Calendar-month figures are asked for from the 1st, whatever day the billing cycle starts.
      const range = src.month ? { ...vars, fromDay: isoDay(cycleFor(end, 1).start) } : vars;
      const r = why ? { ok: false, error: why } : await soft(rows(token, range, src.ds, src.f, src.q, "", src.month));
      if (!r.ok) {
        if (src.label) warnings.push(`${src.label}: ${r.error}`);
        else for (const id of src.ids) failed[id] = r.error;
        return;
      }
      if (r.value.cut) warnings.push(`${src.ds} returned the maximum number of rows, so it may read low.`);
      if (src.map) return r.value.forEach((x) => src.map(x, series));
      const byMeter = {};
      for (const x of r.value) {
        const [id, resource, v] = src.stock(x);
        ((byMeter[id] ||= {})[resource] ||= {})[x.dimensions.date] = Number(v) || 0;
      }
      for (const [id, points] of Object.entries(byMeter)) { stock[id] = points; series[id] = fillStock(points, days); }
    })),
  ]);
  if (logs.ok) for (const b of logs.value.result?.breakdown || []) add(series.logs_ingest, String(b.bin).slice(0, 10), b.eventSize);
  else failed.logs_ingest = logsError(logs);
  for (const m of METERS) if (m.from) for (const d of Object.keys(series[m.id])) if (d < m.from) delete series[m.id][d];
  return { days, vars, series, failed, warnings, stock };
}

export async function fetchUsage({ token, accounts, account, billingDay, now = Date.now() }) {
  const { billingRes, billing, fresh, cycle } = await findCycle(token, account, billingDay, now);
  const days = dayList(cycle.start, now);
  const vars = { account: account.id, from: new Date(cycle.start).toISOString(), to: new Date(now).toISOString(), fromDay: days[0], toDay: days.at(-1) };

  // The weekly view reaches back past the start of the cycle, so that a new cycle does not blank it.
  const yesterday = Math.floor(now / DAY_MS) * DAY_MS - 1;
  const recent = dayList(yesterday - (USUAL_DAYS + 7) * DAY_MS + 1, yesterday);
  const since = Math.min(cycle.start, Date.parse(recent[0]));
  const long = { ...vars, from: new Date(since).toISOString(), fromDay: isoDay(since) };

  const [{ series, failed, warnings, stock }, scripts, resources, scriptDays, databaseDays] = await Promise.all([
    collect({ token, account, start: cycle.start, end: now }),
    soft(rows(token, vars, "workersInvocationsAdaptive", T, "sum{requests cpuTimeUs errors} dimensions{scriptName}", ",orderBy:[sum_requests_DESC]")),
    Promise.all(BREAKDOWNS.map((b) => soft(rows(token, vars, b.ds, b.f, b.q)))),
    soft(rows(token, long, ...WORKERS_BY_DAY)),
    soft(rows(token, long, ...D1_BY_DAY)),
  ]);

  // Nothing readable at all means the token is wrong, which is an error and not a page of zeros.
  if (SOURCES.every((s) => s.label || s.ids.every((id) => failed[id]))) throw new ApiError(`Cloudflare analytics refused the token: ${failed.workers_requests}`, 502);

  const meters = METERS.filter((m) => !failed[m.id]).map((m) => computeMeter(m, series[m.id], now, m.calendar ? cycleFor(now, 1) : cycle));
  const byResource = BREAKDOWNS.map((b, i) => {
    if (!resources[i].ok) warnings.push(`${b.label}: ${resources[i].error}`);
    else if (resources[i].value.cut) warnings.push(`${b.label} returned the maximum number of rows, so it may read low.`);
    return breakdown(b, resources[i], stock, failed, days);
  }).filter((r) => r.total);
  // Day by day per Worker. A cut-off answer would show missing days as quiet ones, so it is left out whole.
  let byDay = null;
  if (!scriptDays.ok) warnings.push(`Workers by day: ${scriptDays.error}`);
  else if (scriptDays.value.cut) warnings.push("Workers by day is left out: there are too many rows to read in one go.");
  else {
    byDay = new Map();
    for (const r of scriptDays.value) {
      const i = days.indexOf(r.dimensions.date);
      if (i < 0) continue;
      if (!byDay.has(r.dimensions.scriptName)) byDay.set(r.dimensions.scriptName, days.map((date) => ({ date, requests: 0, cpuMs: 0 })));
      const d = byDay.get(r.dimensions.scriptName)[i];
      d.requests += r.sum.requests; d.cpuMs += r.sum.cpuTimeUs / 1000;
    }
  }
  const changed = activity([
    { label: "Workers", kind: "Worker", idField: "scriptName", result: scriptDays },
    { label: "D1 databases", kind: "D1 database", idField: "databaseId", result: databaseDays },
  ], recent, 7);
  return {
    fetchedAt: new Date(now).toISOString(),
    activity: changed,
    account, accounts, planFee: PLAN_FEE,
    cycle: { start: isoDay(cycle.start), end: isoDay(cycle.end), source: fresh ? "billing" : "setting", elapsed: Math.min(1, (now - cycle.start) / (cycle.end - cycle.start)) },
    meters,
    unavailable: METERS.filter((m) => failed[m.id]).map((m) => ({ name: `${m.product} ${m.name.toLowerCase()}`, reason: failed[m.id] })),
    warnings, notMeasured: NOT_MEASURED, version: pkg.version, resources: byResource,
    scripts: scripts.ok ? scriptTotals(scripts.value).map((s) => ({ name: workerName(s.name), requests: s.requests, cpuMs: s.cpuTimeUs / 1000, errors: s.errors, daily: byDay?.get(s.name) || null })) : [],
    billing: billing ? { total: billing.total, currency: billing.currency, services: billing.services } : null,
    billingError: billingRes.ok ? null : billingRes.status === 401 || billingRes.status === 403 ? "Add Billing: Read to the token to show what Cloudflare has billed." : billingRes.error,
  };
}

/**
 * The whole of the billing cycle before this one. Asked for only when someone wants to compare.
 * Cloudflare keeps some datasets for less time than others, and a query past that point could come back
 * short, so anything that does not reach the start of that cycle is left out rather than read low.
 */
export async function fetchPrevious({ token, account, billingDay, now = Date.now() }) {
  const { anchor, cycle: current } = await findCycle(token, account, billingDay, now);
  const cycle = cycleFor(current.start - 1, anchor);
  const end = cycle.end - 1;
  const names = [...new Set(SOURCES.map((s) => s.ds))];
  const settings = await cf(token, "/graphql", {
    query: `query($account:string!){viewer{accounts(filter:{accountTag:$account}){settings{${names.map((d) => `${d}{notOlderThan}`).join(" ")}}}}}`,
    variables: { account: account.id },
  });
  const kept = settings.data?.viewer?.accounts?.[0]?.settings;
  if (!kept) throw new ApiError("The token cannot read analytics for this account", 403);
  const skip = (ds) => {
    const seconds = kept[ds]?.notOlderThan;
    return seconds && now - seconds * 1000 <= cycle.start ? "" : `Cloudflare keeps ${seconds ? `${Math.floor(seconds / 86_400)} days` : "too little"} of this data`;
  };
  const { series, failed, warnings } = await collect({ token, account, start: cycle.start, end, skip });

  // The logs service does not say how far back it goes, so part of a cycle counts as none of it.
  const logs = METERS.find((m) => m.id === "logs_ingest");
  const first = Object.keys(series.logs_ingest).sort()[0];
  if (logs.from && isoDay(cycle.start) < logs.from) failed.logs_ingest ||= `Cloudflare has billed Workers Logs only since ${logs.from}`;
  else if (!first || first > isoDay(cycle.start + 86_400_000)) failed.logs_ingest ||= "Cloudflare did not return the whole of last cycle";

  // A calendar-month figure only lines up with a cycle that starts on the 1st, and no rows is not the same as none used.
  for (const m of METERS.filter((x) => x.calendar)) {
    if (new Date(cycle.start).getUTCDate() !== 1) failed[m.id] ||= "Cloudflare counts this by calendar month, so it cannot be set against your billing cycle";
    else if (!Object.keys(series[m.id]).length) failed[m.id] ||= "Cloudflare returned nothing for last month";
  }

  return {
    cycle: { start: isoDay(cycle.start), end: isoDay(cycle.end) },
    meters: METERS.filter((m) => !failed[m.id]).map((m) => {
      const c = computeMeter(m, series[m.id], end, cycle);
      return { id: c.id, used: c.used, cost: c.cost, daily: c.daily.map((d) => d.value) };
    }),
    unavailable: METERS.filter((m) => failed[m.id]).map((m) => ({ id: m.id, name: `${m.product} ${m.name.toLowerCase()}`, reason: failed[m.id] })),
    warnings,
  };
}

/** This cycle up to the end of yesterday (UTC), for the daily alert check. */
export async function fetchForAlert({ token, account, billingDay, now = Date.now() }) {
  const { anchor } = await findCycle(token, account, billingDay, now);
  const end = Math.floor(now / 86_400_000) * 86_400_000 - 1;
  const cycle = { ...cycleFor(end, anchor), month: cycleFor(end, 1) };
  const { series, failed } = await collect({ token, account, start: cycle.start, end });
  if (SOURCES.every((s) => s.label || s.ids.every((id) => failed[id]))) throw new ApiError(`Cloudflare analytics refused the token: ${failed.workers_requests}`, 502);
  return { cycle, end, series, failed };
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

/** Workers and D1 databases that used far more than usual yesterday, for the daily alert check. */
export async function fetchSpikes({ token, account, now = Date.now() }) {
  const end = Math.floor(now / DAY_MS) * DAY_MS - 1;
  const days = dayList(end - (USUAL_DAYS + 1) * DAY_MS + 1, end);
  const vars = { account: account.id, from: `${days[0]}T00:00:00.000Z`, to: new Date(end).toISOString(), fromDay: days[0], toDay: days.at(-1) };
  const [workers, databases] = await Promise.all([soft(rows(token, vars, ...WORKERS_BY_DAY)), soft(rows(token, vars, ...D1_BY_DAY))]);
  const { spikes, missed } = activity([
    { label: "Workers", kind: "Worker", idField: "scriptName", result: workers },
    { label: "D1 databases", kind: "D1 database", idField: "databaseId", result: databases },
  ], days, 1);
  return { spikes, missed };
}
