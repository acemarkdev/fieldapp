// Leave (urlopy) under Polish law — WEM and Acemark staff on employment contracts (leave_employees.company; ACE
// Scaffolding later, under UK law). Both companies share the rules and the company days off.
//   • Annual leave (urlop wypoczynkowy): 20 days with under 10 years of service, 26 days from 10 years — the years
//     include education (HR enters the years at the employment start). The year in which someone reaches 10 years
//     gives 26. Someone who starts during the year gets the months left of it (1/12 a month, rounded up to a day).
//     Unused days carry over and should be used by 30 September of the next year (shown, not enforced).
//   • On demand (na żądanie): up to 4 days a year, out of the annual leave.
//   • Child care (art. 188): 2 days a year, with a child under 14. Force majeure (art. 148¹): 2 days. Carer (art. 173¹):
//     5 days, unpaid. Occasional: 2 days (own wedding, birth of a child, death of spouse / child / parent) or 1 day
//     (child's wedding, death of a sibling, grandparent, parent-in-law…). Unpaid: no limit. Other: HR decides.
//   • Sick leave (L4) is recorded, not approved, and counts in no balance.
//   • Days are working days: Monday–Friday without public holidays and the company's days off (leave_calendar).
//   • A request goes to the employee's manager; a board member's to any board member, himself included.
import { db } from './supabase';
import { plHolidays } from './prodReporting';
import { sendPush, appSeenByUser } from './push';

export type Result<T = {}> = ({ ok: true } & T) | { ok: false; status: number; error: string };
const fail = (status: number, error: string): Result<any> => ({ ok: false, status, error });
const clean = (v: unknown) => String(v ?? '').replace(/\s+/g, ' ').trim();
const r1 = (n: number) => Math.round(n * 10) / 10;

export const LEAVE_TYPES = ['annual', 'on_demand', 'child_care', 'force_majeure', 'carer', 'occasional', 'unpaid', 'sick', 'other'] as const;
export type LeaveType = typeof LEAVE_TYPES[number];
export const TYPE_LABEL: Record<LeaveType, string> = { annual: 'Urlop wypoczynkowy', on_demand: 'Urlop na żądanie', child_care: 'Opieka nad dzieckiem (art. 188)', force_majeure: 'Siła wyższa (art. 148¹)',
  carer: 'Urlop opiekuńczy (art. 173¹)', occasional: 'Urlop okolicznościowy', unpaid: 'Urlop bezpłatny', sick: 'Zwolnienie lekarskie (L4)', other: 'Inne' };
/** Days a year per type (null = no yearly limit). Annual and on demand share the annual allowance. */
export const YEAR_LIMIT: Partial<Record<LeaveType, number>> = { on_demand: 4, child_care: 2, force_majeure: 2, carer: 5 };
export const EVENTS: Record<string, { label: string; days: number }> = {
  own_wedding: { label: 'Ślub pracownika', days: 2 }, birth: { label: 'Narodziny dziecka', days: 2 }, death_close: { label: 'Zgon małżonka, dziecka, rodzica, ojczyma lub macochy', days: 2 },
  child_wedding: { label: 'Ślub dziecka', days: 1 }, death_other: { label: 'Zgon rodzeństwa, teściów, dziadków lub innej osoby na utrzymaniu', days: 1 },
};
/** Counted against the annual allowance. */
export const FROM_ANNUAL = (t: string) => t === 'annual' || t === 'on_demand';

