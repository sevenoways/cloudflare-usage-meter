import { toCsv, usageRows, domainRows } from "./csv.js";

const $app = document.getElementById("app"), $tip = document.getElementById("tip");
// The page arrives showing this, and it is shown again while loading after sign-in.
const LOADING = $app.innerHTML;
const demo = new URLSearchParams(location.search).has("demo");
const store = { get(k) { try { return localStorage.getItem(k); } catch { return null; } }, set(k, v) { try { localStorage.setItem(k, v); } catch {} } };
const S = { data: null, domains: null, plan: null, view: "overview", meter: "workers_requests", account: store.get("account"), compare: false, previous: null, all: false, busy: false, notice: "", latest: "" };

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const n = (v, d = 0) => new Intl.NumberFormat("en", { maximumFractionDigits: d }).format(v);
const compact = (v) => v < 10_000 ? n(v, v < 10 ? 1 : 0) : new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 }).format(v);
const bytes = (v) => { for (const [u, s] of [["TB", 1e12], ["GB", 1e9], ["MB", 1e6], ["KB", 1e3]]) if (v >= s) return `${n(v / s, 2)} ${u}`; return `${n(v)} B`; };
// Raw units in, the units Cloudflare prices in out: [divisor, label].
const TIMED = { vcpus: [60, "vCPU-min"], gibs: [3600 * 2 ** 30, "GiB-h"], gbsec: [3600e9, "GB-h"], hrs: [3.6e6, "h"] };
const val = (v, f) => TIMED[f] ? `${v / TIMED[f][0] < 10 ? n(v / TIMED[f][0], 2) : compact(v / TIMED[f][0])} ${TIMED[f][1]}` : f === "bytes" ? bytes(v) : f === "ms" ? `${compact(v)} ms` : f === "gbs" ? `${compact(v)} GB-s` : compact(v);
const usd = (v) => `$${v.toFixed(2)}`;
const rate = (p) => `$${p >= 0.01 && Number.isInteger(Math.round(p * 1e6) / 1e4) ? p.toFixed(2) : p < 0.001 ? p.toFixed(10).replace(/0+$/, "") : p}`;
const day = (d) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
const pct = (r) => r > 0 && r < 0.001 ? "<0.1%" : `${n(r * 100, r < 0.1 ? 1 : 0)}%`;

async function api(path, opts) {
  if (demo) { const r = await fetch("/demo.json"); const d = await r.json(); return path.startsWith("/api/domains") ? d.domains : path.startsWith("/api/previous") ? d.previous : d.usage; }
  // When a Cloudflare Access session ends, Access answers with a redirect to its sign-in page. A reload follows it.
  const r = await fetch(path, { ...opts, redirect: "manual" });
  if (r.type === "opaqueredirect") throw new Error("Your sign-in has expired. Reload the page to sign in again.");
  const body = await r.json().catch(() => ({ error: `HTTP ${r.status}` }));
  if (!r.ok) throw Object.assign(new Error(body.error || `HTTP ${r.status}`), body);
  return body;
}
const query = (refresh) => { const p = new URLSearchParams(); if (S.account) p.set("account", S.account); if (refresh) p.set("refresh", "1"); return p.size ? `?${p}` : ""; };

async function load(refresh) {
  S.busy = true; if (S.data) render();
  try {
    S.data = await api(`/api/usage${query(refresh)}`);
    S.account = S.data.account.id;
    S.plan ||= store.get("plan") || S.data.defaultPlan;
    S.notice = "";
    S.previous = null;
    if (S.compare) await loadPrevious(refresh);
    if (S.view === "domains") S.domains = await api(`/api/domains${query(refresh)}`);
  } catch (e) {
    S.busy = false;
    if (e.login) return login();
    if (S.account && !S.data) { S.account = null; store.set("account", ""); return load(); }
    if (!S.data) { $app.innerHTML = `<div class="card"><h1>${e.setup ? "Finish setting up" : "Could not load usage"}</h1><p>${esc(e.message)}</p><button id="retry">Try again</button></div>`; document.getElementById("retry").onclick = () => location.reload(); return; }
    S.notice = `Could not refresh: ${e.message}`;
  }
  S.busy = false; render();
}

// Last cycle is extra: if it cannot be read, say so and keep this cycle on screen.
async function loadPrevious(refresh) {
  try { S.previous = await api(`/api/previous${query(refresh)}`); }
  catch (e) { if (e.login) throw e; S.compare = false; S.notice = `Could not load last cycle: ${e.message}`; }
}

// Last cycle's figures for one meter over the same number of days as this cycle so far.
function lastCycle(m) {
  const p = S.compare && S.previous?.meters.find((x) => x.id === m.id);
  if (!p) return null;
  const daily = p.daily.slice(0, m.daily.length), sum = daily.reduce((a, v) => a + v, 0);
  return { daily, sameDays: m.kind === "storage" ? sum / 30 : m.kind === "running" ? daily.at(-1) || 0 : sum, total: p.used, cost: p.cost };
}

