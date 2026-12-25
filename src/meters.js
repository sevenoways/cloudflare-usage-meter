// Allowances and prices, checked against developers.cloudflare.com on 25 Dec 2026.
// Prices are USD. When Cloudflare changes one, this is the only file to edit.
const M = 1_000_000, B = 1_000_000_000;

// flow: adds up over the cycle. storage: daily peak, billed as GB-month (sum of daily peaks / 30).
// paid: { included, unit, price } -> price is charged per started `unit` above `included`.
// free: { limit, per } -> per is "day", "month" or "total".
export const METERS = [
  { id: "workers_requests", product: "Workers", name: "Requests", fmt: "count", paid: { included: 10 * M, unit: M, price: 0.30 }, free: { limit: 100_000, per: "day" }, note: "Includes Pages Functions." },
  { id: "workers_cpu", product: "Workers", name: "CPU time", fmt: "ms", paid: { included: 30 * M, unit: M, price: 0.02 }, note: "Pages Functions CPU is not reported by Cloudflare's analytics, so it is not in this figure." },
  { id: "logs_ingest", product: "Workers Logs", name: "Data ingested", fmt: "bytes", from: "2026-12-01", paid: { included: 50 * B, unit: B, price: 0.25 }, free: { limit: 0.5 * B, per: "day" } },
  { id: "build_minutes", product: "Workers Builds", name: "Build minutes", fmt: "count", paid: { included: 6000, unit: 1, price: 0.005 }, free: { limit: 3000, per: "month" } },
  { id: "kv_reads", product: "KV", name: "Reads", fmt: "count", paid: { included: 10 * M, unit: M, price: 0.50 }, free: { limit: 100_000, per: "day" } },
  { id: "kv_writes", product: "KV", name: "Writes", fmt: "count", paid: { included: M, unit: M, price: 5 }, free: { limit: 1000, per: "day" } },
  { id: "kv_deletes", product: "KV", name: "Deletes", fmt: "count", paid: { included: M, unit: M, price: 5 }, free: { limit: 1000, per: "day" } },
  { id: "kv_lists", product: "KV", name: "Lists", fmt: "count", paid: { included: M, unit: M, price: 5 }, free: { limit: 1000, per: "day" } },
  { id: "kv_storage", product: "KV", name: "Storage", kind: "storage", fmt: "bytes", paid: { included: B, unit: B, price: 0.50 }, free: { limit: B, per: "total" } },
  { id: "d1_rows_read", product: "D1", name: "Rows read", fmt: "count", paid: { included: 25 * B, unit: M, price: 0.001 }, free: { limit: 5 * M, per: "day" } },
  { id: "d1_rows_written", product: "D1", name: "Rows written", fmt: "count", paid: { included: 50 * M, unit: M, price: 1 }, free: { limit: 100_000, per: "day" } },
  { id: "d1_storage", product: "D1", name: "Storage", kind: "storage", fmt: "bytes", paid: { included: 5 * B, unit: B, price: 0.75 }, free: { limit: 5 * B, per: "total" } },
  { id: "r2_storage", product: "R2", name: "Storage", kind: "storage", fmt: "bytes", paid: { included: 10 * B, unit: B, price: 0.015, changes: { date: "2027-03-15", price: 0.0185 } }, free: { limit: 10 * B, per: "month" }, note: "$0.015 per GB-month until 15 Mar 2027, then $0.0185. Subscriptions started from 1 Jan 2027 pay $0.0185 straight away." },
  { id: "r2_class_a", product: "R2", name: "Class A operations", fmt: "count", paid: { included: M, unit: M, price: 4.5 }, free: { limit: M, per: "month" } },
  { id: "r2_class_b", product: "R2", name: "Class B operations", fmt: "count", paid: { included: 10 * M, unit: M, price: 0.36 }, free: { limit: 10 * M, per: "month" } },
  { id: "r2_ia_storage", product: "R2 Infrequent Access", name: "Storage", kind: "storage", fmt: "bytes", paid: { included: 0, unit: B, price: 0.01 }, note: "The 30-day minimum storage charge is not modelled." },
  { id: "r2_ia_class_a", product: "R2 Infrequent Access", name: "Class A operations", fmt: "count", paid: { included: 0, unit: M, price: 9 } },
  { id: "r2_ia_class_b", product: "R2 Infrequent Access", name: "Class B operations", fmt: "count", paid: { included: 0, unit: M, price: 0.9 } },
  { id: "do_requests", product: "Durable Objects", name: "Requests", fmt: "count", paid: { included: M, unit: M, price: 0.15 }, free: { limit: 100_000, per: "day" }, note: "Incoming WebSocket messages are billed 20 to 1 but reported 1 to 1, so WebSocket-heavy apps will read high here." },
  { id: "do_duration", product: "Durable Objects", name: "Duration", fmt: "gbs", paid: { included: 400_000, unit: M, price: 12.5 }, free: { limit: 13_000, per: "day" } },
  { id: "do_rows_read", product: "Durable Objects", name: "Rows read", fmt: "count", paid: { included: 25 * B, unit: M, price: 0.001 }, free: { limit: 5 * M, per: "day" } },
  { id: "do_rows_written", product: "Durable Objects", name: "Rows written", fmt: "count", paid: { included: 50 * M, unit: M, price: 1 }, free: { limit: 100_000, per: "day" } },
  { id: "do_storage", product: "Durable Objects", name: "SQLite storage", kind: "storage", fmt: "bytes", paid: { included: 5 * B, unit: B, price: 0.20 }, free: { limit: 5 * B, per: "total" } },
  { id: "queues_ops", product: "Queues", name: "Operations", fmt: "count", paid: { included: M, unit: M, price: 0.40 }, free: { limit: 10_000, per: "day" } },
  { id: "workflows_steps", product: "Workflows", name: "Steps", fmt: "count", paid: { included: 500_000, unit: 100_000, price: 0.80 }, free: { limit: 3000, per: "day" } },
  { id: "ai_neurons", product: "Workers AI", name: "Neurons", fmt: "count", paid: { includedPerDay: 10_000, unit: 1000, price: 0.011 }, free: { limit: 10_000, per: "day" }, note: "The 10,000 allowance resets daily and does not roll over." },
  { id: "vectorize_queried", product: "Vectorize", name: "Queried dimensions", fmt: "count", paid: { included: 50 * M, unit: M, price: 0.01 }, free: { limit: 30 * M, per: "month" } },
  { id: "vectorize_stored", product: "Vectorize", name: "Stored dimensions", kind: "storage", fmt: "count", paid: { included: 10 * M, unit: 100 * M, price: 0.05 }, free: { limit: 5 * M, per: "total" } },
];

