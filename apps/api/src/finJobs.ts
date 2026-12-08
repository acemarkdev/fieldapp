// Fin&Ops ▸ Job costs — the Excel sheet "Koszty": profit & loss per job order.
// A job has cost lines of a kind; the job row shows the sum per kind (the sheet's columns), then
//   total cost = all kinds added up · profit = sales − total cost · profitability = profit ÷ sales.
// Labour is hours × rate. A locked job is read-only for everyone until an admin unlocks it.
import { db } from './supabase';
import { getConfig, setConfig } from './store';
import { colReady } from './schemaReady';

export const JOB_KINDS = ['material', 'panels', 'glass', 'extras', 'painting', 'transport', 'customs', 'labour'] as const;
export type JobKind = (typeof JOB_KINDS)[number];
export const JOB_KIND_LABEL: Record<JobKind, string> = {
  material: 'Material Cost (RW)', panels: 'Other cost — panels', glass: 'Glass (info only)', extras: 'Other extras',
  painting: 'Painting', transport: 'Transport', customs: 'Customs clearance', labour: 'Labour',
};
export const DEFAULT_LABOUR_RATE = 45;

// ---- pure rules --------------------------------------------------------------------------------
const clean = (v: unknown) => String(v ?? '').replace(/\s+/g, ' ').trim();
const round2 = (n: number) => Math.round(n * 100) / 100;
/** "Z.102 panele" → "Z.102PANELE": what makes a job unique. */
export const referenceKey = (ref: unknown) => clean(ref).replace(/\s/g, '').toUpperCase();
/** Numbers as typed or pasted from Excel: "16 839,40", "3,434.36", "1234.5", "" → null. */
export function parseMoney(v: unknown): number | null {
  if (typeof v === 'number') return Number.isFinite(v) ? round2(v) : null;
  let s = String(v ?? '').replace(/[\s ]|zł|PLN/gi, '');
  if (!s || s === '-') return null;
  if (s.includes(',') && s.includes('.')) s = s.lastIndexOf(',') > s.lastIndexOf('.') ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
  else s = s.replace(',', '.');
  const n = Number(s);
  return Number.isFinite(n) ? round2(n) : null;
}
const PL_MONTHS = ['stycz', 'lut', 'marz', 'kwie', 'maj', 'czerw', 'lip', 'sierp', 'wrze', 'paźdz', 'listop', 'grud'];
const EN_MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
/** "Wrzesień " / "September" / 9 → 9. */
export function parseMonth(v: unknown): number | null {
  const s = clean(v).toLowerCase();
  if (!s) return null;
  if (/^\d{1,2}$/.test(s)) { const n = +s; return n >= 1 && n <= 12 ? n : null; }
  const i = PL_MONTHS.findIndex((m) => s.startsWith(m)); if (i >= 0) return i + 1;
  const j = EN_MONTHS.findIndex((m) => s.startsWith(m)); return j >= 0 ? j + 1 : null;
}
/** A cost line's amount: labour with hours = hours × rate; everything else = the amount entered. */
export function itemAmount(kind: string, amount: unknown, hours: unknown, rate: unknown): number {
  const h = parseMoney(hours), r = parseMoney(rate);
  if (kind === 'labour' && h !== null && r !== null) return round2(h * r);
  return parseMoney(amount) ?? 0;
}
/** Kinds shown on a job but not counted in its total cost: the glass is issued to the job on the RW from Subiekt
 *  (Material Cost), so the glass invoices from monday are there for information only. */