function lastCell(m) {
  if (!S.compare) return "";
  const p = lastCycle(m);
  if (!p) return '<td class="num muted">–</td>';
  const change = p.sameDays ? (m.used - p.sameDays) / p.sameDays : 0;
  return `<td class="num">${val(p.sameDays, m.fmt)}${p.sameDays ? `<div class="small muted">now ${change >= 0.005 ? "+" : ""}${n(change * 100)}%</div>` : ""}</td>`;
}

function lastTotal(d) {
  if (!S.compare || !S.previous) return "";
  const costs = d.meters.map((m) => lastCycle(m)?.cost).filter((c) => c !== undefined), left = d.meters.length - costs.length;
  return `<div class="small">Last cycle: <b>${usd(d.planFee + costs.reduce((a, c) => a + c, 0))}</b>${left ? ` <span class="muted">without ${left} ${left === 1 ? "meter" : "meters"} that cannot be compared</span>` : ""}</div>`;
}

function lastNote() {
  if (!S.compare || !S.previous) return "";
  const missing = [...S.previous.warnings, ...S.previous.unavailable.map((u) => `${u.name}: ${u.reason}`)];
  return `<p class="small muted">Last cycle is ${day(S.previous.cycle.start)} to ${day(S.previous.cycle.end)}. It is compared over the same number of days, counted whole, so today's part of a day is set against a full one. Its total uses list prices.</p>${missing.length ? `<details class="small muted"><summary>What cannot be compared</summary><ul>${missing.map((x) => `<li>${esc(x)}</li>`).join("")}</ul></details>` : ""}`;
}

function login(error) {
  $app.innerHTML = `<form class="login"><h1>Usage Meter</h1><label for="pw">Password</label><input id="pw" type="password" autocomplete="current-password" required autofocus>${error ? `<p class="bad" role="alert">${esc(error)}</p>` : ""}<button>Sign in</button></form>`;
  const f = $app.querySelector("form"); f.querySelector("input").focus();
  f.onsubmit = async (ev) => {
    ev.preventDefault(); f.querySelector("button").disabled = true;
    try { await api("/api/login", { method: "POST", body: JSON.stringify({ password: f.querySelector("input").value }) }); $app.innerHTML = LOADING; load(); } catch (e) { login(e.message); }
  };
}

const bar = (r, proj = 0) => `<div class="track">${proj > r ? `<i class="proj" style="width:${Math.min(100, proj * 100)}%"></i>` : ""}<i style="width:${r > 0 ? Math.min(100, Math.max(1, r * 100)) : 0}%"></i></div>`;
const active = (m) => m.used > 0 || m.today > 0;
const state = (r, proj, paid) => r > 1 ? `<span class="${paid ? "warn" : "bad"}">${paid ? "Over allowance" : "Over limit"}</span>` : proj > 1 ? `<span class="warn">On course to go over</span>` : r > 0.8 ? `<span class="warn">Close to ${paid ? "allowance" : "limit"}</span>` : "";

function row(m) {
  const unit = m.kind === "storage" ? (m.fmt === "bytes" ? "-month" : " avg") : "";
  const name = `<td><button class="link" data-meter="${m.id}" aria-pressed="${S.meter === m.id}">${esc(m.name)}</button></td>`;
  if (S.plan === "paid") {
    if (m.perDay) {
      const lim = m.free.limit, r = m.today / lim, pk = m.peak.value / lim;
      return `<tr>${name}<td class="num">${val(m.used, m.fmt)}</td>${lastCell(m)}<td class="num muted hide">${val(lim, m.fmt)} / day</td><td class="barcell">${bar(r)}<div class="small muted"><span>${pct(r)} today</span><span>${pk > 1 ? '<span class="warn">Over on some days</span>' : ""}</span></div></td><td class="num">${usd(m.cost)}</td><td class="num">${usd(m.projectedCost)}</td></tr>`;
    }
    const r = m.included ? m.used / m.included : 0, p = m.included ? m.projected / m.included : 0;
    return `<tr>${name}<td class="num">${val(m.used, m.fmt)}${unit}</td>${lastCell(m)}<td class="num muted hide">${m.included ? val(m.included, m.fmt) : "None"}</td><td class="barcell">${m.included ? `${bar(r, p)}<div class="small muted"><span>${pct(r)}</span><span>${state(r, p, true)}</span></div>` : '<span class="small muted">Charged from the first unit</span>'}</td><td class="num">${usd(m.cost)}</td><td class="num">${usd(m.projectedCost)}</td></tr>`;
  }
  const f = m.free, r = f.used / f.limit, pk = f.peak ? f.peak.value / f.limit : 0;
  const when = m.calendar ? "This month" : { day: "Today", month: "This cycle", total: "Stored now" }[f.per];
  return `<tr>${name}<td class="num">${val(f.used, m.fmt)}</td><td class="num muted hide">${val(f.limit, m.fmt)}</td><td class="barcell">${bar(r)}<div class="small muted"><span>${pct(r)} · ${when}</span><span>${state(r, 0, false)}</span></div></td><td class="num ${pk > 1 ? "bad" : ""}">${f.peak ? `${pct(pk)}${f.peak.date ? ` on ${day(f.peak.date)}` : ""}` : "–"}</td></tr>`;
}

