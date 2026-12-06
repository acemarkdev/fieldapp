// Run: npx tsx apps/api/src/push.test.ts
import { isPushToken, pushMessages } from './push';
import { leaveLine } from './leave';

let fail = 0;
const ok = (name: string, cond: boolean, got?: unknown) => { if (!cond) { fail++; console.error('✗ ' + name, got === undefined ? '' : JSON.stringify(got)); } };

ok('push tokens', isPushToken('ExponentPushToken[xxxxxxxxxxxxxxxxxxxxxx]') && isPushToken('ExpoPushToken[abcdefghijklmnop]') && !isPushToken('abc') && !isPushToken('ExponentPushToken[]'));
const m = pushMessages(['ExponentPushToken[xxxxxxxxxxxxxxxxxxxxxx]', 'junk'], { title: 'Nowy wniosek urlopowy', body: 'Jan: …', data: { screen: 'leave' } });
ok('messages: valid tokens only, sound and data', m.length === 1 && m[0].sound === 'default' && (m[0].data as any).screen === 'leave' && m[0].title === 'Nowy wniosek urlopowy', m);
ok('leave line', leaveLine({ type: 'annual', date_from: '2027-05-05', date_to: '2027-05-07', days: 3 }) === 'Urlop wypoczynkowy · 05.05.2027 – 07.05.2027 (3 dni)'
  && leaveLine({ type: 'on_demand', date_from: '2027-05-05', date_to: '2027-05-05', days: 1 }) === 'Urlop na żądanie · 05.05.2027 (1 dzień)', leaveLine({ type: 'annual', date_from: '2027-05-05', date_to: '2027-05-07', days: 3 }));

if (fail) { console.error(fail + ' failed'); process.exit(1); }
console.log('push: all passed');