export const INFO_ONLY_KINDS: readonly string[] = ['glass'];
export interface JobSummary { sums: Record<JobKind, number>; hours: number; totalCost: number; profit: number | null; margin: number | null; materialPct: number | null; labourPct: number | null; items: number; counts: Record<JobKind, number> }
export function summarizeJob(sales: number | null, items: { kind: string; amount: number | string | null; hours?: number | string | null; excluded?: boolean | null }[]): JobSummary {
  const sums = Object.fromEntries(JOB_KINDS.map((k) => [k, 0])) as Record<JobKind, number>;
  const counts = Object.fromEntries(JOB_KINDS.map((k) => [k, 0])) as Record<JobKind, number>; // cost lines per kind
  let hours = 0;
  for (const it of items) {
    if (!(JOB_KINDS as readonly string[]).includes(it.kind) || it.excluded) continue;   // an excluded line (see setJobItemExcluded) counts nowhere
    sums[it.kind as JobKind] = round2(sums[it.kind as JobKind] + (Number(it.amount) || 0));
    counts[it.kind as JobKind]++;
    if (it.kind === 'labour') hours = round2(hours + (Number(it.hours) || 0));
  }
  const totalCost = round2(JOB_KINDS.reduce((s, k) => s + (INFO_ONLY_KINDS.includes(k) ? 0 : sums[k]), 0));
  const hasSales = sales !== null && sales !== undefined && Number(sales) !== 0;
  const profit = sales === null || sales === undefined ? null : round2(Number(sales) - totalCost);
  const pct = (n: number) => (hasSales ? Math.round((n / Number(sales)) * 10000) / 10000 : null);
  return { sums, hours, totalCost, profit, margin: hasSales && profit !== null ? pct(profit) : null, materialPct: pct(sums.material), labourPct: pct(sums.labour), items: items.length, counts };
}

// ---- storage -----------------------------------------------------------------------------------
async function selectAll(table: string, cols: string, tenantId: string): Promise<any[]> {
  const out: any[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db().from(table).select(cols).eq('tenant_id', tenantId).order('id').range(from, from + 999);
    if (error) throw error;
    out.push(...(data ?? []));
    if (!data || data.length < 1000) break;
  }
  return out;
}
const num = (v: any) => (v === null || v === undefined ? null : Number(v));
const jobOut = (j: any) => ({ ...j, sales: num(j.sales) });
const itemOut = (i: any) => ({ ...i, amount: Number(i.amount) || 0, hours: num(i.hours), rate: num(i.rate) });

export async function getLabourRate(): Promise<number> {
  const v = parseMoney(await getConfig('fin_labour_rate'));
  return v !== null && v > 0 ? v : DEFAULT_LABOUR_RATE;
}
export async function setLabourRate(rate: number): Promise<void> { await setConfig('fin_labour_rate', String(rate)); }

/** Net invoiced per job on the Sales tab (fin_sales), by job key. */
async function invoicedByJob(tenantId: string): Promise<Map<string, { net: number; count: number }>> {
  const m = new Map<string, { net: number; count: number }>();
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db().from('fin_sales').select('job_key,net').eq('tenant_id', tenantId).order('id').range(from, from + 999);
    if (error) throw error;
    for (const r of data ?? []) { if (!r.job_key) continue; const e = m.get(r.job_key) ?? { net: 0, count: 0 }; e.net = round2(e.net + (Number(r.net) || 0)); e.count++; m.set(r.job_key, e); }
    if (!data || data.length < 1000) break;
  }
  return m;
}
/** A job's sales: the sum of its sales invoices when it has any — unless the job is locked, in which
 *  case the stored figure stands (it was frozen when the job was locked). */
export function effectiveSales(job: { sales: any; locked: boolean }, inv: { net: number; count: number } | undefined): { sales: number | null; salesSource: 'invoices' | 'typed' | 'locked'; salesTyped: number | null; salesInvoiced: number | null; salesInvoices: number } {
  const typed = num(job.sales), invoiced = inv ? inv.net : null, n = inv ? inv.count : 0;
  if (job.locked) return { sales: typed, salesSource: 'locked', salesTyped: typed, salesInvoiced: invoiced, salesInvoices: n };
  if (inv && inv.count > 0) return { sales: inv.net, salesSource: 'invoices', salesTyped: typed, salesInvoiced: invoiced, salesInvoices: n };
  return { sales: typed, salesSource: 'typed', salesTyped: typed, salesInvoiced: null, salesInvoices: 0 };
}