// ---- the working calendar ----------------------------------------------------------------------------------------
const addDays = (day: string, n: number) => { const d = new Date(`${day}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
export const isDay = (v: unknown) => /^\d{4}-\d{2}-\d{2}$/.test(String(v ?? '')) && !Number.isNaN(Date.parse(String(v)));
/** The working days from `from` to `to` (both included): Monday–Friday, without public holidays and company days off. */
export function workDays(from: string, to: string, companyOff: Set<string>): string[] {
  const out: string[] = []; const hol = new Map<number, Set<string>>();
  for (let d = from, n = 0; d <= to && n < 800; d = addDays(d, 1), n++) {
    const y = +d.slice(0, 4), wd = new Date(`${d}T12:00:00Z`).getUTCDay();
    if (wd === 0 || wd === 6 || companyOff.has(d)) continue;
    if (!(hol.get(y) ?? hol.set(y, plHolidays(y)).get(y)!).has(d)) out.push(d);
  }
  return out;
}
/** The days off of a year (weekends excluded): public holidays and company days off — for the date pickers. */
export function daysOff(year: number, companyOff: Set<string>): string[] {
  return [...new Set([...plHolidays(year), ...[...companyOff].filter((d) => +d.slice(0, 4) === year)])].filter((d) => { const wd = new Date(`${d}T12:00:00Z`).getUTCDay(); return wd !== 0 && wd !== 6; }).sort();
}

// ---- the annual allowance ----------------------------------------------------------------------------------------
export interface Employee { user_id: string; name?: string; manager_id: string | null; is_board: boolean; employment_start: string | null; service_years: number; children_u14: boolean; allowance_override: number | null; active: boolean }
/** Years of service on a day: the years at the employment start + the time since. */
export const serviceAt = (e: Pick<Employee, 'employment_start' | 'service_years'>, day: string) =>
  Number(e.service_years || 0) + (e.employment_start && day >= e.employment_start ? (Date.parse(day) - Date.parse(e.employment_start)) / (365.25 * 86400000) : 0);
/** The annual allowance of a year: 20 or 26 days (26 when 10 years are reached in the year), pro rata in the starting year. */
export function annualAllowance(e: Employee, year: number): { days: number; base: number; prorata: boolean } {
  if (e.allowance_override != null) return { days: e.allowance_override, base: e.allowance_override, prorata: false };
  const base = serviceAt(e, `${year}-12-31`) >= 10 ? 26 : 20;
  if (e.employment_start && +e.employment_start.slice(0, 4) === year) { const months = 13 - +e.employment_start.slice(5, 7); return { days: Math.ceil((base * months) / 12), base, prorata: true }; }
  if (e.employment_start && +e.employment_start.slice(0, 4) > year) return { days: 0, base, prorata: true };
  return { days: base, base, prorata: false };
}

// ---- balances ------------------------------------------------------------------------------------------------------
export interface Req { id: string; user_id: string; type: string; date_from: string; date_to: string; days: number; status: string; event?: string | null }
export const ACTIVE = (s: string) => s === 'submitted' || s === 'approved' || s === 'recorded';
/** The working days of a request that fall in a year. */
export const daysInYear = (r: Pick<Req, 'date_from' | 'date_to'>, year: number, off: Set<string>) => {
  const a = r.date_from > `${year}-01-01` ? r.date_from : `${year}-01-01`, b = r.date_to < `${year}-12-31` ? r.date_to : `${year}-12-31`;
  return a <= b ? workDays(a, b, off).length : 0;
};
export interface Balance {
  year: number; workingDays: number; allowance: number; base: number; prorata: boolean; carryover: number; usedBefore: number;
  approved: number; pending: number; remaining: number; carryLeft: number; onDemand: number; sick: number;
  byType: Record<string, { approved: number; pending: number; limit: number | null }>;
}
export function balance(e: Employee, year: number, reqs: Req[], bal: { carryover: number; used_before: number } | null, off: Set<string>): Balance {
  const al = annualAllowance(e, year), carryover = Number(bal?.carryover ?? 0), usedBefore = Number(bal?.used_before ?? 0);
  const byType: Balance['byType'] = {};
  for (const t of LEAVE_TYPES) byType[t] = { approved: 0, pending: 0, limit: t === 'child_care' && !e.children_u14 ? 0 : YEAR_LIMIT[t] ?? null };
  let approved = 0, pending = 0, sick = 0, beforeSep = 0;
  for (const r of reqs) {
    if (r.user_id !== e.user_id || !ACTIVE(r.status)) continue;
    const d = daysInYear(r, year, off); if (!d) continue;
    const t = byType[r.type] ?? (byType[r.type] = { approved: 0, pending: 0, limit: null });
    if (r.status === 'submitted') t.pending += d; else t.approved += d;
    if (r.type === 'sick') sick += d;
    if (FROM_ANNUAL(r.type)) { if (r.status === 'submitted') pending += d; else approved += d; if (r.status !== 'submitted') beforeSep += daysInYear({ date_from: r.date_from, date_to: r.date_to < `${year}-09-30` ? r.date_to : `${year}-09-30` }, year, off); }
  }
  return { year, workingDays: workDays(`${year}-01-01`, `${year}-12-31`, off).length, allowance: al.days, base: al.base, prorata: al.prorata, carryover, usedBefore,
    approved, pending, remaining: r1(al.days + carryover - usedBefore - approved - pending), carryLeft: r1(Math.max(0, carryover - usedBefore - beforeSep)),
    onDemand: byType.on_demand.approved + byType.on_demand.pending, sick, byType };
}

// ---- a new request -----------------------------------------------------------------------------------------------
export interface NewReq { type: LeaveType; date_from: string; date_to: string; days: number; event: string | null; comment: string | null; status: 'submitted' | 'recorded'; approver_id: string | null }
/** Checks a request against the calendar, the limits and the balance; null approver = any board member. */
export type BalOf = (year: number) => { carryover: number; used_before: number } | null;
export function requestFields(b: any, e: Employee, reqs: Req[], balOf: BalOf, off: Set<string>, byHr = false): Result<{ req: NewReq }> {
  const type = clean(b?.type) as LeaveType;
  if (!LEAVE_TYPES.includes(type)) return fail(400, 'Choose the type of leave.');
  if (type === 'other' && !byHr) return fail(400, 'This type is entered by HR.');
  const from = clean(b?.date_from), to = clean(b?.date_to) || from;
  if (!isDay(from) || !isDay(to)) return fail(400, 'Enter the dates.');
  if (to < from) return fail(400, 'The last day is before the first.');
  if (+to.slice(0, 4) - +from.slice(0, 4) > 1) return fail(400, 'A request can cover at most two calendar years.');
  if (!e.active) return fail(400, 'This person is not set up for leave — ask HR.');
  if (setupMissing(e) && type !== 'sick' && !byHr) return fail(400, 'You are not set up for leave yet — ask HR.');   // added in bulk, waiting for HR's data
  const days = workDays(from, to, off).length;
  if (!days && type !== 'sick') return fail(400, 'There is no working day in these dates.');
  if (reqs.some((r) => r.user_id === e.user_id && ACTIVE(r.status) && r.date_from <= to && r.date_to >= from)) return fail(409, 'These dates overlap another request.');
  let event: string | null = null;
  if (type === 'occasional') { event = clean(b?.event); const ev = EVENTS[event]; if (!ev) return fail(400, 'Choose the reason for the occasional leave.'); if (days > ev.days) return fail(400, `${ev.label}: ${ev.days} day(s) at most.`); }
  // the limits, year by year (a request over New Year counts in both)
  for (const y of [...new Set([+from.slice(0, 4), +to.slice(0, 4)])]) {
    const inY = daysInYear({ date_from: from, date_to: to }, y, off); if (!inY) continue;
    const B = balance(e, y, reqs, balOf(y), off);
    const lim = B.byType[type]?.limit;
    if (type === 'child_care' && !e.children_u14) return fail(400, 'Child care days need a child under 14 — ask HR to note it.');
    if (lim != null) { const used = B.byType[type].approved + B.byType[type].pending; if (used + inY > lim) return fail(400, `${TYPE_LABEL[type]}: ${lim} day(s) a year — ${Math.max(0, lim - used)} left in ${y}.`); }
    if (FROM_ANNUAL(type) && inY > B.remaining && !byHr) return fail(400, `Not enough annual leave in ${y}: ${B.remaining} day(s) left.`);
  }
  if (!e.is_board && !e.manager_id && type !== 'sick') return fail(400, 'No manager is set for this person — ask HR.');
  return { ok: true, req: { type, date_from: from, date_to: to, days, event, comment: clean(b?.comment).slice(0, 500) || null, status: type === 'sick' ? 'recorded' : 'submitted', approver_id: e.is_board ? null : e.manager_id } };
}
/** Who may approve: the request's approver; for a board member's request any board member (himself too); HR. */
export const canDecide = (r: { approver_id: string | null; user_id: string }, actorId: string, actorIsBoard: boolean, isHr: boolean) =>
  isHr || (r.approver_id ? r.approver_id === actorId : actorIsBoard);

// ---- storage -------------------------------------------------------------------------------------------------------
async function all<T = any>(table: string, cols: string, tenantId: string, f?: (q: any) => any): Promise<T[]> {
  const out: T[] = [];
  for (let i = 0; ; i += 1000) { let q = db().from(table).select(cols).eq('tenant_id', tenantId); if (f) q = f(q); const { data, error } = await q.range(i, i + 999); if (error) throw error; out.push(...((data ?? []) as T[])); if ((data ?? []).length < 1000) break; }
  return out;
}
const empOut = (r: any): Employee => ({ ...r, service_years: Number(r.service_years || 0), allowance_override: r.allowance_override == null ? null : Number(r.allowance_override) });
export async function companyOff(tenantId: string): Promise<Set<string>> { return new Set((await all<any>('leave_calendar', 'day', tenantId)).map((r) => String(r.day).slice(0, 10))); }

/** hrScope: what HR the actor is — 'all' (admin), one company (Acemark Finance → Acemark, Logistics → WEM), or none. */
export interface Actor { id: string; name: string; isHr: boolean; hrEdit: boolean; hrScope?: 'all' | 'wem' | 'acemark' | null; supCompany?: 'acemark' | 'wem' | null }
/** The production manager sees and decides the leave of the production staff (production workers, team leaders,
 *  warehouse) of his company (app_users.prod_company; none = Acemark) — not their set-up, and not his own leave. */
export const SUP_ROLES = ['production', 'production_lead', 'warehouse'];
const coOf = (v: unknown): 'acemark' | 'wem' => (String(v ?? '').toLowerCase() === 'wem' ? 'wem' : 'acemark');
export const supOver = (a: Actor, u: { id: string; role?: string | null; prod_company?: string | null } | null | undefined) =>
  !!a.supCompany && !!u && u.id !== a.id && SUP_ROLES.includes(String(u.role)) && coOf(u.prod_company) === a.supCompany;
/** Make the actor a production manager over his company's production staff (role production_manager). */
export async function withSupervisor(a: Actor, role: string): Promise<Actor> {
  if (role !== 'production_manager') return a;
  const { data, error } = await db().from('app_users').select('prod_company').eq('id', a.id).maybeSingle();
  return { ...a, supCompany: error ? 'acemark' : coOf((data as any)?.prod_company) };
}
async function supOverUser(tenantId: string, a: Actor, userId: string): Promise<boolean> {
  if (!a.supCompany) return false;
  const { data, error } = await db().from('app_users').select('id,role,prod_company').eq('tenant_id', tenantId).eq('id', userId).maybeSingle();
  if (error) return false; return supOver(a, data as any);
}
/** The leave HR of a role: admin — everyone; Acemark Finance — Acemark staff; Logistics — WEM staff. */
export const hrScopeOf = (role: string): 'all' | 'wem' | 'acemark' | null => role === 'admin' ? 'all' : role === 'acemark_finance' ? 'acemark' : role === 'logistics' ? 'wem' : null;
export const actorFor = (u: { id: string; name: string; role: string }): Actor => { const sc = hrScopeOf(u.role); return { id: u.id, name: u.name, isHr: !!sc, hrEdit: !!sc, hrScope: sc }; };
/** HR over this person: admin over everyone; a company's HR over that company's staff, but not over their own leave
 *  (their own requests go to their manager like anyone's). */
export const hrOver = (a: Actor, e: { user_id: string; company?: string | null } | null | undefined) =>
  !!a.hrEdit && !!e && (a.hrScope === 'all' || a.hrScope == null ? true : (e.company || 'wem') === a.hrScope && e.user_id !== a.id);
async function empCompany(tenantId: string, userId: string): Promise<{ user_id: string; company: string } | null> {
  const { data, error } = await db().from('leave_employees').select('user_id,company').eq('tenant_id', tenantId).eq('user_id', userId).maybeSingle();
  if (error) throw error; return data as any;
}
/** May the actor change this person's set-up (an existing person, or a new one into `company`)? */
export async function hrMayManage(tenantId: string, a: Actor, userId: string, company?: string | null): Promise<boolean> {
  if (!a.hrEdit) return false; if (a.hrScope === 'all' || a.hrScope == null) return true;
  const e = await empCompany(tenantId, userId);
  if (e && !hrOver(a, e)) return false;
  if (company && company !== a.hrScope) return false;
  return userId !== a.id;
}
/** Everything the Leave screen needs for this person and year. HR (admin: everyone; a company's HR: that company's staff)
 *  sees all of them; anyone else: their own leave and the people whose requests they approve — direct reports, and for a
 *  board member the other board members. */
export async function leaveView(tenantId: string, actor: Actor, year: number) {
  const [emps, bals, reqs, cal, users] = await Promise.all([all<any>('leave_employees', '*', tenantId), all<any>('leave_balances', '*', tenantId), all<any>('leave_requests', '*', tenantId, (q) => q.order('date_from', { ascending: false })),
    all<any>('leave_calendar', 'day,note', tenantId), all<any>('app_users', 'id,name,email,role,active,prod_company', tenantId)]);
  const seen = actor.isHr ? await appSeenByUser(tenantId).catch(() => new Map()) : new Map();
  const off = new Set(cal.map((c) => String(c.day).slice(0, 10))), name = new Map(users.map((u) => [u.id, u.name || u.email]));
  const E = emps.map(empOut).map((e) => ({ ...e, name: name.get(e.user_id) ?? '?' })), byUser = new Map(E.map((e) => [e.user_id, e]));
  const balOf = (uid: string, y: number) => bals.find((b) => b.user_id === uid && b.year === y) ?? null;
  const R: (Req & any)[] = reqs.map((r) => ({ ...r, days: Number(r.days), name: name.get(r.user_id) ?? '?', approver: r.approver_id ? name.get(r.approver_id) ?? '?' : 'Board' }));
  const me = byUser.get(actor.id) ?? null, meBoard = !!me?.is_board;
  const userBy = new Map(users.map((u) => [u.id, u]));
  const hr = (uid: string) => hrOver(actor, byUser.get(uid)), sup = (uid: string) => !!byUser.get(uid) && supOver(actor, userBy.get(uid));
  const team = E.filter((e) => hr(e.user_id) || sup(e.user_id) || e.manager_id === actor.id || (meBoard && e.is_board));
  const stats = (e: Employee) => ({ user_id: e.user_id, name: (e as any).name, manager: e.manager_id ? name.get(e.manager_id) ?? '?' : null, is_board: e.is_board, active: e.active, ...balance(e, year, R, balOf(e.user_id, year), off) });
  return {
    year, types: LEAVE_TYPES.map((t) => ({ key: t, label: TYPE_LABEL[t], limit: YEAR_LIMIT[t] ?? null })), events: Object.entries(EVENTS).map(([k, v]) => ({ key: k, ...v })),
    daysOff: [year - 1, year, year + 1].flatMap((y) => daysOff(y, off)), companyDays: cal.map((c) => ({ day: String(c.day).slice(0, 10), note: c.note })),
    me: me ? { employee: me, balance: stats(me), lastYear: balance(me, year - 1, R, balOf(me.user_id, year - 1), off) } : null,
    myRequests: R.filter((r) => r.user_id === actor.id),
    toApprove: R.filter((r) => r.status === 'submitted' && canDecide(r, actor.id, meBoard, hr(r.user_id) || sup(r.user_id)) && (hr(r.user_id) || sup(r.user_id) || r.user_id !== actor.id || meBoard)),
    team: team.map(stats), teamRequests: R.filter((r) => team.some((e) => e.user_id === r.user_id)),
    isHr: actor.isHr, hrEdit: actor.hrEdit, hrScope: actor.hrScope ?? (actor.isHr ? 'all' : null), isManager: team.length > 0,
    employees: actor.isHr ? E.filter((e) => hr(e.user_id)).map((e) => ({ ...e, app: seen.get(e.user_id) ?? null, balances: bals.filter((b) => b.user_id === e.user_id).map((b) => ({ year: b.year, carryover: Number(b.carryover), used_before: Number(b.used_before) })) })) : [],
    users: actor.isHr ? users.filter((u) => u.active !== false).map((u) => ({ id: u.id, name: u.name || u.email, role: u.role })) : [],
  };
}
async function loadFor(tenantId: string, userId: string) {
  const [e, reqs, bals, off] = await Promise.all([db().from('leave_employees').select('*').eq('tenant_id', tenantId).eq('user_id', userId).maybeSingle(), all<Req>('leave_requests', 'id,user_id,type,date_from,date_to,days,status,event', tenantId, (q) => q.eq('user_id', userId)),
    all<any>('leave_balances', '*', tenantId, (q) => q.eq('user_id', userId)), companyOff(tenantId)]);
  if (e.error) throw e.error;
  const balOf: BalOf = (y) => { const b = bals.find((x) => x.year === y); return b ? { carryover: Number(b.carryover), used_before: Number(b.used_before) } : null; };
  return { emp: e.data ? empOut(e.data) : null, reqs: reqs.map((r) => ({ ...r, days: Number(r.days) })), balOf, off };
}
/** A request by the employee, or by HR for someone (HR may also enter "other" and go over the balance). */
export async function addRequest(tenantId: string, actor: Actor, b: any): Promise<Result<{ id: string; status: string }>> {
  const uid = actor.hrEdit && b?.user_id ? String(b.user_id) : actor.id;
  const L = await loadFor(tenantId, uid);
  if (!L.emp) return fail(400, uid === actor.id ? 'You are not set up for leave yet — ask HR.' : 'This person is not set up for leave.');
  const byHr = uid !== actor.id && hrOver(actor, L.emp as any);
  if (uid !== actor.id && !byHr) return fail(403, 'This person is not in your company.');
  const f = requestFields(b, L.emp, L.reqs, L.balOf, L.off, byHr); if (!f.ok) return f;
  const { data, error } = await db().from('leave_requests').insert({ tenant_id: tenantId, user_id: uid, ...f.req, created_by: actor.name }).select('id,status').single();
  if (error) throw error;
  await notifyNew(tenantId, uid, L.emp, f.req);
  return { ok: true, id: data.id, status: data.status };
}
export async function decideRequest(tenantId: string, actor: Actor, id: string, approve: boolean, note: unknown): Promise<Result<{ user_id: string }>> {
  const { data: r, error } = await db().from('leave_requests').select('*').eq('tenant_id', tenantId).eq('id', id).maybeSingle();
  if (error) throw error; if (!r) return fail(404, 'Request not found.');
  if (r.status !== 'submitted') return fail(409, 'This request has already been decided.');
  const me = await db().from('leave_employees').select('is_board').eq('tenant_id', tenantId).eq('user_id', actor.id).maybeSingle();
  if (me.error) throw me.error;
  const hr = hrOver(actor, await empCompany(tenantId, r.user_id)) || await supOverUser(tenantId, actor, r.user_id);
  if (!canDecide(r, actor.id, !!me.data?.is_board, hr)) return fail(403, 'This request is for someone else to approve.');
  if (r.user_id === actor.id && !me.data?.is_board && !hr) return fail(403, 'You cannot approve your own request.');
  const { error: e2 } = await db().from('leave_requests').update({ status: approve ? 'approved' : 'rejected', decided_by: actor.name, decided_at: new Date().toISOString(), decision_note: clean(note).slice(0, 300) || null }).eq('id', id).eq('status', 'submitted');
  if (e2) throw e2;
  const n = clean(note);
  await sendPush(tenantId, [r.user_id], { title: approve ? 'Urlop zatwierdzony' : 'Wniosek urlopowy odrzucony', body: leaveLine(r) + (n ? ' — ' + n : '') + ' (' + actor.name + ')', data: { screen: 'leave' } });
  return { ok: true, user_id: r.user_id };
}
/** The employee cancels a request still waiting; HR can cancel any (e.g. approved leave not taken). */
export async function cancelRequest(tenantId: string, actor: Actor, id: string): Promise<Result> {
  const { data: r, error } = await db().from('leave_requests').select('user_id,status').eq('tenant_id', tenantId).eq('id', id).maybeSingle();
  if (error) throw error; if (!r) return fail(404, 'Request not found.');
  const hr = hrOver(actor, await empCompany(tenantId, r.user_id));
  if (!hr && (r.user_id !== actor.id || (r.status !== 'submitted' && r.status !== 'recorded'))) return fail(403, 'Only a request still waiting can be cancelled — ask HR for an approved one.');
  if (r.status === 'cancelled' || r.status === 'rejected') return fail(409, 'This request is no longer active.');
  const { error: e2 } = await db().from('leave_requests').update({ status: 'cancelled', decided_by: actor.name, decided_at: new Date().toISOString() }).eq('id', id);
  if (e2) throw e2; return { ok: true };
}
// ---- push notifications (best effort: a failed push never fails the request) --------------------------------------
/** "Urlop wypoczynkowy · 05.05.2027 – 07.05.2027 (3 dni)" */
export function leaveLine(r: { type: string; date_from: string; date_to: string; days: number | string }): string {
  const d = (x: string) => String(x).slice(8, 10) + '.' + String(x).slice(5, 7) + '.' + String(x).slice(0, 4), n = Number(r.days);
  return (TYPE_LABEL[r.type as LeaveType] ?? r.type) + ' · ' + (r.date_from === r.date_to ? d(r.date_from) : d(r.date_from) + ' – ' + d(r.date_to)) + ' (' + String(n).replace('.', ',') + ' ' + (n === 1 ? 'dzień' : 'dni') + ')';
}
async function notifyNew(tenantId: string, uid: string, e: Employee, q: NewReq): Promise<void> {
  try {
    const u = await db().from('app_users').select('name,email,role,prod_company').eq('id', uid).maybeSingle();
    const who = (u.data as any)?.name || (u.data as any)?.email || '';
    let to: (string | null)[] = [q.approver_id];
    if (q.status === 'recorded') to = [e.manager_id];   // sick leave: the manager is told, nothing to approve
    else if (!q.approver_id) { const b = await db().from('leave_employees').select('user_id').eq('tenant_id', tenantId).eq('is_board', true).eq('active', true); to = (b.data ?? []).map((x: any) => x.user_id).filter((x: string) => x !== uid); }
    // the production manager of a production worker's company is told too (he can decide the request)
    if (SUP_ROLES.includes(String((u.data as any)?.role))) { const pm = await db().from('app_users').select('id,prod_company').eq('tenant_id', tenantId).eq('role', 'production_manager').eq('active', true); to = to.concat(((pm.data ?? []) as any[]).filter((x) => coOf(x.prod_company) === coOf((u.data as any)?.prod_company) && x.id !== uid).map((x) => x.id)); }
    await sendPush(tenantId, to, q.status === 'recorded' ? { title: 'Zgłoszone L4', body: who + ': ' + leaveLine(q), data: { screen: 'leave' } } : { title: 'Nowy wniosek urlopowy', body: who + ': ' + leaveLine(q), data: { screen: 'leave' } });
  } catch (err: any) { console.error('[leave push]', err?.message ?? err); }
}
// ---- HR set-up -----------------------------------------------------------------------------------------------------
export async function saveEmployee(tenantId: string, userId: string, b: any): Promise<Result> {
  const start = clean(b?.employment_start);
  if (start && !isDay(start)) return fail(400, 'The employment start date looks wrong.');
  const sy = Number(String(b?.service_years ?? 0).replace(',', '.')); if (!Number.isFinite(sy) || sy < 0 || sy > 60) return fail(400, 'Years of service: 0–60.');
  const ov = clean(b?.allowance_override) === '' ? null : Number(b.allowance_override); if (ov !== null && (!Number.isInteger(ov) || ov < 0 || ov > 60)) return fail(400, 'Allowance: whole days, 0–60.');
  const mgr = clean(b?.manager_id) || null; if (mgr === userId) return fail(400, 'A person cannot be their own manager.');
  const co = clean(b?.company); if (co && !(LEAVE_COMPANIES as readonly string[]).includes(co)) return fail(400, 'Choose the company.');
  const { error } = await db().from('leave_employees').upsert({ tenant_id: tenantId, user_id: userId, ...(co ? { company: co } : {}), manager_id: mgr, is_board: b?.is_board === true, employment_start: start || null, service_years: sy,
    children_u14: b?.children_u14 === true, allowance_override: ov, active: b?.active !== false, note: clean(b?.note).slice(0, 300) || null, updated_at: new Date().toISOString() }, { onConflict: 'user_id' });
  if (error) throw error; return { ok: true };
}
export const LEAVE_COMPANIES = ['wem', 'acemark'] as const;
export type LeaveCompany = typeof LEAVE_COMPANIES[number];
/** Who a bulk add takes: WEM — the users set to WEM (app_users.prod_company); Acemark — the users with an employee ID
 *  (Users ▸ Employee ID, P0001…) who are not set to WEM. */
export const bulkPick = (company: LeaveCompany, u: { active?: boolean | null; prod_company?: string | null; employee_id?: string | null }) =>
  u.active !== false && (company === 'wem' ? u.prod_company === 'wem' : u.prod_company !== 'wem' && !!String(u.employee_id ?? '').trim());
/** Adds every active worker of the company not yet on the list, with an empty set-up for HR to fill in later (no start
 *  date, no manager). Until the start date is entered they can only record sick leave. */
export async function addAllOf(tenantId: string, company: LeaveCompany): Promise<Result<{ added: number }>> {
  const [users, emps] = await Promise.all([all<any>('app_users', company === 'wem' ? 'id,active,prod_company' : 'id,active,prod_company,employee_id', tenantId), all<any>('leave_employees', 'user_id', tenantId)]);
  const have = new Set(emps.map((e) => e.user_id));
  const rows = users.filter((u) => bulkPick(company, u) && !have.has(u.id)).map((u) => ({ tenant_id: tenantId, user_id: u.id, company, active: true }));
  if (rows.length) { const { error } = await db().from('leave_employees').insert(rows); if (error) throw error; }
  return { ok: true, added: rows.length };
}
/** The set-up still waits for HR: no employment start and no allowance set by hand. */
export const setupMissing = (e: Pick<Employee, 'employment_start' | 'allowance_override'>) => !e.employment_start && e.allowance_override == null;
export async function saveBalance(tenantId: string, by: string, userId: string, b: any): Promise<Result> {
  const year = Number(b?.year), num = (v: unknown) => Number(String(v ?? 0).replace(',', '.'));
  const carry = num(b?.carryover), used = num(b?.used_before);
  if (!Number.isInteger(year) || year < 2020 || year > 2100) return fail(400, 'Choose the year.');
  if (![carry, used].every((n) => Number.isFinite(n) && n >= 0 && n <= 200)) return fail(400, 'Days: 0–200.');
  const { error } = await db().from('leave_balances').upsert({ tenant_id: tenantId, user_id: userId, year, carryover: r1(carry), used_before: r1(used), updated_by: by, updated_at: new Date().toISOString() }, { onConflict: 'tenant_id,user_id,year' });
  if (error) throw error; return { ok: true };
}
export async function setCompanyDay(tenantId: string, b: any): Promise<Result> {
  const day = clean(b?.day); if (!isDay(day)) return fail(400, 'Choose the day.');
  if (b?.off === false) { const { error } = await db().from('leave_calendar').delete().eq('tenant_id', tenantId).eq('day', day); if (error) throw error; return { ok: true }; }
  const { error } = await db().from('leave_calendar').upsert({ tenant_id: tenantId, day, note: clean(b?.note).slice(0, 120) || null }, { onConflict: 'tenant_id,day' });
  if (error) throw error; return { ok: true };
}

/** HR ▸ Employees: a short message to the phones of the chosen employees (all of them when none are chosen) — only people
 *  on the leave list this HR person manages. Says how many phones got it and who has no notifications on the phone. */
export const NOTE_MAX = 300;
export async function notifyEmployees(tenantId: string, a: Actor, b: any): Promise<Result<{ people: number; phones: number; without: string[] }>> {
  const text = clean(b?.text), title = clean(b?.title) || 'Wiadomość z biura';
  if (!text) return fail(400, 'Write the message.');
  if (text.length > NOTE_MAX) return fail(400, 'The message is too long (300 characters at most).');
  const [emps, users, toks] = await Promise.all([all<any>('leave_employees', 'user_id,company,active', tenantId), all<any>('app_users', 'id,name,email', tenantId),
    db().from('push_tokens').select('user_id').eq('tenant_id', tenantId)]);
  const want = Array.isArray(b?.user_ids) ? new Set((b.user_ids as unknown[]).map(String)) : null;
  const to = emps.filter((e) => e.active !== false && hrOver(a, e) && (!want || !want.size || want.has(e.user_id))).map((e) => e.user_id as string);
  if (!to.length) return fail(400, 'Choose the people.');
  const withPhone = new Set(((toks as any).data ?? []).map((t: any) => t.user_id)), name = new Map(users.map((u) => [u.id, u.name || u.email]));
  const phones = await sendPush(tenantId, to, { title: title.slice(0, 60), body: text, data: { screen: 'message' } });
  return { ok: true, people: to.length, phones, without: to.filter((u) => !withPhone.has(u)).map((u) => String(name.get(u) ?? '?')) };
}
