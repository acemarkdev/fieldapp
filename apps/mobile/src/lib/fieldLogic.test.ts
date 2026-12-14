// Run: npx tsx apps/mobile/src/lib/fieldLogic.test.ts
import { poShortName, poLocationLine, styleKey, cardTitle, cardSub, byFlatRoom } from './itemName';
import { searchByFlat, groupByJobFlat, customersIn } from './scheduleSearch';
import { fitterTap, afterSnagRaised } from './fitterStatus';
import type { SchedRow } from './scheduleGrouping';
import { jobMatches, jobAddress } from './jobSearch';

let fail = 0;
const ok = (name: string, cond: boolean, got?: unknown) => { if (!cond) { fail++; console.error('✗ ' + name, got ?? ''); } };

// Item name, as on the purchase order
ok('flat + room', poShortName({ flat: '26B', room_code: 'BA', item_code: 'W2' }) === 'Flat 26B Bathroom');
ok('room code is case-insensitive', poShortName({ flat: '12', room_code: 'kt' }) === 'Flat 12 Kitchen');
ok('unknown room code is shown as typed', poShortName({ flat: '3', room_code: 'XX' }) === 'Flat 3 XX');
ok('flat without a room', poShortName({ flat: ' 7 ' }) === 'Flat 7');
ok('no flat → item code', poShortName({ flat: '', item_code: 'D1', room_code: 'KT' }) === 'D1');
ok('location line', poLocationLine({ block: 'B4', elevation: 'E1', flat: '26B', floor: '2', room_code: 'BA', item_code: 'W2' }) === 'B4 · E1 · Flat 26B · Fl 2 · Bathroom · W2');
ok('location line skips blanks', poLocationLine({ block: 'B4', flat: null, item_code: 'W2' }) === 'B4 · W2');
ok('style key as stored', styleKey('24', { '24': 1 }) === '24');
ok('style key with the word Style', styleKey('Style 24', { '24': 1 }) === '24');
ok('unknown style → none', styleKey('999', { '24': 1 }) === null && styleKey(null, { '24': 1 }) === null);

// Flat search on the schedule
const row = (id: string, flat: string | null, status: string | null, job = 'j1', client = 'AXS', date: string | null = null): SchedRow =>
  ({ id, full_code: id, room_code: 'BA', item_code: 'W1', flat, block: null, item_type: 'Window', kind: 'item', install_status: status, planned_install_date: date, job_id: job, jobs: { client_code: client, job_code: job.toUpperCase(), name: 'Site ' + job } });
const R = [
  row('a', '26', 'scheduled'), row('b', '26B', 'scheduled'), row('c', '26', 'installed_no_snag'), row('d', '126', 'scheduled'),
  row('e', '26', 'scheduled', 'j2', 'PCC', '2026-10-09'), row('f', '2', 'scheduled'), row('g', null, 'scheduled'), row('h', '26', 'delayed'),
  row('i', 'Flat 26', 'scheduled', 'j3', 'AXS', '2026-10-08'),
];
const ids = (x: SchedRow[]) => x.map((r) => r.id).join(',');
ok('empty query → nothing', searchByFlat(R, '  ').length === 0);
ok('only scheduled items, exact flat first, then 26B; not 126 or 2', ids(searchByFlat(R, '26')) === 'i,e,a,b', ids(searchByFlat(R, '26')));
ok('typing "flat 26" works too', ids(searchByFlat(R, 'Flat 26')) === 'i,e,a,b');
ok('case and spaces ignored', ids(searchByFlat(R, ' 26b ')) === 'b');
ok('no match', searchByFlat(R, '99').length === 0);
ok('does not change the input list', R[0].id === 'a' && R.length === 9);
const G = groupByJobFlat(searchByFlat(R, '26'));
ok('one group per job + flat; a flat stored as "Flat 26" is not doubled', G.length === 4 && G[0].title === 'Site j3 · Flat 26', G.map((g) => g.title));
ok('group titles carry site and flat', G.some((g) => g.title === 'Site j1 · Flat 26') && G.some((g) => g.title === 'Site j1 · Flat 26B') && G.some((g) => g.title === 'Site j2 · Flat 26'), G.map((g) => g.title));
ok('customers found', customersIn(searchByFlat(R, '26')).join(',') === 'AXS,PCC');