/** Production time logged on a job, added on top of its labour: hours, and hours × each worker's rate. */
export function withLogged(sum: JobSummary, sales: number | null, logged: { hours: number; cost: number; unrated: number } | undefined) {
  if (!logged || (!logged.hours && !logged.cost)) return { ...sum, loggedHours: 0, loggedCost: 0, loggedUnrated: 0 };
  const sums = { ...sum.sums, labour: round2(sum.sums.labour + logged.cost) };
  const totalCost = round2(sum.totalCost + logged.cost);
  const hasSales = sales !== null && sales !== undefined && Number(sales) !== 0;
  const profit = sales === null || sales === undefined ? null : round2(Number(sales) - totalCost);
  const pct = (n: number) => (hasSales ? Math.round((n / Number(sales)) * 10000) / 10000 : null);
  return { ...sum, sums, hours: round2(sum.hours + logged.hours), totalCost, profit, margin: hasSales && profit !== null ? pct(profit) : null, labourPct: pct(sums.labour),
    loggedHours: logged.hours, loggedCost: logged.cost, loggedUnrated: logged.unrated };
}
/** Logged labour per job; a locked job only counts time started before it was locked. */
async function logged(tenantId: string, jobs: any[]) {
  const cutoff = new Map<string, string>(); for (const j of jobs) if (j.locked && j.locked_at) cutoff.set(j.reference_key, j.locked_at);
  const { loggedLabour } = await import('./prodTime');
  return loggedLabour(tenantId, cutoff);
}
export async function listJobs(tenantId: string): Promise<any[]> {
  const [jobs, items, inv] = await Promise.all([selectAll('fin_jobs', '*', tenantId), selectAll('fin_job_items', 'job_id,kind,amount,hours' + ((await colReady('fin_job_items', 'excluded')) ? ',excluded' : ''), tenantId), invoicedByJob(tenantId)]);
  const by = new Map<string, any[]>();
  for (const it of items) { const a = by.get(it.job_id); if (a) a.push(it); else by.set(it.job_id, [it]); }
  const lg = await logged(tenantId, jobs);
  return jobs.map((j) => { const e = effectiveSales(j, inv.get(j.reference_key)); return { ...jobOut(j), ...e, ...withLogged(summarizeJob(e.sales, by.get(j.id) ?? []), e.sales, lg.get(j.reference_key)) }; });
}
export async function getJob(tenantId: string, id: string): Promise<{ job: any; items: any[] } | null> {
  const { data: j, error } = await db().from('fin_jobs').select('*').eq('tenant_id', tenantId).eq('id', id).maybeSingle();
  if (error) throw error;
  if (!j) return null;
  const it = await db().from('fin_job_items').select('*').eq('job_id', id).order('created_at');
  if (it.error) throw it.error;
  const items = (it.data ?? []).map(itemOut);
  const e = effectiveSales(j, (await invoicedByJob(tenantId)).get(j.reference_key));
  const lg = await logged(tenantId, [j]);
  return { job: { ...jobOut(j), ...e, ...withLogged(summarizeJob(e.sales, items), e.sales, lg.get(j.reference_key)) }, items };
}

export type Result<T = {}> = ({ ok: true } & T) | { ok: false; status: number; error: string };
const fail = (status: number, error: string): Result<any> => ({ ok: false, status, error });

