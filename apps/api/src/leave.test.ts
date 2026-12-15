// Run: npx tsx apps/api/src/leave.test.ts
import { workDays, daysOff, serviceAt, annualAllowance, balance, requestFields, canDecide, type Employee, type Req, bulkPick, hrOver, actorFor, supOver } from './leave';

let fail = 0;
const ok = (name: string, cond: boolean, got?: unknown) => { if (!cond) { fail++; console.error('✗ ' + name, got === undefined ? '' : JSON.stringify(got)); } };

// the 2027 working-time calendar: 251 working days with the two company days off for Saturday holidays
const off = new Set(['2027-05-04', '2027-12-31']);
ok('2027: 251 working days', workDays('2027-01-01', '2027-12-31', off).length === 251, workDays('2027-01-01', '2027-12-31', off).length);
ok('2027 months as the calendar: Jan 19, May 18, Dec 21', workDays('2027-01-01', '2027-01-31', off).length === 19 && workDays('2027-05-01', '2027-05-31', off).length === 18 && workDays('2027-12-01', '2027-12-31', off).length === 21);
ok('days off for the pickers: 4 May and 31 Dec 2027, no weekend holidays', daysOff(2027, off).includes('2027-05-04') && daysOff(2027, off).includes('2027-12-31') && !daysOff(2027, off).includes('2027-05-01'));

// the allowance
const E = (o: Partial<Employee> = {}): Employee => ({ user_id: 'u', manager_id: 'm', is_board: false, employment_start: '2020-03-01', service_years: 4, children_u14: false, allowance_override: null, active: true, ...o });
ok('years of service: at start + time since', Math.round(serviceAt(E(), '2026-03-01')) === 10);
ok('under 10 years: 20 days', annualAllowance(E({ service_years: 2 }), 2026).days === 20);
ok('10 years reached in the year: 26 days', annualAllowance(E({ service_years: 4 }), 2026).days === 26 && annualAllowance(E({ service_years: 4, employment_start: '2020-12-15' }), 2025).days === 20 && annualAllowance(E({ service_years: 4, employment_start: '2020-12-15' }), 2030).days === 26);
ok('started in the year: months left, rounded up', annualAllowance(E({ employment_start: '2026-10-01', service_years: 0 }), 2026).days === 5 && annualAllowance(E({ employment_start: '2026-10-01', service_years: 0 }), 2027).days === 20);
ok('HR override wins', annualAllowance(E({ allowance_override: 23 }), 2027).days === 23);

// balance: 20 + 3 carried over − 2 used before; a week approved, 2 days waiting, sick days apart
const reqs: Req[] = [
  { id: '1', user_id: 'u', type: 'annual', date_from: '2027-06-14', date_to: '2027-06-18', days: 5, status: 'approved' },
  { id: '2', user_id: 'u', type: 'on_demand', date_from: '2027-03-01', date_to: '2027-03-02', days: 2, status: 'submitted' },
  { id: '3', user_id: 'u', type: 'sick', date_from: '2027-02-01', date_to: '2027-02-05', days: 5, status: 'recorded' },
  { id: '4', user_id: 'u', type: 'annual', date_from: '2027-07-01', date_to: '2027-07-02', days: 2, status: 'rejected' },
];
const emp = E({ service_years: 0, employment_start: '2022-01-01' });
const B = balance(emp, 2027, reqs, { carryover: 3, used_before: 2 }, off);
ok('balance', B.allowance === 20 && B.approved === 5 && B.pending === 2 && B.remaining === 14 && B.sick === 5 && B.onDemand === 2 && B.workingDays === 251, B);
ok('carry-over left by 30 September', B.carryLeft === 0 && balance(emp, 2027, [], { carryover: 3, used_before: 1 }, off).carryLeft === 2);
ok('rejected requests count nowhere', B.byType.annual.approved === 5);

// a new request
const bal = () => ({ carryover: 0, used_before: 0 });
const R = (b: any, e = emp, list = reqs) => requestFields(b, e, list, bal, off);
const a = R({ type: 'annual', date_from: '2027-08-02', date_to: '2027-08-06' });
ok('annual: working days counted, goes to the manager', a.ok && a.req.days === 5 && a.req.status === 'submitted' && a.req.approver_id === 'm', a);
ok('over a holiday and a weekend: 3–7 May 2027 = 3 days (4 May company day off)', (() => { const x = R({ type: 'annual', date_from: '2027-05-03', date_to: '2027-05-09' }); return x.ok && x.req.days === 3; })());
ok('no working day in the dates', !R({ type: 'annual', date_from: '2027-05-01', date_to: '2027-05-02' }).ok);
ok('overlap refused', !R({ type: 'annual', date_from: '2027-06-17', date_to: '2027-06-21' }).ok);
ok('not more than the balance', !R({ type: 'annual', date_from: '2027-09-01', date_to: '2027-10-15' }).ok);
ok('on demand: 4 a year (2 waiting)', R({ type: 'on_demand', date_from: '2027-04-12', date_to: '2027-04-13' }).ok && !R({ type: 'on_demand', date_from: '2027-04-12', date_to: '2027-04-14' }).ok);
ok('child care needs a child under 14', !R({ type: 'child_care', date_from: '2027-04-12' }).ok && R({ type: 'child_care', date_from: '2027-04-12' }, { ...emp, children_u14: true }).ok);
ok('occasional: the event and its days', R({ type: 'occasional', event: 'own_wedding', date_from: '2027-04-12', date_to: '2027-04-13' }).ok && !R({ type: 'occasional', event: 'child_wedding', date_from: '2027-04-12', date_to: '2027-04-13' }).ok && !R({ type: 'occasional', date_from: '2027-04-12' }).ok);
ok('sick leave is recorded, not approved', (() => { const x = R({ type: 'sick', date_from: '2027-04-19', date_to: '2027-04-23' }); return x.ok && x.req.status === 'recorded'; })());
ok('"other" only by HR', !R({ type: 'other', date_from: '2027-04-12' }).ok && requestFields({ type: 'other', date_from: '2027-04-12' }, emp, reqs, bal, off, true).ok);
ok('no manager set', !R({ type: 'annual', date_from: '2027-08-02' }, { ...emp, manager_id: null }).ok);
ok('board member: any board member approves', (() => { const x = R({ type: 'annual', date_from: '2027-08-02' }, { ...emp, manager_id: null, is_board: true }); return x.ok && x.req.approver_id === null; })());
ok('one day: the last day defaults to the first', (() => { const x = R({ type: 'annual', date_from: '2027-08-02' }); return x.ok && x.req.date_to === '2027-08-02' && x.req.days === 1; })());

