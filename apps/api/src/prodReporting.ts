// Production time ▸ Reporting level: how much of each production worker's available time is logged, per month.
//   • Available = working days (Monday–Friday without Polish public holidays) × hours per day (8 by default, a setting),
//     from the day the worker's account was made, and in the current month only up to today.
//   • Logged = finished entries, by the day they started (Polish time). Split into: on jobs (Acemark: a Z job, the time
//     that reaches Job costs; WEM: an order) and not on a job (no task, or a task without a Z number).
//   • Not reported = available − logged (never below 0). Days without an entry = working days with nothing logged.
//   • Absence (Leave tab, migration 0126): approved leave and recorded sick days are taken out of the available time,
//     and the company's days off (leave_calendar) are not working days for anyone. A request still waiting counts as
//     available. Without the Leave tables nothing is taken out.
import { db } from './supabase';
import { getConfig, setConfig } from './store';
import { companyReady, local, prodCompanyMap, prodCompanyOf, type ProdCompany } from './prodTime';

export type Result<T = {}> = ({ ok: true } & T) | { ok: false; status: number; error: string };
const r1 = (n: number) => Math.round(n * 10) / 10;
const ymd = (d: Date) => d.toISOString().slice(0, 10);

// ---- the Polish working calendar ---------------------------------------------------------------------------
/** Easter Sunday (Gregorian, anonymous algorithm) as YYYY-MM-DD. */
export function easter(y: number): string {
  const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31), day = ((h + l - 7 * m + 114) % 31) + 1;
  return `${y}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}
const addDays = (day: string, n: number) => { const d = new Date(`${day}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return ymd(d); };
/** Polish public holidays of a year (those that can fall on a weekday). Wigilia (24 December) is free since 2025. */
export function plHolidays(y: number): Set<string> {
  const fixed = ['01-01', '01-06', '05-01', '05-03', '08-15', '11-01', '11-11', '12-25', '12-26', ...(y >= 2025 ? ['12-24'] : [])];
  const e = easter(y);
  return new Set([...fixed.map((md) => `${y}-${md}`), addDays(e, 1) /* Easter Monday */, addDays(e, 60) /* Corpus Christi */]);
}
/** Working days from `from` to `to` (both included, YYYY-MM-DD). */
export function workingDays(from: string, to: string): string[] {
  const out: string[] = []; const hol = new Map<number, Set<string>>();
  for (let d = from; d <= to; d = addDays(d, 1)) {
    const y = +d.slice(0, 4), wd = new Date(`${d}T12:00:00Z`).getUTCDay();
    if (wd === 0 || wd === 6) continue;
    if (!(hol.get(y) ?? hol.set(y, plHolidays(y)).get(y)!).has(d)) out.push(d);
  }
  return out;
}
const monthEnd = (ym: string) => { const d = new Date(Date.UTC(+ym.slice(0, 4), +ym.slice(5, 7), 0)); return ymd(d); };
/** "2026-06".."2026-11" → every month in between. */
export function monthsBetween(from: string, to: string): string[] {
  const out: string[] = []; let y = +from.slice(0, 4), m = +from.slice(5, 7);
  while (`${y}-${String(m).padStart(2, '0')}` <= to && out.length < 36) { out.push(`${y}-${String(m).padStart(2, '0')}`); if (++m > 12) { m = 1; y++; } }
  return out;
}

// ---- the report --------------------------------------------------------------------------------------------
export interface REntry { user_id: string | null; user_name?: string | null; started_at: string; ended_at: string | null; job_key: string | null; company?: string | null }
export interface RWorker { id: string; name: string; active: boolean; since: string | null; usual: boolean }   // usual = a production worker of this company
export interface Cell { available: number; days: number; logged: number; onJobs: number; offJobs: number; missing: number; pct: number | null; noEntryDays: string[]; leaveDays: number; sickDays: number }
export type Absence = Map<string, Map<string, 'leave' | 'sick'>>;   // worker → day → why away (approved leave / sick)
export interface Report { months: string[]; hoursPerDay: number; today: string; workers: { id: string; name: string; active: boolean; cells: Record<string, Cell | null> }[]; totals: Record<string, Cell> }
/** On a job: Acemark — a Z job (what reaches Job costs); WEM — any order. */
export const onJob = (e: Pick<REntry, 'job_key'>, company: ProdCompany) => !!e.job_key && (company === 'wem' || /^Z\.\d/i.test(e.job_key));