export const PLAN_FEE = 5;
export const NOT_MEASURED = ["Containers", "Workers Logpush", "Workers Logs storage", "Hyperdrive (free)", "Analytics Engine", "Key-value backed Durable Objects storage", "Images", "Stream", "Browser Run", "add-ons and zone plans"];

const DAY = 86_400_000;
export const isoDay = (t) => new Date(t).toISOString().slice(0, 10);
export function dayList(startMs, endMs) {
  const out = [];
  for (let t = Date.parse(isoDay(startMs)); t <= endMs; t += DAY) out.push(isoDay(t));
  return out;
}

// Billing cycle containing `now`, clamped for short months.
export function cycleFor(now, billingDay) {
  const day = Math.min(31, Math.max(1, Math.trunc(Number(billingDay)) || 1));
  const d = new Date(now), y = d.getUTCFullYear(), m = d.getUTCMonth();
  const at = (yy, mm) => Date.UTC(yy, mm, Math.min(day, new Date(Date.UTC(yy, mm + 1, 0)).getUTCDate()));
  const start = now >= at(y, m) ? at(y, m) : at(y, m - 1);
  const s = new Date(start);
  return { start, end: at(s.getUTCFullYear(), s.getUTCMonth() + 1) };
}

export function overageCost(used, included, unit, price) {
  const over = used - included;
  return over > 1e-9 ? Math.ceil(over / unit - 1e-9) * price : 0;
}

/** series: { "YYYY-MM-DD": number }. Returns everything the page needs for one meter. */
export function computeMeter(def, series, now, cycle) {
  const days = dayList(cycle.start, now);
  const daily = days.map((date) => ({ date, value: Number(series[date]) || 0 }));
  const today = daily.at(-1)?.value || 0;
  const cycleDays = Math.round((cycle.end - cycle.start) / DAY);
  // At least half a day, so the first hours of a cycle do not explode the projection.
  const elapsed = Math.max(0.5, (now - cycle.start) / DAY);
  const peak = daily.reduce((a, b) => (b.value > a.value ? b : a), { date: null, value: 0 });
  const p = def.paid;
  const price = p.changes && isoDay(now) >= p.changes.date ? p.changes.price : p.price;
  let used, projected, cost, projectedCost, included = p.included;

  if (def.kind === "storage") {
    const sum = daily.reduce((a, d) => a + d.value, 0);
    used = sum / 30;
    projected = (sum + today * Math.max(0, cycleDays - daily.length)) / 30;
  } else {
    used = daily.reduce((a, d) => a + d.value, 0);
    projected = (used / elapsed) * cycleDays;
  }
  if (p.includedPerDay) {
    const over = daily.reduce((a, d) => a + Math.max(0, d.value - p.includedPerDay), 0);
    included = p.includedPerDay * cycleDays;
    cost = overageCost(over, 0, p.unit, price);
    projectedCost = overageCost((over / elapsed) * cycleDays, 0, p.unit, price);
  } else {
    cost = overageCost(used, included, p.unit, price);
    projectedCost = overageCost(projected, included, p.unit, price);
  }
  const f = def.free;
  const freeUsed = !f ? null : f.per === "day" || f.per === "total" ? today : used;
  return {
    id: def.id, product: def.product, name: def.name, fmt: def.fmt, kind: def.kind || "flow", note: def.note,
    used, projected, included, perDay: Boolean(p.includedPerDay), unit: p.unit, price, cost, projectedCost,
    today, peak, daily,
    free: f ? { ...f, used: freeUsed, peak: f.per === "day" ? peak : null } : null,
  };
}
