# Bentop ERP — Production Setup (Mac mini)

## Overview

```
┌─────────────────────────────────────────────────────────────────┐
│  Internet                                                       │
│  https://erp.bentoperp.com  ──→  Cloudflare DNS (proxied)       │
│                                         ↓                       │
│  Cloudflare Edge                                             │
│  (SSL termination, DDoS protection)                             │
│         ↓                                                       │
│  cloudflared tunnel (bentop-main, id: 267755ad-...)             │
│  LaunchAgent: homebrew.mxcl.cloudflared                         │
│         ↓                                                       │
│  localhost:3000                                                  │
│  ┌─────────────────────────────────────┐                        │
│  │  Next.js 16.2.3 production server   │                        │
│  │  Standalone build (output:standalone)│                       │
│  │  LaunchAgent: ai.oyenai.bentop-erp  │                        │
│  └──────────┬──────────────────────────┘                        │
│             ↓                                                   │
│  ┌─────────────────────┐     ┌──────────────────────┐           │
│  │  Prisma ORM v5.22   │────→│  PostgreSQL 16 Alpine │          │
│  │                     │     │  Docker container     │          │
│  │                     │     │  port 5434 (local)    │          │
│  └─────────────────────┘     │  No public exposure   │          │
│                              └──────────────────────┘           │
└─────────────────────────────────────────────────────────────────┘
```

## 1. Repository Setup

```bash
# Working directory (own git repo)
cd /Users/oyenai/.openclaw/workspace/Jay/bentop-erp

# Pull latest
git stash            # stash local changes if any
git pull origin main # current: 359a718 "Add bulk SKU selection for stock operations"
```

## 2. Database (PostgreSQL — Docker)

```bash
docker ps | grep bentop-erp-db
# Must show 127.0.0.1:5434->5432 (this machine only).
# If it shows 0.0.0.0:5434 the database is reachable from other machines on the network:
# recreate it with the current docker-compose.yml (see section 14, step 3).

# Connection string (in .env; never commit it):
# POSTGRES_PASSWORD="<long random password>"
# DATABASE_URL="postgresql://bentop:<same password>@localhost:5434/bentop_erp?schema=public"
```

## 3. Prisma Schema Sync

```bash
cd /Users/oyenai/.openclaw/workspace/Jay/bentop-erp
npx prisma generate           # Generate Prisma Client (v5.22.0)
npx prisma db push            # Push schema → DB (idempotent; 44 models)
```

## 4. Production Build

```bash
npm run build
# Next.js 16.2.3, Turbopack, 86 routes compiled
# Output: .next/standalone/
```

## 5. Production Server

`next start` refuses to work with `output: "standalone"` in `next.config.ts`.  
Instead, run the standalone server directly with symlinked static assets.

### Wrapper script: `scripts/start-production.sh`

```bash
#!/bin/bash
DIR="$(cd "$(dirname "$0")/.." && pwd)"
cd "$DIR/.next/standalone"

# Symlink static assets that standalone mode moves out-of-tree
ln -sf "$DIR/public" "$DIR/.next/standalone/public"
ln -sf "$DIR/.next/static" "$DIR/.next/standalone/.next/static"
ln -sf "$DIR/prisma" "$DIR/.next/standalone/prisma"
ln -sf "$DIR/node_modules/.prisma" "$DIR/.next/standalone/node_modules/.prisma"

export NODE_ENV=production
export PORT=3000
export HOSTNAME=127.0.0.1
exec node server.js
```

### Direct invocation (for testing):

```bash
bash scripts/start-production.sh
```

### Log file:

```
/opt/homebrew/var/log/bentop-erp.log
```

## 6. Cloudflare Tunnel

### Tunnel: `bentop-main`
- Tunnel ID: `267755ad-4f5e-454b-aa03-046f3da77055`
- Routes `erp.bentoperp.com` → `http://127.0.0.1:3000`

### Config file: `/Users/oyenai/.cloudflared/config.yml`

```yaml
tunnel: 267755ad-4f5e-454b-aa03-046f3da77055
credentials-file: /Users/oyenai/.cloudflared/267755ad-4f5e-454b-aa03-046f3da77055.json
ingress:
  - hostname: erp.bentoperp.com
    service: http://127.0.0.1:3000
  - service: http_status:404
```