// The room inside a card: the page width less the page and card padding.
const chartWidth = () => Math.round(Math.max(240, Math.min(1000, $app.clientWidth - (innerWidth > 860 ? 82 : 62))));

// On narrow screens each table row becomes a block, so every value carries its column heading.
function labelCells() {
  for (const table of $app.querySelectorAll(".scroll table")) {
    const heads = [...table.querySelectorAll("th")].map((th) => th.textContent);
    for (const tr of table.querySelectorAll("tr:not(.group)")) [...tr.querySelectorAll("td")].forEach((td, i) => { if (i && td.colSpan === 1) td.dataset.label = heads[i]; });
  }
}

function chart(m) {
  // Drawn at the width it is shown, so the labels stay readable on a phone.
  const W = chartWidth(), H = 220, L = W < 600 ? 52 : 64, B = 24, top = 10, last = lastCycle(m)?.daily || [], max = Math.max(...m.daily.map((d) => d.value), ...last, 0);
  if (!max) return `<p class="muted">No usage so far this cycle.</p>`;
  // Round the axis in the units shown, so hours and minutes get round numbers too.
  const scale = TIMED[m.fmt]?.[0] || 1, mag = 10 ** Math.floor(Math.log10(max / scale)), ceil = scale * [1, 2, 2.5, 5, 10].map((x) => x * mag).find((x) => x >= (max / scale) * 0.9999);
  const ih = H - B - top, slot = (W - L - 16) / m.daily.length, bw = Math.min(24, Math.max(2, slot - 2)), y = (v) => top + ih - (v / ceil) * ih;
  const every = Math.ceil(m.daily.length / Math.max(3, Math.min(8, Math.floor((W - L) / 64))));
  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(m.product)} ${esc(m.name)} per day this cycle">
  ${[0, 0.5, 1].map((t) => `<line class="grid" x1="${L}" x2="${W}" y1="${y(ceil * t)}" y2="${y(ceil * t)}"/><text x="${L - 8}" y="${y(ceil * t) + 4}" text-anchor="end">${val(ceil * t, m.fmt).replace(/ (ms|GB-s|vCPU-min|GiB-h|GB-h|h)$/, "")}</text>`).join("")}
  ${m.daily.map((d, i) => { const x = L + i * slot + (slot - bw) / 2, h = (d.value / ceil) * ih, r = Math.min(4, h, bw / 2), b = top + ih;
    return `<g><rect class="hit" x="${L + i * slot}" y="${top}" width="${slot}" height="${ih}" data-tip="${day(d.date)}: ${val(d.value, m.fmt)}${i < last.length ? `, last cycle ${val(last[i], m.fmt)}` : ""}"/>${h > 0 ? `<path class="b" pointer-events="none" d="M${x},${b}V${b - h + r}Q${x},${b - h} ${x + r},${b - h}H${x + bw - r}Q${x + bw},${b - h} ${x + bw},${b - h + r}V${b}Z"/>` : ""}${i % every === 0 ? `<text x="${x + bw / 2}" y="${H - 4}" text-anchor="middle">${day(d.date)}</text>` : ""}</g>`; }).join("")}${last.length ? `<polyline class="prev" points="${last.map((v, i) => `${L + i * slot + slot / 2},${y(v)}`).join(" ")}"/>` : ""}</svg>${last.length ? '<p class="small muted">Bars: this cycle. Line: the same days of last cycle.</p>' : ""}
  <details class="small"><summary class="muted">Show as a table</summary><table><tr><th>Day (UTC)</th><th class="num">${m.kind === "storage" ? "Stored" : "Used"}</th>${last.length ? '<th class="num">Last cycle</th>' : ""}</tr>${m.daily.map((d, i) => `<tr><td>${day(d.date)}</td><td class="num">${val(d.value, m.fmt)}</td>${last.length ? `<td class="num">${i < last.length ? val(last[i], m.fmt) : ""}</td>` : ""}</tr>`).join("")}</table></details>`;
}

// Cloudflare's analytics name R2 buckets, but identify D1 databases and KV namespaces only by ID.
const RESOURCES = { D1: ["Database ID", "database"], R2: ["Bucket", "bucket"], KV: ["Namespace ID", "namespace"] };
const COLUMNS = { d1_rows_read: "Rows read", d1_rows_written: "Rows written", d1_storage: "Stored now", r2_class_a: "Class A", r2_class_b: "Class B", r2_storage: "Stored now", kv_reads: "Reads", kv_writes: "Writes", kv_deletes: "Deletes", kv_lists: "Lists", kv_storage: "Stored now" };

function resourcesView(list) {
  if (!list?.length) return "";
  return `<section class="card"><h2>What is using D1, R2 and KV</h2><p class="small muted">This billing cycle, largest first by list price. Cloudflare's analytics give D1 databases and KV namespaces by ID only; match the ID in your Cloudflare dashboard.</p>${list.map((r) => { const [head, word] = RESOURCES[r.product]; return `<h3>${esc(r.product)}</h3><div class="scroll"><table><thead><tr><th>${head}</th>${r.columns.map((c) => `<th class="num">${COLUMNS[c]}</th>`).join("")}</tr></thead><tbody>${r.rows.map((x) => `<tr><td>${esc(x.name || "Not named by Cloudflare")}</td>${r.columns.map((c) => `<td class="num">${x.values[c] === null ? '<span class="muted">–</span>' : c.endsWith("_storage") ? bytes(x.values[c]) : n(x.values[c])}</td>`).join("")}</tr>`).join("")}</tbody></table></div>${r.total > r.rows.length ? `<p class="small muted">Showing the largest ${r.rows.length} of ${n(r.total)} ${word}s.</p>` : ""}`; }).join("")}</section>`;
}

