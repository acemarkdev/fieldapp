// Run: npx tsx apps/api/src/wemTasks.test.ts
import { parseCatalog, qtyRuleOf, orderFields, planTasks, newCodeFields } from './wemTasks';
import { WEM_CATALOG_CSV } from './wemCatalogSeed';

let fail = 0;
const ok = (name: string, cond: boolean, got?: unknown) => { if (!cond) { fail++; console.error('✗ ' + name, got === undefined ? '' : JSON.stringify(got)); } };

// The catalogue file
const cat = parseCatalog(WEM_CATALOG_CSV);
ok('catalogue: all 94 codes read', cat.length === 94, cat.length);
const by = (c: string) => cat.find((r) => r.code === c)!;
ok('catalogue: rules from "Ilość planowana" and "Materiał"', by('SAS-SKR-ST01').qty_rule === 'sash' && by('SAS-SKR-ST01').timber_only && !by('SAS-SKR-ST03').timber_only && by('SAS-BOX-SB01').qty_rule === 'product'
  && by('DOD-HRN-01').qty_rule === 'horns' && by('DOD-NAW-02').qty_rule === 'vents' && by('DOD-RES-01').qty_rule === 'restrictors' && by('OGL-PRZ-01').qty_rule === 'none' && by('OGL-PRZ-01').product === null);
ok('catalogue: names and workstation kept', by('SAS-SKR-ST05').activity === 'czopowanie' && by('SAS-SKR-ST05').station === 'Czopiarka' && by('SAS-SKR-ST05').unit === 'szt. skrzydła' && by('SAS-SKR-ST05').department === 'Stolarnia');
ok('rule text', qtyRuleOf('× ilość × skrzydeł/szt.') === 'sash' && qtyRuleOf('× ilość') === 'product' && qtyRuleOf('nie planowany') === 'none');
ok('catalogue: a file without the code column gives nothing', parseCatalog('a;b\n1;2').length === 0);

// The workbook's example order WEM-2026-001
const f = orderFields({ order_ref: ' WEM-2026-001 ', client: 'X', positions: [
  { pos: '1', product: 'sash', qty: '4', sashes: '2', material: 'kantówka', horns: '2', vents: '1', restrictors: '2', size: '900×1600' },
  { pos: '2', product: 'Casement', qty: '3', sashes: '', material: 'tarcica', vents: '1' },
  { pos: '3', product: 'Drzwi', qty: '1' },
  { product: '', qty: '' },
] });
ok('order: cleaned, defaults filled, empty rows dropped', f.ok && f.order_ref === 'WEM-2026-001' && f.positions.length === 3 && f.positions[0].product === 'Sash' && f.positions[1].sashes === 1 && f.positions[2].material === 'kantówka' && f.positions[2].horns === 0, f);
ok('order: needs a number, a product and whole quantities', !orderFields({ positions: [{ product: 'Sash', qty: 1 }] }).ok && !orderFields({ order_ref: 'A', positions: [{ product: 'Okno', qty: 1 }] }).ok
  && !orderFields({ order_ref: 'A', positions: [{ product: 'Sash', qty: '1,5' }] }).ok && !orderFields({ order_ref: 'A', positions: [] }).ok && !orderFields({ order_ref: 'A', positions: [{ pos: '1', product: 'Sash', qty: 1 }, { pos: '1', product: 'Drzwi', qty: 1 }] }).ok);