export function buildReport(entries: REntry[], workers: RWorker[], months: string[], today: string, hoursPerDay: number, company: ProdCompany, extra: { companyOff?: Set<string>; absent?: Absence } = {}): Report {
  const cOff = extra.companyOff ?? new Set<string>(), absent = extra.absent ?? new Map();
  const byWorker = new Map<string, Map<string, { logged: number; on: number }>>();   // worker → day → hours
  for (const e of entries) {
    if (!e.ended_at || !e.user_id) continue;
    const h = Math.max(0, (Date.parse(e.ended_at) - Date.parse(e.started_at)) / 3600000), day = local(e.started_at).date;
    const w = byWorker.get(e.user_id) ?? byWorker.set(e.user_id, new Map()).get(e.user_id)!;
    const s = w.get(day) ?? w.set(day, { logged: 0, on: 0 }).get(day)!;
    s.logged += h; if (onJob(e, company)) s.on += h;
  }
  const empty = (): Cell => ({ available: 0, days: 0, logged: 0, onJobs: 0, offJobs: 0, missing: 0, pct: null, noEntryDays: [], leaveDays: 0, sickDays: 0 });
  const totals: Record<string, Cell> = {}; for (const m of months) totals[m] = empty();
  const rows = workers.map((w) => {
    const days = byWorker.get(w.id) ?? new Map();
    const cells: Record<string, Cell | null> = {};
    for (const m of months) {
      const first = m + '-01', last = monthEnd(m);
      if (first > today) { cells[m] = null; continue; }
      const from = w.since && w.since > first ? w.since : first, to = last < today ? last : today;
      let logged = 0, on = 0;
      for (const [d, s] of days) if (d >= first && d <= last) { logged += s.logged; on += s.on; }
      // a worker who is no longer a production worker (or has left) shows only in months with time
      if (!w.usual && logged === 0) { cells[m] = null; continue; }
      const away = absent.get(w.id) ?? new Map();
      const wd0 = from <= to ? workingDays(from, to).filter((d) => !cOff.has(d)) : [], wd = wd0.filter((d) => !away.has(d));   // working days at work
      const leaveDays = wd0.filter((d) => away.get(d) === 'leave').length, sickDays = wd0.filter((d) => away.get(d) === 'sick').length;
      const c: Cell = { available: wd.length * hoursPerDay, days: wd.length, logged: r1(logged), onJobs: r1(on), offJobs: r1(logged - on), missing: 0, pct: null, noEntryDays: wd.filter((d) => !(days.get(d)?.logged > 0)), leaveDays, sickDays };
      c.missing = r1(Math.max(0, c.available - logged)); c.pct = c.available ? Math.round((logged / c.available) * 100) : null;
      cells[m] = c;
      const t = totals[m]; t.available += c.available; t.days += c.days; t.logged += logged; t.onJobs += on; t.offJobs += logged - on; t.missing += c.missing; t.leaveDays += leaveDays; t.sickDays += sickDays;
    }
    return { id: w.id, name: w.name, active: w.active, cells };
  }).filter((r) => Object.values(r.cells).some(Boolean)).sort((a, b) => a.name.localeCompare(b.name));
  for (const m of months) { const t = totals[m]; t.logged = r1(t.logged); t.onJobs = r1(t.onJobs); t.offJobs = r1(t.offJobs); t.missing = r1(t.missing); t.pct = t.available ? Math.round((t.logged / t.available) * 100) : null; }
  return { months, hoursPerDay, today, workers: rows, totals };
}

