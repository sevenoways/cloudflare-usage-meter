# Cloudflare Usage Meter

A single Cloudflare Worker plus static page showing usage and estimated cost for Workers Paid and Free plans. Strangers install it with the Deploy to Cloudflare button, so setup must stay simple.

## Commands
- `npm test` runs all tests (Node's test runner, mock Cloudflare API, no network)
- `npm run dev` runs locally; needs `.dev.vars` (copy `.dev.vars.example`). `/?demo` works without a real token or password
- `npx wrangler deploy --dry-run` checks the build
- `node scripts/make-demo.mjs` rebuilds `public/demo.json`; run it after changing the shape of `/api/usage` or `/api/domains`

## Layout
- `src/meters.js`: allowances, prices, billing cycle and cost maths. The only place prices live
- `src/cloudflare.js`: API and GraphQL calls. One `SOURCES` entry per dataset
- `src/spikes.js`: unusual days and weekly changes, from daily figures. Pure functions
- `src/alerts.js`: the daily webhook alert. The webhook address must never appear in an error or log
- `src/index.js`: routes, password login or Cloudflare Access check, in-memory cache
- `public/`: plain HTML, CSS and JS. No framework or build step
- `test/mock.js`: stand-in API with invented data

## Rules
- Read-only: never call a Cloudflare endpoint that changes anything
- The API token must never reach the browser, logs or error messages
- Fail closed: no data without a password of at least 12 characters and a valid session, or, when `TEAM_DOMAIN` or `POLICY_AUD` is set, a verified Cloudflare Access token (the password is then off)
- A failed dataset blanks only its own meters and is named on the page. Never show a failure as zero
- Escape every API value with `esc()` before it goes into HTML
- `/api/usage` and `/api/domains` must each stay under 50 subrequests, the Workers Free limit
- GraphQL accepts 10 zones per query; 25 was refused
- Ask for analytics over at most 14 days per query node (`rows()` does this). Longer ranges are sampled coarsely and can be far off
- Check prices against developers.cloudflare.com before changing them, and update the "checked on" dates in `meters.js` and the README
- No KV, D1 or other bindings without a strong reason: each adds an install step that can fail. `LOGIN_LIMITER` (rate limiting) is config only, with nothing to create
- This repo is public. Keep real account IDs, domains and usage figures out of code, tests, docs and screenshots
