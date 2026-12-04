-- =====================================================================
--  TUNDRAHOME (formerly TundraVolt) — Supabase database setup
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
  -- which bills this landlord uses (turned on/off by the landlord)
  enable_electric boolean not null default true,
  enable_water    boolean not null default false,
  enable_rent     boolean not null default false,
  -- electricity
  rate_mode      text not null default 'fixed' check (rate_mode in ('fixed','main_bill')),
  fixed_rate     numeric(10,4) not null default 0,
  electric_due_days int not null default 7 check (electric_due_days between 0 and 60),
  -- water (metered units)
  water_rate_mode  text not null default 'fixed' check (water_rate_mode in ('fixed','main_bill')),
  water_fixed_rate numeric(10,4) not null default 0,
  water_due_days   int not null default 7 check (water_due_days between 0 and 60),
  -- rent
  rent_due_day     int not null default 5 check (rent_due_day between 1 and 31),
  is_disabled    boolean not null default false,  -- Super Admin can suspend an account
  created_at     timestamptz not null default now()
);

-- Units (rooms / houses / stalls) of a landlord
create table if not exists public.units (
  id           bigint generated always as identity primary key,
  landlord_id  bigint not null references public.landlords(id) on delete cascade,
  name         text not null,              -- e.g. "Room 1", "Unit B"
  tenant_name  text,                       -- name printed on the slip
  meter_no     text,                       -- electric submeter no.
  has_electric boolean not null default true,
  water_mode   text not null default 'none' check (water_mode in ('metered','fixed','none')),
  water_fixed_amount numeric(12,2) not null default 0,
  water_meter_no text,
  rent_amount  numeric(12,2) not null default 0,
  rent_due_day int check (rent_due_day between 1 and 31),   -- null = landlord's default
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

-- The landlord's own bill from the power company / water district (main meter).
-- rate = total amount ÷ total usage  →  fair pass-through, no markup.
create table if not exists public.main_bills (
  id             bigint generated always as identity primary key,
  landlord_id    bigint not null references public.landlords(id) on delete cascade,
  utility        text not null default 'electric' check (utility in ('electric','water')),
  billing_month  date not null,             -- always the 1st of the month
  total_kwh      numeric(12,2) not null check (total_kwh > 0),   -- kWh, or cubic meters for water
  total_amount   numeric(12,2) not null check (total_amount >= 0),
  rate           numeric(10,4) generated always as (round(total_amount / nullif(total_kwh,0), 4)) stored,
  notes          text,
  created_at     timestamptz not null default now()
);

-- Every bill: electricity, water or rent. Each has its own due date and can be paid in parts.
--   metered electricity / water: previous + current reading × rate
--   rent / fixed water: base_amount
create table if not exists public.bills (
  id                bigint generated always as identity primary key,
  landlord_id       bigint not null references public.landlords(id) on delete cascade,  -- filled automatically
  unit_id           bigint not null references public.units(id) on delete cascade,
  kind              text not null check (kind in ('electric','water','rent','other')),
  billing_month     date not null,
  label             text,
  reading_date      date,
  previous_reading  numeric(12,2),
  current_reading   numeric(12,2),
  usage             numeric(12,2) generated always as (current_reading - previous_reading) stored,
  rate              numeric(10,4),
  rate_source       text check (rate_source in ('fixed','main_bill')),
  base_amount       numeric(12,2),
  amount            numeric(12,2) generated always as
                      (coalesce(round((current_reading - previous_reading) * rate, 2), base_amount, 0)) stored,
  amount_paid       numeric(12,2) not null default 0,
  balance           numeric(12,2) generated always as
                      (coalesce(round((current_reading - previous_reading) * rate, 2), base_amount, 0) - amount_paid) stored,
  is_paid           boolean generated always as
                      (coalesce(round((current_reading - previous_reading) * rate, 2), base_amount, 0) - amount_paid <= 0) stored,
  paid_date         date,                   -- date of the last payment
  due_date          date,                   -- filled automatically if left empty
  notes             text,
  created_at        timestamptz not null default now(),
  check (current_reading is null or previous_reading is null or current_reading >= previous_reading),
  check ((current_reading is not null and previous_reading is not null) or base_amount is not null)
);
create index if not exists bills_landlord_idx on public.bills(landlord_id, billing_month);
create index if not exists bills_unit_idx on public.bills(unit_id, kind, billing_month);
-- one electricity, one water and one rent bill per unit per month
create unique index if not exists bills_unique on public.bills(unit_id, kind, billing_month) where kind <> 'other';

-- Payments (full or partial) that a landlord records against a bill
create table if not exists public.bill_payments (
  id           bigint generated always as identity primary key,
  landlord_id  bigint not null references public.landlords(id) on delete cascade,  -- filled automatically
  bill_id      bigint not null references public.bills(id) on delete cascade,
  amount       numeric(12,2) not null check (amount > 0),
  paid_on      date not null default current_date,
  method       text,                      -- Cash, Bank, GCash…
  notes        text,
  created_at   timestamptz not null default now()
);
create index if not exists bill_payments_bill_idx on public.bill_payments(bill_id);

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
-- Upgrade from earlier versions (adds water + rent). Safe to run again.
alter table public.landlords add column if not exists enable_electric boolean not null default true;
alter table public.landlords add column if not exists enable_water boolean not null default false;
alter table public.landlords add column if not exists enable_rent boolean not null default false;
alter table public.landlords add column if not exists electric_due_days int not null default 7;
alter table public.landlords add column if not exists water_rate_mode text not null default 'fixed';
alter table public.landlords add column if not exists water_fixed_rate numeric(10,4) not null default 0;
alter table public.landlords add column if not exists water_due_days int not null default 7;
alter table public.landlords add column if not exists rent_due_day int not null default 5;
alter table public.units add column if not exists has_electric boolean not null default true;
alter table public.units add column if not exists water_mode text not null default 'none';
alter table public.units add column if not exists water_fixed_amount numeric(12,2) not null default 0;
alter table public.units add column if not exists water_meter_no text;
alter table public.units add column if not exists rent_amount numeric(12,2) not null default 0;
alter table public.units add column if not exists rent_due_day int;
alter table public.main_bills add column if not exists utility text not null default 'electric';
alter table public.main_bills drop constraint if exists main_bills_landlord_id_billing_month_key;
create unique index if not exists main_bills_unique on public.main_bills(landlord_id, utility, billing_month);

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

-- Subscription discounts set by the Super Admin
--   landlord_id null = for ALL landlords
--   once_per_landlord = only the next payment (else every payment while active)
create table if not exists public.discounts (
  id                bigint generated always as identity primary key,
  landlord_id       bigint references public.landlords(id) on delete cascade,
  kind              text not null default 'percent' check (kind in ('percent','amount')),
  value             numeric(10,2) not null check (value > 0),
  label             text,
  valid_from        date not null default current_date,
  valid_until       date,
  once_per_landlord boolean not null default true,
  is_active         boolean not null default true,
  created_at        timestamptz not null default now(),
  check (kind <> 'percent' or value <= 100),
  check (valid_until is null or valid_until >= valid_from)
);
-- welcome discount: only a landlord's FIRST subscription payment (no approved payment yet),
-- optionally only within N days after sign-up
alter table public.discounts add column if not exists new_users_only boolean not null default false;
alter table public.discounts add column if not exists new_user_days int check (new_user_days is null or new_user_days > 0);
alter table public.payments add column if not exists base_amount numeric(10,2);
alter table public.payments add column if not exists discount_id bigint references public.discounts(id) on delete set null;
alter table public.payments add column if not exists discount_amount numeric(10,2) not null default 0;
alter table public.payments add column if not exists discount_label text;

-- Google sign-up: new landlords finish a short setup in the app first
alter table public.landlords add column if not exists setup_done boolean not null default true;
alter table public.profiles add column if not exists email text;   -- real email (Google accounts)

-- Devices each landlord used (for the Super Admin's duplicate-account warnings)
create table if not exists public.landlord_devices (
  id           bigint generated always as identity primary key,
  landlord_id  bigint not null references public.landlords(id) on delete cascade,
  device_id    text not null,
  user_agent   text,
  first_seen   timestamptz not null default now(),
  last_seen    timestamptz not null default now(),
  unique (landlord_id, device_id)
);
create index if not exists landlord_devices_dev_idx on public.landlord_devices(device_id);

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

-- The best welcome discount for new landlords that is active today (shown on the public landing page)
create or replace function public.welcome_offer()
returns table (kind text, value numeric, label text, new_user_days int, valid_until date)
language sql stable security definer set search_path = public as $$
  select d.kind, d.value, d.label, d.new_user_days, d.valid_until
  from public.discounts d
  where d.is_active and d.new_users_only and d.landlord_id is null
    and (now() at time zone 'Asia/Manila')::date >= d.valid_from
    and (d.valid_until is null or (now() at time zone 'Asia/Manila')::date <= d.valid_until)
  order by case when d.kind = 'percent' then d.value * 1.49 else d.value end desc, d.id
  limit 1;
$$;

-- =====================================================================
-- 3) NEW LOGIN → PROFILE (+ landlord account when signing up as landlord)
--    Nobody can make themselves Super Admin from the website.
-- =====================================================================
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  meta     jsonb := coalesce(new.raw_user_meta_data, '{}'::jsonb);
  v_prov   text  := coalesce(new.raw_app_meta_data->>'provider', 'email');
  v_user   text  := lower(coalesce(nullif(meta->>'username',''), split_part(new.email, '@', 1)));
  v_base   text;
  v_lid    bigint;
begin
  if v_prov <> 'email' then
    -- Google sign-up = a new landlord. One Google account = one landlord account.
    -- They finish setup (business name, mobile, bill types) in the app.
    v_base := left(lower(regexp_replace(split_part(coalesce(new.email,''), '@', 1), '[^a-zA-Z0-9._-]', '', 'g')), 16);
    if length(v_base) < 3 then v_base := 'landlord'; end if;
    v_user := v_base;
    while exists (select 1 from public.profiles where username = v_user) loop
      v_user := v_base || (1000 + floor(random() * 9000))::int;
    end loop;
    insert into public.profiles (id, username, full_name, role, email)
    values (new.id, v_user, coalesce(nullif(meta->>'full_name',''), meta->>'name'), 'landlord', new.email);
    insert into public.landlords (owner_id, business_name, setup_done) values (new.id, 'My Rentals', false)
    returning id into v_lid;
    update public.profiles set landlord_id = v_lid where id = new.id;
    -- welcome discount waiting for them
    insert into public.notifications (user_id, title, body, url)
    select new.id, '🎁 Welcome discount!',
           case when w.kind = 'percent' then trim(to_char(w.value, 'FM990.##')) || '% off' else public.peso(w.value) || ' off' end
           || ' your first subscription payment'
           || case when w.new_user_days is not null then ' (within ' || w.new_user_days || ' days)' else '' end
           || coalesce(E'\n' || nullif(trim(w.label), ''), ''),
           './#plan'
    from public.welcome_offer() w;
    return new;
  end if;

  -- username + password logins: tenants created by landlords (and the first Super Admin account)
  if meta->>'signup_type' = 'landlord' then
    raise exception 'Landlord sign-up uses Google. Tap "Continue with Google".';
  end if;
  insert into public.profiles (id, username, full_name, phone, role)
  values (new.id, v_user, meta->>'full_name', meta->>'phone', 'tenant')
  on conflict (id) do nothing;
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

-- Bills: landlord comes from the unit; metered bills get their rate (fixed or from the main bill);
-- the due date is filled from the landlord's settings when left empty.
create or replace function public.prepare_bill()
returns trigger language plpgsql security definer set search_path = public as $$
declare L public.landlords; v_mode text; v_rate numeric; v_day int;
begin
  -- rate updates pushed by a main-bill change, and payment totals, skip the checks below
  if current_setting('tundrahome.sync', true) = '1' then return new; end if;

  select landlord_id into new.landlord_id from public.units where id = new.unit_id;
  if new.landlord_id is null then raise exception 'Unit not found.'; end if;
  select * into L from public.landlords where id = new.landlord_id;

  if new.kind in ('electric','water') and new.current_reading is not null then
    if new.reading_date is null then new.reading_date := current_date; end if;
    -- editing notes / readings of the same month keeps a main-bill rate
    if tg_op = 'UPDATE' and new.billing_month = old.billing_month and new.unit_id = old.unit_id
       and new.kind = old.kind and old.rate_source = 'main_bill' then
      new.rate := old.rate; new.rate_source := 'main_bill';
    elsif tg_op = 'UPDATE' and new.billing_month = old.billing_month and new.unit_id = old.unit_id and new.kind = old.kind then
      new.rate_source := 'fixed';
    else
      v_mode := case when new.kind = 'electric' then L.rate_mode else L.water_rate_mode end;
      if v_mode = 'main_bill' then
        select rate into v_rate from public.main_bills
        where landlord_id = new.landlord_id and utility = new.kind and billing_month = new.billing_month;
        if v_rate is null then
          raise exception 'NO_MAIN_BILL: Enter the main % bill for % first.',
            case when new.kind = 'electric' then 'electricity' else 'water' end, public.period_label(new.billing_month);
        end if;
        new.rate := v_rate; new.rate_source := 'main_bill';
      else
        new.rate_source := 'fixed';
      end if;
    end if;
    new.base_amount := null;
  else
    new.previous_reading := null; new.current_reading := null; new.rate := null; new.rate_source := null;
  end if;

  if new.due_date is null then
    if new.kind = 'rent' then
      select coalesce(u.rent_due_day, L.rent_due_day) into v_day from public.units u where u.id = new.unit_id;
      new.due_date := least(new.billing_month + (coalesce(v_day,5) - 1),
                            (date_trunc('month', new.billing_month) + interval '1 month - 1 day')::date);
    elsif new.kind = 'electric' then
      new.due_date := coalesce(new.reading_date, new.billing_month) + L.electric_due_days;
    else
      new.due_date := coalesce(new.reading_date, new.billing_month) + L.water_due_days;
    end if;
  end if;
  return new;
end;
$$;
drop trigger if exists bills_prepare on public.bills;
create trigger bills_prepare before insert or update on public.bills
  for each row execute function public.prepare_bill();

-- When a main bill is saved or corrected, unpaid metered bills of that month get the new rate
create or replace function public.sync_main_bill_rate()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  perform set_config('tundrahome.sync', '1', true);
  update public.bills set rate = new.rate
  where landlord_id = new.landlord_id and kind = new.utility and billing_month = new.billing_month
    and rate_source = 'main_bill' and amount_paid = 0;
  perform set_config('tundrahome.sync', '0', true);
  return new;
end;
$$;
drop trigger if exists main_bills_sync on public.main_bills;
create trigger main_bills_sync after insert or update on public.main_bills
  for each row execute function public.sync_main_bill_rate();

-- Payments: landlord comes from the bill; the bill's paid total and last paid date are kept up to date
create or replace function public.prepare_bill_payment()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  select landlord_id into new.landlord_id from public.bills where id = new.bill_id;
  if new.landlord_id is null then raise exception 'Bill not found.'; end if;
  return new;
end;
$$;
drop trigger if exists bill_payments_prepare on public.bill_payments;
create trigger bill_payments_prepare before insert or update on public.bill_payments
  for each row execute function public.prepare_bill_payment();

create or replace function public.recalc_bill_paid()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_bill bigint := coalesce(new.bill_id, old.bill_id);
begin
  perform set_config('tundrahome.sync', '1', true);
  update public.bills b set
    amount_paid = coalesce((select sum(amount) from public.bill_payments where bill_id = v_bill), 0),
    paid_date   = (select max(paid_on) from public.bill_payments where bill_id = v_bill)
  where b.id = v_bill;
  perform set_config('tundrahome.sync', '0', true);
  return null;
end;
$$;
drop trigger if exists bill_payments_recalc on public.bill_payments;
create trigger bill_payments_recalc after insert or update or delete on public.bill_payments
  for each row execute function public.recalc_bill_paid();

-- New bill → notify the tenant accounts of that unit
create or replace function public.notify_new_bill()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if current_setting('tundrahome.sync', true) = '1' then return new; end if;
  insert into public.notifications (user_id, title, body, url)
  select p.id,
         case new.kind when 'electric' then '⚡ New electricity bill' when 'water' then '💧 New water bill'
                       when 'rent' then '🏠 Rent bill' else '🧾 New bill' end,
         u.name || ' · ' || case when new.kind = 'rent' then to_char(new.billing_month, 'FMMonth YYYY')
                                 else public.period_label(new.billing_month) end || E'\n' ||
         public.peso(new.amount) || coalesce(' · due ' || to_char(new.due_date, 'FMMon DD'), ''), './'
  from public.profiles p join public.units u on u.id = new.unit_id
  where p.unit_id = new.unit_id and p.role = 'tenant';
  return new;
end;
$$;
drop trigger if exists bills_notify on public.bills;
create trigger bills_notify after insert on public.bills
  for each row execute function public.notify_new_bill();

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

-- New discount → notify the landlord (or every landlord)
create or replace function public.notify_discount()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if not new.is_active then return new; end if;
  insert into public.notifications (user_id, title, body, url)
  select l.owner_id, case when new.new_users_only then '🎁 Welcome discount!' else '🎁 Discount for you!' end,
         case when new.kind = 'percent' then trim(to_char(new.value, 'FM990.##')) || '% off' else public.peso(new.value) || ' off' end
         || case when new.new_users_only then ' your first subscription payment'
                 when new.once_per_landlord then ' your next subscription payment' else ' your subscription payments' end
         || coalesce(' until ' || to_char(new.valid_until, 'FMMon DD, YYYY'), '')
         || coalesce(E'\n' || nullif(trim(new.label), ''), ''),
         './#plan'
  from public.landlords l
  where (new.landlord_id is null or l.id = new.landlord_id) and l.owner_id is not null and not l.is_disabled
    and (not new.new_users_only or (
         not exists (select 1 from public.payments p where p.landlord_id = l.id and p.status = 'approved')
         and (new.new_user_days is null or l.created_at >= now() - make_interval(days => new.new_user_days))));
  return new;
end;
$$;
drop trigger if exists discounts_notify on public.discounts;
create trigger discounts_notify after insert on public.discounts
  for each row execute function public.notify_discount();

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

-- Price of a plan for a landlord, with the best discount that applies right now.
-- (Used by the Plan page and by submit_payment, so the browser never decides the price.)
drop function if exists public.quote_price(text, text, bigint);
create or replace function public.quote_price(p_plan text, p_cycle text, p_lid bigint default null)
returns table (base numeric, discount numeric, final numeric, discount_id bigint, discount_label text, discount_kind text,
               discount_value numeric, discount_once boolean, discount_until date)
language plpgsql stable security definer set search_path = public as $$
declare
  v_lid bigint := coalesce(p_lid, public.my_landlord());
  v_price numeric;
  v_today date := (now() at time zone 'Asia/Manila')::date;
begin
  if v_lid is null or not (public.owns_landlord(v_lid) or public.is_super()) then raise exception 'Landlords only.'; end if;
  if p_cycle not in ('monthly','yearly') then raise exception 'Choose monthly or yearly.'; end if;
  select case when p_cycle = 'yearly' then price_yearly else price_monthly end into v_price
  from public.plans where code = p_plan and price_monthly > 0;
  if v_price is null then raise exception 'Choose a paid plan.'; end if;
  return query
  with c as (
    select d.id, d.label, d.kind, d.value, d.once_per_landlord, d.valid_until,
           least(v_price, round(case when d.kind = 'percent' then v_price * d.value / 100 else d.value end, 2)) as amt
    from public.discounts d
    where d.is_active
      and (d.landlord_id = v_lid or d.landlord_id is null)
      and v_today >= d.valid_from and (d.valid_until is null or v_today <= d.valid_until)
      and (not d.once_per_landlord or not exists (
            select 1 from public.payments p
            where p.landlord_id = v_lid and p.discount_id = d.id and p.status in ('pending','approved')))
      and (not d.new_users_only or (
            not exists (select 1 from public.payments p where p.landlord_id = v_lid and p.status = 'approved')
            and (d.new_user_days is null or exists (
                 select 1 from public.landlords l where l.id = v_lid and l.created_at >= now() - make_interval(days => d.new_user_days)))))
    order by amt desc, d.id
    limit 1)
  select v_price, coalesce(c.amt, 0), v_price - coalesce(c.amt, 0), c.id, c.label, c.kind, c.value, c.once_per_landlord, c.valid_until
  from (select 1) one left join c on true;
end;
$$;

-- Landlord sends a bank transfer for review. The amount always comes from quote_price().
create or replace function public.submit_payment(p_plan text, p_cycle text, p_ref text, p_sender text, p_number text)
returns bigint language plpgsql security definer set search_path = public as $$
declare v_lid bigint := public.my_landlord(); q record; v_id bigint; v_ref text;
begin
  if v_lid is null or not public.owns_landlord(v_lid) then raise exception 'Only landlords can subscribe.'; end if;
  select * into q from public.quote_price(p_plan, p_cycle, v_lid);
  v_ref := regexp_replace(coalesce(p_ref,''), '\s', '', 'g');
  if q.final > 0 and length(v_ref) < 6 then raise exception 'Enter the transfer reference number.'; end if;
  if q.final <= 0 then v_ref := 'FREE-' || v_lid || '-' || to_char(now(), 'YYYYMMDDHH24MISS'); end if;
  if exists (select 1 from public.payments where landlord_id = v_lid and status = 'pending') then
    raise exception 'You already have a payment waiting for approval.';
  end if;
  insert into public.payments (landlord_id, plan, billing_cycle, base_amount, discount_id, discount_amount, discount_label,
                               amount, ref_no, sender_name, sender_number)
  values (v_lid, p_plan, p_cycle, q.base, q.discount_id, q.discount, q.discount_label,
          q.final, v_ref, nullif(trim(p_sender),''), nullif(trim(p_number),''))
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

-- Super Admin deletes a landlord: units, bills, main bills and payments go with it,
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

-- The app remembers a random device ID on each phone/computer. Landlords' devices are saved here
-- so the Super Admin can see when two landlord accounts were used on the same device.
create or replace function public.record_device(p_device text, p_agent text default null)
returns void language plpgsql security definer set search_path = public as $$
declare v_lid bigint := public.my_landlord();
begin
  if public.my_role() <> 'landlord' or v_lid is null or not public.owns_landlord(v_lid) then return; end if;
  if p_device is null or length(p_device) not between 10 and 100 then return; end if;
  insert into public.landlord_devices (landlord_id, device_id, user_agent)
  values (v_lid, p_device, left(p_agent, 200))
  on conflict (landlord_id, device_id) do update set last_seen = now(), user_agent = excluded.user_agent;
end;
$$;

-- New Google landlord finishes setup
create or replace function public.finish_landlord_setup(p_business text, p_full_name text, p_phone text,
  p_electric boolean, p_water boolean, p_rent boolean, p_device text default null)
returns void language plpgsql security definer set search_path = public as $$
declare v_lid bigint := public.my_landlord(); v_email text;
begin
  if v_lid is null or not public.owns_landlord(v_lid) then raise exception 'Landlords only.'; end if;
  if coalesce(trim(p_business),'') = '' then raise exception 'Enter your business / property name.'; end if;
  if length(regexp_replace(coalesce(p_phone,''), '\D', '', 'g')) < 10 then raise exception 'Enter a valid mobile number.'; end if;
  if not (coalesce(p_electric,false) or coalesce(p_water,false) or coalesce(p_rent,false)) then
    raise exception 'Choose at least one: electricity, water or rent.';
  end if;
  update public.landlords set business_name = trim(p_business), contact_phone = trim(p_phone),
    enable_electric = coalesce(p_electric,false), enable_water = coalesce(p_water,false), enable_rent = coalesce(p_rent,false),
    setup_done = true
  where id = v_lid;
  update public.profiles set full_name = coalesce(nullif(trim(p_full_name),''), full_name), phone = trim(p_phone)
  where id = auth.uid() returning email into v_email;
  perform public.record_device(p_device, null);
  insert into public.notifications (user_id, title, body, url)
  select p.id, '🆕 New landlord sign-up', trim(p_business) || coalesce(' · ' || v_email, ''), './#landlords'
  from public.profiles p where p.role = 'super_admin';
end;
$$;

-- Super Admin: pairs of landlord accounts that may belong to the same person
create or replace function public.admin_duplicates()
returns table (landlord_id bigint, other_id bigint, reasons text)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_super() then raise exception 'Super Admin only.'; end if;
  return query
  with norm as (
    select l.id,
      (select case when length(d) >= 10 then right(d, 10) end from (select regexp_replace(coalesce(l.contact_phone,''), '\D', '', 'g') d) x) as ph1,
      (select case when length(d) >= 10 then right(d, 10) end from (select regexp_replace(coalesce(p.phone,''), '\D', '', 'g') d) x) as ph2,
      nullif(regexp_replace(lower(l.business_name), '[^a-z0-9]', '', 'g'), 'myrentals') as biz
    from public.landlords l left join public.profiles p on p.id = l.owner_id
  ), pairs as (
    select a.landlord_id as x, b.landlord_id as y, 'same device'::text as r
    from public.landlord_devices a join public.landlord_devices b on a.device_id = b.device_id and a.landlord_id <> b.landlord_id
    union all
    select a.id, b.id, 'same mobile number' from norm a join norm b on a.id <> b.id
      and (a.ph1 in (b.ph1, b.ph2) or a.ph2 in (b.ph1, b.ph2))
    union all
    select a.landlord_id, b.landlord_id, 'same payment sender'
    from public.payments a join public.payments b on a.landlord_id <> b.landlord_id
      and length(trim(coalesce(a.sender_name,''))) > 3
      and lower(regexp_replace(trim(a.sender_name), '\s+', ' ', 'g')) = lower(regexp_replace(trim(b.sender_name), '\s+', ' ', 'g'))
    union all
    select a.id, b.id, 'same business name' from norm a join norm b on a.id <> b.id and length(a.biz) >= 4 and a.biz = b.biz
  )
  select x, y, string_agg(distinct r, ', ' order by r) from pairs group by x, y;
end;
$$;

-- Super Admin: one row per landlord with counts
drop function if exists public.admin_overview();
create or replace function public.admin_overview()
returns table (
  landlord_id bigint, business_name text, owner_username text, owner_name text, contact_phone text,
  plan text, billing_cycle text, expires_at timestamptz, is_disabled boolean, active boolean,
  units bigint, tenants bigint, readings bigint, created_at timestamptz, owner_email text, setup_done boolean
) language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_super() then raise exception 'Super Admin only.'; end if;
  return query
  select l.id, l.business_name, p.username, p.full_name, l.contact_phone,
         l.plan, l.billing_cycle, l.expires_at, l.is_disabled, public.landlord_active(l.id),
         (select count(*) from public.units u where u.landlord_id = l.id),
         (select count(*) from public.profiles t where t.landlord_id = l.id and t.role = 'tenant'),
         (select count(*) from public.bills r where r.landlord_id = l.id),
         l.created_at, p.email, l.setup_done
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

-- Daily reminder to tenants: unpaid bill due tomorrow or today. Run by pg_cron.
create or replace function public.notify_due_bills()
returns int language plpgsql security definer set search_path = public as $$
declare n int;
begin
  insert into public.notifications (user_id, title, body, url)
  select p.id,
    case when b.due_date = (now() at time zone 'Asia/Manila')::date then '⏰ Bill due today' else '⏰ Bill due tomorrow' end,
    u.name || ' · ' || case b.kind when 'electric' then 'Electricity' when 'water' then 'Water' when 'rent' then 'Rent' else 'Bill' end
      || ' · balance ' || public.peso(b.balance), './'
  from public.bills b
  join public.units u on u.id = b.unit_id
  join public.landlords l on l.id = b.landlord_id
  join public.profiles p on p.unit_id = b.unit_id and p.role = 'tenant'
  where not b.is_paid
    and b.due_date between (now() at time zone 'Asia/Manila')::date and (now() at time zone 'Asia/Manila')::date + 1
    and ((b.kind = 'electric' and l.enable_electric) or (b.kind = 'water' and l.enable_water)
         or (b.kind = 'rent' and l.enable_rent) or b.kind = 'other');
  get diagnostics n = row_count;
  return n;
end;
$$;
revoke execute on function public.notify_due_bills() from public, anon, authenticated;

-- =====================================================================
-- 6) SECURITY (Row Level Security)
--    Super Admin: sees everything.
--    Landlord: sees ONLY their own units, tenants, bills, payments.
--    Tenant: sees ONLY their own unit and its bills (view only).
--    Expired / suspended landlord: can view, cannot edit.
-- =====================================================================
alter table public.plans              enable row level security;
alter table public.app_settings       enable row level security;
alter table public.landlords          enable row level security;
alter table public.units              enable row level security;
alter table public.profiles           enable row level security;
alter table public.main_bills         enable row level security;
alter table public.bills              enable row level security;
alter table public.bill_payments      enable row level security;
alter table public.payments           enable row level security;
alter table public.discounts          enable row level security;
alter table public.landlord_devices   enable row level security;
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
grant update (business_name, contact_phone, address, rate_mode, fixed_rate, enable_electric, enable_water, enable_rent,
  electric_due_days, water_rate_mode, water_fixed_rate, water_due_days, rent_due_day) on public.landlords to authenticated;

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

