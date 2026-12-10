// Production ▸ Urlopy: the employee's leave on the phone — balances (this year, carried over from last year, on demand,
// child care, force majeure, sick days), a request (type, days picked in a calendar, comment), sick leave (recorded, no
// approval) and the list of own requests. A manager also gets "Do akceptacji": the team's requests to approve or reject.
// Everything goes through the office server (/api/leave/…), which applies the rules (apps/api/src/leave.ts).
import { useCallback, useEffect, useState } from 'react';
import { View, Text, TextInput, ScrollView, TouchableOpacity, StyleSheet, RefreshControl, ActivityIndicator, Alert, Modal, KeyboardAvoidingView, Platform, AppState } from 'react-native';
import { supabase } from '../lib/supabase';
import { C } from '../lib/theme';
import { officeUrl } from '../lib/crewLogic';
import { useKeyboardPad } from '../lib/useKeyboardPad';
import { workDays, monthGrid, pickDay, plError, daysPL, spanPL, isWeekend, MONTHS_PL, STATUS_PL } from '../lib/leaveLogic';

// Urlopy runs from January 2027 — until then the phone shows 2027 (the first year in the app)
export const leaveYear = () => Math.max(new Date().getFullYear(), 2027);
const BASE = officeUrl(process.env.EXPO_PUBLIC_OFFICE_URL, process.env.EXPO_PUBLIC_SUPABASE_URL);
async function token() { const { data } = await supabase.auth.getSession(); return data?.session?.access_token ?? ''; }
async function call(path: string, method = 'GET', body?: unknown): Promise<any> {
  const r = await fetch(BASE + path, { method, headers: { Authorization: 'Bearer ' + (await token()), 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  let d: any = {}; try { d = await r.json(); } catch { /* empty */ }
  if (!r.ok || d.ok === false) throw new Error(plError(d.error) || 'Serwer biura nie odpowiada (' + r.status + ').');
  return d;
}

/** How many requests wait for this person's decision (the number on the Urlopy tab); 0 when leave is not set up. */
export async function leaveToApprove(): Promise<number> { return (await leaveStatus()).waiting; }
/** For the other roles' top bar: whether to offer Urlopy at all (set up for leave, or approving someone) and how many wait. */
export async function leaveStatus(): Promise<{ show: boolean; waiting: number }> {
  try { const d = await call('/api/leave?year=' + leaveYear()); const w = d.toApprove?.length ?? 0; return { show: !!d.me || !!d.isManager || w > 0, waiting: w }; } catch { return { show: false, waiting: 0 }; }
}

/** onCount: the number of requests waiting for this person's decision, after every load — the parent's tab / button shows it. */
export default function LeaveScreen({ onCount }: { onCount?: (n: number) => void } = {}) {
  const [d, setD] = useState<any>(null), [err, setErr] = useState(''), [busy, setBusy] = useState(false);
  const [tab, setTab] = useState<'me' | 'ok'>('me'), [form, setForm] = useState<null | 'leave' | 'sick'>(null), [reject, setReject] = useState<any>(null);
  // every load (opening, swipe down, after approving / rejecting / sending / cancelling) also refreshes the number on the tab
  const load = useCallback(async () => { setBusy(true); try { const x = await call('/api/leave?year=' + leaveYear()); setD(x); setErr(''); onCount?.(x.toApprove?.length ?? 0); } catch (e: any) { setErr(e.message); } finally { setBusy(false); } }, [onCount]);
  useEffect(() => { load(); const sub = AppState.addEventListener('change', (st) => { if (st === 'active') load(); }); return () => sub.remove(); }, [load]);
  const off = new Set<string>(d?.daysOff ?? []);
  const decide = async (r: any, yes: boolean, note = '') => { try { await call('/api/leave/requests/' + r.id + '/decide', 'POST', { approve: yes, note }); load(); } catch (e: any) { Alert.alert('Nie udało się', e.message); } };
  const cancel = (r: any) => Alert.alert('Anulować wniosek?', `${typeName(d, r.type)} · ${spanPL(r.date_from, r.date_to)}`, [{ text: 'Nie', style: 'cancel' }, { text: 'Anuluj wniosek', style: 'destructive', onPress: async () => { try { await call('/api/leave/requests/' + r.id + '/cancel', 'POST', {}); load(); } catch (e: any) { Alert.alert('Nie udało się', e.message); } } }]);

  if (!d) return <View style={s.center}>{err ? <><Text style={s.err}>{err}</Text><TouchableOpacity style={s.btn} onPress={load}><Text style={s.btnT}>Spróbuj ponownie</Text></TouchableOpacity></> : <ActivityIndicator color={C.purple} />}</View>;
  const showOk = d.toApprove.length > 0 || d.isManager;
  return (
    <View style={{ flex: 1 }}>
      {showOk && <View style={s.seg}>{([['me', 'Mój urlop'], ['ok', `Do akceptacji${d.toApprove.length ? ' (' + d.toApprove.length + ')' : ''}`]] as const).map(([k, l]) =>
        <TouchableOpacity key={k} style={[s.segB, tab === k && s.segOn]} onPress={() => setTab(k)}><Text style={[s.segT, tab === k && s.segTOn]}>{l}</Text></TouchableOpacity>)}</View>}
      <ScrollView contentContainerStyle={{ padding: 14, paddingBottom: 40 }} refreshControl={<RefreshControl refreshing={busy} onRefresh={load} />}>
        {!!err && <Text style={s.err}>{err}</Text>}
        {tab === 'me' || !showOk ? <Mine d={d} onNew={() => setForm('leave')} onSick={() => setForm('sick')} onCancel={cancel} />
          : <ToApprove d={d} onYes={(r: any) => decide(r, true)} onNo={(r: any) => setReject(r)} />}
      </ScrollView>
      {form && <RequestForm d={d} off={off} sick={form === 'sick'} onClose={() => setForm(null)} onDone={() => { setForm(null); load(); }} />}
      {reject && <RejectBox r={reject} onClose={() => setReject(null)} onSend={(note: string) => { const r = reject; setReject(null); decide(r, false, note); }} />}
    </View>
  );
}
const typeName = (d: any, k: string) => (d?.types ?? []).find((t: any) => t.key === k)?.label ?? k;

function Mine({ d, onNew, onSick, onCancel }: any) {
  if (!d.me) return <View style={s.card}><Text style={s.h}>Urlopy</Text><Text style={s.muted}>Nie masz jeszcze ustawionego urlopu — poproś kadry o wpisanie Cię do systemu.</Text></View>;
  const B = d.me.balance, T = B.byType ?? {}, e = d.me.employee;
  const used = (k: string) => (T[k] ? T[k].approved + T[k].pending : 0);
  return (
    <>
      <View style={[s.card, { borderColor: '#86efac' }]}>
        <Text style={s.small}>URLOP WYPOCZYNKOWY {d.year}</Text>
        <Text style={[s.big, { color: B.remaining < 0 ? '#b42318' : '#15803d' }]}>zostało {daysPL(B.remaining)}</Text>
        <Text style={s.muted}>wymiar {B.allowance}{B.prorata ? ' (proporcjonalnie)' : ''} + z poprzedniego roku {String(B.carryover).replace('.', ',')} − wykorzystane wcześniej {String(B.usedBefore).replace('.', ',')} − zatwierdzone {String(B.approved).replace('.', ',')} − czeka {String(B.pending).replace('.', ',')}</Text>
      </View>
      {B.carryover > 0 && <View style={s.card}><Text style={s.small}>Z ROKU {d.year - 1}</Text><Text style={[s.mid, B.carryLeft > 0 && { color: '#b45309' }]}>{daysPL(B.carryLeft)} do wykorzystania</Text><Text style={s.muted}>z {daysPL(B.carryover)} przeniesionych — wykorzystaj do 30.09.{d.year}</Text></View>}
      <View style={s.row}>
        <Mini label="NA ŻĄDANIE" value={`${used('on_demand')} / 4`} />
        {e.children_u14 && <Mini label="OPIEKA (ART. 188)" value={`${used('child_care')} / 2`} />}
        <Mini label="SIŁA WYŻSZA" value={`${used('force_majeure')} / 2`} />
        <Mini label="L4 W ROKU" value={daysPL(B.sick)} />
      </View>
      <View style={s.row}>
        <TouchableOpacity style={[s.btn, { flex: 1 }]} onPress={onNew}><Text style={s.btnT}>Złóż wniosek</Text></TouchableOpacity>
        <TouchableOpacity style={[s.btn, { flex: 1, backgroundColor: C.soft }]} onPress={onSick}><Text style={[s.btnT, { color: C.ink }]}>Zgłoś L4</Text></TouchableOpacity>
      </View>
      <Text style={[s.small, { marginTop: 14, marginBottom: 6 }]}>MOJE WNIOSKI</Text>
      {d.myRequests.length ? d.myRequests.map((r: any) => <ReqCard key={r.id} d={d} r={r} right={(r.status === 'submitted' || r.status === 'recorded') ? <TouchableOpacity onPress={() => onCancel(r)}><Text style={s.link}>anuluj</Text></TouchableOpacity> : null} />)
        : <Text style={s.muted}>Nie masz jeszcze wniosków.</Text>}
    </>
  );
}
function Mini({ label, value }: { label: string; value: string }) { return <View style={[s.card, { flex: 1, minWidth: '45%', marginBottom: 0 }]}><Text style={s.small}>{label}</Text><Text style={s.mid}>{value}</Text></View>; }
function Pill({ st }: { st: string }) { const x = STATUS_PL[st] ?? [st, C.soft, C.ink]; return <View style={[s.pill, { backgroundColor: x[1] }]}><Text style={[s.pillT, { color: x[2] }]}>{x[0]}</Text></View>; }
function ReqCard({ d, r, right, who }: any) {
  const ev = r.event ? (d.events ?? []).find((e: any) => e.key === r.event)?.label : null;
  return (
    <View style={s.card}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 8 }}>
        <View style={{ flex: 1 }}>
          {who && <Text style={s.task}>{r.name}</Text>}
          <Text style={who ? s.muted : s.task}>{typeName(d, r.type)}</Text>
          {!!ev && <Text style={s.muted}>{ev}</Text>}
          <Text style={s.muted}>{spanPL(r.date_from, r.date_to)} · {daysPL(Number(r.days))}</Text>
          {!!r.comment && <Text style={s.muted}>„{r.comment}”</Text>}
          {!!r.decision_note && <Text style={[s.muted, { color: '#b45309' }]}>{r.decided_by}: {r.decision_note}</Text>}
        </View>
        <View style={{ alignItems: 'flex-end', gap: 8 }}><Pill st={r.status} />{right}</View>
      </View>
    </View>
  );
}
function ToApprove({ d, onYes, onNo }: any) {
  const left = new Map((d.team ?? []).map((t: any) => [t.user_id, t.remaining]));
  if (!d.toApprove.length) return <View style={s.card}><Text style={s.muted}>Nie ma wniosków do akceptacji.</Text></View>;
  return d.toApprove.map((r: any) => {
    const also = (d.teamRequests ?? []).filter((x: any) => x.id !== r.id && x.user_id !== r.user_id && ['approved', 'submitted', 'recorded'].includes(x.status) && x.date_from <= r.date_to && x.date_to >= r.date_from).map((x: any) => x.name);
    return (
      <View key={r.id}>
        <ReqCard d={d} r={r} who right={null} />
        <View style={{ marginTop: -6, marginBottom: 12, paddingHorizontal: 4 }}>
          {(r.type === 'annual' || r.type === 'on_demand') && left.has(r.user_id) && <Text style={s.muted}>Zostanie po tym wniosku: {daysPL(Number(left.get(r.user_id)))}</Text>}
          {!!also.length && <Text style={[s.muted, { color: '#b45309' }]}>W tym czasie też nieobecni: {also.join(', ')}</Text>}
          <View style={[s.row, { marginTop: 6 }]}>
            <TouchableOpacity style={[s.btn, { flex: 1, backgroundColor: '#16a34a' }]} onPress={() => onYes(r)}><Text style={s.btnT}>Zatwierdź</Text></TouchableOpacity>
            <TouchableOpacity style={[s.btn, { flex: 1, backgroundColor: C.soft }]} onPress={() => onNo(r)}><Text style={[s.btnT, { color: '#b42318' }]}>Odrzuć</Text></TouchableOpacity>
          </View>
        </View>
      </View>
    );
  });
}
// the request: type (sick leave on its own button), the days tapped in a month calendar, the working days counted live
function RequestForm({ d, off, sick, onClose, onDone }: any) {
  const kb = useKeyboardPad();
  const now = new Date(), types = d.types.filter((t: any) => t.key !== 'other' && t.key !== 'sick' && (t.key !== 'child_care' || d.me?.employee?.children_u14));
  const [more, setMore] = useState(false);   // the three common types first; the rest behind “Inne rodzaje”, so the form fits on one screen
  const MAIN = ['annual', 'on_demand', 'unpaid'], shownTypes = types.filter((t: any) => more || MAIN.includes(t.key));
  const [type, setType] = useState(sick ? 'sick' : 'annual'), [ev, setEv] = useState(''), [range, setRange] = useState<{ a: string | null; b: string | null }>({ a: null, b: null });
  const [ym, setYm] = useState({ y: now.getFullYear(), m: now.getMonth() + 1 }), [comment, setComment] = useState(''), [msg, setMsg] = useState(''), [sending, setSending] = useState(false);
  const a = range.a, b = range.b ?? range.a, n = a && b ? workDays(a, b, off) : 0;
  const send = async () => {
    if (!a) { setMsg('Wybierz dni w kalendarzu.'); return; }
    if (type === 'occasional' && !ev) { setMsg('Wybierz powód.'); return; }
    setSending(true); setMsg('');
    try { const x = await call('/api/leave/requests', 'POST', { type, date_from: a, date_to: b, event: ev, comment }); Alert.alert(x.status === 'recorded' ? 'Zgłoszone' : 'Wysłane do akceptacji', `${typeName(d, type)} · ${spanPL(a, b!)}`); onDone(); }
    catch (e: any) { setMsg(e.message); setSending(false); }
  };
  const move = (k: number) => setYm(({ y, m }) => { const t = m + k; return t < 1 ? { y: y - 1, m: 12 } : t > 12 ? { y: y + 1, m: 1 } : { y, m: t }; });
  return (
    <Modal transparent animationType="slide" onRequestClose={onClose}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={s.sheetWrap}>
        <ScrollView style={s.sheet} contentContainerStyle={{ paddingBottom: 30 + kb }} keyboardShouldPersistTaps="handled">
          <Text style={s.h}>{sick ? 'Zgłoś L4' : 'Wniosek urlopowy'}</Text>
          {!sick && <><Text style={[s.small, { marginTop: 10 }]}>RODZAJ</Text>
            <View style={{ gap: 6, marginTop: 6 }}>{shownTypes.map((t: any) => <TouchableOpacity key={t.key} style={[s.opt, type === t.key && s.optOn]} onPress={() => setType(t.key)}><Text style={[s.optT, type === t.key && s.optTOn]}>{t.label}{t.limit ? ` · ${t.limit} dni w roku` : ''}</Text></TouchableOpacity>)}
              {types.length > shownTypes.length || more ? <TouchableOpacity onPress={() => { if (more && !MAIN.includes(type)) setType('annual'); setMore(!more); }} hitSlop={{ top: 6, bottom: 6 }}><Text style={s.moreT}>{more ? 'Mniej rodzajów ▴' : 'Inne rodzaje (' + (types.length - shownTypes.length) + ') ▾'}</Text></TouchableOpacity> : null}</View>
            {type === 'occasional' && <><Text style={[s.small, { marginTop: 10 }]}>POWÓD</Text><View style={{ gap: 6, marginTop: 6 }}>{d.events.map((e: any) => <TouchableOpacity key={e.key} style={[s.opt, ev === e.key && s.optOn]} onPress={() => setEv(e.key)}><Text style={[s.optT, ev === e.key && s.optTOn]}>{e.label} · {daysPL(e.days)}</Text></TouchableOpacity>)}</View></>}</>}
          <Text style={[s.small, { marginTop: 12 }]}>DNI — dotknij pierwszy i ostatni dzień (jeden dzień: dotknij raz)</Text>
          <View style={s.calHead}><TouchableOpacity onPress={() => move(-1)}><Text style={s.calNav}>‹</Text></TouchableOpacity><Text style={s.task}>{MONTHS_PL[ym.m - 1]} {ym.y}</Text><TouchableOpacity onPress={() => move(1)}><Text style={s.calNav}>›</Text></TouchableOpacity></View>
          <View style={s.week}>{['Pn', 'Wt', 'Śr', 'Cz', 'Pt', 'So', 'Nd'].map((x) => <Text key={x} style={s.wd}>{x}</Text>)}</View>
          {monthGrid(ym.y, ym.m).map((w, i) => <View key={i} style={s.week}>{w.map((day, j) => {
            if (!day) return <View key={j} style={s.cell} />;
            const free = isWeekend(day) || off.has(day), inR = a && b && day >= a && day <= b, end = day === a || day === b;
            return <TouchableOpacity key={j} style={[s.cell, inR && { backgroundColor: free ? '#ddd6fe' : C.purple }, end && { backgroundColor: C.purple }]} onPress={() => setRange((r) => pickDay(r, day))}>
              <Text style={[s.cellT, free && { color: '#b42318' }, (inR || end) && !free && { color: '#fff', fontWeight: '800' }, end && { color: '#fff' }]}>{+day.slice(8)}</Text></TouchableOpacity>;
          })}</View>)}
          <Text style={[s.muted, { marginTop: 8, fontWeight: '700', color: C.ink }]}>{a ? `${spanPL(a, b!)} · ${daysPL(n)} roboczych` : 'Nie wybrano dni.'}</Text>
          <Text style={s.muted}>Czerwone: weekend, święto lub dzień wolny w firmie — nie liczą się do urlopu.</Text>
          <Text style={[s.small, { marginTop: 12 }]}>KOMENTARZ</Text>
          <TextInput style={s.input} value={comment} onChangeText={setComment} maxLength={300} placeholder={sick ? 'np. numer e-ZLA' : 'opcjonalnie'} placeholderTextColor={C.muted} />
          {!!msg && <Text style={s.err}>{msg}</Text>}
          <View style={[s.row, { marginTop: 14 }]}>
            <TouchableOpacity style={[s.btn, { flex: 1, backgroundColor: C.soft }]} onPress={onClose}><Text style={[s.btnT, { color: C.ink }]}>Anuluj</Text></TouchableOpacity>
            <TouchableOpacity style={[s.btn, { flex: 1 }, sending && { opacity: 0.5 }]} disabled={sending} onPress={send}><Text style={s.btnT}>{sick ? 'Zgłoś' : 'Wyślij do akceptacji'}</Text></TouchableOpacity>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </Modal>
  );
}
function RejectBox({ r, onClose, onSend }: any) {
  const kb = useKeyboardPad(); const [note, setNote] = useState('');
  return (
    <Modal transparent animationType="fade" onRequestClose={onClose}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={s.sheetWrap}>
        <View style={[s.sheet, { paddingBottom: 30 + kb }]}>
          <Text style={s.h}>Odrzucić wniosek?</Text>
          <Text style={s.muted}>{r.name} · {spanPL(r.date_from, r.date_to)}</Text>
          <Text style={[s.small, { marginTop: 12 }]}>POWÓD (pracownik go zobaczy)</Text>
          <TextInput style={s.input} value={note} onChangeText={setNote} maxLength={300} autoFocus />
          <View style={[s.row, { marginTop: 14 }]}>
            <TouchableOpacity style={[s.btn, { flex: 1, backgroundColor: C.soft }]} onPress={onClose}><Text style={[s.btnT, { color: C.ink }]}>Wróć</Text></TouchableOpacity>
            <TouchableOpacity style={[s.btn, { flex: 1, backgroundColor: '#b42318' }]} onPress={() => onSend(note)}><Text style={s.btnT}>Odrzuć</Text></TouchableOpacity>
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const s = StyleSheet.create({
  moreT: { color: C.magenta, fontWeight: '700', fontSize: 14, paddingVertical: 4 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24, gap: 12 },
  seg: { flexDirection: 'row', backgroundColor: C.soft, borderRadius: 10, padding: 3, gap: 3, marginHorizontal: 14, marginTop: 10 },
  segB: { flex: 1, paddingVertical: 8, borderRadius: 8, alignItems: 'center' }, segOn: { backgroundColor: C.white },
  segT: { fontSize: 14, fontWeight: '700', color: C.muted }, segTOn: { color: C.purple, fontWeight: '800' },
  card: { backgroundColor: C.white, borderRadius: 14, borderWidth: 1, borderColor: C.line, padding: 14, marginBottom: 10 },
  row: { flexDirection: 'row', gap: 10, flexWrap: 'wrap', marginBottom: 10 },
  h: { fontSize: 19, fontWeight: '800', color: C.ink, marginBottom: 4 },
  small: { fontSize: 11, fontWeight: '800', color: C.muted, letterSpacing: 0.5 },
  big: { fontSize: 28, fontWeight: '800', marginTop: 4 }, mid: { fontSize: 19, fontWeight: '800', color: C.ink, marginTop: 4 },
  task: { fontSize: 16, fontWeight: '800', color: C.ink },
  muted: { fontSize: 13, color: C.muted, marginTop: 2 },
  err: { color: '#b42318', fontWeight: '700', marginVertical: 8 },
  link: { color: '#b42318', fontWeight: '700', fontSize: 14 },
  btn: { backgroundColor: C.purple, borderRadius: 12, paddingVertical: 14, alignItems: 'center', paddingHorizontal: 16 },
  btnT: { color: '#fff', fontWeight: '800', fontSize: 16 },
  pill: { borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4 }, pillT: { fontSize: 12, fontWeight: '800' },
  sheetWrap: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.35)' },
  sheet: { backgroundColor: C.white, borderTopLeftRadius: 18, borderTopRightRadius: 18, padding: 18, maxHeight: '92%' },
  opt: { borderWidth: 1, borderColor: C.line, borderRadius: 10, paddingVertical: 10, paddingHorizontal: 12 }, optOn: { borderColor: C.purple, backgroundColor: C.soft },
  optT: { fontSize: 15, color: C.ink }, optTOn: { fontWeight: '800', color: C.purple },
  calHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: 8, marginBottom: 4 },
  calNav: { fontSize: 30, fontWeight: '800', color: C.purple, paddingHorizontal: 16 },
  week: { flexDirection: 'row' }, wd: { flex: 1, textAlign: 'center', fontSize: 12, fontWeight: '800', color: C.muted, paddingVertical: 4 },
  cell: { flex: 1, aspectRatio: 1, alignItems: 'center', justifyContent: 'center', margin: 1, borderRadius: 8 }, cellT: { fontSize: 15, color: C.ink },
  input: { borderWidth: 1, borderColor: C.line, borderRadius: 10, padding: 12, fontSize: 16, color: C.ink, marginTop: 6 },
});
