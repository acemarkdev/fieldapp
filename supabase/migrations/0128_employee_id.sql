-- ============================================================
--  Employee ID on app users: the ID that identifies a person across systems (Acemark: P0001…; the workers sheet
--  "ID_zasobu"). Unique per tenant; empty for people without one. Edited in Office ▸ Users.
--  Fills in the Acemark IDs by name (Polish letters and the word order ignored; "Martyna" by first name, only if
--  exactly one person has it), only where none is set yet and only for people not set to WEM. The last query lists
--  the IDs with the user each went to — an empty user means nobody (or more than one person) matched: enter that ID
--  by hand in Users.
-- ============================================================
alter table app_users add column if not exists employee_id text;
create unique index if not exists app_users_employee_id_uniq on app_users(tenant_id, employee_id) where employee_id is not null;

with ids(employee_id, full_name) as (values
  ('P0001', 'Lukasz Nowicki'), ('P0002', 'Sebastian Skorek'), ('P0003', 'Kamil Teodorczyk'), ('P0004', 'Grzegorz Kozlowski'),
  ('P0005', 'Roman Cegla'), ('P0006', 'Roman Kozlowski'), ('P0007', 'Jakub Nowicki'), ('P0008', 'Katarzyna Nowicka'),
  ('P0009', 'Michal Bielawny'), ('P0010', 'Artur Miarka'), ('P0011', 'Natalia Cieloch'), ('P0012', 'Martyna')),
norm as (
  select u.id, u.tenant_id,
    regexp_replace(lower(translate(trim(u.name), 'ąćęłńóśźżĄĆĘŁŃÓŚŹŻ', 'acelnoszzACELNOSZZ')), '\s+', ' ', 'g') as n
  from app_users u where coalesce(u.prod_company, 'acemark') <> 'wem' and u.employee_id is null),
cand as (
  select i.employee_id, n.id, n.tenant_id
  from ids i join norm n on case when position(' ' in i.full_name) > 0
      then n.n = lower(i.full_name) or n.n = lower(split_part(i.full_name, ' ', 2) || ' ' || split_part(i.full_name, ' ', 1))
      else n.n = lower(i.full_name) or n.n like lower(i.full_name) || ' %' or n.n like '% ' || lower(i.full_name) end),
hit as (   -- one person per ID, and never an ID that is already used
  select c.employee_id, min(c.id::text)::uuid as id from cand c
  where not exists (select 1 from app_users x where x.tenant_id = c.tenant_id and x.employee_id = c.employee_id)
  group by c.employee_id having count(*) = 1)
update app_users u set employee_id = h.employee_id from hit h where u.id = h.id;

select i.employee_id, u.name as matched_user, u.role, u.active
from (values ('P0001'), ('P0002'), ('P0003'), ('P0004'), ('P0005'), ('P0006'), ('P0007'), ('P0008'), ('P0009'), ('P0010'), ('P0011'), ('P0012')) i(employee_id)
left join app_users u on u.employee_id = i.employee_id
order by i.employee_id;
