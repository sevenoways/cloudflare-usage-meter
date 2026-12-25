// Rebuilds public/demo.json from the mock API: node scripts/make-demo.mjs
import fs from "node:fs";
import { mockFetch } from "../test/mock.js";
import { fetchDomains, fetchUsage } from "../src/cloudflare.js";
globalThis.fetch = mockFetch();
const now = Date.parse("2026-12-25T12:00:00Z"), account = { id: "acc1", name: "Demo account" };
const usage = { ...(await fetchUsage({ token: "x", accounts: [account], account, billingDay: 1, now })), defaultPlan: "paid" };
fs.writeFileSync(new URL("../public/demo.json", import.meta.url), JSON.stringify({ usage, domains: await fetchDomains({ token: "x", account, now }) }));
