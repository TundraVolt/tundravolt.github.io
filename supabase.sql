-- =====================================================================
--  TUNDRAVOLT SaaS — Supabase database setup
--  Use a NEW Supabase project (not the family one).
--  Supabase → SQL Editor → New query → paste this whole file → RUN
--  Safe to run again later (it updates functions and policies).
-- =====================================================================

-- =====================================================================
-- 1) TABLES
-- =====================================================================

-- Plans (prices in pesos). Yearly = 10 months' price (2 months free).
create table if not exists public.plans (
  code           text primary key,
  name           text not null,
  unit_limit     int  not null,
  price_monthly  numeric(10,2) not null default 0,
  price_yearly   numeric(10,2) not null default 0,
  sort           int  not null default 0
);
insert into public.plans (code, name, unit_limit, price_monthly, price_yearly, sort) values
  ('free',  'Free',  2,  0,   0,    1),
  ('basic', 'Basic', 10, 149, 1490, 2),
  ('pro',   'Pro',   50, 349, 3490, 3)
on conflict (code) do update set
  name = excluded.name, unit_limit = excluded.unit_limit,
  price_monthly = excluded.price_monthly, price_yearly = excluded.price_yearly, sort = excluded.sort;

-- One-row app settings, edited by the Super Admin
create table if not exists public.app_settings (
  id            int primary key default 1 check (id = 1),
  bank_name            text default 'Your bank',
  bank_account_name    text default 'Tundra Digital',
  bank_account_number  text default '0000 0000 0000',
  payment_note         text,
  announcement  text,
  updated_at    timestamptz not null default now()
);
insert into public.app_settings (id) values (1) on conflict (id) do nothing;

-- One landlord account = one subscriber
create table if not exists public.landlords (
  id             bigint generated always as identity primary key,
  owner_id       uuid unique references auth.users(id) on delete cascade,
  business_name  text not null default 'My Rentals',
  contact_phone  text,
  address        text,
  plan           text not null default 'free' references public.plans(code),
  billing_cycle  text not null default 'monthly' check (billing_cycle in ('monthly','yearly')),
  expires_at     timestamptz,              -- null for Free (never expires)
  rate_mode      text not null default 'fixed' check (rate_mode in ('fixed','main_bill')),
  fixed_rate     numeric(10,4) not null default 0,
  is_disabled    boolean not null default false,  -- Super Admin can suspend an account
  created_at     timestamptz not null default now()
);

-- Units (rooms / houses / stalls) of a landlord
create table if not exists public.units (
  id           bigint generated always as identity primary key,
  landlord_id  bigint not null references public.landlords(id) on delete cascade,
  name         text not null,              -- e.g. "Room 1", "Unit B"
  tenant_name  text,                       -- name printed on the slip
  meter_no     text,
  created_at   timestamptz not null default now()
);
create index if not exists units_landlord_idx on public.units(landlord_id);

-- Every login has a profile
create table if not exists public.profiles (
  id           uuid primary key references auth.users(id) on delete cascade,
  username     text unique not null,
  full_name    text,
  phone        text,
  role         text not null default 'tenant' check (role in ('super_admin','landlord','tenant')),
  landlord_id  bigint references public.landlords(id) on delete set null,
  unit_id      bigint references public.units(id) on delete set null,   -- tenants only
  created_at   timestamptz not null default now()
);
create index if not exists profiles_landlord_idx on public.profiles(landlord_id);
create index if not exists profiles_unit_idx on public.profiles(unit_id);

-- The landlord's own bill from the power company (main meter).
-- rate = total amount ÷ total kWh  →  fair pass-through, no markup.
create table if not exists public.main_bills (
  id             bigint generated always as identity primary key,
  landlord_id    bigint not null references public.landlords(id) on delete cascade,
  billing_month  date not null,             -- always the 1st of the month
  total_kwh      numeric(12,2) not null check (total_kwh > 0),
  total_amount   numeric(12,2) not null check (total_amount >= 0),
  rate           numeric(10,4) generated always as (round(total_amount / nullif(total_kwh,0), 4)) stored,
  notes          text,
  created_at     timestamptz not null default now(),
  unique (landlord_id, billing_month)
);