function jobFields(b: any): Result<{ fields: Record<string, any> }> {
  const reference = clean(b.reference);
  if (!reference) return fail(400, 'Enter the job reference (e.g. Z.373).');
  const year = b.period_year === '' || b.period_year == null ? null : Number(b.period_year);
  const month = b.period_month === '' || b.period_month == null ? null : parseMonth(b.period_month);
  if (year !== null && (!Number.isInteger(year) || year < 2000 || year > 2100)) return fail(400, 'Year looks wrong.');
  return { ok: true, fields: { reference: reference.slice(0, 80), reference_key: referenceKey(reference).slice(0, 80), customer: clean(b.customer).slice(0, 120) || null, period_year: year, period_month: month, ...(b.sales === undefined ? {} : { sales: parseMoney(b.sales) }), note: clean(b.note).slice(0, 1000) || null } };
}
export async function createJob(tenantId: string, by: string, b: any): Promise<Result<{ id: string }>> {
  const f = jobFields(b); if (!f.ok) return f;
  const dup = await db().from('fin_jobs').select('id').eq('tenant_id', tenantId).eq('reference_key', f.fields.reference_key).maybeSingle();
  if (dup.data) return fail(409, `Job ${f.fields.reference} already exists.`);
  const { data, error } = await db().from('fin_jobs').insert({ tenant_id: tenantId, created_by: by, ...f.fields }).select('id').single();
  if (error) throw error;
  return { ok: true, id: data.id };
}
async function editableJob(tenantId: string, id: string): Promise<Result<{ job: any }>> {
  const { data: j, error } = await db().from('fin_jobs').select('id,reference,reference_key,locked').eq('tenant_id', tenantId).eq('id', id).maybeSingle();
  if (error) throw error;
  if (!j) return fail(404, 'Job not found.');
  if (j.locked) return fail(409, `Job ${j.reference} is locked — an admin has to unlock it before it can be changed.`);
  return { ok: true, job: j };
}
export async function updateJob(tenantId: string, id: string, b: any): Promise<Result> {
  const e = await editableJob(tenantId, id); if (!e.ok) return e;
  const f = jobFields(b); if (!f.ok) return f;
  if (f.fields.reference_key !== e.job.reference_key) {
    const dup = await db().from('fin_jobs').select('id').eq('tenant_id', tenantId).eq('reference_key', f.fields.reference_key).maybeSingle();
    if (dup.data) return fail(409, `Job ${f.fields.reference} already exists.`);
  }
  const { error } = await db().from('fin_jobs').update({ ...f.fields, updated_at: new Date().toISOString() }).eq('id', id);
  if (error) throw error;
  return { ok: true };
}
export async function deleteJob(tenantId: string, id: string): Promise<Result<{ reference: string }>> {
  const e = await editableJob(tenantId, id); if (!e.ok) return e;
  const { error } = await db().from('fin_jobs').delete().eq('id', id);
  if (error) throw error;
  return { ok: true, reference: e.job.reference };
}
/** Admin clean-up: remove many job cost records at once (their cost lines go with them). Locked jobs
 *  are removed too — only an admin can call this, and the screen says how many are locked first. */
export async function deleteJobs(tenantId: string, ids: string[]): Promise<{ deleted: number; references: string[] }> {
  const uniq = [...new Set(ids.map(String).filter((x) => /^[0-9a-f-]{36}$/i.test(x)))];
  const references: string[] = [];
  for (let i = 0; i < uniq.length; i += 100) {
    const { data, error } = await db().from('fin_jobs').delete().eq('tenant_id', tenantId).in('id', uniq.slice(i, i + 100)).select('reference');
    if (error) throw error;
    for (const r of data ?? []) references.push((r as any).reference);
  }
  return { deleted: references.length, references };
}
export async function setJobLock(tenantId: string, id: string, locked: boolean, by: string): Promise<Result<{ reference: string }>> {
  // Locking freezes the job as it stands: if its sales come from invoices, that sum is stored now,
  // so invoices added later can't move a locked job's result.
  const freeze: Record<string, any> = {};
  if (locked) {
    const cur = await db().from('fin_jobs').select('reference_key,locked').eq('tenant_id', tenantId).eq('id', id).maybeSingle();
    if (cur.error) throw cur.error;
    const inv = cur.data && !cur.data.locked ? (await invoicedByJob(tenantId)).get(cur.data.reference_key) : undefined;
    if (inv && inv.count > 0) freeze.sales = inv.net;
  }
  const { data, error } = await db().from('fin_jobs').update({ ...freeze, locked, locked_by: locked ? by : null, locked_at: locked ? new Date().toISOString() : null }).eq('tenant_id', tenantId).eq('id', id).select('reference').maybeSingle();
  if (error) throw error;
  if (!data) return fail(404, 'Job not found.');
  return { ok: true, reference: data.reference };
}