### Test tunnel status:

```bash
/opt/homebrew/opt/cloudflared/bin/cloudflared tunnel info bentop-main
```

## 7. Auto-Start on Reboot (LaunchAgents)

### Cloudflared: `~/Library/LaunchAgents/homebrew.mxcl.cloudflared.plist`

- Runs: `/opt/homebrew/opt/cloudflared/bin/cloudflared tunnel run`
- Loaded at boot via `RunAtLoad`, kept alive via `KeepAlive`

### ERP App: `~/Library/LaunchAgents/ai.oyenai.bentop-erp.plist`

```xml
<key>EnvironmentVariables</key>
<dict>
    <key>PATH</key>
    <string>/opt/homebrew/bin:/opt/homebrew/sbin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin</string>
    <key>NODE_ENV</key>
    <string>production</string>
    <key>PORT</key>
    <string>3000</string>
    <key>HOSTNAME</key>
    <string>127.0.0.1</string>
</dict>
<key>ProgramArguments</key>
<array>
    <string>/opt/homebrew/bin/node</string>
    <string>/Users/oyenai/.openclaw/workspace/Jay/bentop-erp/.next/standalone/server.js</string>
</array>
```

### Load/unload commands:

```bash
# Load
launchctl load ~/Library/LaunchAgents/ai.oyenai.bentop-erp.plist
launchctl load ~/Library/LaunchAgents/homebrew.mxcl.cloudflared.plist

# Verify loaded
launchctl list | grep -E "bentop|cloudflared"

# Restart
launchctl kickstart gui/501/ai.oyenai.bentop-erp
launchctl kickstart gui/501/homebrew.mxcl.cloudflared
```

## 8. Verify Pages

### Login page (SSL):

```bash
curl -s -o /dev/null -w "%{http_code}" https://erp.bentoperp.com/login
# → 200
```

### Authenticated session:

```bash
# Get CSRF token
CSRF=$(curl -s -c /tmp/cookies.txt https://erp.bentoperp.com/api/auth/csrf | grep -o '"csrfToken":"[^"]*"' | cut -d'"' -f4)

# Sign in
curl -s -c /tmp/cookies.txt -b /tmp/cookies.txt \
  -X POST https://erp.bentoperp.com/api/auth/callback/credentials \
  -d "csrfToken=$CSRF&email=admin@bentop.com&password=admin123" > /dev/null

# Check session
curl -s -b /tmp/cookies.txt https://erp.bentoperp.com/api/auth/session
# → {"user":{"name":"Ahmad Razak","email":"admin@bentop.com","role":"ADMIN",...},"expires":"..."}
```

### All pages respond (authenticated):

| Page | Status |
|---|---|
| `/` (Dashboard) | 200 |
| `/inventory` | 200 |
| `/inventory/stock/in` | 200 |
| `/inventory/stock/out` | 200 |
| `/inventory/adjustments` | 200 |
| `/inventory/locations` | 200 |
| `/inventory/categories` | 200 |
| `/inventory/products` | 200 |
| `/inventory/reports` | 200 |
| `/purchases/orders` | 200 |
| `/purchases/orders/new` | 200 |
| `/purchases/suppliers` | 200 |
| `/consignment` | 200 |
| `/consignment/reports` | 200 |
| `/sales/orders` | 200 |
| `/sales/reports` | 200 |
| `/promoter/sales` | 200 |
| `/settings/users` | 200 |

## 9. Login Accounts

The demo seed (`prisma/seed.ts`) creates accounts with **publicly known passwords**. It is for local development only, and it refuses to run against the live system.

On the live ERP:
- Every account must have its own strong password. Change them in **Profile**, or have an admin reset them in **Settings → Users**.
- Demo accounts (`admin@`, `siti@`, `james@`, `mei@`, `viewer@`, `promoter@`, `supervisor@bentop.com`) should be renamed to real people or deactivated.
- `node --env-file=.env scripts/check-production.mjs` lists any active account that still uses a demo password.

## 10. Architecture Summary

```
Service        Port   Type              Auto-start  Public?
───────        ────   ────              ──────────  ──────
Next.js (ERP)  3000   Node.js process   ✅ LaunchAgt  Via Cloudflare Tunnel
PostgreSQL     5434   Docker            ✅ Docker     ❌ Localhost only
Cloudflared    —      Tunnel daemon     ✅ LaunchAgt  Edge → localhost
OpenClaw       18789  Gateway process   ✅ LaunchAgt  ❌ Localhost only
```

