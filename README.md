# 🏠 TundraHome: Rent, Water & Electric Billing for Landlords

Live site: **https://tundravolt.github.io** (formerly TundraVolt)

TundraHome is a billing service for landlords. Landlords sign up, choose what they bill for (**electricity, water, rent**), add their units, and every month enter meter readings and create rent bills. Each bill has its **own due date** and can be **paid in parts**. Tenants get view-only logins.

It runs on **GitHub Pages** (website) and a **separate Supabase project** (database), not the family one.

| Who | What they can do |
|---|---|
| **Super Admin** (you) | Sees all landlords, approves bank transfer payments, gives subscription discounts, sets plans and expiry dates, suspends or deletes accounts, edits the bank account and announcement |
| **Landlord** | Signs up with Google. Sees only their own units, tenants and bills. Turns electricity / water / rent on or off, enters readings and main bills, creates monthly rent and fixed-water bills, records full or partial payments, prints slips and statements, creates tenant logins, pays for a plan |
| **Tenant** | View only: their unit's bills (only the types the landlord turned on), total balance, due dates, payments, usage charts, slips and statement of account |

### Plans
| Plan | Units | Monthly | Yearly (2 months free) |
|---|---|---|---|
| Free | 2 | ₱0 | ₱0 |
| Basic | 10 | ₱149 | ₱1,490 |
| Pro | 50 | ₱349 | ₱3,490 |

- **Every feature is on every plan,** Free included. Plans differ only in the number of units, and the database enforces the limit.
- When a paid plan **expires**, the landlord can still view everything, but **editing is locked** until they renew. Free never expires.
- **Discounts (Super Admin → 🎁 Discounts):** a percent (e.g. 2%) or fixed peso amount, for **one landlord** or **all landlords**, for the **next payment only** or **every payment while active**, with optional start/end dates and a reason. Landlords are notified and see the crossed-out original price and the discounted price right on their plan cards. If several apply, the biggest one is used. A rejected payment frees the discount again. A 100% discount needs no transfer, just approval.
- **Welcome discount for new landlords:** in the discount form choose **For: 🆕 New landlords (first payment)**. It applies to a landlord's first subscription payment (no payment approved yet), optionally only within N days after sign-up. The public landing page shows the crossed-out and discounted prices on the plan cards, and new landlords get a notification right after signing up.
- Payments are **manual bank transfer**: the landlord sends money (InstaPay / PESONet from any bank, GCash or Maya), types the reference number, and the Super Admin approves it. Approving adds 1 month or 1 year to the current expiry date. Prices always come from the `plans` table, never from the browser.

### Bill types
Each landlord turns these on in **⚙️ Settings** (also asked at sign-up). Anything turned off is hidden for the landlord and the tenants, and old bills come back if it's turned on again.

| Type | How it's billed | Due date |
|---|---|---|
| ⚡ **Electricity** | Submeter reading × rate | Reading date + N days (landlord setting) |
| 💧 **Water** | Per unit: **metered** (reading × rate), **fixed** amount per month, or **none** (included) | Reading date (or month start) + N days |
| 🏠 **Rent** | Fixed amount per unit | Day of the month: per unit, or the landlord's default; day 29–31 moves to month-end in short months |

- Electricity and metered water each have a **fixed rate** or **rate from the main bill (fair pass-through)**: rate = main bill amount ÷ main meter kWh or m³, no markup, printed on every slip. Common-area use and losses are shown to the landlord and **not** charged to tenants. Correcting a main bill updates that month's unpaid bills.
- **📅 Create monthly bills** makes all rent and fixed-water bills for a month in one tap.
- **Payments:** record full or partial payments with date and method (cash, bank, GCash, Maya). The balance stays visible until fully paid. Statuses: Unpaid, Partial, Overdue, Paid.
- **Statement of account:** all unpaid bills of a unit with due dates and the total balance, ready to print or screenshot.

### Files
| File | What it is |
|---|---|
| `index.html`, `css/`, `js/` | The website (`js/config.js` holds your Supabase keys) |
| `supabase.sql` | Database: tables, security rules, plans, payment approval |
| `supabase-cron.sql` | Daily reminders: plan ending soon / expired (landlords), bills due tomorrow / today (tenants) |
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

## 🔐 Google sign-in for landlords (required for new landlords)
New landlords sign up with **Continue with Google**: one Google account = one landlord account. After signing in they enter their business name, mobile number and what they bill for. Tenants still log in with the username and password their landlord creates. Existing username landlords keep working and can link Google in the ☰ menu.