function itemFields(b: any): Result<{ fields: Record<string, any> }> {
  const kind = String(b.kind ?? '');
  if (!(JOB_KINDS as readonly string[]).includes(kind)) return fail(400, 'Choose the type of cost.');
  const hours = kind === 'labour' ? parseMoney(b.hours) : null, rate = kind === 'labour' ? parseMoney(b.rate) : null;
  if (kind === 'labour' && (hours === null) !== (rate === null)) return fail(400, 'Labour needs both hours and a rate.');
  if (kind !== 'labour' && parseMoney(b.amount) === null) return fail(400, 'Enter the amount.');
  if (kind === 'labour' && hours === null && parseMoney(b.amount) === null) return fail(400, 'Enter the hours and the rate.');
  const date = clean(b.item_date);
  return { ok: true, fields: { kind, amount: itemAmount(kind, b.amount, hours, rate), hours, rate, invoice_no: clean(b.invoice_no).slice(0, 80) || null, supplier: clean(b.supplier).slice(0, 120) || null, item_date: /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : null, note: clean(b.note).slice(0, 500) || null } };
}
export async function addJobItem(tenantId: string, jobId: string, by: string, b: any): Promise<Result<{ id: string; reference: string }>> {
  const e = await editableJob(tenantId, jobId); if (!e.ok) return e;
  const f = itemFields(b); if (!f.ok) return f;
  const { data, error } = await db().from('fin_job_items').insert({ tenant_id: tenantId, job_id: jobId, created_by: by, ...f.fields }).select('id').single();
  if (error) throw error;
  return { ok: true, id: data.id, reference: e.job.reference };
}
async function itemJob(tenantId: string, itemId: string): Promise<Result<{ job: any }>> {
  const { data, error } = await db().from('fin_job_items').select('*').eq('tenant_id', tenantId).eq('id', itemId).maybeSingle();
  if (error) throw error;
  if (!data) return fail(404, 'Cost line not found.');
  if ((data as any).source === 'subiekt') return fail(409, 'This cost line comes from Subiekt (RW) — change it there; the next sync brings the change.');
  return editableJob(tenantId, data.job_id);
}
export async function updateJobItem(tenantId: string, itemId: string, b: any): Promise<Result<{ reference: string }>> {
  const e = await itemJob(tenantId, itemId); if (!e.ok) return e;
  const f = itemFields(b); if (!f.ok) return f;
  const { error } = await db().from('fin_job_items').update({ ...f.fields, updated_at: new Date().toISOString() }).eq('id', itemId);
  if (error) throw error;
  return { ok: true, reference: e.job.reference };
}
/** Exclude a line booked from a monday invoice from the job's costs, or include it again — e.g. a glass invoice whose
 *  glass also reached the job on the RW from Subiekt. The line stays (crossed out); the costs sync keeps the flag. */
export async function setJobItemExcluded(tenantId: string, itemId: string, excluded: boolean, by: string, note: unknown): Promise<Result<{ reference: string }>> {
  if (!(await colReady('fin_job_items', 'excluded'))) return fail(409, 'Excluding a cost line needs migration 0125 first.');
  const cur = await db().from('fin_job_items').select('source,kind').eq('tenant_id', tenantId).eq('id', itemId).maybeSingle();
  if (cur.error) throw cur.error;
  // Transport is typed by hand only (migration 0129): a monday transport line is never counted again
  if (!excluded && (cur.data as any)?.source === 'monday' && (cur.data as any)?.kind === 'transport') return fail(409, 'Transport is typed by hand in Job costs — a monday transport line is not counted.');
  if (cur.data && (cur.data as any).source !== 'monday') return fail(409, 'Only a line booked from a monday invoice can be excluded — a typed line can be changed or deleted.');
  const e = await itemJob(tenantId, itemId); if (!e.ok) return e;
  const n = String(note ?? '').replace(/\s+/g, ' ').trim().slice(0, 300);
  const { error } = await db().from('fin_job_items').update(excluded ? { excluded: true, excluded_by: by, excluded_at: new Date().toISOString(), excluded_note: n || null } : { excluded: false, excluded_by: null, excluded_at: null, excluded_note: null }).eq('id', itemId);
  if (error) throw error;
  return { ok: true, reference: e.job.reference };
}
export async function deleteJobItem(tenantId: string, itemId: string): Promise<Result<{ reference: string }>> {
  const e = await itemJob(tenantId, itemId); if (!e.ok) return e;
  const { error } = await db().from('fin_job_items').delete().eq('id', itemId);
  if (error) throw error;
  return { ok: true, reference: e.job.reference };
}

