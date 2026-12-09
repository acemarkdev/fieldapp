-- ============================================================
--  Phone app use per person: when the FitAWindow app was last opened signed in, and which version and phone it runs.
--  One row per user (the phone they used last). Written by the office server only (POST /api/me/seen from the phone
--  after signing in and when the app comes back to the screen); shown in Urlopy ▸ Employees.
-- ============================================================
create table if not exists app_seen (
  user_id      uuid primary key references app_users(id) on delete cascade,
  tenant_id    uuid not null references tenants(id) on delete cascade,
  first_seen   timestamptz not null default now(),
  seen_at      timestamptz not null default now(),
  app_version  text,                 -- e.g. 0.80.0 (the JavaScript version, so it moves with over-the-air updates)
  platform     text,                 -- ios / android
  os_version   text
);
create index if not exists app_seen_tenant on app_seen (tenant_id);
alter table app_seen enable row level security;
drop policy if exists server_only on app_seen;
create policy server_only on app_seen for all to anon, authenticated using (false) with check (false);

select 'app_seen ready' as status;