-- bills
drop policy if exists bills_read on public.bills;
drop policy if exists bills_insert on public.bills;
drop policy if exists bills_update on public.bills;
drop policy if exists bills_delete on public.bills;
create policy bills_read on public.bills for select to authenticated
  using (public.owns_landlord(landlord_id) or unit_id = public.my_unit() or public.is_super());
create policy bills_insert on public.bills for insert to authenticated with check (public.can_edit(landlord_id));
create policy bills_update on public.bills for update to authenticated
  using (public.can_edit(landlord_id)) with check (public.can_edit(landlord_id));
create policy bills_delete on public.bills for delete to authenticated using (public.can_edit(landlord_id));

-- bill payments (tenants can see the payments on their own bills)
drop policy if exists bpay_read on public.bill_payments;
drop policy if exists bpay_insert on public.bill_payments;
drop policy if exists bpay_update on public.bill_payments;
drop policy if exists bpay_delete on public.bill_payments;
create policy bpay_read on public.bill_payments for select to authenticated
  using (public.owns_landlord(landlord_id) or public.is_super()
         or exists (select 1 from public.bills b where b.id = bill_id and b.unit_id = public.my_unit()));
create policy bpay_insert on public.bill_payments for insert to authenticated with check (public.can_edit(landlord_id));
create policy bpay_update on public.bill_payments for update to authenticated
  using (public.can_edit(landlord_id)) with check (public.can_edit(landlord_id));
