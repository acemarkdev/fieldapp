// Performance ▸ Bonus scheme: a results bonus for the production team, tried on a past year to set next year's targets.
//   • A scenario: the period (month or quarter), the sales counted (Orpiszew only, or with Trade), the threshold per
//     period, the % of the sales above it that becomes the pool, a gross-margin gate (full pool from "margin full",
//     a reduced part between "margin min" and "margin full", nothing below "margin min"), the cap (the most anyone gets,
//     as % of their own gross pay in the period), the employer on-cost % and the people in the programme.
//   • Sales: the Sales tab (fin_sales) by its month (period_year / period_month), net, as Performance splits them.
//   • Margin: Job costs, the Z jobs of the period's months with sales: (sales − costs without labour) ÷ sales.
//     A period with no such job has no margin; the gate is then not applied (flagged).
//   • Pay: each member's gross from the payroll lists (Payroll ▸ files) of the period's months; a month not loaded
//     yet takes the member's latest loaded gross (flagged as an estimate).
//   • Split: everyone gets the same % of their own gross: rate = min(cap, pool ÷ the members' gross). With a pool over
//     the cap the rest is not paid out ("not allocated").
// Scenarios are kept in the settings (config "bonus_schemes", per tenant), not in a table.
import { db } from './supabase';
import { getConfig, setConfig } from './store';
import { saleChannel } from './finSales';
import { listJobs } from './finJobs';

export type Result<T = {}> = ({ ok: true } & T) | { ok: false; status: number; error: string };
const fail = (status: number, error: string): Result<any> => ({ ok: false, status, error });
const r2 = (n: number) => Math.round(n * 100) / 100;
const clean = (v: unknown) => String(v ?? '').replace(/\s+/g, ' ').trim();

export interface Scheme {
  id: string; name: string; period: 'month' | 'quarter'; base: 'production' | 'all';
  threshold: number;      // sales per period below which there is no pool (PLN, net)
  poolPct: number;        // % of the sales above the threshold
  marginFull: number;     // % gross margin for the full pool (0 = no gate)
  marginMin: number;      // % below which nothing is paid
  reducedPct: number;     // % of the pool paid between marginMin and marginFull
  capPct: number;         // the most per person, % of their gross pay in the period
  employerPct: number;    // employer on-cost on top of the bonus (ZUS etc.), for the cost shown
  members: string[];      // payroll person keys (fin_payroll_people.name_key)
  note?: string;
}
const num = (v: unknown, lo: number, hi: number): number | null => {
  const n = Number(String(v ?? '').replace(/\s/g, '').replace(',', '.'));
  return Number.isFinite(n) && n >= lo && n <= hi ? n : null;
};
/** Input → a scenario, or what is wrong. */
export function schemeFields(b: any): Result<{ scheme: Scheme }> {
  const name = clean(b?.name).slice(0, 80);
  if (!name) return fail(400, 'Give the scenario a name.');
  const period = b?.period === 'month' ? 'month' : 'quarter', base = b?.base === 'all' ? 'all' : 'production';
  const threshold = num(b?.threshold, 0, 1e9), poolPct = num(b?.poolPct, 0, 100), marginFull = num(b?.marginFull ?? 0, 0, 100), marginMin = num(b?.marginMin ?? 0, 0, 100);
  const reducedPct = num(b?.reducedPct ?? 50, 0, 100), capPct = num(b?.capPct, 0, 1000), employerPct = num(b?.employerPct ?? 20, 0, 100);
  if (threshold === null) return fail(400, 'Enter the sales threshold per period.');
  if (poolPct === null) return fail(400, 'Enter the pool % (0–100).');
  if (marginFull === null || marginMin === null || reducedPct === null) return fail(400, 'Margin gate: enter % between 0 and 100.');
  if (marginFull && marginMin > marginFull) return fail(400, 'The minimum margin cannot be above the margin for the full pool.');
  if (capPct === null) return fail(400, 'Enter the cap as % of gross pay.');
  if (employerPct === null) return fail(400, 'Enter the employer on-cost % (0–100).');
  const members = Array.isArray(b?.members) ? [...new Set(b.members.map((x: unknown) => clean(x)).filter(Boolean))].slice(0, 200) as string[] : [];
  const id = /^[a-z0-9]{6,20}$/.test(String(b?.id ?? '')) ? String(b.id) : Math.random().toString(36).slice(2, 12);
  return { ok: true, scheme: { id, name, period, base, threshold, poolPct, marginFull, marginMin: marginFull ? marginMin : 0, reducedPct, capPct, employerPct, members, note: clean(b?.note).slice(0, 300) || undefined } };
}

