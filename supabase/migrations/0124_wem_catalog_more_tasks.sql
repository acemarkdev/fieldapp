-- ============================================================
--  Production time ▸ WEM: three more tasks in the catalogue (for every tenant that already has the WEM catalogue).
--   • Szlifowanie listew — per product, × quantity: SAS-KPL-SK14, CAS-KPL-SK14, DRZ-KPL-SK14 (Składalnia, Szlifiernia).
--   • Magazyn składalnia — once per order, not planned: OGL-MAG-01.
--   • Rozładunek          — once per order, not planned: OGL-ROZ-01.
--  Existing codes are left as they are. A WEM order gets the new tasks when it is saved again.
-- ============================================================
with t as (select distinct tenant_id from prod_catalog where company = 'wem'),
new (code, department, product, element, activity, station, unit, qty_rule, after) as (values
  ('SAS-KPL-SK14', 'Składalnia', 'Sash',     'komplet', 'szlifowanie listew', 'Szlifiernia',       'szt. produktu', 'product', 'SAS-KPL-SK13'),
  ('CAS-KPL-SK14', 'Składalnia', 'Casement', 'komplet', 'szlifowanie listew', 'Szlifiernia',       'szt. produktu', 'product', 'CAS-KPL-SK13'),
  ('DRZ-KPL-SK14', 'Składalnia', 'Drzwi',    'komplet', 'szlifowanie listew', 'Szlifiernia',       'szt. produktu', 'product', 'DRZ-KPL-SK13'),
  ('OGL-MAG-01',   'Składalnia', null,       null,      'magazyn składalnia', 'Magazyn składalni', null,            'none',    'OGL-INN-01'),
  ('OGL-ROZ-01',   'Ogólne',     null,       null,      'rozładunek',         'dowolne',           null,            'none',    'OGL-INN-01')
)
insert into prod_catalog (tenant_id, company, code, department, product, element, activity, station, unit, qty_rule, timber_only, sort, active)
select t.tenant_id, 'wem', n.code, n.department, n.product, n.element, n.activity, n.station, n.unit, n.qty_rule, false,
       coalesce((select a.sort from prod_catalog a where a.tenant_id = t.tenant_id and a.company = 'wem' and a.code = n.after), 10000)
         + case n.code when 'OGL-ROZ-01' then 2 else 1 end,
       true
from t cross join new n
on conflict (tenant_id, company, code) do nothing;