-- Monthly submeter readings per unit
create table if not exists public.readings (
  id                bigint generated always as identity primary key,
  landlord_id       bigint not null references public.landlords(id) on delete cascade,  -- filled automatically
  unit_id           bigint not null references public.units(id) on delete cascade,
  billing_month     date not null,
  reading_date      date not null default current_date,
  previous_reading  numeric(12,2) not null,
  current_reading   numeric(12,2) not null,
  kwh               numeric(12,2) generated always as (current_reading - previous_reading) stored,
  rate              numeric(10,4) not null default 0,
  rate_source       text not null default 'fixed' check (rate_source in ('fixed','main_bill')),
  amount            numeric(12,2) generated always as (round((current_reading - previous_reading) * rate, 2)) stored,
  is_paid           boolean not null default false,
  paid_date         date,
  notes             text,
  created_at        timestamptz not null default now(),
  unique (unit_id, billing_month),
  check (current_reading >= previous_reading)
);
create index if not exists readings_landlord_idx on public.readings(landlord_id, billing_month);

-- Subscription payments sent by bank transfer, approved by the Super Admin
create table if not exists public.payments (
  id             bigint generated always as identity primary key,
  landlord_id    bigint not null references public.landlords(id) on delete cascade,
  plan           text not null references public.plans(code),
  billing_cycle  text not null check (billing_cycle in ('monthly','yearly')),
  amount         numeric(10,2) not null,
  ref_no         text not null,
  sender_name    text,
  sender_number  text,
  status         text not null default 'pending' check (status in ('pending','approved','rejected')),
  admin_note     text,
  created_at     timestamptz not null default now(),
  reviewed_at    timestamptz,
  reviewed_by    uuid references auth.users(id) on delete set null
);
-- Upgrade from the first version (GCash → bank transfer). Safe to run again.
alter table public.app_settings add column if not exists bank_name text default 'Your bank';
alter table public.app_settings add column if not exists bank_account_name text default 'Tundra Digital';
alter table public.app_settings add column if not exists bank_account_number text default '0000 0000 0000';
alter table public.app_settings add column if not exists payment_note text;
alter table public.app_settings drop column if exists gcash_number;
alter table public.app_settings drop column if exists gcash_name;
do $$ begin
  if exists (select 1 from information_schema.columns
             where table_schema = 'public' and table_name = 'payments' and column_name = 'gcash_ref') then
    alter table public.payments rename column gcash_ref to ref_no;
  end if;
end $$;

-- The same reference number cannot be used twice (unless it was rejected)
create unique index if not exists payments_ref_unique on public.payments(ref_no) where status <> 'rejected';

-- In-app notifications (the push function sends each new row to the phone)
create table if not exists public.notifications (
  id          bigint generated always as identity primary key,
  user_id     uuid not null references auth.users(id) on delete cascade,
  title       text not null,
  body        text,
  url         text not null default './',
  is_read     boolean not null default false,
  created_at  timestamptz not null default now()
);
create index if not exists notifications_user_idx on public.notifications(user_id, created_at desc);

-- Phones that turned on push notifications
create table if not exists public.push_subscriptions (
  id          bigint generated always as identity primary key,
  user_id     uuid not null references auth.users(id) on delete cascade,
  endpoint    text not null unique,
  p256dh      text not null,
  auth        text not null,
  user_agent  text,
  created_at  timestamptz not null default now()
);

-- =====================================================================
-- 2) HELPER FUNCTIONS
-- =====================================================================

create or replace function public.is_super()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles where id = auth.uid() and role = 'super_admin');
$$;

create or replace function public.my_role()
returns text language sql stable security definer set search_path = public as $$
  select role from public.profiles where id = auth.uid();
$$;

create or replace function public.my_landlord()
returns bigint language sql stable security definer set search_path = public as $$
  select landlord_id from public.profiles where id = auth.uid();
$$;

