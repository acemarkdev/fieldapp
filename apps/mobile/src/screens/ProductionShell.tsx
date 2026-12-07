// Production (roles "production", "production_manager" and "production_lead") on the phone: three tabs — Czas pracy (the
// production time screen), Wysyłki (loading the shipments: see ShipmentsScreen) and Urlopy (leave: see LeaveScreen; the
// number on it = requests waiting for this person's decision).
import { useEffect, useState } from 'react';
import { View, Text, TouchableOpacity, StyleSheet, AppState } from 'react-native';
import { C } from '../lib/theme';
import TimeScreen from './TimeScreen';
import ShipmentsScreen from './ShipmentsScreen';
import LeaveScreen, { leaveToApprove } from './LeaveScreen';
import { onOpenScreen, launchScreen } from '../lib/push';

export default function ProductionShell() {
  const [tab, setTab] = useState<'time' | 'ship' | 'leave'>('time'), [waiting, setWaiting] = useState(0);
  // a tapped leave notification opens Urlopy (also when it started the app)
  useEffect(() => { launchScreen().then((sc) => { if (sc === 'leave') setTab('leave'); }); return onOpenScreen((sc) => { if (sc === 'leave') setTab('leave'); }); }, []);
  useEffect(() => { const f = () => { leaveToApprove().then(setWaiting); }; f(); const sub = AppState.addEventListener('change', (st) => { if (st === 'active') f(); }); return () => sub.remove(); }, [tab]);
  return (
    <View style={s.fill}>
      <View style={s.tabs}>
        {([['time', 'Czas pracy'], ['ship', 'Wysyłki'], ['leave', 'Urlopy']] as const).map(([k, l]) => (
          <TouchableOpacity key={k} style={[s.tab, tab === k && s.tabOn]} onPress={() => setTab(k)} activeOpacity={0.8}><Text style={[s.tabT, tab === k && s.tabTOn]}>{l}{k === 'leave' && waiting ? ' (' + waiting + ')' : ''}</Text></TouchableOpacity>
        ))}
      </View>
      {tab === 'time' ? <TimeScreen /> : tab === 'ship' ? <ShipmentsScreen /> : <LeaveScreen onCount={setWaiting} />}
    </View>
  );
}

const s = StyleSheet.create({
  fill: { flex: 1, backgroundColor: C.bg },
  tabs: { flexDirection: 'row', backgroundColor: C.soft, borderRadius: 12, padding: 4, gap: 4, marginHorizontal: 12, marginTop: 10 },
  tab: { flex: 1, paddingVertical: 10, borderRadius: 9, alignItems: 'center' },
  tabOn: { backgroundColor: C.white, shadowColor: '#000', shadowOpacity: 0.08, shadowRadius: 3, shadowOffset: { width: 0, height: 1 }, elevation: 2 },
  tabT: { fontSize: 15, fontWeight: '700', color: C.muted },
  tabTOn: { color: C.purple, fontWeight: '800' },
});