// Fitter buttons
ok('Installed', JSON.stringify(fitterTap('installed', 'scheduled', false, '2026-10-06')) === JSON.stringify({ undo: false, change: { install_status: 'installed_no_snag', actual_install_date: '2026-10-06' } }));
ok('Installed on an item with a snag stays Installed + snag', fitterTap('installed', 'delayed', true, '2026-10-06').change.install_status === 'installed_snag');
ok('tapping Installed again undoes it', (() => { const r = fitterTap('installed', 'installed_no_snag', false, '2026-10-06'); return r.undo && r.change.install_status === 'scheduled' && r.change.actual_install_date === null; })());
ok('Installed + snag counts as the Installed button being on', fitterTap('installed', 'installed_snag', true, '2026-10-06').undo === true);
ok('lit Installed always offers undo, even if the snag flag disagrees with the status', fitterTap('installed', 'installed_no_snag', true, '2026-10-06').undo === true && fitterTap('installed', 'installed_snag', false, '2026-10-06').undo === true);
ok('Delayed clears the install date', (() => { const r = fitterTap('delayed', 'installed_no_snag', false, '2026-10-06'); return !r.undo && r.change.install_status === 'delayed' && r.change.actual_install_date === null; })());
ok('tapping Delayed again undoes it', fitterTap('delayed', 'delayed', false, '2026-10-06').undo === true);
ok('snag raised → Installed + snag today', JSON.stringify(afterSnagRaised(null, '2026-10-06')) === JSON.stringify({ install_status: 'installed_snag', actual_install_date: '2026-10-06' }));
ok('snag raised keeps an earlier install date', afterSnagRaised('2026-10-01', '2026-10-06').actual_install_date === '2026-10-01');

const LJ = { client_code: 'PCC', job_code: 'B01', name: 'Laburnum Road', site_address: '73-103A Laburnum Road, Waterlooville', postcode: 'PO7 7EW' };
ok('job search: address words + postcode part', jobMatches(LJ, 'laburnum po7'));
ok('job search: postcode without the space', jobMatches(LJ, 'po77ew'));
ok('job search: code', jobMatches(LJ, 'pcc.b01'));
ok('job search: empty finds all', jobMatches(LJ, '  '));
ok('job search: a word that is not there', !jobMatches(LJ, 'laburnum portsmouth'));
ok('job search: Polish letters ignored', jobMatches({ ...LJ, site_address: 'ul. Łódzka 5, Kraków' }, 'lodzka krakow'));
ok('job address: postcode added', jobAddress(LJ) === '73-103A Laburnum Road, Waterlooville, PO7 7EW', jobAddress(LJ));
ok('job address: postcode not twice', jobAddress({ ...LJ, site_address: 'Laburnum Road, PO7 7EW' }) === 'Laburnum Road, PO7 7EW');
ok('job address: none', jobAddress({ ...LJ, site_address: null, postcode: null }) === '');

const CI = { flat: '34', room_code: 'BD', item_code: 'W02', block: 'B1', floor: 'F3', item_type: 'Window', full_code: 'PCC.B01-B1-E2-F3-34-BD-W02' };
ok('card title: flat, room, item', cardTitle(CI) === 'Flat 34 · Bedroom · W02', cardTitle(CI));
ok('card sub: block, floor, type, code', cardSub(CI) === 'B1 · Floor 3 · Window · PCC.B01-B1-E2-F3-34-BD-W02', cardSub(CI));
ok('card title: no flat = communal', cardTitle({ ...CI, flat: null, room_code: 'HW', item_code: 'W01' }) === 'Communal · Hallway · W01');
ok('card title: nothing = full code', cardTitle({ full_code: 'X.Y-W1', item_code: 'W1' }) === 'X.Y-W1');
ok('card sub: code not repeated', cardSub({ full_code: 'X.Y-W1', item_code: 'W1' }) === '');
const srt = [{ flat: '101', item_code: 'W1' }, { flat: '12', room_code: 'KT', item_code: 'W1' }, { flat: null, item_code: 'W1' }, { flat: '12', room_code: 'BD', item_code: 'W2' }, { flat: '12', room_code: 'BD', item_code: 'W10' }].sort(byFlatRoom).map((x) => (x.flat ?? '-') + (x.room_code ?? '') + x.item_code).join(',');
ok('sort: flat numeric, room, item, communal last', srt === '12BDW2,12BDW10,12KTW1,101W1,-W1', srt);

if (fail) { console.error(`\n${fail} FAIL`); process.exit(1); }
console.log('All field-logic tests passed.');