create or replace function public.my_unit()
returns bigint language sql stable security definer set search_path = public as $$
  select unit_id from public.profiles where id = auth.uid();
$$;

create or replace function public.owns_landlord(lid bigint)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.landlords where id = lid and owner_id = auth.uid());
$$;

-- Active = not suspended, and Free plan or a paid plan that has not expired yet
create or replace function public.landlord_active(lid bigint)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((
    select not l.is_disabled and (l.plan = 'free' or (l.expires_at is not null and l.expires_at > now()))
    from public.landlords l where l.id = lid), false);
$$;

-- Editing is allowed only for the owner of an active account
create or replace function public.can_edit(lid bigint)
returns boolean language sql stable security definer set search_path = public as $$
  select public.owns_landlord(lid) and public.landlord_active(lid);
$$;

-- "2026-11-01" → "Month of October – November 2026"
create or replace function public.period_label(d date)
returns text language sql immutable as $$
  select 'Month of ' || case
    when extract(year from (d - interval '1 month')) = extract(year from d)
      then to_char(d - interval '1 month', 'FMMonth') || ' – ' || to_char(d, 'FMMonth YYYY')
    else to_char(d - interval '1 month', 'FMMonth YYYY') || ' – ' || to_char(d, 'FMMonth YYYY')
  end;
$$;

create or replace function public.peso(n numeric)
returns text language sql immutable as $$
  select '₱' || to_char(coalesce(n,0), 'FM999,999,990.00');
$$;

-- Is a username still free? (used by the sign-up page before creating the login)
create or replace function public.username_available(u text)
returns boolean language sql stable security definer set search_path = public as $$
  select not exists (select 1 from public.profiles where username = lower(trim(u)));
$$;
grant execute on function public.username_available(text) to anon, authenticated;

-- =====================================================================
-- 3) NEW LOGIN → PROFILE (+ landlord account when signing up as landlord)
--    Nobody can make themselves Super Admin from the website.
-- =====================================================================
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  meta     jsonb := coalesce(new.raw_user_meta_data, '{}'::jsonb);
  v_user   text  := lower(coalesce(nullif(meta->>'username',''), split_part(new.email, '@', 1)));
  v_lid    bigint;
begin
  if meta->>'signup_type' = 'landlord' then
    insert into public.profiles (id, username, full_name, phone, role)
    values (new.id, v_user, meta->>'full_name', meta->>'phone', 'landlord');
    insert into public.landlords (owner_id, business_name, contact_phone)
    values (new.id, coalesce(nullif(trim(meta->>'business_name'),''), 'My Rentals'), meta->>'phone')
    returning id into v_lid;
    update public.profiles set landlord_id = v_lid where id = new.id;
    -- tell the Super Admin
    insert into public.notifications (user_id, title, body, url)
    select p.id, '🆕 New landlord sign-up',
           coalesce(nullif(trim(meta->>'business_name'),''), 'My Rentals') || ' · @' || v_user, './#admin'
    from public.profiles p where p.role = 'super_admin';
  else
    insert into public.profiles (id, username, full_name, phone, role)
    values (new.id, v_user, meta->>'full_name', meta->>'phone', 'tenant')
    on conflict (id) do nothing;
  end if;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- =====================================================================
-- 4) BUSINESS RULES (triggers)
-- =====================================================================

-- Unit limit per plan
create or replace function public.enforce_unit_limit()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_limit int; v_plan text; v_count int;
begin
  select p.unit_limit, p.name into v_limit, v_plan
  from public.landlords l join public.plans p on p.code = l.plan where l.id = new.landlord_id;
  select count(*) into v_count from public.units where landlord_id = new.landlord_id;
  if v_count >= v_limit then
    raise exception 'UNIT_LIMIT: The % plan allows up to % units. Upgrade your plan to add more.', v_plan, v_limit;
  end if;
  return new;
end;
$$;
drop trigger if exists units_limit on public.units;
create trigger units_limit before insert on public.units
  for each row execute function public.enforce_unit_limit();