create policy bpay_delete on public.bill_payments for delete to authenticated using (public.can_edit(landlord_id));

-- payments: read own; new payments only through submit_payment()
drop policy if exists payments_read on public.payments;
create policy payments_read on public.payments for select to authenticated
  using (public.owns_landlord(landlord_id) or public.is_super());
revoke insert, update, delete on public.payments from anon, authenticated;

-- discounts: Super Admin manages; a landlord sees active ones meant for them
drop policy if exists disc_read on public.discounts;
drop policy if exists disc_super on public.discounts;
create policy disc_read on public.discounts for select to authenticated
  using (public.is_super() or (is_active and (landlord_id is null or public.owns_landlord(landlord_id))));
create policy disc_super on public.discounts for all to authenticated
  using (public.is_super()) with check (public.is_super());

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
-- UPGRADE: move electricity readings from the first version into bills.
-- The old table is kept as readings_v1_backup. Safe to run again.
-- =====================================================================
do $$
begin
  if to_regclass('public.readings') is not null then
    perform set_config('tundrahome.sync', '1', true);
    insert into public.bills (landlord_id, unit_id, kind, billing_month, reading_date, previous_reading, current_reading,
                              rate, rate_source, amount_paid, paid_date, due_date, notes, created_at)
    select r.landlord_id, r.unit_id, 'electric', r.billing_month, r.reading_date, r.previous_reading, r.current_reading,
           r.rate, r.rate_source,
           case when r.is_paid then round((r.current_reading - r.previous_reading) * r.rate, 2) else 0 end,
           r.paid_date, r.reading_date + 7, r.notes, r.created_at
    from public.readings r
    on conflict do nothing;
    insert into public.bill_payments (landlord_id, bill_id, amount, paid_on, method, notes)
    select b.landlord_id, b.id, b.amount_paid, coalesce(b.paid_date, b.reading_date), null, 'Moved from first version'
    from public.bills b where b.amount_paid > 0
      and not exists (select 1 from public.bill_payments p where p.bill_id = b.id);
    perform set_config('tundrahome.sync', '0', true);
    alter table public.readings rename to readings_v1_backup;
    revoke all on public.readings_v1_backup from anon, authenticated;
  end if;