export interface YearData {
  year: number;
  sales: Record<number, { production: number; trade: number }>;              // by month 1–12
  jobs: Record<number, { sales: number; direct: number; n: number }>;        // Z jobs by month
  pay: Record<number, { key: string; name: string; gross: number }[] | null>; // payroll list per month, null = not loaded
}
export interface MemberLine { key: string; name: string; gross: number; estimated: boolean; bonus: number; pct: number }
export interface PeriodResult {
  label: string; months: number[]; sales: number; above: number; pool: number;
  margin: number | null; jobs: number; factor: number; gate: 'full' | 'reduced' | 'none' | 'off' | 'unknown';
  budget: number; grossTotal: number; rate: number; allocated: number; unallocated: number; employerCost: number;
  members: MemberLine[];
}
export interface SchemeResult { periods: PeriodResult[]; total: { sales: number; budget: number; allocated: number; unallocated: number; employerCost: number; grossTotal: number };
  members: { key: string; name: string; gross: number; bonus: number; pct: number }[] }

const Q = ['Q1', 'Q2', 'Q3', 'Q4'], M = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** The scenario on one year's figures. */
export function calcScheme(s: Scheme, d: YearData, names: Map<string, string> = new Map()): SchemeResult {
  const groups: { label: string; months: number[] }[] = s.period === 'month'
    ? M.map((l, i) => ({ label: l, months: [i + 1] }))
    : Q.map((l, i) => ({ label: l, months: [i * 3 + 1, i * 3 + 2, i * 3 + 3] }));
  // each member's gross per month: loaded, else their latest loaded month before it (else after it)
  const loaded = Object.keys(d.pay).map(Number).filter((m) => d.pay[m]).sort((a, b) => a - b);
  const grossOf = (key: string, m: number): { gross: number; estimated: boolean } => {
    const row = d.pay[m]?.find((p) => p.key === key);
    if (d.pay[m]) return { gross: row ? row.gross : 0, estimated: false };
    const prev = [...loaded].reverse().find((x) => x < m) ?? loaded.find((x) => x > m);
    const p = prev ? d.pay[prev]?.find((x) => x.key === key) : undefined;
    return { gross: p ? p.gross : 0, estimated: !!p };
  };
  const nameOf = (key: string) => { for (const m of loaded) { const p = d.pay[m]?.find((x) => x.key === key); if (p) return p.name; } return names.get(key) ?? key; };
  const periods: PeriodResult[] = groups.map(({ label, months }) => {
    const sales = r2(months.reduce((t, m) => t + (d.sales[m]?.production ?? 0) + (s.base === 'all' ? d.sales[m]?.trade ?? 0 : 0), 0));
    const above = Math.max(0, r2(sales - s.threshold)), pool = r2(above * s.poolPct / 100);
    const js = months.reduce((t, m) => ({ sales: t.sales + (d.jobs[m]?.sales ?? 0), direct: t.direct + (d.jobs[m]?.direct ?? 0), n: t.n + (d.jobs[m]?.n ?? 0) }), { sales: 0, direct: 0, n: 0 });
    const margin = js.sales > 0 ? Math.round((js.sales - js.direct) / js.sales * 1000) / 10 : null;
    let gate: PeriodResult['gate'] = 'off', factor = 1;
    if (s.marginFull > 0) {
      if (margin === null) gate = 'unknown';
      else if (margin >= s.marginFull) gate = 'full';
      else if (margin >= s.marginMin) { gate = 'reduced'; factor = s.reducedPct / 100; }
      else { gate = 'none'; factor = 0; }
    }
    const budget = r2(pool * factor);
    const lines = s.members.map((key) => {
      const gs = months.map((m) => grossOf(key, m));
      return { key, name: nameOf(key), gross: r2(gs.reduce((t, g) => t + g.gross, 0)), estimated: gs.some((g) => g.estimated), bonus: 0, pct: 0 };
    });
    const grossTotal = r2(lines.reduce((t, l) => t + l.gross, 0));
    const rate = grossTotal > 0 ? Math.min(s.capPct / 100, budget / grossTotal) : 0;
    for (const l of lines) { l.bonus = r2(l.gross * rate); l.pct = Math.round(rate * 10000) / 100; }
    const allocated = r2(lines.reduce((t, l) => t + l.bonus, 0));
    return { label, months, sales, above, pool, margin, jobs: js.n, factor, gate, budget, grossTotal, rate: Math.round(rate * 10000) / 100, allocated,
      unallocated: Math.max(0, r2(budget - allocated)), employerCost: r2(allocated * (1 + s.employerPct / 100)), members: lines };
  });
  const sum = (f: (p: PeriodResult) => number) => r2(periods.reduce((t, p) => t + f(p), 0));
  const members = s.members.map((key) => {
    const ls = periods.map((p) => p.members.find((l) => l.key === key)!);
    const gross = r2(ls.reduce((t, l) => t + l.gross, 0)), bonus = r2(ls.reduce((t, l) => t + l.bonus, 0));
    return { key, name: ls[0]?.name ?? key, gross, bonus, pct: gross ? Math.round(bonus / gross * 10000) / 100 : 0 };
  });
  return { periods, members, total: { sales: sum((p) => p.sales), budget: sum((p) => p.budget), allocated: sum((p) => p.allocated), unallocated: sum((p) => p.unallocated), employerCost: sum((p) => p.employerCost), grossTotal: sum((p) => p.grossTotal) } };
}