## Key Commands Cheatsheet

```bash
# Deploy latest code: follow section 14 (backup + safety check first)
cd /Users/oyenai/.openclaw/workspace/Jay/bentop-erp
bash scripts/backup-db.sh
node --env-file=.env scripts/check-production.mjs
git pull origin main
npx prisma generate && npx prisma db push
npm run build
launchctl kickstart -k gui/501/ai.oyenai.bentop-erp

# View server logs
tail -f /opt/homebrew/var/log/bentop-erp.log

# Check tunnel status
/opt/homebrew/opt/cloudflared/bin/cloudflared tunnel info bentop-main
```

## 11. Database Backups

`scripts/backup-db.sh` dumps the database from the `bentop-erp-db-1` container into
`~/bentop-backups/bentop_erp-YYYYMMDD-HHMMSS.dump`, checks the file is a readable dump,
and deletes dumps older than 14 days (`KEEP_DAYS`). A failed run exits non-zero and
leaves no file behind.

```bash
# One-off backup (run this before every deploy or schema change)
cd /Users/oyenai/.openclaw/workspace/Jay/bentop-erp
scripts/backup-db.sh
```

### Nightly at 02:30: `~/Library/LaunchAgents/ai.oyenai.bentop-erp-backup.plist`

```xml
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
    <key>Label</key>
    <string>ai.oyenai.bentop-erp-backup</string>
    <key>EnvironmentVariables</key>
    <dict>
        <key>PATH</key>
        <string>/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin</string>
    </dict>
    <key>ProgramArguments</key>
    <array>
        <string>/Users/oyenai/.openclaw/workspace/Jay/bentop-erp/scripts/backup-db.sh</string>
    </array>
    <key>StartCalendarInterval</key>
    <dict>
        <key>Hour</key><integer>2</integer>
        <key>Minute</key><integer>30</integer>
    </dict>
    <key>StandardOutPath</key>
    <string>/opt/homebrew/var/log/bentop-erp-backup.log</string>
    <key>StandardErrorPath</key>
    <string>/opt/homebrew/var/log/bentop-erp-backup.log</string>
</dict>
</plist>
```

```bash
launchctl load ~/Library/LaunchAgents/ai.oyenai.bentop-erp-backup.plist
launchctl start ai.oyenai.bentop-erp-backup      # run once now to test
tail /opt/homebrew/var/log/bentop-erp-backup.log
```

Backups on the same Mac mini do not survive a disk failure or theft. Copy
`~/bentop-backups` somewhere else regularly (e.g. set `BACKUP_DIR` to a synced
iCloud Drive or Google Drive folder, or an external disk).

### Restore (into an empty database, never over the live one)

```bash
docker exec bentop-erp-db-1 createdb -U bentop bentop_erp_restore
docker exec -i bentop-erp-db-1 pg_restore --no-owner -U bentop -d bentop_erp_restore < ~/bentop-backups/<file>.dump
```

## 12. Reserved Stock Check

`scripts/reconcile-reserved-stock.mjs` recomputes how much stock open sales orders
(CONFIRMED) and transfers (REQUESTED / APPROVED) should be holding, and compares it with
each stock row's reserved quantity. It reports by default and only changes data with
`--apply` (one transaction, an audit log entry per row).

```bash
node --env-file=.env scripts/reconcile-reserved-stock.mjs           # report
scripts/backup-db.sh && \
node --env-file=.env scripts/reconcile-reserved-stock.mjs --apply   # back up, then fix
```

## 13. AI App Access (ChatGPT sign-in)

People can connect ChatGPT to the ERP with their own ERP login. It is **off for everyone** until an admin switches it on per person in **Settings → AI Access**. Connected apps are **read only** (scope `erp.read`).

**Before deploying this change**
1. Back up the database (section 11), then run `npx prisma db push`. It only adds a `users.aiAccess` column (default off) and four new `oauth_*` tables.
2. Check `.env`: `AUTH_URL` must be the public address, `https://erp.bentoperp.com`.
3. Optional: `OAUTH_ALLOWED_REDIRECT_HOSTS="chatgpt.com"` (that is the default). Only apps that return to these hosts can register.

