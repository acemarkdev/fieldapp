// Run: npx tsx apps/api/src/bonus.test.ts
import { calcScheme, schemeFields, type YearData } from './bonus';

let fail = 0;
const ok = (name: string, cond: boolean, got?: unknown) => { if (!cond) { fail++; console.error('✗ ' + name, got === undefined ? '' : JSON.stringify(got)); } };

const pay = (a: number, b: number) => [{ key: 'A', name: 'Anna', gross: a }, { key: 'B', name: 'Bartek', gross: b }];
const d: YearData = {
  year: 2026,
  sales: { 1: { production: 400000, trade: 50000 }, 2: { production: 400000, trade: 0 }, 3: { production: 400000, trade: 0 }, 4: { production: 100000, trade: 0 }, 7: { production: 600000, trade: 0 }, 8: { production: 600000, trade: 0 }, 9: { production: 600000, trade: 0 } },
  jobs: { 1: { sales: 100, direct: 55, n: 1 }, 7: { sales: 100, direct: 50, n: 2 } },
  pay: { 1: pay(6000, 4000), 2: pay(6000, 4000), 3: pay(6000, 4000), 4: null, 5: null, 6: null, 7: pay(6000, 4000), 8: pay(6000, 4000), 9: null, 10: null, 11: null, 12: null },
};
const base = schemeFields({ name: 'Test', period: 'quarter', threshold: 1000000, poolPct: 5, marginFull: 40, marginMin: 35, reducedPct: 50, capPct: 10, employerPct: 20, members: ['A', 'B'] });
ok('scheme fields', base.ok);
const s = (base as any).scheme;
const r = calcScheme(s, d);
const q1 = r.periods[0], q2 = r.periods[1], q3 = r.periods[2];
ok('Q1: 200k above → pool 10k, margin 45% → full', q1.sales === 1200000 && q1.pool === 10000 && q1.margin === 45 && q1.gate === 'full' && q1.budget === 10000, q1);
ok('Q1: same % of own gross for all (10k ÷ 30k gross = 33% → capped at 10%)', q1.rate === 10 && q1.members[0].bonus === 1800 && q1.members[1].bonus === 1200 && q1.allocated === 3000 && q1.unallocated === 7000, q1);
ok('Q2: below the threshold → nothing; missing payroll estimated from the latest month', q2.pool === 0 && q2.allocated === 0 && q2.members[0].gross === 18000 && q2.members[0].estimated, q2);
ok('Q3: margin 50% full; September gross estimated', q3.pool === 40000 && q3.gate === 'full' && q3.members[0].estimated && q3.allocated === 3000, q3);
ok('employer cost on top', q1.employerCost === 3600, q1.employerCost);
const red = calcScheme({ ...s, marginFull: 50, marginMin: 40 }, d).periods[0];
ok('margin between min and full → reduced part of the pool', red.gate === 'reduced' && red.budget === 5000, red);
const none = calcScheme({ ...s, marginFull: 60, marginMin: 50 }, d).periods[0];
ok('margin below min → nothing', none.gate === 'none' && none.budget === 0 && none.allocated === 0, none);
const small = calcScheme({ ...s, poolPct: 1 }, d).periods[0];
ok('small pool: split as the same % of gross, all of it paid', small.budget === 2000 && Math.abs(small.allocated - 2000) < 0.05 && small.members[0].bonus === 1200, small);
ok('trade counted only when chosen', calcScheme({ ...s, base: 'all' }, d).periods[0].sales === 1250000);
ok('no jobs → gate unknown, full pool', calcScheme({ ...s, threshold: 0 }, d).periods[1].gate === 'unknown');
ok('monthly periods', calcScheme({ ...s, period: 'month', threshold: 300000 }, d).periods.length === 12);
ok('year totals per member', r.members[0].bonus === 1800 + 1800 && r.total.allocated === 6000, r.members);
ok('bad input', !schemeFields({ name: '', threshold: 1 }).ok && !schemeFields({ name: 'x', threshold: 1, poolPct: 5, capPct: 10, marginFull: 30, marginMin: 40 }).ok);

if (fail) { console.error(fail + ' failed'); process.exit(1); }
console.log('bonus: all passed');