// who decides
ok('approver: the manager, a board member for the board, HR', canDecide({ approver_id: 'm', user_id: 'u' }, 'm', false, false) && !canDecide({ approver_id: 'm', user_id: 'u' }, 'x', false, false)
  && canDecide({ approver_id: null, user_id: 'b1' }, 'b2', true, false) && canDecide({ approver_id: null, user_id: 'b1' }, 'b1', true, false) && !canDecide({ approver_id: null, user_id: 'b1' }, 'x', false, false) && canDecide({ approver_id: 'm', user_id: 'u' }, 'hr', false, true));
const blank = E({ employment_start: null, service_years: 0, manager_id: null });
ok('added in bulk, no data yet: only sick leave until HR fills it in', !R({ type: 'annual', date_from: '2027-04-12' }, blank).ok && R({ type: 'sick', date_from: '2027-04-12' }, blank).ok
  && R({ type: 'annual', date_from: '2027-04-12' }, E({ employment_start: null, allowance_override: 20 })).ok);
ok('bulk add: WEM = set to WEM; Acemark = an employee ID and not WEM; never inactive', bulkPick('wem', { prod_company: 'wem' }) && !bulkPick('wem', { prod_company: null, employee_id: 'P0001' })
  && bulkPick('acemark', { prod_company: null, employee_id: 'P0001' }) && bulkPick('acemark', { prod_company: 'acemark', employee_id: 'P0002' }) && !bulkPick('acemark', { prod_company: 'wem', employee_id: 'P0003' }) && !bulkPick('acemark', { prod_company: null, employee_id: '' }) && !bulkPick('acemark', { active: false, employee_id: 'P0004' }));
const fin = actorFor({ id: 'f', name: 'F', role: 'acemark_finance' }), lo = actorFor({ id: 'l', name: 'L', role: 'logistics' }), ad = actorFor({ id: 'a', name: 'A', role: 'admin' }), pr = actorFor({ id: 'p', name: 'P', role: 'production' });
ok('leave HR: admin all; Acemark Finance → Acemark; Logistics → WEM; never their own; others none', hrOver(ad, { user_id: 'x', company: 'wem' }) && hrOver(fin, { user_id: 'x', company: 'acemark' }) && !hrOver(fin, { user_id: 'x', company: 'wem' })
  && hrOver(lo, { user_id: 'x', company: 'wem' }) && !hrOver(lo, { user_id: 'x', company: 'acemark' }) && !hrOver(lo, { user_id: 'l', company: 'wem' }) && !hrOver(pr, { user_id: 'x', company: 'wem' }) && !pr.isHr);

{ // production manager: his company's production workers, team leaders and warehouse — not office staff, not the other company, not himself
  const pm = { ...actorFor({ id: 'pm', name: 'PM', role: 'production_manager' }), supCompany: 'wem' as const };
  ok('prod manager: WEM worker yes', supOver(pm, { id: 'w', role: 'production', prod_company: 'wem' }));
  ok('prod manager: WEM team leader and warehouse yes', supOver(pm, { id: 'l', role: 'production_lead', prod_company: 'wem' }) && supOver(pm, { id: 'h', role: 'warehouse', prod_company: 'wem' }));
  ok('prod manager: Acemark worker no', !supOver(pm, { id: 'a', role: 'production', prod_company: null }));
  ok('prod manager: office staff no', !supOver(pm, { id: 'o', role: 'office', prod_company: 'wem' }));
  ok('prod manager: not himself', !supOver({ ...pm, supCompany: 'wem' }, { id: 'pm', role: 'production', prod_company: 'wem' }));
  ok('other roles: never', !supOver(actorFor({ id: 'x', name: 'X', role: 'office' }), { id: 'w', role: 'production', prod_company: 'wem' }));
  ok('prod manager is not HR', !pm.isHr && !pm.hrEdit);
}

if (fail) { console.error(fail + ' failed'); process.exit(1); }
console.log('leave: all passed');