// Asks GitHub for the newest release, at most once an hour. Nothing about the account is sent.
const REPO = "https://github.com/sevenoways/cloudflare-usage-meter";
async function checkLatest() {
  let tag;
  try {
    const saved = JSON.parse(store.get("latest"));
    if (saved && Date.now() - saved.at < 3600_000) tag = saved.tag;
  } catch {}
  if (tag === undefined) {
    try {
      const r = await fetch("https://api.github.com/repos/sevenoways/cloudflare-usage-meter/releases/latest", { credentials: "omit" });
      tag = r.ok ? (await r.json()).tag_name : "";
    } catch { tag = ""; }
    store.set("latest", JSON.stringify({ tag, at: Date.now() }));
  }
  S.latest = /^v\d+\.\d+\.\d+$/.test(tag) ? tag.slice(1) : "";
  if (S.latest && S.data) render();
}
const newer = (a, b) => a.localeCompare(b, "en", { numeric: true }) > 0;

function updateNotice(version) {
  if (!version || !S.latest || !newer(S.latest, version)) return "";
  return `<p class="notice update" role="status"><b>Version ${esc(S.latest)} is available.</b> You have ${esc(version)}. <a href="${REPO}#updating-your-copy" target="_blank" rel="noopener">How to update</a> · <a href="${REPO}/releases/latest" target="_blank" rel="noopener">What's new</a></p>`;
}

// The budget is kept in this browser, one per account. It changes nothing on the server.
const budgetKey = () => `budget:${S.account}`;
const budget = () => { const v = Number(store.get(budgetKey())); return v > 0 ? v : 0; };

function budgetView(soFar, projected, incomplete) {
  const b = budget();
  const msg = !b ? "" : soFar > b ? `<span class="bad">Over your ${usd(b)} budget by ${usd(soFar - b)}</span>`
    : projected > b ? `<span class="warn">On course to go over your ${usd(b)} budget by ${usd(projected - b)}</span>`
    : `<span class="muted">Within your ${usd(b)} budget</span>`;
  return `<div class="budget small"><label for="budget" class="muted">Monthly budget $</label><input id="budget" type="number" min="0" step="any" inputmode="decimal" placeholder="None" value="${b || ""}"></div>${b ? `<div class="small" role="status">${msg}${incomplete ? ' <span class="muted">Some figures are missing, so the real total may be higher.</span>' : ""}</div>` : ""}`;
}

