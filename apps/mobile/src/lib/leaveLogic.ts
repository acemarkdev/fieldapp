// Urlopy on the phone (LeaveScreen): the pure helpers, tested in leaveLogic.test.ts. The rules themselves (allowance,
// limits, approvals) are on the office server (apps/api/src/leave.ts); the phone counts the working days only to show
// them while a range is picked — the server counts again when the request is sent.

export const iso = (y: number, m: number, d: number) => `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
export const dPL = (d: string | null | undefined) => (d ? `${d.slice(8, 10)}.${d.slice(5, 7)}.${d.slice(0, 4)}` : '');
export const spanPL = (a: string, b: string) => (a === b ? dPL(a) : `${dPL(a)} – ${dPL(b)}`);
const wd = (d: string) => new Date(`${d}T12:00:00Z`).getUTCDay();
export const isWeekend = (d: string) => wd(d) === 0 || wd(d) === 6;
/** Working days from a to b (both included): not a weekend, not in `off` (public holidays and company days off). */
export function workDays(a: string, b: string, off: Set<string>): number {
  if (!a || !b || b < a) return 0;
  let n = 0;
  for (let d = new Date(`${a}T12:00:00Z`), i = 0; d.toISOString().slice(0, 10) <= b && i < 800; d.setUTCDate(d.getUTCDate() + 1), i++) {
    const k = d.toISOString().slice(0, 10); if (!isWeekend(k) && !off.has(k)) n++;
  }
  return n;
}
/** The weeks of a month for the calendar, Monday first; null = an empty cell. */
export function monthGrid(y: number, m: number): (string | null)[][] {
  const first = (wd(iso(y, m, 1)) + 6) % 7, n = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const cells: (string | null)[] = [...Array(first).fill(null), ...Array.from({ length: n }, (_, i) => iso(y, m, i + 1))];
  while (cells.length % 7) cells.push(null);
  const out: (string | null)[][] = []; for (let i = 0; i < cells.length; i += 7) out.push(cells.slice(i, i + 7)); return out;
}
export const MONTHS_PL = ['styczeń', 'luty', 'marzec', 'kwiecień', 'maj', 'czerwiec', 'lipiec', 'sierpień', 'wrzesień', 'październik', 'listopad', 'grudzień'];
/** Tapping days in the calendar: the first tap starts a range, the second ends it (an earlier day starts again). */
export function pickDay(range: { a: string | null; b: string | null }, day: string): { a: string | null; b: string | null } {
  if (!range.a || range.b) return { a: day, b: null };
  return day < range.a ? { a: day, b: null } : { a: range.a, b: day };
}
export const STATUS_PL: Record<string, [string, string, string]> = {
  submitted: ['Czeka na akceptację', '#fef3e2', '#b45309'], approved: ['Zatwierdzony', '#e7f6ec', '#15803d'], rejected: ['Odrzucony', '#fee4e2', '#b42318'],
  cancelled: ['Anulowany', '#ecebf6', '#6b6786'], recorded: ['Zgłoszone', '#e0f2fe', '#0369a1'],
};
const PL_ERR: Record<string, string> = {
  'Choose the type of leave.': 'Wybierz rodzaj urlopu.', 'Enter the dates.': 'Wybierz daty.', 'The last day is before the first.': 'Ostatni dzień jest przed pierwszym.',
  'There is no working day in these dates.': 'W tych dniach nie ma dnia roboczego.', 'These dates overlap another request.': 'Te dni pokrywają się z innym wnioskiem.',
  'Choose the reason for the occasional leave.': 'Wybierz powód urlopu okolicznościowego.', 'Child care days need a child under 14 — ask HR to note it.': 'Opieka nad dzieckiem wymaga dziecka do 14 lat — poproś kadry o wpis.',
  'No manager is set for this person — ask HR.': 'Nie masz ustawionego przełożonego — poproś kadry.', 'You are not set up for leave yet — ask HR.': 'Nie masz jeszcze ustawionego urlopu — poproś kadry.',
  'This person is not set up for leave — ask HR.': 'Nie masz ustawionego urlopu — poproś kadry.', 'This request has already been decided.': 'Ten wniosek został już rozpatrzony.',
  'This request is for someone else to approve.': 'Ten wniosek zatwierdza ktoś inny.', 'You cannot approve your own request.': 'Nie możesz zatwierdzić własnego wniosku.',
  'Only a request still waiting can be cancelled — ask HR for an approved one.': 'Anulować można tylko wniosek oczekujący — zatwierdzony anulują kadry.',
  'Leave needs migration 0126 first.': 'Urlopy nie są jeszcze włączone na serwerze.', 'A request can cover at most two calendar years.': 'Wniosek może obejmować najwyżej dwa lata.',
};
/** The server's message in Polish: the fixed ones from the list, the limits ("… 2 day(s) a year — 1 left in 2027.") rebuilt. */
export function plError(m: unknown): string {
  const s = String(m ?? ''); if (PL_ERR[s]) return PL_ERR[s];
  let x = /^Not enough annual leave in (\d{4}): (-?[\d.]+) day\(s\) left\.$/.exec(s); if (x) return `Za mało urlopu wypoczynkowego w ${x[1]}: zostało ${x[2]} dni.`;
  x = /^(.+): (\d+) day\(s\) a year — (\d+) left in (\d{4})\.$/.exec(s); if (x) return `${x[1]}: ${x[2]} dni w roku — w ${x[4]} zostało ${x[3]}.`;
  x = /^(.+): (\d+) day\(s\) at most\.$/.exec(s); if (x) return `${x[1]}: najwyżej ${x[2]} dni.`;
  return s;
}
/** "1 dzień", "2 dni", "5 dni" */
export const daysPL = (n: number) => `${String(n).replace('.', ',')} ${n === 1 ? 'dzień' : 'dni'}`;