-- Readings: landlord comes from the unit; in "main bill" mode the rate comes from the main bill
create or replace function public.prepare_reading()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_mode text; v_rate numeric;
begin
  -- rate updates pushed by a main-bill change skip the checks below
  if current_setting('tundravolt.sync', true) = '1' then return new; end if;

  select landlord_id into new.landlord_id from public.units where id = new.unit_id;
  if new.landlord_id is null then raise exception 'Unit not found.'; end if;

  -- editing notes / paid status / readings of the same month keeps the saved rate source
  if tg_op = 'UPDATE' and new.billing_month = old.billing_month and new.unit_id = old.unit_id
     and old.rate_source = 'main_bill' then
    new.rate := old.rate; new.rate_source := 'main_bill';
    return new;
  end if;
  if tg_op = 'UPDATE' and new.billing_month = old.billing_month and new.unit_id = old.unit_id then
    new.rate_source := 'fixed';
    return new;
  end if;

  select rate_mode into v_mode from public.landlords where id = new.landlord_id;
  if v_mode = 'main_bill' then
    select rate into v_rate from public.main_bills
    where landlord_id = new.landlord_id and billing_month = new.billing_month;
    if v_rate is null then
      raise exception 'NO_MAIN_BILL: Enter the main bill for % first.', public.period_label(new.billing_month);
    end if;
    new.rate := v_rate; new.rate_source := 'main_bill';
  else
    new.rate_source := 'fixed';
  end if;
  return new;
end;
$$;
drop trigger if exists readings_prepare on public.readings;
create trigger readings_prepare before insert or update on public.readings
  for each row execute function public.prepare_reading();

-- When a main bill is saved or corrected, unpaid readings of that month get the new rate
create or replace function public.sync_main_bill_rate()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  perform set_config('tundravolt.sync', '1', true);
  update public.readings set rate = new.rate
  where landlord_id = new.landlord_id and billing_month = new.billing_month
    and rate_source = 'main_bill' and not is_paid;
  perform set_config('tundravolt.sync', '0', true);
  return new;
end;
$$;
drop trigger if exists main_bills_sync on public.main_bills;
create trigger main_bills_sync after insert or update on public.main_bills
  for each row execute function public.sync_main_bill_rate();

-- New bill → notify the tenant accounts of that unit
create or replace function public.notify_new_reading()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.notifications (user_id, title, body, url)
  select p.id, '⚡ New electric bill',
         u.name || ' · ' || public.period_label(new.billing_month) || E'\n' ||
         public.peso(new.amount) || ' (' || to_char(new.kwh, 'FM999,990.00') || ' kWh)', './'
  from public.profiles p join public.units u on u.id = new.unit_id
  where p.unit_id = new.unit_id and p.role = 'tenant';
  return new;
end;
$$;
drop trigger if exists readings_notify on public.readings;
create trigger readings_notify after insert on public.readings
  for each row execute function public.notify_new_reading();

-- Payment sent → notify Super Admin.  Payment reviewed → notify landlord.
create or replace function public.notify_payment()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_owner uuid; v_biz text; v_plan text;
begin
  select owner_id, business_name into v_owner, v_biz from public.landlords where id = new.landlord_id;
  select name into v_plan from public.plans where code = new.plan;
  if tg_op = 'INSERT' then
    insert into public.notifications (user_id, title, body, url)
    select p.id, '💸 Bank transfer to check',
           v_biz || ' · ' || v_plan || ' ' || new.billing_cycle || ' · ' || public.peso(new.amount) || ' · Ref ' || new.ref_no,
           './#admin'
    from public.profiles p where p.role = 'super_admin';
  elsif new.status is distinct from old.status and new.status in ('approved','rejected') and v_owner is not null then
    insert into public.notifications (user_id, title, body, url)
    values (v_owner,
      case when new.status = 'approved' then '✅ Subscription activated' else '❌ Payment not approved' end,
      case when new.status = 'approved'
        then v_plan || ' plan is active until ' ||
             to_char((select expires_at from public.landlords where id = new.landlord_id) at time zone 'Asia/Manila', 'FMMon DD, YYYY')
        else 'Ref ' || new.ref_no || coalesce(' · ' || new.admin_note, '') end,
      './#plan');
  end if;
  return new;