// ---- storage (settings) and the year's figures ----------------------------------------------------------------
async function readAll(): Promise<Record<string, Scheme[]>> { try { return JSON.parse((await getConfig('bonus_schemes')) || '{}') ?? {}; } catch { return {}; } }
export async function listSchemes(tenantId: string): Promise<Scheme[]> { const a = (await readAll())[tenantId]; return Array.isArray(a) ? a : []; }
export async function saveScheme(tenantId: string, b: any): Promise<Result<{ scheme: Scheme }>> {
  const f = schemeFields(b); if (!f.ok) return f;
  const all = await readAll(), list = Array.isArray(all[tenantId]) ? all[tenantId] : [];
  const i = list.findIndex((x) => x.id === f.scheme.id);
  if (i >= 0) list[i] = f.scheme; else { if (list.length >= 30) return fail(400, 'Up to 30 scenarios — delete one first.'); list.push(f.scheme); }
  all[tenantId] = list; await setConfig('bonus_schemes', JSON.stringify(all));
  return { ok: true, scheme: f.scheme };
}
export async function deleteScheme(tenantId: string, id: string): Promise<Result<{ name: string }>> {
  const all = await readAll(), list = Array.isArray(all[tenantId]) ? all[tenantId] : [];
  const s = list.find((x) => x.id === id); if (!s) return fail(404, 'Scenario not found.');
  all[tenantId] = list.filter((x) => x.id !== id); await setConfig('bonus_schemes', JSON.stringify(all));
  return { ok: true, name: s.name };
}

const cache = new Map<string, { at: number; data: YearData }>();
/** One year's sales, job margins and payroll lists (kept a minute, so trying settings is quick). */
export async function yearData(tenantId: string, year: number): Promise<YearData> {
  const ck = `${tenantId}:${year}`, hit = cache.get(ck);
  if (hit && Date.now() - hit.at < 60_000) return hit.data;
  const sales: YearData['sales'] = {}, jobs: YearData['jobs'] = {}, pay: YearData['pay'] = {};
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db().from('fin_sales').select('period_month,producer,net,source,job_ref').eq('tenant_id', tenantId).eq('period_year', year).order('id').range(from, from + 999);
    if (error) throw error;
    for (const r of data ?? []) {
      const m = Number(r.period_month); if (!(m >= 1 && m <= 12)) continue;
      const c = saleChannel(r.producer, r); if (c === 'recharge') continue;
      const e = (sales[m] ??= { production: 0, trade: 0 }); e[c] = r2(e[c] + (Number(r.net) || 0));
    }
    if (!data || data.length < 1000) break;
  }
  for (const j of await listJobs(tenantId)) {
    if (j.period_year !== year || !/^Z/i.test(String(j.reference_key)) || !j.sales) continue;
    const m = Number(j.period_month); if (!(m >= 1 && m <= 12)) continue;
    const e = (jobs[m] ??= { sales: 0, direct: 0, n: 0 });
    e.sales = r2(e.sales + Number(j.sales)); e.direct = r2(e.direct + Number(j.totalCost) - Number(j.sums?.labour ?? 0)); e.n++;
  }
  const { data: loads, error } = await db().from('fin_payroll_loads').select('period_month,people').eq('tenant_id', tenantId).eq('period_year', year);
  if (error && !/fin_payroll_loads/.test(error.message ?? '')) throw error;
  for (let m = 1; m <= 12; m++) pay[m] = null;
  for (const l of loads ?? []) pay[Number(l.period_month)] = ((l.people as any[]) ?? []).map((p) => ({ key: String(p.key), name: String(p.name), gross: Number(p.gross) || 0 }));
  const data = { year, sales, jobs, pay };
  cache.set(ck, { at: Date.now(), data });
  return data;
}
/** The people on the payroll lists (to choose the members), with their group. */
export async function payrollPeople(tenantId: string): Promise<{ key: string; name: string; group: string }[]> {
  const { data, error } = await db().from('fin_payroll_people').select('name_key,name,grp').eq('tenant_id', tenantId).order('name');
  if (error) return [];
  return (data ?? []).map((r: any) => ({ key: r.name_key, name: r.name, group: r.grp }));
}
