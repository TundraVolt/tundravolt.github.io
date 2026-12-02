-- =====================================================================
--  TUNDRAVOLT SaaS — daily subscription reminders (optional but recommended)
--  Run AFTER supabase.sql:  SQL Editor → New query → paste → RUN
--
--  Every day at 8:00 AM Philippine time, landlords get a notification
--  when their plan ends in 3 days, 1 day, today, or ended yesterday.
--  (If "pg_cron" gives an error, enable it first:
--   Database → Extensions → search "pg_cron" → Enable, then run again.)
-- =====================================================================

create extension if not exists pg_cron;

select cron.unschedule(jobid) from cron.job where jobname = 'tundravolt-expiry-reminders';

select cron.schedule(
  'tundravolt-expiry-reminders',
  '0 0 * * *',                              -- 00:00 UTC = 8:00 AM Manila
  $$ select public.notify_expiring(); $$
);
