// A stand-in for the Cloudflare API with invented numbers, shaped like the real responses.
const daysBetween = (a, b) => { const o = []; for (let t = Date.parse(a.slice(0, 10)); t <= Date.parse(b.slice(0, 10)); t += 864e5) o.push(new Date(t).toISOString().slice(0, 10)); return o; };
const wave = (i, base) => Math.round(base * (1 + 0.35 * Math.sin(i * 1.3) + 0.2 * Math.cos(i * 0.7)));
const DS = {
  workersInvocationsAdaptive: (d, i) => [{ dimensions: { date: d }, sum: { requests: wave(i, 520_000), cpuTimeUs: wave(i, 1_450_000) * 1000 } }],
  pagesFunctionsInvocationsAdaptiveGroups: (d, i) => [{ dimensions: { date: d }, sum: { requests: wave(i, 9000) } }],
  workersBuildsBuildMinutesAdaptiveGroups: (d, i) => [{ dimensions: { date: d }, sum: { buildMinutes: wave(i, 24) } }],
  kvOperationsAdaptiveGroups: (d, i) => [["read", 210_000], ["write", 1900], ["delete", 60], ["list", 140]].map(([a, v]) => ({ dimensions: { date: d, actionType: a }, sum: { requests: wave(i, v) } })),
  kvStorageAdaptiveGroups: (d, i) => [{ dimensions: { date: d, namespaceId: "n1" }, max: { byteCount: 4.1e8 + i * 2e6 } }],
  d1AnalyticsAdaptiveGroups: (d, i) => [{ dimensions: { date: d }, sum: { rowsRead: wave(i, 31e6), rowsWritten: wave(i, 84_000) } }],
  d1StorageAdaptiveGroups: (d, i) => [{ dimensions: { date: d, databaseId: "d1" }, max: { databaseSizeBytes: 2.2e9 + i * 1e7 } }],
  r2OperationsAdaptiveGroups: (d, i) => [["PutObject", 21_000], ["GetObject", 460_000], ["DeleteObject", 900]].map(([a, v]) => ({ dimensions: { date: d, actionType: a, storageClass: "Standard" }, sum: { requests: wave(i, v) } })),
  r2StorageAdaptiveGroups: (d, i) => [{ dimensions: { date: d, bucketName: "media", storageClass: "Standard" }, max: { payloadSize: 41e9 + i * 2e8, metadataSize: 1e7 } }],
  queueMessageOperationsAdaptiveGroups: (d, i) => [{ dimensions: { date: d }, sum: { billableOperations: wave(i, 12_000) } }],
  aiInferenceAdaptiveGroups: (d, i) => [{ dimensions: { date: d }, sum: { totalNeurons: wave(i, 8800) } }],
};
const names = ["shop.example", "blog.example", "api.example", "docs.example", "parked.example"];
export function mockFetch({ billing = "denied", deny = [] } = {}) {
  const ok = (result, extra = {}) => Response.json({ success: true, errors: [], result, ...extra });
  const no = () => Response.json({ success: false, errors: [{ code: 10000, message: "Authentication error" }] }, { status: 403 });
  return async (input, init) => {
    const url = new URL(input), p = url.pathname.replace("/client/v4", "");
    if (p === "/accounts") return ok([{ id: "acc1", name: "Demo account" }], { result_info: { total_pages: 1 } });
    if (p.endsWith("/billable-usage")) return billing === "denied" ? no() : ok(billing);
    if (p.endsWith("/observability/usage")) return deny.includes("logs") ? no() : ok({ events: 1, breakdown: daysBetween(new Date(+url.searchParams.get("from")).toISOString(), new Date(+url.searchParams.get("to")).toISOString()).map((d, i) => ({ bin: `${d} 00:00:00`, dataset: "cloudflare-workers", service: "x", count: 1, eventSize: wave(i, 1.1e9) })) });
    if (p === "/zones") return ok(names.map((name, i) => ({ id: `z${i}`, name, plan: { name: i ? "Free Website" : "Pro Website" } })), { result_info: { total_pages: 1, total_count: names.length } });
    if (p === "/graphql") {
      const { query, variables: v } = JSON.parse(init.body);
      if (v.ids) return Response.json({ data: { viewer: { zones: v.ids.filter((id) => id !== "z4").map((id, i) => ({ zoneTag: id, rows: [{ sum: { requests: 900_000 / (i + 1) ** 2, cachedRequests: 610_000 / (i + 1) ** 2, bytes: 4.2e10 / (i + 1) ** 2, threats: 120 * (4 - i) } }] })) } }, errors: null });
      const ds = query.match(/rows:(\w+)/)[1];
      if (deny.includes("graphql") || deny.includes(ds)) return Response.json({ data: null, errors: [{ message: "not authorized for that account" }] });
      let rows;
      if (query.includes("scriptName")) rows = [["shop-api", 7.9e6, 2.6, 41], ["image-resize", 3.1e6, 5.2, 7], ["webhooks", 1.6e6, 1.1, 0], ["cron-sync", 4.2e5, 9.8, 3]].map(([n, r, c, e]) => ({ dimensions: { scriptName: n }, sum: { requests: r, cpuTimeUs: r * c * 1000, errors: e } }));
      else rows = daysBetween(v.from || v.fromDay, v.to || v.toDay).flatMap((d, i) => (DS[ds] ? DS[ds](d, i) : []));
      return Response.json({ data: { viewer: { accounts: [{ rows }] } }, errors: null });
    }
    return no();
  };
}