end $$;
drop function if exists public.prepare_reading() cascade;
drop function if exists public.notify_new_reading() cascade;

-- =====================================================================
-- 7) TABLE + FUNCTION PERMISSIONS
--    New Supabase projects no longer grant these automatically.
--    Row Level Security above still decides WHICH rows each person sees.
-- =====================================================================
grant usage on schema public to anon, authenticated, service_role;
grant all on all tables    in schema public to service_role;
grant all on all sequences in schema public to service_role;
grant usage, select on all sequences in schema public to authenticated;
revoke all on public.landlord_devices from anon, authenticated;

grant select on public.plans to anon, authenticated;
grant select on public.app_settings to authenticated;
grant update (bank_name, bank_account_name, bank_account_number, payment_note, announcement, updated_at) on public.app_settings to authenticated;
grant select on public.landlords to authenticated;
grant update (business_name, contact_phone, address, rate_mode, fixed_rate, enable_electric, enable_water, enable_rent,
  electric_due_days, water_rate_mode, water_fixed_rate, water_due_days, rent_due_day) on public.landlords to authenticated;
grant select on public.profiles to authenticated;
grant update (full_name, phone) on public.profiles to authenticated;
grant select, insert, update, delete on public.units      to authenticated;
grant select, insert, update, delete on public.main_bills to authenticated;
grant select, insert, update, delete on public.bills      to authenticated;
grant select, insert, update, delete on public.bill_payments to authenticated;
grant select on public.payments to authenticated;
grant select, insert, update, delete on public.discounts to authenticated;
grant select, delete on public.notifications to authenticated;
grant update (is_read) on public.notifications to authenticated;
grant select, insert, update, delete on public.push_subscriptions to authenticated;

