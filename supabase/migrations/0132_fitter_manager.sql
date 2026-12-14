-- ============================================================
--  Fitter manager: a fitter who oversees all the fitter teams (e.g. the fitters' supervisor).
--  Stored as role 'fitter' + app_users.all_teams = true, so every fitter write rule (install status, snags, photos,
--  PO requests, the fitter's editable columns) applies unchanged; only the fitter READ scope (0013: own team only)
--  is widened to every team of the tenant. Set in Admin ▸ Users ▸ Role ▸ "Fitter manager".
-- ============================================================
alter table app_users add column if not exists all_teams boolean not null default false;

-- true when the signed-in user is a fitter manager
create or replace function auth_all_teams() returns boolean
  language sql stable security definer set search_path = public as $$
  select coalesce((select all_teams from app_users where auth_user_id = auth.uid() and active limit 1), false);
$$;

drop policy if exists items_sel_fitter on survey_items;
create policy items_sel_fitter on survey_items as restrictive for select
  using (auth_role() is distinct from 'fitter' or auth_all_teams() or team_id = auth_team_id());

drop policy if exists photos_sel_fitter on item_photos;
create policy photos_sel_fitter on item_photos as restrictive for select
  using (
    auth_role() is distinct from 'fitter' or auth_all_teams()
    or exists (select 1 from survey_items si where si.id = item_photos.item_id and si.team_id = auth_team_id())
  );

drop policy if exists jobs_sel_fitter on jobs;
create policy jobs_sel_fitter on jobs as restrictive for select
  using (
    auth_role() is distinct from 'fitter' or auth_all_teams()
    or exists (select 1 from survey_items si where si.job_id = jobs.id and si.team_id = auth_team_id())
  );

drop policy if exists teams_sel_fitter on fitter_teams;
create policy teams_sel_fitter on fitter_teams as restrictive for select
  using (auth_role() is distinct from 'fitter' or auth_all_teams() or id = auth_team_id());

select 'fitter manager ready' as status;
