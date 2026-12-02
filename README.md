# ⚡ TundraVolt: Electric Billing for Landlords (SaaS)

Live site: **https://tundravolt.github.io**

TundraVolt is an electric billing service for landlords with submeters. Landlords sign up, add their units, enter submeter readings each month and send billing slips. Tenants get view-only logins.

It runs on **GitHub Pages** (website) and a **separate Supabase project** (database), not the family one.

| Who | What they can do |
|---|---|
| **Super Admin** (you) | Sees all landlords, approves bank transfer payments, sets plans and expiry dates, suspends accounts, edits the bank account and announcement |
| **Landlord** | Sees only their own units, tenants and bills. Enters readings and main bills, marks bills paid, prints slips, creates tenant logins, pays for a plan |
| **Tenant** | View only: their own unit's latest bill, unpaid balance, kWh chart, history and slips |

### Plans
| Plan | Units | Monthly | Yearly (2 months free) |
|---|---|---|---|
| Free | 2 | ₱0 | ₱0 |
| Basic | 10 | ₱149 | ₱1,490 |
| Pro | 50 | ₱349 | ₱3,490 |

- The database enforces the unit limit, so a landlord cannot add more units than the plan allows.
- When a paid plan **expires**, the landlord can still view everything, but **editing is locked** until they renew. Free never expires.
- Payments are **manual bank transfer**: the landlord sends money (InstaPay / PESONet from any bank, GCash or Maya), types the reference number, and the Super Admin approves it. Approving adds 1 month or 1 year to the current expiry date. Prices always come from the `plans` table, never from the browser.

### Rate modes
- **Fixed rate:** one ₱/kWh set by the landlord.
- **Rate from the main bill (fair pass-through):** each month the landlord enters the power company bill for the main meter. **Rate = total amount ÷ total kWh**, so tenants pay exactly what the landlord pays per kWh, with no markup. The computation is printed on every slip. Common-area use and losses (main kWh − submeter kWh) are shown to the landlord and are **not** charged to tenants. If the main bill is corrected, unpaid bills of that month update automatically.

### Files
| File | What it is |
|---|---|
| `index.html`, `css/`, `js/` | The website (`js/config.js` holds your Supabase keys) |
| `supabase.sql` | Database: tables, security rules, plans, payment approval |
| `supabase-cron.sql` | Daily "plan ending soon / expired" reminders |
| `supabase/functions/send-push/` | Sends phone push notifications |
| `sw.js`, `manifest.json`, `icons/` | Installable app (PWA) |
| `.github/workflows/keep-awake.yml` | Pings Supabase every 3 days so the free project doesn't pause |

---

## Setup

### 1. Create the Supabase project
1. supabase.com → **New project** (free plan), e.g. `tundravolt`. *(Free accounts allow 2 active projects.)*
2. **SQL Editor → New query** → paste all of `supabase.sql` → **Run**.
3. New query → paste `supabase-cron.sql` → **Run**. *(If it errors, go to Database → Extensions, enable **pg_cron**, and run it again.)*

### 2. Turn off email confirmation
**Authentication → Sign In / Providers → Email** → turn **OFF** "Confirm email" → Save.
Usernames become fake emails like `juan@tundravolt-users.app`; no emails are sent.

### 3. Connect the website
**Project Settings → API** (or **API Keys**): copy the **Project URL** and the **anon / publishable key**. They are already in `js/config.js` (project `zlngxlravocnkpnzxxzl`). If you ever change projects, edit:
```js
const SUPABASE_URL      = "https://xxxx.supabase.co";
const SUPABASE_ANON_KEY = "sb_publishable_...";
```
Never paste the **service_role / secret** key in the website.

### 4. Turn on GitHub Pages
Repo **Settings → Pages** → Source: *Deploy from a branch* → `main` / `(root)` → Save. The site goes live at https://tundravolt.github.io in about a minute.

### 5. Make yourself Super Admin
1. On the website, tap **Start free** and sign up (username e.g. `ernie`).
2. In Supabase **SQL Editor** run:
   ```sql
   update public.profiles set role = 'super_admin' where username = 'ernie';
   ```
3. Log out and back in. You now see the **Super Admin** page. Open **⚙️ Settings** and enter your **bank name, account name and account number**. Landlords see these when they pay.

### 6. Keep Supabase awake
Already set up: GitHub pings the project every 3 days. To test it: **Actions → Keep Supabase awake → Run workflow**.

---

## 🔔 Push notifications (optional)
In-app notifications (🔔 in the top bar) work right away. Phone push notifications need these steps, the same as the family app:

1. **Make VAPID keys** on any computer with Node.js: `npx web-push generate-vapid-keys`
2. Put the **public** key in `js/config.js` → `VAPID_PUBLIC_KEY`.
3. Supabase → **Edge Functions → Deploy a new function** → name it **`send-push`** → paste `supabase/functions/send-push/index.ts` → turn **OFF** "Verify JWT" → Deploy.
4. **Edge Functions → Secrets**, add:
   - `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`
   - `VAPID_SUBJECT` = `mailto:your-email@gmail.com`
   - `WEBHOOK_SECRET` = any long random text
5. **Database → Webhooks → Create a new hook**:
   - Table `notifications`, event **Insert**
   - Type: **Supabase Edge Functions** → `send-push`
   - HTTP header: `x-webhook-secret` = the same WEBHOOK_SECRET
6. Users turn it on in **☰ → Turn on notifications** (on iPhone, install the app to the Home Screen first).

| Event | Who is notified |
|---|---|
| New bill posted | Tenant logins of that unit |
| Bank transfer submitted | Super Admin |
| New landlord sign-up | Super Admin |
| Payment approved / rejected | Landlord |
| Plan ends in 3 days, 1 day, today, or ended yesterday | Landlord (daily, 8 AM) |

---

## Everyday use

**Landlord**
1. **⚙️ Settings**: choose *Fixed rate* or *Rate from the main bill*.
2. **🏢 Units**: add rooms. Optionally **Create tenant login** for each and send the tenant the screenshot.
3. Every month, **➕ Reading**: the previous reading fills in automatically. In main-bill mode, enter the main bill first (the form asks for it). **Save & next unit** moves through all units quickly.
4. **📜 Bills**: pick a month to see totals, common-area/loss kWh, and **🖨 Print all slips**. Mark bills paid.
5. **💳 Plan**: upgrade or renew by bank transfer.

**Super Admin (you)**
- **💸 Payments**: check the reference number and amount in your bank app, then **Approve** or **Reject** (with a reason).
- **🏢 Landlords**: search, see usage, and **Manage plan** (free trial with +7 days, corrections, suspend).
- **📊 Overview**: revenue, active and expired accounts, plans ending soon.

### Notes
- **Forgotten passwords:** reset them in Supabase → Authentication → Users → (user) → reset / set password. A tenant asks their landlord, and the landlord asks you.
- **Changing prices or limits:** edit the `plans` table in Supabase (Table Editor). The website reads prices from there.
- Changing the rate only affects **new** readings. Saved bills keep their rate (except unpaid main-bill-mode bills when that month's main bill is corrected).
- Usernames are unique across all landlords and tenants.

---
Developed by Tundra Digital · © 2026 All rights reserved.