// ---- typing straight into the grid ---------------------------------------------------------------
// A grid cell is the total of one kind of cost for a job. With no cost line of that kind the typed
// value becomes one; with exactly one, that line is changed (or removed when the cell is cleared);
// with several the cell can't say which line is meant, so the job window has to be used.
export type CellField = 'amount' | 'hours';
export interface CellLine { id: string; amount: number | null; hours: number | null; rate: number | null }
export type CellPlan =
  | { op: 'none' }
  | { op: 'insert'; fields: { amount: number; hours: number | null; rate: number | null } }
  | { op: 'update'; id: string; fields: { amount?: number; hours?: number | null; rate?: number | null } }
  | { op: 'delete'; id: string }
  | { op: 'error'; error: string };
export function planCellEdit(kind: string, field: CellField, lines: CellLine[], value: unknown, defaultRate: number): CellPlan {
  if (!(JOB_KINDS as readonly string[]).includes(kind) || (field === 'hours' && kind !== 'labour')) return { op: 'error', error: 'Unknown column.' };
  // material comes from Subiekt (RW documents); by hand it is added in the job window only
  if (kind === 'material') return { op: 'error', error: 'Material Cost (RW) is not typed in the grid — open the job to add or change it.' };
  const raw = String(value ?? '').trim();
  const v = parseMoney(value);
  if (raw && raw !== '-' && v === null) return { op: 'error', error: 'That is not a number.' };
  if (field === 'hours' && v !== null && v < 0) return { op: 'error', error: 'Hours cannot be negative.' };
  if (lines.length > 1) return { op: 'error', error: 'This job has several cost lines of this kind — open the job to change them.' };
  const val = v === null || v === 0 ? null : v; // an empty cell or 0 clears it
  const L = lines[0];
  if (!L) {
    if (val === null) return { op: 'none' };
    if (field === 'hours') return { op: 'insert', fields: { amount: round2(val * defaultRate), hours: val, rate: defaultRate } };
    return { op: 'insert', fields: { amount: val, hours: null, rate: null } };
  }
  const amount = Number(L.amount) || 0, hours = L.hours === null ? null : Number(L.hours) || null, rate = L.rate === null ? null : Number(L.rate);
  if (field === 'hours') {
    if (val === null) return amount ? { op: 'update', id: L.id, fields: { hours: null, rate: null } } : { op: 'delete', id: L.id };
    if (rate !== null) return { op: 'update', id: L.id, fields: { hours: val, amount: round2(val * rate) } };            // keeps the rate
    if (amount) return { op: 'update', id: L.id, fields: { hours: val, rate: round2(amount / val) } };                    // keeps the cost
    return { op: 'update', id: L.id, fields: { hours: val, rate: defaultRate, amount: round2(val * defaultRate) } };
  }
  if (val === null) return kind === 'labour' && hours ? { op: 'update', id: L.id, fields: { amount: 0, rate: null } } : { op: 'delete', id: L.id };
  if (kind === 'labour') return { op: 'update', id: L.id, fields: { amount: val, rate: hours ? round2(val / hours) : null } }; // keeps the hours
  return { op: 'update', id: L.id, fields: { amount: val } };
}
/** Apply one grid cell and return the job's fresh row (same shape as the list). */
export async function setJobCell(tenantId: string, jobId: string, by: string, b: any): Promise<Result<{ reference: string; job: any; changed: boolean }>> {
  const e = await editableJob(tenantId, jobId); if (!e.ok) return e;
  const kind = String(b?.kind ?? ''), field: CellField = b?.field === 'hours' ? 'hours' : 'amount';
  const cur0 = await db().from('fin_job_items').select('*').eq('tenant_id', tenantId).eq('job_id', jobId).eq('kind', kind);
  const cur = { ...cur0, data: (cur0.data ?? []).filter((l: any) => !l.excluded) };   // the grid shows the counted lines only
  if (cur.error) throw cur.error;
  if ((cur.data ?? []).some((l: any) => l.source === 'subiekt')) return fail(409, 'Material Cost (RW) of this job comes from Subiekt — change the RW document there.');
  if (kind === 'labour') { const lg = await logged(tenantId, [e.job]); if ((lg.get(e.job.reference_key)?.hours ?? 0) > 0) return fail(409, 'This job has production time logged — add or change other labour in the job window.'); }
  const plan = planCellEdit(kind, field, (cur.data ?? []) as CellLine[], b?.value, await getLabourRate());
  if (plan.op === 'error') return fail(400, plan.error);
  if (plan.op === 'insert') { const r = await db().from('fin_job_items').insert({ tenant_id: tenantId, job_id: jobId, created_by: by, kind, ...plan.fields, note: 'Entered in the grid' }); if (r.error) throw r.error; }
  if (plan.op === 'update') { const r = await db().from('fin_job_items').update({ ...plan.fields, updated_at: new Date().toISOString() }).eq('id', plan.id); if (r.error) throw r.error; }
  if (plan.op === 'delete') { const r = await db().from('fin_job_items').delete().eq('id', plan.id); if (r.error) throw r.error; }
  const fresh = await getJob(tenantId, jobId);
  return { ok: true, reference: e.job.reference, job: fresh?.job ?? null, changed: plan.op !== 'none' };
}

