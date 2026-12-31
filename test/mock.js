// A stand-in for the Cloudflare API with invented numbers, shaped like the real responses.
const daysBetween = (a, b) => { const o = []; for (let t = Date.parse(a.slice(0, 10)); t <= Date.parse(b.slice(0, 10)); t += 864e5) o.push(new Date(t).toISOString().slice(0, 10)); return o; };
const wave = (i, base) => Math.round(base * (1 + 0.35 * Math.sin(i * 1.3) + 0.2 * Math.cos(i * 0.7)));
const DB1 = "00000000-demo-4000-8000-000000000001", DB2 = "00000000-demo-4000-8000-000000000002", KV1 = "000000000000000000000000demo0001", KV1_DASHED = "00000000-0000-0000-0000-0000demo0001";
// Totals per database, bucket and namespace, for the queries that are grouped without dates.
const usage = (dim, name, sum, actionType) => ({ dimensions: { [dim]: name, ...(actionType && { actionType }) }, sum });
const BY_RESOURCE = {
  d1AnalyticsAdaptiveGroups: [usage("databaseId", DB1, { rowsRead: 7.1e8, rowsWritten: 1.9e6 }), usage("databaseId", DB2, { rowsRead: 6.5e7, rowsWritten: 2.1e5 })],
  r2OperationsAdaptiveGroups: [usage("bucketName", "media", { requests: 4.9e5 }, "PutObject"), usage("bucketName", "media", { requests: 1.1e7 }, "GetObject"), usage("bucketName", "backups", { requests: 3.5e4 }, "PutObject"), usage("bucketName", "", { requests: 120 }, "ListBuckets")],
  kvOperationsAdaptiveGroups: [["read", 4.9e6], ["write", 4.4e4], ["delete", 1400], ["list", 3200]].map(([a, v]) => usage("namespaceId", KV1, { requests: v }, a)),
};
const DS = {
  workersInvocationsAdaptive: (d, i) => [{ dimensions: { date: d }, sum: { requests: wave(i, 520_000), cpuTimeUs: wave(i, 1_450_000) * 1000 } }],
  pagesFunctionsInvocationsAdaptiveGroups: (d, i) => [{ dimensions: { date: d }, sum: { requests: wave(i, 9000) } }],
  workersBuildsBuildMinutesAdaptiveGroups: (d, i) => [{ dimensions: { date: d }, sum: { buildMinutes: wave(i, 24) } }],
  kvOperationsAdaptiveGroups: (d, i) => [["read", 210_000], ["write", 1900], ["delete", 60], ["list", 140]].map(([a, v]) => ({ dimensions: { date: d, actionType: a }, sum: { requests: wave(i, v) } })),
  kvStorageAdaptiveGroups: (d, i) => [{ dimensions: { date: d, namespaceId: KV1_DASHED }, max: { byteCount: 4.1e8 + i * 2e6 } }],
  d1AnalyticsAdaptiveGroups: (d, i) => [{ dimensions: { date: d }, sum: { rowsRead: wave(i, 31e6), rowsWritten: wave(i, 84_000) } }],
  d1StorageAdaptiveGroups: (d, i) => [{ dimensions: { date: d, databaseId: DB1 }, max: { databaseSizeBytes: 1.9e9 + i * 1e7 } }, { dimensions: { date: d, databaseId: DB2 }, max: { databaseSizeBytes: 3e8 } }],
  r2OperationsAdaptiveGroups: (d, i) => [["PutObject", 21_000], ["GetObject", 460_000], ["DeleteObject", 900]].map(([a, v]) => ({ dimensions: { date: d, actionType: a, storageClass: "Standard" }, sum: { requests: wave(i, v) } })),
  r2StorageAdaptiveGroups: (d, i) => [{ dimensions: { date: d, bucketName: "media", storageClass: "Standard" }, max: { payloadSize: 41e9 + i * 2e8, metadataSize: 1e7 } }],
  queueMessageOperationsAdaptiveGroups: (d, i) => [{ dimensions: { date: d }, sum: { billableOperations: wave(i, 12_000) } }],
  aiInferenceAdaptiveGroups: (d, i) => [{ dimensions: { date: d }, sum: { totalNeurons: wave(i, 8800) } }],
  containersUsageAdaptiveGroups: (d, i) => [["weur", 1], ["oc", 0.2], ["apac", 0.1]].map(([region, share]) => ({ dimensions: { date: d, region }, sum: { cpuTimeSec: wave(i, 1400) * share, allocatedMemory: wave(i, 9000) * 2 ** 30 * share, allocatedDisk: wave(i, 40000) * 1e9 * share, txBytes: wave(i, 2e9) * share } })),
  browserRenderingBrowserTimeUsageAdaptiveGroups: (d, i) => [{ dimensions: { date: d }, sum: { totalSessionDurationMs: wave(i, 1_800_000) } }],
  imagesUniqueTransformationsAccumulatedSinceStartOfMonth: (d) => [{ date: d, transformations: Number(d.slice(8)) * 260 }],
  streamMinutesViewedAdaptiveGroups: (d, i) => [{ dimensions: { date: d }, sum: { minutesViewed: wave(i, 90) } }],
  hyperdriveQueriesAdaptiveGroups: (d, i) => [{ dimensions: { date: d }, count: wave(i, 21_000) }],
};
const older = (d, r) => (d < "2026-12-01" && r.sum ? { ...r, dimensions: { ...r.dimensions, date: d }, sum: Object.fromEntries(Object.entries(r.sum).map(([k, v]) => [k, Math.round(v * 0.8)])) } : r.dimensions ? { ...r, dimensions: { ...r.dimensions, date: d } } : r);
const names = ["shop.example", "blog.example", "api.example", "docs.example", "parked.example"];
// How far back each dataset goes, in days. Real accounts differ.
const KEPT = { workersBuildsBuildMinutesAdaptiveGroups: 32 };
export function mockFetch({ billing = "denied", deny = [], kept = KEPT, logsFrom = "" } = {}) {
  const ok = (result, extra = {}) => Response.json({ success: true, errors: [], result, ...extra });
  const no = () => Response.json({ success: false, errors: [{ code: 10000, message: "Authentication error" }] }, { status: 403 });
  return async (input, init) => {
    const url = new URL(input), p = url.pathname.replace("/client/v4", "");
    if (p === "/accounts") return ok([{ id: "acc1", name: "Demo account" }], { result_info: { total_pages: 1 } });
    if (p.endsWith("/billable-usage")) return billing === "denied" ? no() : ok(billing);
    if (p.endsWith("/observability/usage")) return deny.includes("logs") ? no() : ok({ events: 1, breakdown: daysBetween(new Date(+url.searchParams.get("from")).toISOString(), new Date(+url.searchParams.get("to")).toISOString()).filter((d) => d >= logsFrom).map((d, i) => ({ bin: `${d} 00:00:00`, dataset: "cloudflare-workers", service: "x", count: 1, eventSize: wave(i, 1.1e9) })) });
    if (p === "/zones") return ok(names.map((name, i) => ({ id: `z${i}`, name, plan: { name: i ? "Free Website" : "Pro Website" } })), { result_info: { total_pages: 1, total_count: names.length } });
    if (p === "/graphql") {
      const { query, variables: v } = JSON.parse(init.body);
      if (v.ids) return Response.json({ data: { viewer: { zones: v.ids.filter((id) => id !== "z4").map((id, i) => ({ zoneTag: id, rows: [{ sum: { requests: 900_000 / (i + 1) ** 2, cachedRequests: 610_000 / (i + 1) ** 2, bytes: 4.2e10 / (i + 1) ** 2, threats: 120 * (4 - i) } }] })) } }, errors: null });
      if (query.includes("settings{")) return Response.json({ data: { viewer: { accounts: [{ settings: Object.fromEntries([...query.matchAll(/(\w+)\{notOlderThan\}/g)].map(([, d]) => [d, { notOlderThan: (kept[d] || 90) * 86400 }])) }] } }, errors: null });
      const ds = query.match(/rows\d*:(\w+)/)[1];
      // A long range arrives in pieces. Answer it as one range, so the invented figures do not depend on the split.
      const parts = [...query.matchAll(/(rows\d*):\w+\(/g)].map(([, alias]) => alias);
      const id = (i) => (parts.length > 1 ? i : "");
      const span = { from: v[`from${id(0)}`], to: v[`to${id(parts.length - 1)}`], fromDay: v[`fromDay${id(0)}`], toDay: v[`toDay${id(parts.length - 1)}`] };
      if (deny.includes("graphql") || deny.includes(ds)) return Response.json({ data: null, errors: [{ message: "not authorized for that account" }] });
      let rows;
      if (query.includes("date scriptName")) rows = daysBetween(span.from, span.to).flatMap((d, i) => [["shop-api", 3.1e5, 2.6], ["image-resize", 1.2e5, 5.2], ["webhooks", 6.4e4, 1.1], ["cron-sync", 1.7e4, 9.8]].map(([n, r, c]) => ({ dimensions: { date: d, scriptName: n }, sum: { requests: wave(i, r), cpuTimeUs: wave(i, r) * c * (n === "image-resize" && i === 17 ? 6 : 1) * 1000 } })));
      else if (ds === "d1AnalyticsAdaptiveGroups" && query.includes("date databaseId")) rows = daysBetween(span.from || span.fromDay, span.to || span.toDay).flatMap((d, i) => [[DB1, 28e6, 76_000], [DB2, 2.6e6, 8400]].map(([id, read, written]) => ({ dimensions: { date: d, databaseId: id }, sum: { rowsRead: wave(i, read), rowsWritten: wave(i, written) } })));
      else if (query.includes("scriptName")) rows = [["shop-api", 7.9e6, 2.6, 41], ["image-resize", 3.1e6, 5.2, 7], ["webhooks", 1.6e6, 1.1, 0], ["cron-sync", 4.2e5, 9.8, 3]].map(([n, r, c, e]) => ({ dimensions: { scriptName: n }, sum: { requests: r, cpuTimeUs: r * c * 1000, errors: e } }));
      else if (!/dimensions\{date|\{date transformations/.test(query)) rows = BY_RESOURCE[ds] || [];
      else rows = daysBetween(span.from || span.fromDay, span.to || span.toDay).flatMap((d, i) => (DS[ds] ? DS[ds](d, d < "2026-12-01" ? i * 0.8 : i).map((r) => older(d, r)) : []));
      // Rows with a date go to the piece that asked for that day; rows without one go to the first.
      const answer = Object.fromEntries(parts.map((alias, i) => [alias, rows.filter((r) => {
        if (parts.length === 1) return true;
        const date = r.dimensions?.date || r.date;
        const from = v[`fromDay${i}`] || v[`from${i}`].slice(0, 10), to = v[`toDay${i}`] || v[`to${i}`].slice(0, 10);
        return date ? date >= from && date <= to : i === 0;
      })]));
      return Response.json({ data: { viewer: { accounts: [answer] } }, errors: null });
    }
    return no();
  };
}