end;
$$;
drop trigger if exists payments_notify on public.payments;
create trigger payments_notify after insert or update on public.payments
  for each row execute function public.notify_payment();

-- =====================================================================
-- 5) ACTIONS CALLED FROM THE WEBSITE (RPC)
-- =====================================================================

-- Landlord links a tenant login to one of their units.
-- Works for a tenant account the landlord just created (unlinked, < 15 min old),
-- or for one of the landlord's own tenants (to move them to another unit).
create or replace function public.link_tenant(p_user uuid, p_unit bigint)
returns void language plpgsql security definer set search_path = public as $$
declare v_lid bigint;
begin
  select landlord_id into v_lid from public.units where id = p_unit;
  if v_lid is null or not public.can_edit(v_lid) then
    raise exception 'Not allowed (check that your subscription is active).';
  end if;
  update public.profiles set landlord_id = v_lid, unit_id = p_unit
  where id = p_user and role = 'tenant'
    and (landlord_id = v_lid or (landlord_id is null and created_at > now() - interval '15 minutes'));
  if not found then raise exception 'Tenant account not found.'; end if;
end;
$$;

-- Landlord removes a tenant login from their account
create or replace function public.remove_tenant(p_user uuid)
returns void language plpgsql security definer set search_path = public as $$
declare v_lid bigint := public.my_landlord();
begin
  if v_lid is null or not public.owns_landlord(v_lid) then raise exception 'Not allowed.'; end if;
  update public.profiles set landlord_id = null, unit_id = null
  where id = p_user and role = 'tenant' and landlord_id = v_lid;
  if not found then raise exception 'Tenant account not found.'; end if;
end;
$$;

-- Landlord sends a bank transfer for review. The amount always comes from the plans table.
create or replace function public.submit_payment(p_plan text, p_cycle text, p_ref text, p_sender text, p_number text)
returns bigint language plpgsql security definer set search_path = public as $$
declare v_lid bigint := public.my_landlord(); v_amount numeric; v_id bigint;
begin
  if v_lid is null or not public.owns_landlord(v_lid) then raise exception 'Only landlords can subscribe.'; end if;
  if p_cycle not in ('monthly','yearly') then raise exception 'Choose monthly or yearly.'; end if;
  select case when p_cycle = 'yearly' then price_yearly else price_monthly end into v_amount
  from public.plans where code = p_plan and price_monthly > 0;
  if v_amount is null then raise exception 'Choose a paid plan.'; end if;
  if length(regexp_replace(coalesce(p_ref,''), '\s', '', 'g')) < 6 then raise exception 'Enter the transfer reference number.'; end if;
  if exists (select 1 from public.payments where landlord_id = v_lid and status = 'pending') then
    raise exception 'You already have a payment waiting for approval.';
  end if;
  insert into public.payments (landlord_id, plan, billing_cycle, amount, ref_no, sender_name, sender_number)
  values (v_lid, p_plan, p_cycle, v_amount, regexp_replace(p_ref, '\s', '', 'g'), nullif(trim(p_sender),''), nullif(trim(p_number),''))
  returning id into v_id;
  return v_id;
exception when unique_violation then
  raise exception 'That reference number was already used.';
end;
$$;

-- Super Admin approves a payment → plan activated / extended
create or replace function public.approve_payment(p_id bigint)
returns void language plpgsql security definer set search_path = public as $$
declare pay public.payments;
begin
  if not public.is_super() then raise exception 'Super Admin only.'; end if;
  select * into pay from public.payments where id = p_id for update;
  if pay.id is null or pay.status <> 'pending' then raise exception 'Payment is not pending.'; end if;
  update public.landlords set
    plan = pay.plan,
    billing_cycle = pay.billing_cycle,
    expires_at = greatest(coalesce(expires_at, now()), now())
               + case when pay.billing_cycle = 'yearly' then interval '1 year' else interval '1 month' end
  where id = pay.landlord_id;
  update public.payments set status = 'approved', reviewed_at = now(), reviewed_by = auth.uid() where id = p_id;