grant execute on function
  public.is_super(), public.my_role(), public.my_landlord(), public.my_unit(),
  public.owns_landlord(bigint), public.landlord_active(bigint), public.can_edit(bigint),
  public.period_label(date), public.peso(numeric),
  public.link_tenant(uuid, bigint), public.remove_tenant(uuid),
  public.submit_payment(text, text, text, text, text), public.quote_price(text, text, bigint),
  public.approve_payment(bigint), public.reject_payment(bigint, text),
  public.admin_set_subscription(bigint, text, text, timestamptz, boolean),
  public.admin_overview(), public.admin_delete_landlord(bigint),
  public.record_device(text, text), public.finish_landlord_setup(text, text, text, boolean, boolean, boolean, text),
  public.admin_duplicates()
to authenticated;
grant execute on function public.username_available(text) to anon, authenticated;
grant execute on function public.welcome_offer() to anon, authenticated;
revoke execute on function public.notify_expiring() from public, anon, authenticated;
grant execute on function public.notify_expiring() to service_role;
revoke execute on function public.notify_due_bills() from public, anon, authenticated;
grant execute on function public.notify_due_bills() to service_role;

-- =====================================================================
--  AFTER you sign up on the website as yourself (choose "I'm a landlord"
--  or create a user in Authentication → Users), make yourself
--  Super Admin ONCE (change 'ernie' to your username):
--
--  update public.profiles set role = 'super_admin' where username = 'ernie';
-- =====================================================================
