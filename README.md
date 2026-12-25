# Cloudflare Usage Meter

See what your Cloudflare account has used this billing cycle, what it is likely to cost, and how close you are to each limit. It covers **Workers Paid** allowances and **Free plan** limits, and runs as a Worker in your own account.

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/sevenoways/cloudflare-usage-meter)

![Usage Meter showing demo data](./docs/screenshot.png)

## Install

You need a Cloudflare account and a GitHub or GitLab account.

1. [Create a read-only API token](https://dash.cloudflare.com/profile/api-tokens?permissionGroupKeys=%5B%7B%22key%22%3A%22account_analytics%22%2C%22type%22%3A%22read%22%7D%2C%7B%22key%22%3A%22billing%22%2C%22type%22%3A%22read%22%7D%2C%7B%22key%22%3A%22zone%22%2C%22type%22%3A%22read%22%7D%2C%7B%22key%22%3A%22analytics%22%2C%22type%22%3A%22read%22%7D%2C%7B%22key%22%3A%22workers_observability%22%2C%22type%22%3A%22read%22%7D%5D&accountId=*&zoneId=all&name=Usage%20Meter%20%28read-only%29). The link fills in the permissions. Copy the token.
2. Press **Deploy to Cloudflare** above.
3. Paste the token, choose a dashboard password of at least 12 characters, and deploy.
4. Open the Worker's address and sign in.

Add `?demo` to the address to see the page with invented data.

### Token permissions

| Permission | Used for | Needed? |
|---|---|---|
| Account Analytics: Read | All usage meters | Yes |
| Billing: Read | Charges billed by Cloudflare, and your cycle start date | Optional |
| Zone: Read, Analytics: Read | Domains tab | Optional |
| Workers Observability: Read | Workers Logs volume | Optional |

If a permission is missing, only the figures that need it are left out, and the page says which.

### Settings

| Variable | Default | Meaning |
|---|---|---|
| `BILLING_DAY` | `1` | Day your billing cycle starts, used when billing cannot be read |
| `DEFAULT_PLAN` | `paid` | `paid` or `free`; can be switched on the page |
| `ACCOUNT_ID` | `auto` | Fix the dashboard to one account |

## What it measures

Workers and Pages Functions requests, Workers CPU time, Workers Logs, Workers Builds, KV, D1, R2 (Standard and Infrequent Access), Durable Objects, Queues, Workflows steps, Workers AI and Vectorize, plus traffic for up to 300 domains.

Not measured: Containers, Workers Logpush, Workers Logs storage, Analytics Engine, key-value backed Durable Objects storage, Pages Functions CPU, Images, Stream, Browser Run, add-ons and zone plans.

## How the estimate works

- Overage is rounded up to the next billing unit, as Cloudflare does.
- Storage is the sum of each day's peak divided by 30.
- The projection assumes usage continues at the cycle's average pace, and storage stays at its latest level.
- Prices were checked on 25 December 2026 and live in [`src/meters.js`](./src/meters.js).
- Cloudflare's analytics can be sampled, so treat costs as estimates. Your invoice is the final figure.
- The billed-charges panel uses an API that Cloudflare marks as alpha, so it may change.

## Security

- The API token stays in your account as a Worker secret and is never sent to the browser.
- The dashboard refuses to load any data until a password is set. Changing the password signs everyone out.
- The Worker only reads. It has no database and sends nothing to anyone but Cloudflare.
- For more than one person, put [Cloudflare Access](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/) in front of it.

## Development

```sh
npm install
cp .dev.vars.example .dev.vars   # add your token and a password
npm run dev
npm test
```

Made by [Sevenoways Innovations](https://sevenoways.com).

Inspired by [royalsportsdev/cloudflare-usage-dashboard](https://github.com/royalsportsdev/cloudflare-usage-dashboard), which tracks Free plan limits on your own machine. This is a separate codebase. Not affiliated with or endorsed by Cloudflare.