const csvButton = '<button id="csv">Download CSV</button>';
function download(name, rows) {
  const a = document.createElement("a");
  // The leading byte order mark makes Excel read the file as UTF-8.
  a.href = URL.createObjectURL(new Blob(["\uFEFF", toCsv(rows)], { type: "text/csv;charset=utf-8" }));
  a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

function summaryCard(d) {
  const paid = S.plan === "paid", pool = d.meters.filter((m) => (paid ? m.onPaid : m.free));
  const over = d.meters.reduce((a, m) => a + m.cost, 0), proj = d.meters.reduce((a, m) => a + m.projectedCost, 0);
  const tight = pool.filter((x) => x.free && x.free.used / x.free.limit > 0.8);
  const wouldBreak = pool.filter((x) => x.free?.peak && x.free.peak.value > x.free.limit);
  const cyc = `<div><div class="muted">Billing cycle</div><div><b>${day(d.cycle.start)}</b> to <b>${day(d.cycle.end)}</b></div><div class="cycle">${bar(d.cycle.elapsed)}</div><div class="small muted">${pct(d.cycle.elapsed)} through${d.cycle.source === "setting" ? " · start day comes from the BILLING_DAY setting" : ""}</div></div>`;
  return `<section class="card top">${paid
    ? `<div><div class="muted">Estimated so far</div><div class="big">${usd(d.planFee + over)}</div><div class="small muted">${usd(d.planFee)} plan + ${usd(over)} extra usage</div></div><div><div class="muted">Projected for the cycle</div><div class="big">${usd(d.planFee + proj)}</div><div class="small muted">If usage carries on at this pace</div>${budgetView(d.planFee + over, d.planFee + proj, d.unavailable.length + d.warnings.length > 0)}${lastTotal(d)}</div>`
    : `<div><div class="muted">Limits close or over now</div><div class="big">${tight.length}</div><div class="small muted">${tight.length ? esc(tight.map((x) => `${x.product} ${x.name[0].toLowerCase()}${x.name.slice(1)}`).join(", ")) : "Everything is under 80%"}</div></div><div><div class="muted">Daily limits passed this cycle</div><div class="big">${wouldBreak.length}</div><div class="small muted">${wouldBreak.length ? esc(wouldBreak.map((x) => `${x.product} ${x.name[0].toLowerCase()}${x.name.slice(1)}`).join(", ")) : "No day went over a Free limit"}</div></div>`}${cyc}</section>`;
}

const METRIC_TEXT = { cpuMs: ["CPU time", (v) => `${compact(v)} ms`, "of CPU time"], requests: ["requests", compact, "requests"], rowsRead: ["rows read", compact, "rows read"], rowsWritten: ["rows written", compact, "rows written"] };
// "Containers CPU time" keeps its capitals; "R2 storage" does not need one.
const title = (m) => `${m.product} ${/^[A-Z][a-z]/.test(m.name) ? m.name[0].toLowerCase() + m.name.slice(1) : m.name}`;

const spikeCard = (x, d) => {
  const [, fmt, words] = METRIC_TEXT[x.metric];
  return `<section class="card spike"><div><b class="warn">Spike: ${esc(x.name)}, ${day(x.date)}</b><div>${fmt(x.value)} ${words}${x.usual ? `, about ${n(x.value / x.usual)} times its usual day` : ""}.</div></div>${x.kind !== "Worker" ? '<button data-view="storage">See storage</button>' : x.date >= d.cycle.start && d.scripts.some((s) => s.name === x.name && s.daily) ? `<button data-see="${esc(x.name)}">See the Worker</button>` : ""}</section>`;
};

function spikesView(d) {
  const activity = d.activity;
  if (!activity) return "";
  const { spikes, missed, enoughHistory } = activity;
  const gap = missed.length ? `<p class="small muted">${esc(missed.map((m) => m.label).join(" and "))} could not be checked for spikes: ${esc(missed[0].reason)}</p>` : "";
  if (spikes.length) return `${spikes.slice(0, 3).map((x) => spikeCard(x, d)).join("")}${spikes.length > 3 ? `<p class="small muted">${spikes.length - 3} more unusual ${spikes.length === 4 ? "day is" : "days are"} not shown.</p>` : ""}${gap}`;
  if (missed.length === 2) return gap;
  return `<p class="small muted">${enoughHistory ? "No unusual days for Workers or D1 databases in the last 7." : "Not enough history yet to tell what an unusual day is."}</p>${gap}`;
}

const line = (label, detail, ratio) => `<div class="line"><div><span>${esc(label)}</span><span class="small muted">${detail}</span></div>${bar(ratio)}</div>`;

function nearView(d, paid) {
  const pool = d.meters.filter((m) => (paid ? m.onPaid : m.free));
  const ratio = (m) => (paid ? (m.perDay ? m.today / m.free.limit : m.included ? m.used / m.included : 0) : m.free.used / m.free.limit);
  const list = pool.filter((m) => ratio(m) > (paid ? 1 : 0.8)).sort((a, b) => ratio(b) - ratio(a));
  return `<section class="card"><h2>${paid ? "Over the allowance" : "Close to a limit, or over"}</h2>${list.length ? list.slice(0, 5).map((m) => line(title(m), `${pct(ratio(m))}${paid ? ` · ${usd(m.cost)}` : ""}`, ratio(m))).join("") : `<p class="muted">${paid ? "Nothing is over its included allowance." : "Everything is under 80%."}</p>`}<p class="actions"><button data-view="meters">All meters</button></p></section>`;
}

function costView(d) {
  const by = {};
  for (const m of d.meters) if (m.cost > 0) by[m.product] = (by[m.product] || 0) + m.cost;
  const list = Object.entries(by).sort((a, b) => b[1] - a[1]), total = list.reduce((a, x) => a + x[1], 0);
  return `<section class="card"><h2>${total ? `Where the extra ${usd(total)} goes` : "Extra usage"}</h2>${total ? list.map(([product, cost]) => line(product, usd(cost), cost / list[0][1])).join("") : '<p class="muted">Nothing extra so far this cycle.</p>'}</section>`;
}

function changesView(activity) {
  if (!activity || activity.missed.length === 2) return "";
  return `<section class="card"><h2>Last 7 days against the 7 before</h2>${activity.changes.length ? activity.changes.map((c) => {
    const [name, fmt] = METRIC_TEXT[c.metric], change = c.before ? (c.after - c.before) / c.before : null;
    return `<div class="change"><div><b>${esc(c.name)}</b> ${name}<div class="small muted">${fmt(c.before)} to ${fmt(c.after)}</div></div><b>${change === null ? "new" : `${change > 0 ? "up" : "down"} ${pct(Math.abs(change))}`}</b></div>`;
  }).join("") : '<p class="muted">No large changes in Workers or D1 databases.</p>'}<p class="small muted">Whole days, up to yesterday (UTC).</p></section>`;
}

function overviewView(d) {
  const paid = S.plan === "paid", requests = d.meters.find((m) => m.id === "workers_requests");
  return `${summaryCard(d)}${spikesView(d)}<div class="pair">${nearView(d, paid)}${paid ? costView(d) : changesView(d.activity)}</div>${paid ? changesView(d.activity) : ""}${requests ? `<section class="card"><h2>Workers requests per day</h2>${chart(requests)}</section>` : ""}`;
}

function metersView(d) {
  const paid = S.plan === "paid";
  const pool = d.meters.filter((m) => (paid ? m.onPaid : m.free));
  const shown = pool.filter((m) => S.all || active(m)), idle = pool.length - pool.filter(active).length;
  const groups = [...new Set(shown.map((m) => m.product))];
  const m = pool.find((x) => x.id === S.meter) || shown[0] || pool[0];
  S.meter = m.id;
  return `<section class="card"><h2>${paid ? "Usage against the Workers Paid allowance" : "Usage against the Free plan limits"}</h2><div class="scroll"><table><thead><tr><th>Meter</th><th class="num">Used</th>${paid && S.compare ? '<th class="num">Last cycle</th>' : ""}<th class="num hide">${paid ? "Included" : "Limit"}</th><th>${paid ? "Share used (lighter: projected)" : "Share used"}</th>${paid ? '<th class="num">Extra so far</th><th class="num">Projected</th>' : '<th class="num">Busiest day</th>'}</tr></thead><tbody>${groups.map((g) => `<tr class="group"><td colspan="7">${esc(g)}</td></tr>${shown.filter((x) => x.product === g).map(row).join("")}`).join("") || '<tr><td colspan="7" class="muted">No usage so far this cycle.</td></tr>'}</tbody></table></div><p class="actions">${idle ? `<button id="all">${S.all ? "Hide" : "Show"} ${idle} unused meters</button>` : ""}<button id="compare" aria-pressed="${S.compare}" ${S.busy ? "disabled" : ""}>${S.compare && !S.previous ? '<span class="spinner"></span>Reading last cycle…' : S.compare ? "Hide last cycle" : "Compare with last cycle"}</button>${csvButton}${d.alerts ? '<button id="alert-test">Send test alert</button>' : ""}</p>${lastNote()}</section>
  <section class="card"><h2>${esc(m.product)}: ${esc(m.name[0].toLowerCase() + m.name.slice(1))} per day</h2>${chart(m)}<p class="small muted" style="margin-top:10px">${paid ? `Extra usage costs ${rate(m.price)} per ${m.per || (m.unit === 1 ? "unit" : val(m.unit, m.fmt))}${m.kind === "storage" && m.fmt === "bytes" ? "-month" : ""}. ` : ""}${esc(m.note || "")}</p></section>
  ${paid ? `<section class="card"><h2>Billed by Cloudflare</h2>${d.billing ? `<p>Metered charges this period: <b>${n(d.billing.total, 2)} ${esc(d.billing.currency)}</b></p>${d.billing.services.length ? `<div class="scroll"><table><tr><th>Service</th><th class="num">Quantity</th><th class="num">Cost</th></tr>${d.billing.services.map((s) => `<tr><td>${esc(s.name)}</td><td class="num">${compact(s.quantity)} ${esc(s.unit)}</td><td class="num">${n(s.cost, 2)}</td></tr>`).join("")}</table></div>` : ""}` : `<p class="muted">${esc(d.billingError)}</p>`}</section>` : ""}`;
}


const peakCpu = (days) => days.reduce((p, d) => (d.cpuMs > p.cpuMs ? d : p), days[0]);

const WORKER_SORTS = { requests: ["Requests", (s) => s.requests], cpu: ["CPU time", (s) => s.cpuMs], peak: ["Highest CPU day", (s) => (s.daily ? peakCpu(s.daily).cpuMs : 0)], errors: ["Errors", (s) => s.errors] };

function workersView(scripts) {
  if (!scripts.length) return "";
  const total = scripts.reduce((a, s) => a + s.requests, 0), daily = scripts.some((s) => s.daily);
  // Sorted before cutting to 25, so a Worker with few requests but heavy CPU use can still be found.
  const by = WORKER_SORTS[S.sort] && (S.sort !== "peak" || daily) ? S.sort : "requests", value = WORKER_SORTS[by][1];
  const shown = [...scripts].sort((a, b) => value(b) - value(a)).slice(0, 25);
  const sorts = scripts.length > 1 ? `<div class="sorts"><span class="small muted">Sort by</span><div class="seg">${Object.entries(WORKER_SORTS).filter(([k]) => k !== "peak" || daily).map(([k, [l]]) => `<button data-sort="${k}" aria-pressed="${k === by}">${l}</button>`).join("")}</div></div>` : "";
  // A Worker opened from a spike is shown even when it is not among the 25.
  const chosen = scripts.find((s) => s.name === S.worker && s.daily);
  if (chosen && !shown.includes(chosen)) shown.push(chosen);
  const picked = shown.find((s) => s.name === S.worker && s.daily);
  const row = (s) => {
    const peak = s.daily && peakCpu(s.daily);
    return `<tr><td>${s.daily ? `<button class="link" data-worker="${scripts.indexOf(s)}" aria-pressed="${s === picked}">${esc(s.name)}</button>` : esc(s.name)}</td><td class="num">${n(s.requests)}</td><td class="num">${pct(total ? s.requests / total : 0)}</td><td class="num">${compact(s.cpuMs)} ms</td><td class="num">${n(s.requests ? s.cpuMs / s.requests : 0, 2)} ms</td>${daily ? `<td class="num">${peak?.cpuMs ? `${compact(peak.cpuMs)} ms on ${day(peak.date)}` : "–"}</td>` : ""}<td class="num">${n(s.errors)}</td></tr>`;
  };
  const graph = (title, key, fmt) => `<h3>${title}</h3>${chart({ product: picked.name, name: title, fmt, daily: picked.daily.map((d) => ({ date: d.date, value: d[key] })) })}`;
  return `<section class="card"><h2>Workers</h2>${sorts}${daily ? '<p class="small muted">Choose a Worker to see it day by day.</p>' : ""}<div class="scroll"><table><thead><tr><th>Worker</th><th class="num">Requests</th><th class="num">Share</th><th class="num">CPU time</th><th class="num">CPU per request</th>${daily ? '<th class="num">Highest CPU day</th>' : ""}<th class="num">Errors</th></tr></thead><tbody>${shown.map(row).join("")}</tbody></table></div>${scripts.length > 25 ? `<p class="small muted">Showing 25 of ${scripts.length}, highest ${esc(WORKER_SORTS[by][0].replace("Highest CPU day", "CPU day"))} first.</p>` : ""}${picked ? `<div id="worker-days"><h2>${esc(picked.name)} per day</h2>${graph("CPU time", "cpuMs", "ms")}${graph("Requests", "requests")}</div>` : ""}</section>`;
}

function domainsView() {
  const d = S.domains;
  if (!d) return `<div class="loading" role="status"><p class="muted"><span class="spinner"></span>Reading domain traffic…</p><div class="card rows" aria-hidden="true">${'<i class="sk wide"></i>'.repeat(5)}</div></div>`;
  return `<section class="card"><h2>Domains, last 30 days</h2><p class="muted small">${n(d.shown)} of ${n(d.total)} domains${d.failed ? `. Traffic could not be read for ${n(d.failed)}` : ""}.</p><div class="scroll"><table><thead><tr><th>Domain</th><th>Plan</th><th class="num">Requests</th><th class="num">Cached</th><th class="num">Bandwidth</th><th class="num">Threats</th></tr></thead><tbody>${d.domains.map((z) => `<tr><td>${esc(z.name)}</td><td class="muted">${esc(z.plan)}</td>${z.requests === null ? '<td class="num muted" colspan="4">No data</td>' : `<td class="num">${n(z.requests)}</td><td class="num">${pct(z.requests ? z.cached / z.requests : 0)}</td><td class="num">${bytes(z.bytes)}</td><td class="num">${n(z.threats)}</td>`}</tr>`).join("")}</tbody></table></div><p class="actions">${csvButton}</p></section>`;
}

const TABS = [["overview", "Overview"], ["meters", "Meters"], ["workers", "Workers"], ["storage", "Storage"], ["domains", "Domains"]];

function viewOf(d) {
  if (S.view === "domains") return domainsView();
  const body = S.view === "meters" ? metersView(d)
    : S.view === "workers" ? workersView(d.scripts) || '<p class="muted">No Worker requests so far this cycle.</p>'
    : S.view === "storage" ? resourcesView(d.resources) || '<p class="muted">No D1, R2 or KV usage so far this cycle.</p>'
    : overviewView(d);
  return `${body}
  <p class="small muted">Not measured here: ${esc(d.notMeasured.join(", "))}. Costs are estimates from Cloudflare analytics, before tax. Your invoice is the final figure.</p>
  ${d.version ? `<p class="small muted">Usage Meter version ${esc(d.version)} · <a href="${REPO}/releases" target="_blank" rel="noopener">See the latest release</a> · Using it? <a href="${REPO}" target="_blank" rel="noopener">Star it on GitHub</a></p>` : ""}`;
}

function render() {
  const d = S.data, seg = (k, opts) => `<div class="seg">${opts.map(([v, l]) => `<button data-${k}="${v}" aria-pressed="${S[k] === v}">${l}</button>`).join("")}</div>`;
  const problems = [...d.warnings, ...d.unavailable.map((u) => `${u.name}: ${u.reason}`)];
  $app.innerHTML = `<header><div><h1>Usage Meter</h1><div class="small muted">${demo ? "Demo data" : esc(d.account.name)} · updated ${new Date(d.fetchedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</div></div>
  <div class="tools">${d.accounts.length > 1 ? `<select id="acct" aria-label="Account">${d.accounts.map((a) => `<option value="${esc(a.id)}" ${a.id === d.account.id ? "selected" : ""}>${esc(a.name)}</option>`).join("")}</select>` : ""}${S.view !== "domains" ? seg("plan", [["paid", "Workers Paid"], ["free", "Free limits"]]) : ""}<button id="refresh" ${S.busy ? "disabled" : ""}>${S.busy ? '<span class="spinner"></span>Refreshing…' : "Refresh"}</button>${demo ? "" : d.access ? '<a href="/cdn-cgi/access/logout">Sign out</a>' : '<button id="out">Sign out</button>'}</div></header>
  <nav class="tabs" aria-label="Sections">${TABS.map(([v, l]) => `<button data-view="${v}" aria-current="${S.view === v ? "page" : "false"}">${l}</button>`).join("")}</nav>
  ${updateNotice(d.version)}${S.notice ? `<p class="notice" role="alert">${esc(S.notice)}</p>` : ""}${problems.length ? `<details class="notice small"><summary>${problems.length} ${problems.length === 1 ? "figure is" : "figures are"} missing or incomplete</summary><ul>${problems.map((p) => `<li>${esc(p)}</li>`).join("")}</ul></details>` : ""}
  ${viewOf(d)}`;
  drawnWidth = chartWidth();
  labelCells();
}

let drawnWidth = 0;
addEventListener("resize", () => { if (S.data && $app.querySelector("header") && chartWidth() !== drawnWidth) render(); });

$app.addEventListener("click", async (e) => {
  const b = e.target.closest("button"); if (!b) return;
  if (b.dataset.meter) { S.meter = b.dataset.meter; render(); $app.querySelector(`[data-meter="${S.meter}"]`)?.focus({ preventScroll: true }); $app.querySelector("svg")?.closest("section").scrollIntoView({ block: "nearest", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" }); }
  else if (b.dataset.worker) {
    const name = S.data.scripts[b.dataset.worker].name;
    S.worker = S.worker === name ? null : name; render();
    $app.querySelector(`[data-worker="${b.dataset.worker}"]`)?.focus({ preventScroll: true });
    document.getElementById("worker-days")?.scrollIntoView({ block: "nearest", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  }
  else if (b.dataset.sort) { S.sort = b.dataset.sort; render(); $app.querySelector(`[data-sort="${S.sort}"]`)?.focus({ preventScroll: true }); }
  else if (b.dataset.see) {
    S.view = "workers"; S.worker = b.dataset.see;
    // Put the Worker among the 25 shown, whatever the table was sorted by.
    S.sort = "peak"; render();
    (document.getElementById("worker-days") || $app.querySelector("nav")).scrollIntoView({ block: "nearest" });
  }
  else if (b.dataset.plan) { S.plan = b.dataset.plan; store.set("plan", S.plan); render(); }
  else if (b.dataset.view) {
    S.view = b.dataset.view; S.notice = ""; render();
    if (S.view === "domains" && !S.domains) { try { S.domains = await api(`/api/domains${query()}`); } catch (x) { if (x.login) return login(); S.domains = null; S.view = "overview"; S.notice = `Could not load domains: ${x.message}`; } render(); }
  } else if (b.id === "all") { S.all = !S.all; render(); }
  else if (b.id === "compare") {
    S.compare = !S.compare; S.notice = "";
    if (S.compare && !S.previous) {
      S.busy = true; render();
      try { await loadPrevious(); } catch { S.busy = false; return login(); }
      S.busy = false;
    }
    render();
  }
  else if (b.id === "csv") {
    if (S.view === "domains") download("usage-meter-domains.csv", domainRows(S.domains));
    else download(`usage-meter-${S.plan}-${S.data.cycle.start}.csv`, usageRows(S.data, S.plan, S.compare ? S.previous : null));
  }
  else if (b.id === "alert-test") {
    b.disabled = true;
    try {
      await api("/api/alert-test", { method: "POST", headers: { "X-Usage-Meter": "alert-test" } });
      S.notice = "Test alert sent. Daily alerts also need a Cron Trigger on this Worker: this test does not check for one.";
    } catch (x) { if (x.login) return login(); S.notice = `Could not send the test alert: ${x.message}`; }
    render(); scrollTo({ top: 0 });
  }
  else if (b.id === "refresh") load(true);
  else if (b.id === "out") { await api("/api/logout", { method: "POST" }).catch(() => {}); S.data = S.domains = null; login(); }
});
$app.addEventListener("change", (e) => { if (e.target.id === "budget") { store.set(budgetKey(), e.target.value); render(); } });
$app.addEventListener("change", (e) => { if (e.target.id === "acct") { S.account = e.target.value; store.set("account", S.account); S.domains = null; load(); } });
function showTip(e) {
  const t = e.target.dataset?.tip; $tip.hidden = !t; if (!t) return;
  $tip.textContent = t; $tip.style.left = `${Math.min(e.clientX + 12, innerWidth - $tip.offsetWidth - 8)}px`; $tip.style.top = `${e.clientY - 36}px`;
}
$app.addEventListener("pointermove", showTip);
$app.addEventListener("pointerdown", showTip);
$app.addEventListener("pointerleave", () => { $tip.hidden = true; });
load();
checkLatest();
