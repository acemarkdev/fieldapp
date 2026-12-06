-- ============================================================
--  Push notifications to the phone app (Expo push service): one row per device token, owned by the user who last
--  signed in on that phone. Server only — the phone registers through the office API (/api/push/register).
--  First use: leave requests (to the approver) and decisions (to the employee).
-- ============================================================
create table if not exists push_tokens (
  token      text primary key,                 -- ExponentPushToken[…]
  tenant_id  uuid not null references tenants(id) on delete cascade,
  user_id    uuid not null references app_users(id) on delete cascade,
  platform   text,                             -- ios / android
  updated_at timestamptz not null default now()
);
create index if not exists push_tokens_user on push_tokens (tenant_id, user_id);
alter table push_tokens enable row level security;
drop policy if exists server_only on push_tokens;
create policy server_only on push_tokens for all to anon, authenticated using (false) with check (false);
