# Cloudflare Usage Meter: Workers usage and cost dashboard

Cloudflare Usage Meter is a free, open-source dashboard that shows what your Cloudflare account has used this billing cycle, what it is likely to cost, and how close you are to each limit. It covers **Workers Paid** allowances and **Free plan** limits for Workers, KV, D1, R2 and more, and runs as a Worker in your own account.

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/sevenoways/cloudflare-usage-meter)

![Cloudflare usage dashboard overview showing estimated cost, a CPU time spike on one Worker, meters over the Workers Paid allowance and where the extra cost goes (demo data)](./docs/screenshot.png)

## Install

You need a Cloudflare account and a GitHub or GitLab account.

1. [Create a read-only API token](https://dash.cloudflare.com/profile/api-tokens?permissionGroupKeys=%5B%7B%22key%22%3A%22account_analytics%22%2C%22type%22%3A%22read%22%7D%2C%7B%22key%22%3A%22billing%22%2C%22type%22%3A%22read%22%7D%2C%7B%22key%22%3A%22zone%22%2C%22type%22%3A%22read%22%7D%2C%7B%22key%22%3A%22analytics%22%2C%22type%22%3A%22read%22%7D%2C%7B%22key%22%3A%22workers_observability%22%2C%22type%22%3A%22read%22%7D%5D&accountId=*&zoneId=all&name=Usage%20Meter%20%28read-only%29). The link fills in the permissions. Copy the token.
2. Press **Deploy to Cloudflare** above.
3. Paste the token, choose a dashboard password of at least 12 characters, and deploy.
4. Open the Worker's address and sign in.

Add `?demo` to the address to see the page with invented data.

### Optional: sign in with Cloudflare Access

Instead of the password, you can let [Cloudflare Access](https://developers.cloudflare.com/workers/configuration/cloudflare-access/) sign people in, for example with a one-time code sent to their email. It needs Zero Trust, and Cloudflare asks for payment details to set that up, even on the Zero Trust Free plan, which is not charged.

1. In the Cloudflare dashboard, open **Workers & Pages**, choose your Worker, then **Settings** > **Domains & Routes**.
2. Next to `workers.dev`, choose **Enable Cloudflare Access**, and check that the policy allows only the people who should see your usage.
3. Note your team domain (**Zero Trust** > **Settings**) and the application's AUD tag (**Zero Trust** > **Access controls** > **Applications**, edit the application, **Additional settings**).
4. Under your Worker's **Settings** > **Variables and Secrets**, add them as secrets: `TEAM_DOMAIN` (like `https://your-team.cloudflareaccess.com`) and `POLICY_AUD` (the AUD tag).

Once both are set, the password is no longer accepted and you can delete `DASHBOARD_PASSWORD`. The app checks Access's signed token on every request for data.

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

## The dashboard

- **Overview:** cost so far and projected, unusual days, what is over its allowance, where the extra cost goes and how the last 7 days compare with the 7 before.
- **Meters:** every allowance with its chart, plus compare with last cycle, CSV download and Cloudflare's billed charges.
- **Workers:** requests, CPU time and errors for each Worker, day by day.
- **Storage:** D1, R2 and KV by database, bucket and namespace.
- **Domains:** traffic for each domain.

### Unusual days

A day is marked unusual when a Worker or D1 database used more than 3 times its usual day, meaning the median of the 14 days before it, and also enough more to matter: at least 100,000 ms of CPU time, 100,000 requests, 10 million D1 rows read or 100,000 rows written above usual. It needs at least 7 days of history. The dashboard looks at the last 7 whole days (UTC). R2 and KV are not checked.

## What it measures

Workers and Pages Functions requests, Workers CPU time, Workers Logs, Workers Builds, KV, D1, R2 (Standard and Infrequent Access), Durable Objects, Queues, Workflows steps, Workers AI, Vectorize, Containers, Browser Run, Images transformations, Stream delivery and Hyperdrive, plus traffic for up to 300 domains. D1, R2 and KV are also broken down by database, bucket and namespace. Each Worker has its requests, CPU time and errors for the cycle, you can sort by any of them, and choosing one shows its CPU time and requests day by day (UTC).

Not measured: Workers Logpush, Workers Logs storage, Analytics Engine, key-value backed Durable Objects storage, Pages Functions CPU, stored and delivered Images, stored Stream video, Browser Run concurrency, add-ons and zone plans.

The Containers, Browser Run, Images, Stream and Hyperdrive figures are new and have not been checked against a real invoice. If one does not match yours, please [open an issue](https://github.com/sevenoways/cloudflare-usage-meter/issues/new/choose).

## Compare with last cycle

**Compare with last cycle**, on the Meters tab, adds last cycle's figures over the same number of days, draws them as a line on the daily chart, and shows what last cycle came to. Cloudflare keeps some data for only about a month, and Free accounts may keep less, so some meters can show a dash. A figure that cannot be read in full is left out, never shown as zero.

## Budget warning and CSV download

- **Budget:** type a figure into **Monthly budget** on the Overview (Workers Paid). The page tells you when the cost so far, or the projection, is above it. The figure is saved in that browser only, so set it again on another device. You see the warning when you open the page. To be told without opening it, set up [alerts](#alerts).
- **CSV:** **Download CSV** saves what you are looking at, usage or domains, for a spreadsheet. The file holds your Worker, database, bucket or domain names, so take care where you share it.

## Alerts

Off unless you set them up. Once a day the Worker checks usage up to the end of yesterday (UTC) and sends a message to your Slack, Discord or other webhook when:

- your estimated cost reaches your alert budget (Workers Paid)
- a meter passes what the plan includes and starts to cost money (Workers Paid)
- a Worker or D1 database had an [unusual day](#unusual-days) yesterday. A rise that lasts is reported again each day until it becomes the usual level, for up to about a week. The message names the Worker, or gives the database ID
- a meter goes over a limit (Free plan, when `DEFAULT_PLAN` is `free`)

Each is reported on the day it is crossed. If the check itself fails, you get a message saying so.

To set it up, open your Worker in the Cloudflare dashboard:

1. Under **Settings → Variables and Secrets**, add a **secret** named `ALERT_WEBHOOK` with your webhook address (`https://…`).
2. For a budget alert, add a second **secret** named `ALERT_BUDGET` with a figure in dollars, such as `20`. This is separate from the budget box on the dashboard, which stays in your browser. Use a secret for both, because plain variables added in the dashboard are removed by the next deploy.
3. Under **Settings → Triggers → Cron Triggers**, add one that runs once a day, such as `0 6 * * *` (06:00 UTC). More than once a day repeats the messages. The Free plan allows 5 Cron Triggers per account.
4. Open your dashboard and press **Send test alert**. This checks the webhook, not the trigger.

Alerts follow one account: the one in `ACCOUNT_ID`, or the first the token can see. They are worked out without storing anything, so a day whose check does not run is not reported later.

## How the estimate works

- Overage is rounded up to the next billing unit, as Cloudflare does.
- Storage is the sum of each day's peak divided by 30.
- The projection assumes usage continues at the cycle's average pace, and storage stays at its latest level.
- Prices were checked on 25 and 28 December 2026 and live in [`src/meters.js`](./src/meters.js).
- Cloudflare's analytics can be sampled, so treat costs as estimates. Your invoice is the final figure.
- The billed-charges panel uses an API that Cloudflare marks as alpha, so it may change.

## Updating your copy

**On GitHub, open your copy and choose Actions > Update Usage Meter > Run workflow.** Your password, token and settings stay as they are, and Cloudflare deploys the new version by itself.

<details>
<summary>Update automatically (off unless you turn it on)</summary>

In your copy on GitHub, choose **Settings** > **Secrets and variables** > **Actions** > **Variables** > **New repository variable**. Name it `AUTO_UPDATE` and give it the value `true`. Your copy then checks every Monday and installs a new release if it merges cleanly and passes the tests. To stop, delete the variable.

This puts new code on your dashboard without you seeing it first. Leave it off if you would rather read the release notes before updating.

If your `update.yml` has no `schedule` line, replace its contents with [the current file](https://github.com/sevenoways/cloudflare-usage-meter/blob/main/.github/workflows/update.yml).

</details>

<details>
<summary>Update Usage Meter is not listed (needed once)</summary>

1. In your copy, choose **Add file** > **Create new file**.
2. Name it `.github/workflows/update.yml`.
3. Paste in the contents of [this file](https://github.com/sevenoways/cloudflare-usage-meter/blob/main/.github/workflows/update.yml) and commit.

</details>

<details>
<summary>You use GitLab, or the update stopped because your own edits clash with it</summary>

You need [Git](https://git-scm.com/downloads). Your secrets and settings in the Cloudflare dashboard are not touched.

1. Download your own copy, the repository the Deploy button made in your GitHub or GitLab account. Replace the address with yours:

   ```sh
   git clone https://github.com/YOUR-NAME/YOUR-REPOSITORY.git usage-meter-update
   cd usage-meter-update
   ```

2. Bring in the new version. Replace `v1.2.0` with the number of the [latest release](https://github.com/sevenoways/cloudflare-usage-meter/releases/latest):

   ```sh
   git remote add upstream https://github.com/sevenoways/cloudflare-usage-meter.git
   git fetch upstream --tags
   git checkout v1.2.0 -- .
   ```

   This replaces the project files with the release's files. If you have edited any code yourself, your edits to those files are replaced.

3. Put your own settings back in `wrangler.jsonc`. See what changed:

   ```sh
   git diff HEAD -- wrangler.jsonc
   ```

   Lines starting with `-` are yours and lines starting with `+` are the release's. In `wrangler.jsonc`, change `name` back to your Worker's name, along with any other values you had set. Keep anything that is entirely new.

4. Save and upload. Cloudflare then builds and deploys it:

   ```sh
   git add -A
   git commit -m "Update to v1.2.0"
   git push
   ```

</details>

## Common questions

### How do I check how close I am to the Cloudflare Workers Free plan limits?

Install the dashboard and choose **Free limits**. It compares your usage with each Free plan limit, including the daily ones.

### How much will my Workers Paid bill be this month?

The **Workers Paid** view shows the estimated cost so far (the plan fee plus extra usage) and a projection for the end of the billing cycle. It is an estimate from Cloudflare's analytics, before tax. Your invoice is the final figure.

### Is it free?

The code is free under the MIT licence. You host it yourself in your own Cloudflare account, where its requests count towards your usage like any other Worker's.

### Is my API token safe?

The token only needs read permissions. It is stored as a Worker secret in your account and is never sent to the browser. Sevenoways does not receive it.

### Which Cloudflare products does it measure?

See [What it measures](#what-it-measures), which also lists what is left out.

### Does my copy update itself?

No. The Deploy to Cloudflare button makes your own copy of the code. See [Updating your copy](#updating-your-copy).

## Security

- The API token stays in your account as a Worker secret and is never sent to the browser.
- The dashboard refuses to load any data until a password or Cloudflare Access is set up. Changing the password signs everyone out.
- Repeated password attempts from one address are slowed down and then blocked for a while. Cloudflare's limit is set to 5 a minute but is approximate, and more can get through, so use a long, unique password.
- The Worker only reads from Cloudflare and has no database. It sends nothing to anyone else unless you set up [alerts](#alerts), which send your account name, usage figures and the names of Workers with unusual days (or D1 database IDs) to the webhook address you choose.
- To tell you about a new version, the dashboard page asks GitHub for the latest release number. Nothing about your account is sent, though GitHub sees your IP address, as with any visit.
- For more than one person, [sign in with Cloudflare Access](#optional-sign-in-with-cloudflare-access).

## Help and feedback

Found a wrong figure, or want something added? [Open an issue](https://github.com/sevenoways/cloudflare-usage-meter/issues/new/choose). Issues are public, so never include your API token or password, and hide account details and domain names.

## Development

```sh
npm install
cp .dev.vars.example .dev.vars   # add your token and a password
npm run dev
npm test
```

Made by [Sevenoways Innovations](https://sevenoways.com).

Not affiliated with or endorsed by Cloudflare.