**What's served**
| Path | Purpose |
|------|---------|
| `/.well-known/oauth-protected-resource` | Tells ChatGPT where to sign in |
| `/.well-known/oauth-authorization-server` | OAuth endpoints (PKCE S256 only) |
| `/api/oauth/register` | ChatGPT registers itself (redirect host allowlist) |
| `/oauth/authorize` | The person signs in and presses Allow |
| `/api/oauth/token` | Codes → tokens; 1-hour access tokens, 30-day refresh tokens with rotation |
| `/api/oauth/revoke` | App signs itself out |
| `/api/oauth/userinfo` | Test that a token works |

**Safety rules built in**
- Only hashes of tokens are stored. A reused refresh token signs the whole connection out.
- Every request re-checks that the person is active and still has AI access, so switching access off or pressing Disconnect takes effect immediately.
- Connecting, disconnecting and switching access on or off are written to the audit log (`AI_APP_CONNECTED`, `AI_APP_DISCONNECTED`, `AI_ACCESS_ENABLED`, `AI_ACCESS_DISABLED`).

### ERP tools for ChatGPT (`/api/mcp`)

`/api/mcp` is a Model Context Protocol server (Streamable HTTP, stateless). Every tool is **read only** and works within the signed-in person's own ERP access:

| Tool | What it answers |
|------|-----------------|
| `search_stock` | Stock on hand / reserved / available per location, by parent SKU, child SKU, name or barcode |
| `low_stock` | SKUs at or below their reorder point, worst first, with suggested reorder quantity |
| `sales_summary` | Revenue, returns, net, orders and units for a period, by day / channel / location / product (same figures as Reports) |
| `find_orders` / `get_order` | Order search and full order details with status history |
| `consignment_balances` | Units still at each partner, their retail value, unpaid and overdue invoices |
| `list_locations` | The locations the person can see |

**What each role can see**
| Role | Stock | Sales & orders | Cost / profit | Consignment |
|------|-------|----------------|---------------|-------------|
| Admin, Manager | all locations | yes | yes | yes |
| Staff, Viewer | all locations | yes | no | yes |
| Supervisor | supervised locations | supervised locations | no | no |
| Promoter | own locations | no | no | no |

Orders show the customer's name and type only, never phone, email or address. Every tool call is written to the audit log as `AI_TOOL_CALL`, recording the app, the tool and the arguments.

**Connecting ChatGPT (after deploying)**
1. An admin switches on AI access for the person (Settings → AI Access).
2. In ChatGPT, add a custom connector / MCP server with URL `https://erp.bentoperp.com/api/mcp` and authentication **OAuth**. Your ChatGPT plan and workspace settings must allow custom connectors.
3. ChatGPT opens the ERP sign-in. Log in and press **Allow**.
4. Ask, for example: "How many 10122MNS do we have at the warehouse?" or "What sold best last week?"

### "Ask AI" assistant inside the ERP

A chat panel ("Ask AI" button, bottom right) answers questions using the **same read-only tools and role limits** as the ChatGPT connector. It shows only for people whose AI access is on, and only once an OpenAI API key is set.

**Turning it on (after deploying)**
1. Create an API key at platform.openai.com. API usage is billed separately from any ChatGPT subscription. Set a monthly budget limit there.
2. Add it to the server's `.env`: `OPENAI_API_KEY="sk-..."`. Optional settings:
   - `OPENAI_MODEL`: the model to use (default `gpt-5-mini`).
   - `ASSISTANT_QUESTIONS_PER_HOUR`: per-person limit (default 60).
3. Restart the ERP. Settings → AI Access then shows the assistant as **Ready**.

**What is sent to OpenAI:** the question, the conversation so far, and the results of the ERP lookups the assistant makes (product, stock, sales and order figures, customer names). Never passwords, customer phone numbers, emails or addresses.

Every lookup is logged as `AI_TOOL_CALL` via "ERP assistant". If the AI service fails, people see a short "try again" message, and the error details go to the server log.

## 14. Deploying the AI update (stages 1–4) — runbook

Run on the Mac mini in `/Users/oyenai/.openclaw/workspace/Jay/bentop-erp`. Each step says how to check it worked. Stop at any failure.

