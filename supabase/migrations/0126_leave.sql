-- ============================================================
--  Leave (urlopy): days off under Polish law — WEM staff on employment contracts first.
--   • leave_employees     — who takes part: manager (approves), board member, employment start, years of service at
--                           start (with education), children under 14 (art. 188), allowance override.
--   • leave_balances      — per person and year, entered by HR when starting: days carried over from the previous year
--                           and days already used before the app.
--   • leave_requests      — a request: type, dates, working days, status (submitted → approved / rejected; cancelled;
--                           sick leave is recorded, not approved).
--   • leave_calendar      — company days off on top of the public holidays (a holiday falling on a Saturday gives
--                           another day off: 2027 — 4 May for 1 May, 31 December for 25 December).
--  Server only (the office API); the phone gets its own functions in the next step.
-- ============================================================
create table if not exists leave_employees (
  user_id          uuid primary key references app_users(id) on delete cascade,
  tenant_id        uuid not null references tenants(id) on delete cascade,
  company          text not null default 'wem',
  manager_id       uuid references app_users(id) on delete set null,
  is_board         boolean not null default false,
  employment_start date,
  service_years    numeric(5,2) not null default 0,   -- years of service at employment_start, education included
  children_u14     boolean not null default false,
  allowance_override int,                              -- days a year, when HR sets it by hand
  active           boolean not null default true,
  note             text,
  updated_at       timestamptz not null default now()
);
create table if not exists leave_balances (
  tenant_id   uuid not null references tenants(id) on delete cascade,
  user_id     uuid not null references app_users(id) on delete cascade,
  year        int not null,
  carryover   numeric(5,1) not null default 0,   -- days from the previous year (use by 30 September)
  used_before numeric(5,1) not null default 0,   -- days of this year's leave already used before the app
  updated_by  text,
  updated_at  timestamptz not null default now(),
  primary key (tenant_id, user_id, year)
);
create table if not exists leave_requests (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null references tenants(id) on delete cascade,
  user_id       uuid not null references app_users(id) on delete cascade,
  type          text not null check (type in ('annual', 'on_demand', 'child_care', 'force_majeure', 'carer', 'occasional', 'unpaid', 'sick', 'other')),
  date_from     date not null,
  date_to       date not null,
  days          numeric(5,1) not null default 0,   -- working days in the range
  event         text,                               -- occasional leave: the event
  comment       text,
  status        text not null default 'submitted' check (status in ('submitted', 'approved', 'rejected', 'cancelled', 'recorded')),
  approver_id   uuid references app_users(id) on delete set null,
  decided_by    text,
  decided_at    timestamptz,
  decision_note text,
  created_by    text,
  created_at    timestamptz not null default now(),
  check (date_to >= date_from)
);
create index if not exists leave_requests_user on leave_requests (tenant_id, user_id, date_from);
create index if not exists leave_requests_approver on leave_requests (tenant_id, approver_id, status);
create table if not exists leave_calendar (
  tenant_id uuid not null references tenants(id) on delete cascade,
  day       date not null,
  note      text,
  primary key (tenant_id, day)
);
alter table leave_employees enable row level security;
alter table leave_balances enable row level security;
alter table leave_requests enable row level security;
alter table leave_calendar enable row level security;
drop policy if exists server_only on leave_employees; create policy server_only on leave_employees for all to anon, authenticated using (false) with check (false);
drop policy if exists server_only on leave_balances;  create policy server_only on leave_balances  for all to anon, authenticated using (false) with check (false);
drop policy if exists server_only on leave_requests;  create policy server_only on leave_requests  for all to anon, authenticated using (false) with check (false);
drop policy if exists server_only on leave_calendar;  create policy server_only on leave_calendar  for all to anon, authenticated using (false) with check (false);

-- 2027: the two company days off for holidays falling on a Saturday (the working-time calendar: 251 working days)
insert into leave_calendar (tenant_id, day, note)
select t.id, d.day::date, d.note from tenants t cross join (values ('2027-05-04', 'Dzień wolny za 1 maja (sobota)'), ('2027-12-31', 'Dzień wolny za 25 grudnia (sobota)')) as d(day, note)
on conflict do nothing;