end;
$$;

create or replace function public.reject_payment(p_id bigint, p_note text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_super() then raise exception 'Super Admin only.'; end if;
  update public.payments set status = 'rejected', admin_note = nullif(trim(p_note),''), reviewed_at = now(), reviewed_by = auth.uid()
  where id = p_id and status = 'pending';
  if not found then raise exception 'Payment is not pending.'; end if;
end;
$$;

-- Super Admin sets a subscription by hand (free trial, correction, suspend)
create or replace function public.admin_set_subscription(p_lid bigint, p_plan text, p_cycle text, p_expires timestamptz, p_disabled boolean)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_super() then raise exception 'Super Admin only.'; end if;
  if p_plan <> 'free' and p_expires is null then raise exception 'Paid plans need an expiry date.'; end if;
  update public.landlords set plan = p_plan, billing_cycle = coalesce(p_cycle, billing_cycle),
    expires_at = case when p_plan = 'free' then null else p_expires end, is_disabled = coalesce(p_disabled, false)
  where id = p_lid;
  if not found then raise exception 'Landlord not found.'; end if;
end;
$$;

-- Super Admin deletes a landlord: units, readings, main bills and payments go with it,
-- plus the tenant logins and the landlord's own login (never a Super Admin's login).
create or replace function public.admin_delete_landlord(p_lid bigint)
returns void language plpgsql security definer set search_path = public, auth as $$
declare v_owner uuid;
begin
  if not public.is_super() then raise exception 'Super Admin only.'; end if;
  select owner_id into v_owner from public.landlords where id = p_lid;
  if not found then raise exception 'Landlord not found.'; end if;
  delete from auth.users where id in
    (select id from public.profiles where landlord_id = p_lid and role = 'tenant');
  delete from public.landlords where id = p_lid;
  if v_owner is not null and not exists
     (select 1 from public.profiles where id = v_owner and role = 'super_admin') then
    delete from auth.users where id = v_owner;
  end if;
end;
$$;

-- Super Admin: one row per landlord with counts
create or replace function public.admin_overview()
returns table (
  landlord_id bigint, business_name text, owner_username text, owner_name text, contact_phone text,
  plan text, billing_cycle text, expires_at timestamptz, is_disabled boolean, active boolean,
  units bigint, tenants bigint, readings bigint, created_at timestamptz
) language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_super() then raise exception 'Super Admin only.'; end if;
  return query
  select l.id, l.business_name, p.username, p.full_name, l.contact_phone,
         l.plan, l.billing_cycle, l.expires_at, l.is_disabled, public.landlord_active(l.id),
         (select count(*) from public.units u where u.landlord_id = l.id),
         (select count(*) from public.profiles t where t.landlord_id = l.id and t.role = 'tenant'),
         (select count(*) from public.readings r where r.landlord_id = l.id),
         l.created_at
  from public.landlords l left join public.profiles p on p.id = l.owner_id
  order by l.created_at desc;
end;
$$;

-- Daily reminder: subscription ends in 3 days / 1 day / today, or ended yesterday.
-- Run by pg_cron (see supabase-cron.sql). Not callable from the website.
create or replace function public.notify_expiring()
returns int language plpgsql security definer set search_path = public as $$
declare n int;
begin
  insert into public.notifications (user_id, title, body, url)
  select l.owner_id,
    case when d.days_left < 0 then '🔒 Subscription expired' else '⏰ Subscription ending soon' end,
    case when d.days_left < 0 then 'Editing is locked. Renew your ' || p.name || ' plan to continue.'
         when d.days_left = 0 then 'Your ' || p.name || ' plan ends today. Renew to keep editing.'
         else 'Your ' || p.name || ' plan ends in ' || d.days_left || ' day' || case when d.days_left > 1 then 's' else '' end || '.' end,
    './#plan'
  from public.landlords l
  join public.plans p on p.code = l.plan
  cross join lateral (select ((l.expires_at at time zone 'Asia/Manila')::date - (now() at time zone 'Asia/Manila')::date) as days_left) d
  where l.plan <> 'free' and l.expires_at is not null and l.owner_id is not null and not l.is_disabled
    and d.days_left in (3, 1, 0, -1);
  get diagnostics n = row_count;
  return n;