**One-time setup (about 15 minutes):**
1. Go to **console.cloud.google.com**, then create a project, e.g. `TundraHome`.
2. **Google Auth Platform → Branding** (or "OAuth consent screen"): App name `TundraHome`, your support email, Audience **External**, then save.
3. **Audience → Publish app** so anyone can sign in. (In "Testing" mode only the test users you add can sign in.)
4. **Clients → Create client → Web application**:
   - Authorized JavaScript origins: `https://tundravolt.github.io`
   - Authorized redirect URIs: `https://zlngxlravocnkpnzxxzl.supabase.co/auth/v1/callback`
   - Click **Create** and copy the **Client ID** and **Client secret**.
5. **Supabase → Authentication → Sign In / Providers → Google**: turn it on, paste the Client ID and Client secret, then Save.
6. **Supabase → Authentication → URL Configuration**:
   - Site URL: `https://tundravolt.github.io`
   - Redirect URLs: add `https://tundravolt.github.io/**`
7. (Optional) **Supabase → Authentication → Sign In / Providers → "Allow manual linking"**: turn it on so existing username landlords can tap **Link my Google account**.
8. Keep the **Email** provider ON (with "Confirm email" OFF): tenant logins use it.

### ⚠️ Duplicate-account warnings (Super Admin)
The Super Admin sees **⚠️ Possible duplicate account** on the Landlords page (filter "⚠️ Possible duplicates") and on pending payments, when two landlord accounts share:
- the **same device** (the app remembers a random device ID on each phone/computer)
- the **same mobile number**
- the **same payment sender name**
- the **same business name**

If the payment uses the **new-landlord discount**, the warning says so. These are warnings only: you decide whether to approve or reject (with a reason).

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
| New bill posted (electricity, water or rent) | Tenant logins of that unit |
| Bank transfer submitted | Super Admin |
| New landlord sign-up | Super Admin |
| Payment approved / rejected | Landlord |
| Plan ends in 3 days, 1 day, today, or ended yesterday | Landlord (daily, 8 AM) |
| Unpaid bill due tomorrow or today | Tenant logins of that unit (daily, 8 AM) |

---

## Upgrading from the TundraVolt version
Run the new `supabase.sql` once (SQL Editor → New query → paste → Run), then `supabase-cron.sql`. It:
- adds water, rent, due dates and partial payments
- moves existing electricity readings into the new bills table, keeping paid status (the old table stays as `readings_v1_backup`)
- keeps all logins, units, plans and subscription payments

Existing landlords start with only Electricity on and can turn on Water and Rent in Settings.

## Everyday use

**Landlord**
1. **⚙️ Settings**: choose what you bill for, then set rates and due dates.
2. **🚪 Units**: add rooms with their rent amount and due day, water type, and electricity submeter. Optionally **Create tenant login** and send the tenant the screenshot.
3. Every month:
   - **📟 Reading** for electricity and metered water. The previous reading fills in automatically, and **Save & next unit** moves through all units. In main-bill mode, enter the main bill first (the form asks for it).
   - **📅 Create monthly bills** for rent and fixed water.
4. **📜 Bills**: filter by type, unit, month and status. **💵 Payment** records full or partial payments. Pick a month to see totals and **🖨 print all slips**.
5. **🧾 Statement** (on Home or Bills) shows a unit's total balance.
6. **💳 Plan**: upgrade or renew by bank transfer.

**Super Admin (you)**
- **💸 Payments**: check the reference number and amount in your bank app, then **Approve** or **Reject** (with a reason).
- **🏢 Landlords**: search, see usage, and **Manage plan** (free trial with +7 days, corrections, suspend).
- **📊 Overview**: revenue, active and expired accounts, plans ending soon.

### Notes
- **Forgotten passwords:** reset them in Supabase → Authentication → Users → (user) → reset / set password. A tenant asks their landlord, and the landlord asks you.
- **Changing prices or limits:** edit the `plans` table in Supabase (Table Editor). The website reads prices from there.
- Changing rates or due-day settings only affects **new** bills. Saved bills keep theirs (except unpaid main-bill-mode bills when that month's main bill is corrected). Each bill's due date can be edited.
- Usernames are unique across all landlords and tenants.

---
Developed by Tundra Digital · © 2026 All rights reserved.