**0. Get the code.** Merge PR #2 into `main` on GitHub, then `git stash && git pull origin main`.

**1. Back up the database** (section 11). Check: a new `.dump` file in `~/bentop-backups`, and the script printed "verified".

**2. Run the safety check** (read-only):
```bash
node --env-file=.env scripts/check-production.mjs
```
Fix every `FAIL` using steps 3–5 below, then run it again until it reports `0 to fix`.

**3. Close the database to the network and change its password.** Pick a new password without `@ : / ?` (they break the URL). For example: `openssl rand -hex 24`.
```bash
NEW_PW="<new password>"
docker exec -it bentop-erp-db-1 psql -U bentop -d bentop_erp -c "ALTER USER bentop PASSWORD '$NEW_PW';"
# Then in .env set:  POSTGRES_PASSWORD="$NEW_PW"  and put the same password inside DATABASE_URL.
docker compose up -d db          # recreates the container on 127.0.0.1:5434; data stays in the volume
docker ps | grep bentop-erp-db   # Check: 127.0.0.1:5434->5432
```
Changing `POSTGRES_PASSWORD` alone does **not** change an existing database's password. The `ALTER USER` step does that.

**4. Replace the login secret.** In `.env` set `AUTH_SECRET="$(openssl rand -base64 32)"`. Everyone has to sign in again once, after the restart.

**5. Change every demo password.** Do this in the ERP (Profile or Settings → Users) before, or right after, the restart. Deactivate or rename demo accounts. Optionally review the sample data with `node --env-file=.env scripts/cleanup-demo-data.mjs`. It only changes anything with `--apply`.

**6. Update the database and build.**
```bash
npx prisma generate && npx prisma db push   # adds aiAccess + oauth_* tables only
node --env-file=.env scripts/reconcile-reserved-stock.mjs   # report only; see section 12
npm run build
launchctl kickstart -k gui/501/ai.oyenai.bentop-erp
```

**7. Check it's live.**
- https://erp.bentoperp.com/login loads, with no demo password shown.
- https://erp.bentoperp.com/.well-known/oauth-authorization-server returns JSON with an `https://erp.bentoperp.com` issuer.
- Sign in as an admin; Settings → AI Access lists everyone with AI access **Off**.
- Run `check-production.mjs` again: `0 to fix`.

**8. Turn on AI for one person first.**
- Switch on your own AI access.
- To try the Ask AI assistant: add `OPENAI_API_KEY` to `.env`, then restart (same `kickstart` command). Set a budget limit on platform.openai.com.
- To try ChatGPT: follow "Connecting ChatGPT" in section 13.

**Rollback:** `git checkout <previous commit> && npm run build && launchctl kickstart -k gui/501/ai.oyenai.bentop-erp`. The new tables and column are unused by older code, so they can stay. Only restore the backup if data itself went wrong: `pg_restore --clean` (section 11).

## 15. Promoter stock counts

Promoters count the stock at their own counter on their phone. Only admins request counts and approve them.

**How it works**
1. **Request.** An admin goes to Inventory → Stock Counts, ticks the counters (those with promoters are pre-ticked), optionally sets a "send by" date and a note, and presses **Request count**. Each counter gets one count of every active SKU the ERP holds a stock record for there. A counter can only have one open count at a time.
2. **Count.** The promoter sees a yellow "Stock count needed" banner and a **Count** tab. They type each number, or scan each piece to add 1. Unlisted items they find can be added by scanning or searching. The count is *blind*: the phone never shows the ERP's figure. Numbers are saved on the phone as they go, so a dropped signal or a closed tab loses nothing. Every listed item needs a number (0 if none) before it can be sent.
3. **Review.** The admin opens the count: ERP stock at the moment it was sent, the counted figure, the difference and its value at selling price. It shows only the differences, with "Show all items" for the rest. For consignment counters there is an extra **Consignment records** column (shipped − sold − returned on open shipments). It is for comparison only; consignment shipments are never changed by a count.
4. **Decide.**
   - **Approve and correct stock** adds each difference to today's stock. Sales made after the count was sent are kept, because the correction is the difference, not an overwrite. Stock never goes below 0. Each change is an `ADJUSTMENT` stock movement with the count number as its reference, and the count is written to the audit log.
   - **Ask to recount** clears the promoter's numbers and sends it back to them.
   - **Cancel** closes it with no stock change.