// ---- storage -----------------------------------------------------------------------------------------------
const HPD_KEY = 'prod_hours_per_day';
export async function getHoursPerDay(): Promise<number> { const v = Number(await getConfig(HPD_KEY)); return Number.isFinite(v) && v > 0 && v <= 24 ? v : 8; }
export async function setHoursPerDay(v: unknown): Promise<Result<{ hoursPerDay: number }>> {
  const n = Number(String(v ?? '').replace(',', '.'));
  if (!Number.isFinite(n) || n <= 0 || n > 24) return { ok: false, status: 400, error: 'Hours per day must be between 0 and 24.' };
  await setConfig(HPD_KEY, String(n)); return { ok: true, hoursPerDay: n };
}
/** The report for months `from`..`to` (YYYY-MM) of one company. */
export async function reportingLevel(tenantId: string, company: ProdCompany, from: string, to: string): Promise<Report> {
  const months = monthsBetween(from, to), today = local(new Date().toISOString()).date;
  const start = new Date(`${months[0]}-01T00:00:00Z`); start.setUTCDate(start.getUTCDate() - 1);   // a day either side: Polish midnight
  const end = new Date(`${monthEnd(months[months.length - 1])}T23:59:59Z`); end.setUTCDate(end.getUTCDate() + 1);
  const co = await companyReady();
  const entries: REntry[] = [];
  for (let i = 0; ; i += 1000) {
    let q = db().from('time_entries').select('user_id,user_name,started_at,ended_at,job_key' + (co ? ',company' : '')).eq('tenant_id', tenantId).gte('started_at', start.toISOString()).lte('started_at', end.toISOString());
    if (co) q = q.eq('company', company);
    const { data, error } = await q.order('started_at').range(i, i + 999);
    if (error) throw error; entries.push(...((data ?? []) as any[])); if ((data ?? []).length < 1000) break;
  }
  const [{ data: users, error }, coOf, hpd] = await Promise.all([db().from('app_users').select('id,name,email,role,active,created_at').eq('tenant_id', tenantId), prodCompanyMap(tenantId), getHoursPerDay()]);
  if (error) throw error;
  const logged = new Set(entries.map((e) => e.user_id));
  const workers: RWorker[] = (users ?? []).filter((u: any) => logged.has(u.id) || ((u.role === 'production' || u.role === 'production_lead') && u.active !== false && prodCompanyOf(coOf.get(u.id)) === company))
    .map((u: any) => ({ id: u.id, name: u.name || u.email, active: u.active !== false, since: u.created_at ? local(u.created_at).date : null,
      usual: (u.role === 'production' || u.role === 'production_lead') && u.active !== false && prodCompanyOf(coOf.get(u.id)) === company }));
  // leave and sick days (Leave tab) and the company's days off — none before migration 0126
  const companyOff = new Set<string>(), absent: Absence = new Map();
  try {
    const [cal, reqs] = await Promise.all([db().from('leave_calendar').select('day').eq('tenant_id', tenantId), db().from('leave_requests').select('user_id,type,date_from,date_to,status').eq('tenant_id', tenantId).in('status', ['approved', 'recorded']).lte('date_from', monthEnd(months[months.length - 1])).gte('date_to', months[0] + '-01')]);
    if (!cal.error) for (const c of cal.data ?? []) companyOff.add(String(c.day).slice(0, 10));
    if (!reqs.error) for (const r of reqs.data ?? []) {
      const m = absent.get(r.user_id) ?? absent.set(r.user_id, new Map()).get(r.user_id)!;
      for (const d of workingDays(String(r.date_from).slice(0, 10), String(r.date_to).slice(0, 10))) if (r.type === 'sick' || !m.has(d)) m.set(d, r.type === 'sick' ? 'sick' : 'leave');
    }
  } catch { /* before migration 0126 */ }
  return buildReport(entries, workers, months, today, hpd, company, { companyOff, absent });
}
