// Run: npx tsx apps/mobile/src/lib/leaveLogic.test.ts
import { workDays, monthGrid, pickDay, plError, daysPL, spanPL } from './leaveLogic';

let fail = 0;
const ok = (name: string, cond: boolean, got?: unknown) => { if (!cond) { fail++; console.error('✗ ' + name, got === undefined ? '' : JSON.stringify(got)); } };

const off = new Set(['2027-05-03', '2027-05-04', '2027-05-27']);
ok('working days: 3–7 May 2027 = 3 (3 May holiday, 4 May company day off)', workDays('2027-05-03', '2027-05-09', off) === 3, workDays('2027-05-03', '2027-05-09', off));
ok('working days: one day, a weekend, backwards', workDays('2027-05-05', '2027-05-05', off) === 1 && workDays('2027-05-08', '2027-05-09', off) === 0 && workDays('2027-05-10', '2027-05-05', off) === 0);
const g = monthGrid(2027, 5);
ok('May 2027 starts on a Saturday: 5 empty cells, Monday first', g[0].slice(0, 5).every((c) => c === null) && g[0][5] === '2027-05-01' && g.every((w) => w.length === 7) && g.flat().filter(Boolean).length === 31, g[0]);
ok('picking a range', JSON.stringify(pickDay({ a: null, b: null }, '2027-05-05')) === JSON.stringify({ a: '2027-05-05', b: null })
  && JSON.stringify(pickDay({ a: '2027-05-05', b: null }, '2027-05-07')) === JSON.stringify({ a: '2027-05-05', b: '2027-05-07' })
  && JSON.stringify(pickDay({ a: '2027-05-05', b: null }, '2027-05-02')) === JSON.stringify({ a: '2027-05-02', b: null })
  && JSON.stringify(pickDay({ a: '2027-05-05', b: '2027-05-07' }, '2027-05-10')) === JSON.stringify({ a: '2027-05-10', b: null }));
ok('errors in Polish', plError('These dates overlap another request.') === 'Te dni pokrywają się z innym wnioskiem.' && plError('Not enough annual leave in 2027: 3 day(s) left.') === 'Za mało urlopu wypoczynkowego w 2027: zostało 3 dni.'
  && plError('Urlop na żądanie: 4 day(s) a year — 1 left in 2027.') === 'Urlop na żądanie: 4 dni w roku — w 2027 zostało 1.' && plError('Ślub dziecka: 1 day(s) at most.') === 'Ślub dziecka: najwyżej 1 dni.' && plError('something else') === 'something else');
ok('days and spans', daysPL(1) === '1 dzień' && daysPL(5) === '5 dni' && daysPL(2.5) === '2,5 dni' && spanPL('2027-05-05', '2027-05-05') === '05.05.2027' && spanPL('2027-05-05', '2027-05-07') === '05.05.2027 – 07.05.2027');

if (fail) { console.error(fail + ' failed'); process.exit(1); }
console.log('leaveLogic: all passed');
