// Run: npx tsx apps/api/src/prodReporting.test.ts
import { easter, plHolidays, workingDays, monthsBetween, buildReport, onJob, type REntry, type RWorker } from './prodReporting';

let fail = 0;
const ok = (name: string, cond: boolean, got?: unknown) => { if (!cond) { fail++; console.error('✗ ' + name, got === undefined ? '' : JSON.stringify(got)); } };

// the calendar
ok('Easter', easter(2026) === '2026-04-05' && easter(2025) === '2025-04-20' && easter(2027) === '2027-03-28', [easter(2026), easter(2025), easter(2027)]);
const h26 = plHolidays(2026);
ok('holidays 2026: Easter Monday, Corpus Christi, 11 November, Wigilia', h26.has('2026-04-06') && h26.has('2026-06-04') && h26.has('2026-11-11') && h26.has('2026-12-24'));
ok('Wigilia only from 2025', !plHolidays(2024).has('2024-12-24') && plHolidays(2025).has('2025-12-24'));
ok('November 2026: 20 working days (11 Nov off)', workingDays('2026-11-01', '2026-11-30').length === 20, workingDays('2026-11-01', '2026-11-30').length);
ok('December 2026: 21 working days (24–25 Dec off)', workingDays('2026-12-01', '2026-12-31').length === 21, workingDays('2026-12-01', '2026-12-31').length);
ok('June 2026: 21 working days (Corpus Christi off)', workingDays('2026-06-01', '2026-06-30').length === 21, workingDays('2026-06-01', '2026-06-30').length);
ok('months between', monthsBetween('2026-11', '2027-02').join(' ') === '2026-11 2026-12 2027-01 2027-02');

// on a job
ok('on a job: Acemark Z job only; WEM any order', onJob({ job_key: 'Z.394' }, 'acemark') && !onJob({ job_key: 'HALA' }, 'acemark') && !onJob({ job_key: null }, 'acemark') && onJob({ job_key: 'WEM-2026-001' }, 'wem'));

// the report: November 2026, today 18 Nov (12 working days so far: 2–6, 9–10, 12–13, 16–18)
const E = (user: string, day: string, from: string, hours: number, job: string | null): REntry => {
  const s = new Date(`${day}T${from}:00+01:00`); return { user_id: user, started_at: s.toISOString(), ended_at: new Date(s.getTime() + hours * 3600000).toISOString(), job_key: job, company: 'acemark' };
};
const workers: RWorker[] = [
  { id: 'a', name: 'Adam', active: true, since: '2025-01-01', usual: true },
  { id: 'b', name: 'Basia', active: true, since: '2026-11-16', usual: true },        // joined on 16 Nov
  { id: 'c', name: 'Cezary', active: true, since: '2025-01-01', usual: true },      // logged nothing
  { id: 'x', name: 'Ex worker', active: false, since: '2024-01-01', usual: false }, // not a production worker any more
];
const entries = [E('a', '2026-11-02', '07:00', 6, 'Z.394'), E('a', '2026-11-02', '13:00', 2, null), E('a', '2026-11-03', '07:00', 8, 'HALA'),
  { ...E('a', '2026-11-04', '07:00', 4, 'Z.394'), ended_at: null },     // running: not counted
  E('b', '2026-11-16', '06:30', 8, 'Z.400')];
const R = buildReport(entries, workers, ['2026-10', '2026-11', '2026-12'], '2026-11-18', 8, 'acemark');
const a = R.workers.find((w) => w.id === 'a')!.cells['2026-11']!;
ok('available up to today', a.days === 12 && a.available === 96, a);
ok('logged, on Z jobs, not on a job', a.logged === 16 && a.onJobs === 6 && a.offJobs === 10 && a.missing === 80 && a.pct === 17, a);
ok('days without an entry', a.noEntryDays.length === 10 && a.noEntryDays[0] === '2026-11-04' && !a.noEntryDays.includes('2026-11-11'), a.noEntryDays);
const b = R.workers.find((w) => w.id === 'b')!.cells['2026-11']!;
ok('a new worker counts from the day the account was made', b.days === 3 && b.available === 24 && b.logged === 8 && b.pct === 33, b);
ok('nothing logged: 0%', R.workers.find((w) => w.id === 'c')!.cells['2026-11']!.pct === 0);
ok('a month still to come is empty', R.workers.find((w) => w.id === 'a')!.cells['2026-12'] === null);
ok('a former worker with no time is left out', !R.workers.some((w) => w.id === 'x'));
const oct = R.workers.find((w) => w.id === 'b')!.cells['2026-10'];
ok('a month before the account: no days', oct !== null && oct!.days === 0 && oct!.pct === null, oct);
ok('totals', R.totals['2026-11'].available === 96 + 24 + 96 && R.totals['2026-11'].logged === 24 && R.totals['2026-11'].pct === 11, R.totals['2026-11']);

// leave and sick days (Leave tab) and a company day off are taken out of the available time
{
  const away = new Map([['a', new Map<string, 'leave' | 'sick'>([['2026-11-04', 'leave'], ['2026-11-05', 'leave'], ['2026-11-06', 'sick']])]]);
  const R2 = buildReport(entries, workers, ['2026-11'], '2026-11-18', 8, 'acemark', { companyOff: new Set(['2026-11-10']), absent: away });
  const a2 = R2.workers.find((w) => w.id === 'a')!.cells['2026-11']!;
  // 12 working days so far − 1 company day off − 2 leave − 1 sick = 8 days at work
  ok('leave, sick and company days off come off the available time', a2.days === 8 && a2.available === 64 && a2.leaveDays === 2 && a2.sickDays === 1 && a2.pct === 25 && !a2.noEntryDays.includes('2026-11-04') && !a2.noEntryDays.includes('2026-11-10'), a2);
  ok('a company day off counts for everyone', R2.workers.find((w) => w.id === 'c')!.cells['2026-11']!.days === 11 && R2.totals['2026-11'].leaveDays === 2 && R2.totals['2026-11'].sickDays === 1);
}

if (fail) { console.error(fail + ' failed'); process.exit(1); }
console.log('prodReporting: all passed');