end;
$$;
revoke execute on function public.notify_expiring() from public, anon, authenticated;

-- =====================================================================
-- 6) SECURITY (Row Level Security)
--    Super Admin: sees everything.
--    Landlord: sees ONLY their own units, tenants, readings, payments.
--    Tenant: sees ONLY their own unit and its bills (view only).
--    Expired / suspended landlord: can view, cannot edit.
-- =====================================================================
alter table public.plans              enable row level security;
alter table public.app_settings       enable row level security;
alter table public.landlords          enable row level security;
alter table public.units              enable row level security;
alter table public.profiles           enable row level security;
alter table public.main_bills         enable row level security;
alter table public.readings           enable row level security;
alter table public.payments           enable row level security;
alter table public.notifications      enable row level security;
alter table public.push_subscriptions enable row level security;

-- plans: everyone can read prices (also the public landing page)
drop policy if exists plans_read on public.plans;
create policy plans_read on public.plans for select to anon, authenticated using (true);

-- app settings: logged-in users read; only Super Admin changes
drop policy if exists settings_read on public.app_settings;
drop policy if exists settings_super on public.app_settings;
create policy settings_read  on public.app_settings for select to authenticated using (true);
create policy settings_super on public.app_settings for update to authenticated
  using (public.is_super()) with check (public.is_super());

-- landlords
drop policy if exists landlords_read on public.landlords;
drop policy if exists landlords_own_update on public.landlords;
create policy landlords_read on public.landlords for select to authenticated
  using (owner_id = auth.uid() or id = public.my_landlord() or public.is_super());
create policy landlords_own_update on public.landlords for update to authenticated
  using (owner_id = auth.uid()) with check (owner_id = auth.uid());
-- landlords may only change these columns (never plan / expiry / suspension)
revoke insert, update, delete on public.landlords from anon, authenticated;
grant update (business_name, contact_phone, address, rate_mode, fixed_rate) on public.landlords to authenticated;

-- profiles
drop policy if exists profiles_read on public.profiles;
drop policy if exists profiles_own_update on public.profiles;
create policy profiles_read on public.profiles for select to authenticated
  using (id = auth.uid() or public.is_super()
         or (landlord_id is not null and public.owns_landlord(landlord_id)));
create policy profiles_own_update on public.profiles for update to authenticated
  using (id = auth.uid()) with check (id = auth.uid());
revoke insert, update, delete on public.profiles from anon, authenticated;
grant update (full_name, phone) on public.profiles to authenticated;

-- units
drop policy if exists units_read on public.units;
drop policy if exists units_insert on public.units;
drop policy if exists units_update on public.units;
drop policy if exists units_delete on public.units;
create policy units_read on public.units for select to authenticated
  using (public.owns_landlord(landlord_id) or id = public.my_unit() or public.is_super());
create policy units_insert on public.units for insert to authenticated with check (public.can_edit(landlord_id));
create policy units_update on public.units for update to authenticated
  using (public.can_edit(landlord_id)) with check (public.can_edit(landlord_id));
create policy units_delete on public.units for delete to authenticated using (public.can_edit(landlord_id));