// ---- one-off import of the Excel sheet (rows pasted in the app, already split into fields) -------
export interface ImportRow { reference: string; month?: unknown; year?: unknown; customer?: unknown; sales?: unknown; hours?: unknown; costs?: Partial<Record<JobKind, unknown>> }
/** One pasted row → the job and its cost lines. Labour with hours keeps the sheet's cost: rate = cost ÷ hours. */
export function importRowToJob(r: ImportRow): { job: Record<string, any>; items: Record<string, any>[] } | null {
  const reference = clean(r.reference);
  if (!reference) return null;
  const year = parseMoney(r.year);
  const items: Record<string, any>[] = [];
  for (const k of JOB_KINDS) {
    const amt = parseMoney(r.costs?.[k]);
    if (k === 'labour') {
      const h = parseMoney(r.hours);
      if (!amt && !h) continue;
      const rate = h && amt ? round2(amt / h) : null;
      items.push({ kind: k, amount: amt ?? 0, hours: h && amt ? h : (h ?? null), rate, note: 'Imported from Excel' });
    } else if (amt) items.push({ kind: k, amount: amt, hours: null, rate: null, note: 'Imported from Excel' });
  }
  return { job: { reference: reference.slice(0, 80), reference_key: referenceKey(reference).slice(0, 80), customer: clean(r.customer).slice(0, 120) || null, period_year: year && Number.isInteger(year) && year >= 2000 && year <= 2100 ? year : null, period_month: parseMonth(r.month), sales: parseMoney(r.sales) }, items };
}
export async function importJobs(tenantId: string, by: string, rows: ImportRow[]): Promise<{ added: number; skipped: string[]; items: number }> {
  const existing = new Set((await selectAll('fin_jobs', 'id,reference_key', tenantId)).map((j) => j.reference_key));
  let added = 0, itemCount = 0; const skipped: string[] = [];
  for (const r of rows) {
    const x = importRowToJob(r);
    if (!x) continue;
    if (existing.has(x.job.reference_key)) { skipped.push(x.job.reference); continue; }
    existing.add(x.job.reference_key);
    const ins = await db().from('fin_jobs').insert({ tenant_id: tenantId, created_by: by, ...x.job }).select('id').single();
    if (ins.error) throw ins.error;
    if (x.items.length) {
      const it = await db().from('fin_job_items').insert(x.items.map((i) => ({ tenant_id: tenantId, job_id: ins.data.id, created_by: by, ...i })));
      if (it.error) throw it.error;
      itemCount += x.items.length;
    }
    added++;
  }
  return { added, skipped, items: itemCount };
}
