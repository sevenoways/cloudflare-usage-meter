import test from "node:test";
import assert from "node:assert/strict";
import { toCsv, usageRows, domainRows } from "../public/csv.js";
import { mockFetch } from "./mock.js";
import { fetchUsage } from "../src/cloudflare.js";

test("quotes separators and defuses spreadsheet formulas", () => {
  assert.equal(toCsv([["a,b", 'say "hi"', "two\nlines"]]), '"a,b","say ""hi""","two\nlines"\r\n');
  assert.equal(toCsv([["=1+1", "+x", "-x", "@x"]]), "'=1+1,'+x,'-x,'@x\r\n");
  assert.equal(toCsv([[-2, 0, null, undefined]]), "-2,0,,\r\n");
});

test("usage rows cover every meter and leave unread values blank", async () => {
  globalThis.fetch = mockFetch({ deny: ["d1AnalyticsAdaptiveGroups"] });
  const account = { id: "acc1", name: "Private account name" };
  const d = await fetchUsage({ token: "x", accounts: [account], account, billingDay: 1, now: Date.parse("2026-12-25T12:00Z") });
  const paid = toCsv(usageRows(d, "paid")), free = toCsv(usageRows(d, "free"));
  assert.ok(paid.includes("Projected cost (USD)") && paid.includes("Missing or incomplete"));
  assert.ok(free.includes("Busiest day"));
  assert.ok(!paid.includes("Private account name") && !paid.includes("acc1"));
  const d1 = usageRows(d, "paid"), at = d1.findIndex((r) => r[0] === "D1" && r[1] === "d1_rows_read");
  assert.match(toCsv([d1[at + 1]]), /^[^,]+,,,\d+/);
});

test("a domain without data is not shown as zero", () => {
  const rows = domainRows({ domains: [{ name: "example.com", plan: "Free", requests: null }] });
  assert.equal(toCsv(rows).split("\r\n")[1], "example.com,Free,No data");
});
