// CSV for spreadsheets. Text that a spreadsheet would read as a formula is prefixed with an apostrophe.
const cell = (v) => {
  if (typeof v === "number") return Number.isFinite(v) ? String(Math.round(v * 1e4) / 1e4) : "";
  let s = String(v ?? "");
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
};
export const toCsv = (rows) => rows.map((r) => r.map(cell).join(",")).join("\r\n") + "\r\n";

const UNIT = { count: "count", bytes: "bytes", ms: "milliseconds", gbs: "GB-seconds", vcpus: "vCPU-seconds", gibs: "byte-seconds", gbsec: "byte-seconds", hrs: "milliseconds" };

export function usageRows(d, plan, previous = null) {
  const paid = plan === "paid";
  const rows = [["Billing cycle", d.cycle.start, d.cycle.end], ["Read at", new Date(d.fetchedAt).toISOString()], []];
  if (paid) {
    rows.push(["Product", "Meter", "Unit", "Used", "Included", "Included per", "Cost so far (USD)", "Projected use", "Projected cost (USD)", ...(previous ? ["Last cycle, same days", "Last cycle total", "Last cycle cost (USD)"] : [])]);
    for (const m of d.meters.filter((x) => x.onPaid)) {
      // Daily allowances are shown per day, as on the page.
      const included = m.perDay ? m.free.limit : m.included;
      rows.push([m.product, m.name, UNIT[m.fmt], m.used, included, m.perDay ? "day" : m.calendar ? "month" : "cycle", m.cost, m.perDay ? "" : m.projected, m.projectedCost, ...(previous ? lastColumns(m, previous) : [])]);
    }
  } else {
    rows.push(["Product", "Meter", "Unit", "Used", "Limit", "Limit per", "Busiest day", "Busiest day used"]);
    for (const m of d.meters) if (m.free) rows.push([m.product, m.name, UNIT[m.fmt], m.free.used, m.free.limit, m.free.per === "month" ? "cycle" : m.free.per, m.free.peak?.date, m.free.peak?.date ? m.free.peak.value : ""]);
  }
  const problems = [...d.warnings, ...d.unavailable.map((u) => `${u.name}: ${u.reason}`)];
  if (problems.length) rows.push([], ["Missing or incomplete"], ...problems.map((p) => [p]));
  if (d.scripts.length) rows.push([], ["Worker", "Requests", "CPU time (ms)", "Errors"], ...d.scripts.map((s) => [s.name, s.requests, s.cpuMs, s.errors]));
  for (const r of d.resources || []) {
    // A value that could not be read stays blank rather than becoming zero.
    rows.push([], [r.product, ...r.columns], ...r.rows.map((x) => [x.name || "Not named by Cloudflare", ...r.columns.map((c) => x.values[c])]));
  }
  return rows;
}

// Blank, not zero, for a meter that cannot be compared.
function lastColumns(m, previous) {
  const p = previous.meters.find((x) => x.id === m.id);
  if (!p) return ["", "", ""];
  const sum = p.daily.slice(0, m.daily.length).reduce((a, v) => a + v, 0);
  const same = m.kind === "storage" ? sum / 30 : m.kind === "running" ? p.daily.slice(0, m.daily.length).at(-1) || 0 : sum;
  return [same, p.used, p.cost];
}

export const domainRows = (d) => [
  ["Domain", "Plan", "Requests (30 days)", "Cached requests", "Bytes", "Threats"],
  ...d.domains.map((z) => (z.requests === null ? [z.name, z.plan, "No data"] : [z.name, z.plan, z.requests, z.cached, z.bytes, z.threats])),
];
