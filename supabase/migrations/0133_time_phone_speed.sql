-- ============================================================
--  Czas pracy on the phone: faster loading (FitAWindow 0.85.0).
--  The phone used to read every open task of every order and the "done so far" of every WEM task each time the screen
--  opened (and after each Start / Stop) — slow, with time-outs on a weak signal. Now it reads the latest order and the
--  tasks the worker used lately, and an order on demand. This migration:
--   • evaluates the access checks of prod_tasks once per query instead of once per row;
--   • adds indexes for "the latest order" and "the tasks of one order";
--   • prod_wem_done_for(tasks) — "done so far" for the tasks on the screen only.
-- ============================================================
drop policy if exists prod_tasks_read on prod_tasks;
create policy prod_tasks_read on prod_tasks for select to authenticated
  using (tenant_id = (select auth_tenant_id())
         and (select auth_role()) in ('production', 'production_manager', 'production_lead', 'warehouse', 'admin')
         and ((select auth_prod_company()) is null or company = (select auth_prod_company())));

create index if not exists prod_tasks_latest on prod_tasks (tenant_id, company, created_at desc) where active;
create index if not exists prod_tasks_order on prod_tasks (tenant_id, job_ref) where active;
create index if not exists time_entries_task_done on time_entries (task_id) where time_type = 'work' and qty_done is not null;

create or replace function prod_wem_done_for(p_tasks uuid[]) returns table (task_id uuid, done numeric)
  language sql stable security definer set search_path = public as $$
  select e.task_id, coalesce(sum(e.qty_done), 0)
  from time_entries e
  join app_users me on me.auth_user_id = auth.uid() and me.active
  where e.task_id = any(p_tasks) and e.tenant_id = me.tenant_id and e.company = 'wem' and e.time_type = 'work' and e.qty_done is not null
    and me.role in ('production', 'production_manager', 'production_lead', 'warehouse', 'admin')
  group by e.task_id
$$;
revoke all on function prod_wem_done_for(uuid[]) from public;
grant execute on function prod_wem_done_for(uuid[]) to authenticated;

select 'czas pracy speed-up ready' as status;
