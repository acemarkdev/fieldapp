// Production time ▸ Clockify import: reading the "Wpisy" sheet, the job of a task, matching the workers, Polish time.
import { splitOutsidePlan, parseClockify, jobOfTask, matchWorker, matchRow, polishInstant, dayOf, timeOf, nameKey } from './clockify';

let fail = 0;
const ok = (name: string, cond: boolean, got?: unknown) => { if (cond) console.log('✓ ' + name); else { fail++; console.log('✗ ' + name, got === undefined ? '' : JSON.stringify(got)); } };

// rows as the "Wpisy" sheet of "Clockify 2026-11-12.xlsx" has them
const rows = [
  ['Data', 'Osoba', 'Start', 'Koniec', 'Czas', 'Czas [h]', 'Projekt', 'Zadanie', 'Opis'],
  ['12.11.2026', 'G.kozlowski', '6:00', '6:54', '0:53', '0.90', 'Produkcja', 'Z_434_pakowanie', ''],
  ['12.11.2026', 'G.kozlowski', '6:54', '9:00', '2:05', '2.09', 'Produkcja', 'Z_439_skrecanie_cor_vision_Poz_1_cor_vision_021_w1', ''],
  ['12.11.2026', 'G.kozlowski', '10:37', '11:03', '0:26', '0.44', 'Produkcja', 'Poza planem - Wyjazd', 'Dino'],
  ['12.11.2026', 'Kamilteodorczyk', '6:00', '7:40', '1:40', '1.67', 'Produkcja', 'Z_444_cnc_Poz_1,2,3,4,5,6,7,8,9,10,12,11,14_mt_50_000_w0', ''],
  ['', '', '', '', '', '', '', '', ''],
  ['12.11.2026', 'lukasznowicki', '9:30', '', '2:08', '2.14', 'Produkcja', 'Poza planem', 'Z.458 rezerwacja zlecenia'],
];
const p = parseClockify(rows);
ok('rows read, the header and an empty row skipped, a row without an end counted', p.rows.length === 4 && p.skipped === 1 && p.days.join() === '2026-11-12', p);
ok('the job from the task; "Poza planem" has none', p.rows[0].job_ref === 'Z.434' && p.rows[1].job_ref === 'Z.439' && p.rows[2].job_ref === null && p.rows[3].job_ref === 'Z.444', p.rows.map((r) => r.job_ref));
ok('the description is kept as the note', p.rows[2].note === 'Dino');
ok('job of a task: Z_439_… / Z.439 / z 439; not Z.4390 from Z_4390', jobOfTask('Z_439_szklenie') === 'Z.439' && jobOfTask('Z.439 cnc') === 'Z.439' && jobOfTask('z 439') === 'Z.439' && jobOfTask('Z_4390_x') === 'Z.4390' && jobOfTask('Poza planem - Awaria CNC') === null);
ok('dates and times: dd.mm.yyyy, ISO, Excel numbers', dayOf('12.11.2026') === '2026-11-12' && dayOf('2026-11-12') === '2026-11-12' && dayOf(46338) === '2026-11-12' && timeOf('6:00') === '06:00' && timeOf('13:59:00') === '13:59' && timeOf(0.25) === '06:00' && timeOf('25:00') === null);
ok('Polish time: winter +1, summer +2', polishInstant('2026-11-12', '06:00') === '2026-11-12T05:00:00.000Z' && polishInstant('2026-07-01', '06:00') === '2026-07-01T04:00:00.000Z');
const users = [{ id: '1', name: 'Kamil Teodorczyk', email: 'kamil@x.pl' }, { id: '2', name: 'Grzegorz Kozłowski', email: null }, { id: '3', name: 'Robert Kozłowski', email: 'rkozlowski@x.pl' }, { id: '4', name: 'Łukasz Nowicki', email: null }];
ok('workers: whole name, initial + surname, e-mail', matchWorker('Kamilteodorczyk', users)?.id === '1' && matchWorker('G.kozlowski', users)?.id === '2' && matchWorker('rkozlowski', users)?.id === '3' && matchWorker('lukasznowicki', users)?.id === '4');
ok('an unknown worker is not guessed', matchWorker('Sebastianskorek', users) === null && nameKey('Łukasz Nowicki') === 'lukasznowicki');

// "Poza planem" shared over the worker's jobs in proportion (3 h on A, 1 h on B → 75% / 25%), the team's when the worker had none
const P = (who: string, job: string | null, s: string, e: string) => ({ day: '2026-11-12', who, job, job_ref: job, s: '2026-11-12T' + s + ':00.000Z', e: '2026-11-12T' + e + ':00.000Z' });
const sp = splitOutsidePlan([P('a', 'A', '05:00', '08:00'), P('a', 'B', '08:00', '09:00'), P('a', null, '09:00', '10:00'), P('b', null, '10:00', '10:20')]);
const aOut = sp.filter((x) => x.who === 'a' && x.share != null), bOut = sp.filter((x) => x.who === 'b');
ok('outside the plan: the worker\'s own jobs, 75/25, back to back inside the row', aOut.length === 2 && aOut[0].job === 'A' && aOut[0].s.endsWith('09:00:00.000Z') && aOut[0].e.endsWith('09:45:00.000Z') && aOut[1].job === 'B' && aOut[1].e.endsWith('10:00:00.000Z'), aOut);
ok('outside the plan: a worker with no job that day → the team\'s jobs', bOut.length === 2 && bOut[0].job === 'A' && bOut[0].e.endsWith('10:15:00.000Z') && bOut[1].e.endsWith('10:20:00.000Z'), bOut);
const none = splitOutsidePlan([P('c', null, '05:00', '06:00')]);
ok('outside the plan: nobody on a job → stays with no job', none.length === 1 && none[0].job === null && none[0].share === null);
const U = [{ id: 'a', name: 'Kamil Teodorczyk', email: null, employee_id: 'P0003' }, { id: 'b', name: 'Roman Kozlowski', email: null, employee_id: 'P0006' }];
const pid = parseClockify([['Data', 'Osoba', 'ID_zasobu', 'Start', 'Koniec', 'Czas', 'Czas [h]', 'Projekt', 'Zadanie', 'Opis'], ['08.12.2026', 'Kto Inny', 'p0006', '6:00', '7:00', '', '1', '', 'Z_439_x', '']]);
ok('the ID column from the header', pid.rows[0]?.employee_id === 'P0006' && pid.rows[0].start === '06:00', pid.rows);
const pnoh = parseClockify([['08.12.2026', 'Kamilteodorczykacemark', '6:00', '7:00', '', '1', '', 'Z_439_x', '', 'P0003']]);
ok('an ID cell found without a header', pnoh.rows[0]?.employee_id === 'P0003');
ok('match by ID first, else by name; an unknown ID falls back to the name', matchRow({ person: 'Kto Inny', employee_id: 'P0006' }, U)?.id === 'b' && matchRow({ person: 'Kamil Teodorczyk', employee_id: 'P0099' }, U)?.id === 'a' && matchRow({ person: 'Kamil Teodorczyk' }, U)?.id === 'a');

if (fail) { console.error(`\n${fail} FAIL`); process.exit(1); }
console.log('All Clockify tests passed.');