**Promoters only see their own pages.** A promoter who opens the home dashboard or any office page (inventory, sales, consignment, settings, promoter reports) is sent to New Sale.

**Home-screen icon.** On an iPhone: open the ERP in Safari → Share → *Add to Home Screen*. On Android: Chrome menu → *Add to Home screen* / *Install app*.

**Deploying this update.** Back up first (section 11). Then:
```bash
npx prisma generate && npx prisma db push   # adds the stock_counts and stock_count_lines tables only
npm run build
launchctl kickstart -k gui/501/ai.oyenai.bentop-erp
```
Rollback is the same as section 14. The two new tables are unused by older code.

**First count tip.** Each promoter needs their own login with their counter set as home location (Settings → Users). A shared promoter login works, but the count then can't say who counted.

## 16. Counter setup: partner chains, counter import, office counts

**One partner, many counters.** A partner (for example a supermarket chain) can now own any number of consignment counters. On Consignment → Partners, tick the partner's counters in the **Counters** list. A counter belongs to one partner at most: counters already with another partner are greyed out, and the ERP refuses to move them silently; untick them on the other partner first. Shipments to a partner's counter are checked against that list. The partner statement covers all of the partner's counters and shows which counter each shipment went to.

**Counter import (Inventory → Reports → CSV import, type *locations*).** The template now has these columns:

| Column | Notes |
|---|---|
| `name` | Matched ignoring capitals. An existing counter is updated and keeps its spelling; a new one is created. |
| `type` | `CONSIGNMENT`, `RETAIL_STORE` or `WAREHOUSE`. A counter that belongs to a partner must stay `CONSIGNMENT`. |
| `address`, `state`, `contactPerson`, `contactPhone` | Optional. Blank cells leave an existing counter's value unchanged. |
| `isActive` | `yes`/`no` (also `y/n`, `true/false`, `1/0`, `active/inactive`). Blank = active for new counters, unchanged for existing ones. |
| `partnerName` | Optional, `CONSIGNMENT` only. The partner must already exist. A counter already with a different partner is refused. |
| `supervisorEmails` | Optional; several separated by `;`. Each must be an active **SUPERVISOR** login. Supervisors are added, never removed. |

**Partner import and commission.** Each partner has 5 commission tiers. For any partner in the partner file that has no tiers yet (including one imported earlier without tiers), the import creates **Standard**, covering every selling price at the file's `defaultCommissionRate` and switched on, plus **Tier 2–Tier 5**, switched off. Partners that already have tiers keep them. On Consignment → Partners each tier has an **Available** tick: a switched-off tier stays on the partner but is never used for commission. Fill in its range and rate, tick it, and adjust the others so prices don't overlap. At least one tier must stay available. A sales report whose selling price no available tier covers shows "No tier" on screen and is refused on save with a message naming the partner and price; nothing is saved.

**Deploying this update** needs `npx prisma db push`: it adds `consignment_commission_tiers.isAvailable`, default true, so all existing tiers stay in use. Nothing is dropped.

Order: **1)** create the partners, **2)** create the supervisor logins, **3)** import the counters file. Always press **Validate** first: it lists every problem row and says how many counters would be created and updated. A file with any problem row imports nothing. A real import needs the `IMPORT` confirmation. Only admins and managers can import.

**Office stock counts.** Admins, managers and staff can count any location (for example HQ Warehouse Kedah) at Inventory → **Count Stock**, using the same blind count screen promoters use. Requesting and approving counts stay admin-only (Inventory → Stock Counts), and the count records who submitted it.

**Deploying this update.** Back up first (section 11). Then:
```bash
npx prisma generate && npx prisma db push          # adds locations.state and locations.consignmentPartnerId; drops nothing
node scripts/migrate-partner-counters.mjs          # report only: lists each partner's old counter link
node scripts/migrate-partner-counters.mjs --apply  # copies those links into the new field (safe to run twice)
npm run build
launchctl kickstart -k gui/501/ai.oyenai.bentop-erp
```
Run the `--apply` step before people use the Partners page, or existing partners will show no counters (and shipments to them won't be checked) until it runs. The old link column stays in the database untouched, so rollback is the same as section 14.