-- main bills (tenants can see their landlord's main bill rate for transparency)
drop policy if exists main_read on public.main_bills;
drop policy if exists main_insert on public.main_bills;
drop policy if exists main_update on public.main_bills;
drop policy if exists main_delete on public.main_bills;
create policy main_read on public.main_bills for select to authenticated
  using (public.owns_landlord(landlord_id) or landlord_id = public.my_landlord() or public.is_super());
create policy main_insert on public.main_bills for insert to authenticated with check (public.can_edit(landlord_id));
create policy main_update on public.main_bills for update to authenticated
  using (public.can_edit(landlord_id)) with check (public.can_edit(landlord_id));
create policy main_delete on public.main_bills for delete to authenticated using (public.can_edit(landlord_id));

-- readings
drop policy if exists readings_read on public.readings;
drop policy if exists readings_insert on public.readings;
drop policy if exists readings_update on public.readings;
drop policy if exists readings_delete on public.readings;
create policy readings_read on public.readings for select to authenticated
  using (public.owns_landlord(landlord_id) or unit_id = public.my_unit() or public.is_super());
create policy readings_insert on public.readings for insert to authenticated with check (public.can_edit(landlord_id));
create policy readings_update on public.readings for update to authenticated
  using (public.can_edit(landlord_id)) with check (public.can_edit(landlord_id));
create policy readings_delete on public.readings for delete to authenticated using (public.can_edit(landlord_id));

-- payments: read own; new payments only through submit_payment()
drop policy if exists payments_read on public.payments;
create policy payments_read on public.payments for select to authenticated
  using (public.owns_landlord(landlord_id) or public.is_super());
revoke insert, update, delete on public.payments from anon, authenticated;

-- notifications: own only; can mark as read or delete
drop policy if exists notif_read on public.notifications;
drop policy if exists notif_update on public.notifications;
drop policy if exists notif_delete on public.notifications;
create policy notif_read   on public.notifications for select to authenticated using (user_id = auth.uid());
create policy notif_update on public.notifications for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy notif_delete on public.notifications for delete to authenticated using (user_id = auth.uid());
revoke insert, update on public.notifications from anon, authenticated;
grant update (is_read) on public.notifications to authenticated;

-- push subscriptions: own phones only
drop policy if exists push_own on public.push_subscriptions;
create policy push_own on public.push_subscriptions for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

-- =====================================================================
-- 7) TABLE + FUNCTION PERMISSIONS
--    New Supabase projects no longer grant these automatically.
--    Row Level Security above still decides WHICH rows each person sees.
-- =====================================================================
grant usage on schema public to anon, authenticated, service_role;
grant all on all tables    in schema public to service_role;
grant all on all sequences in schema public to service_role;
grant usage, select on all sequences in schema public to authenticated;

grant select on public.plans to anon, authenticated;
grant select on public.app_settings to authenticated;
grant update (bank_name, bank_account_name, bank_account_number, payment_note, announcement, updated_at) on public.app_settings to authenticated;
grant select on public.landlords to authenticated;
grant update (business_name, contact_phone, address, rate_mode, fixed_rate) on public.landlords to authenticated;
grant select on public.profiles to authenticated;
grant update (full_name, phone) on public.profiles to authenticated;
grant select, insert, update, delete on public.units      to authenticated;
grant select, insert, update, delete on public.main_bills to authenticated;
grant select, insert, update, delete on public.readings   to authenticated;
grant select on public.payments to authenticated;
grant select, delete on public.notifications to authenticated;
grant update (is_read) on public.notifications to authenticated;
grant select, insert, update, delete on public.push_subscriptions to authenticated;

grant execute on function
  public.is_super(), public.my_role(), public.my_landlord(), public.my_unit(),
  public.owns_landlord(bigint), public.landlord_active(bigint), public.can_edit(bigint),
  public.period_label(date), public.peso(numeric),
  public.link_tenant(uuid, bigint), public.remove_tenant(uuid),
  public.submit_payment(text, text, text, text, text),
  public.approve_payment(bigint), public.reject_payment(bigint, text),
  public.admin_set_subscription(bigint, text, text, timestamptz, boolean),
  public.admin_overview(), public.admin_delete_landlord(bigint)
to authenticated;
grant execute on function public.username_available(text) to anon, authenticated;
revoke execute on function public.notify_expiring() from public, anon, authenticated;
grant execute on function public.notify_expiring() to service_role;

-- =====================================================================
--  AFTER you sign up on the website as yourself (choose "I'm a landlord"
--  or create a user in Authentication → Users), make yourself
--  Super Admin ONCE (change 'ernie' to your username):
--
--  update public.profiles set role = 'super_admin' where username = 'ernie';
-- =====================================================================