if (f.ok) {
  const t = planTasks(f.order_ref, f.positions, cat), q = (code: string, pos: string) => t.find((x) => x.code === code && x.position === pos);
  // the workbook's "Import do aplikacji" sheet has 85 task rows for this order
  // the workbook's 85 tasks, plus szlifowanie listew (SK14) for each of the 3 positions and magazyn składalnia + rozładunek once (migration 0124)
  ok('plan: 90 tasks — the workbook’s 85 + SK14 per position + 2 general', t.length === 90, t.length);
  ok('plan: szlifowanie listew per position, × quantity', t.filter((x) => /-KPL-SK14$/.test(x.code)).length === 3 && t.filter((x) => /-KPL-SK14$/.test(x.code)).every((x) => x.planned_qty !== null && x.station === 'Szlifiernia'));
  ok('plan: kantówka skips ST01/ST02, tarcica keeps them', !q('SAS-SKR-ST01', '1') && !q('SAS-SKR-ST02', '1') && !!q('CAS-RAM-ST01', '2') && !!q('CAS-SKR-ST02', '2') && !q('DRZ-RAM-ST01', '3'));
  ok('plan: sash rows × sashes, others × quantity', q('SAS-SKR-ST05', '1')?.planned_qty === 8 && q('SAS-BOX-SB01', '1')?.planned_qty === 4 && q('SAS-KPL-SK13', '1')?.planned_qty === 4 && q('CAS-SKR-ST05', '2')?.planned_qty === 3);
  ok('plan: add-ons per unit, none at 0', q('DOD-HRN-01', '1')?.planned_qty === 8 && q('DOD-NAW-01', '1')?.planned_qty === 4 && q('DOD-NAW-02', '2')?.planned_qty === 3 && q('DOD-RES-01', '1')?.planned_qty === 8 && !q('DOD-HRN-01', '2') && !q('DOD-NAW-01', '3'));
  ok('plan: downtime and other once, at the end', t.slice(-4).map((x) => x.code).join(' ') === 'OGL-PRZ-01 OGL-INN-01 OGL-MAG-01 OGL-ROZ-01' && t[t.length - 1].position === '' && t[t.length - 1].planned_qty === null);
  const s = q('SAS-SKR-ST05', '1')!;
  ok('plan: names for the phone and the export', s.name === 'Poz. 1 · SAS-SKR-ST05 · Sash | Skrzydło sash | czopowanie' && s.export_name === 'WEM-2026-001_1_SAS-SKR-ST05' && s.station === 'Czopiarka' && t[t.length - 1].export_name === 'WEM-2026-001_OGL-ROZ-01', s);
  ok('plan: a switched-off code is left out', planTasks('A', f.positions, cat.map((r) => (r.code === 'SAS-SKR-ST05' ? { ...r, active: false } : r))).every((x) => x.code !== 'SAS-SKR-ST05'));
}

// A new code typed in the app
{
  const n = newCodeFields({ code: ' ogl-szl-01 ', activity: 'szlifowanie listewek', department: 'Ogólne', qty_rule: 'none', product: 'Sash', station: 'dowolne' });
  ok('new code: once per order, upper case, never a product', n.ok && n.row.code === 'OGL-SZL-01' && n.row.qty_rule === 'none' && n.row.product === null && n.row.department === 'Ogólne' && !n.row.timber_only, n);
  ok('new code: the format is checked', !newCodeFields({ code: 'SZL1', activity: 'x' }).ok && !newCodeFields({ code: 'OGL-SZL-1', activity: 'x' }).ok);
  ok('new code: the activity is required', !newCodeFields({ code: 'OGL-SZL-01', activity: ' ' }).ok);
  ok('new code: per product needs the product', !newCodeFields({ code: 'SAS-KPL-SK15', activity: 'x', qty_rule: 'product' }).ok);
  const p = newCodeFields({ code: 'CAS-SKR-ST09', activity: 'x', qty_rule: 'sash', product: 'casement', timber_only: true });
  ok('new code: per product, timber-only kept', p.ok && p.row.product === 'Casement' && p.row.timber_only, p);
  const a = newCodeFields({ code: 'DOD-HRN-02', activity: 'x', qty_rule: 'horns' });
  ok('new code: an add-on is a Dodatek', a.ok && a.row.product === 'Dodatek' && !a.row.timber_only, a);
  // it is planned like the catalogue's own rows: once at the end, never per position
  const plan = planTasks('W1', [{ pos: '1', product: 'Sash', qty: 2, sashes: 2, material: 'kantówka', horns: 0, vents: 0, restrictors: 0, size: null, note: null }], [...cat, { ...(n as any).row, sort: 999 }]);
  ok('new once-per-order code: planned once, without a quantity', plan.filter((x) => x.code === 'OGL-SZL-01').length === 1 && plan.find((x) => x.code === 'OGL-SZL-01')!.planned_qty === null);
}

if (fail) { console.error(`\n${fail} FAIL`); process.exit(1); }
console.log('All WEM task tests passed.');
