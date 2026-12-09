import { useEffect, useState, useCallback, useMemo } from 'react';
import { View, Text, TextInput, FlatList, TouchableOpacity, StyleSheet, RefreshControl, ActivityIndicator, Linking, Platform } from 'react-native';
import { supabase } from '../lib/supabase';
import { C } from '../lib/theme';
import { cacheGet, cacheSet } from '../lib/offline';
import { jobMatches, jobAddress } from '../lib/jobSearch';
import { mapsUrl } from '../lib/crewLogic';

export interface Job { id: string; tenant_id: string; client_code: string; job_code: string; name: string; site_address?: string | null; postcode?: string | null; }

export default function JobsScreen({ onOpen, onNew, canNewJob = true, onBack, onMap }: { onOpen: (job: Job) => void; onNew: () => void; canNewJob?: boolean; onBack?: () => void; onMap?: () => void }) {
  const [jobs, setJobs] = useState<Job[]>([]);
  const [loading, setLoading] = useState(true);
  const [offline, setOffline] = useState(false);
  const [q, setQ] = useState('');
  const shown = useMemo(() => jobs.filter((j) => jobMatches(j, q)), [jobs, q]);

  const load = useCallback(async () => {
    try {
      const { data, error } = await supabase
        .from('jobs').select('id,tenant_id,client_code,job_code,name,site_address,postcode').eq('active', true).order('job_code');
      if (error) throw error;
      setJobs((data as Job[]) ?? []);
      setOffline(false);
      cacheSet('jobs', data);
    } catch {
      const c = await cacheGet<Job[]>('jobs');   // offline: fall back to the last cached list
      setJobs(c ?? []);
      setOffline(true);
    }
    setLoading(false);
  }, []);

  useEffect(() => { load(); }, [load]);

  if (loading) return <View style={s.center}><ActivityIndicator color={C.magenta} /></View>;

  return (
    <FlatList
      data={shown}
      keyboardShouldPersistTaps="handled"
      keyExtractor={(j) => j.id}
      contentContainerStyle={{ padding: 16 }}
      refreshControl={<RefreshControl refreshing={false} onRefresh={load} tintColor={C.magenta} />}
      ListHeaderComponent={
        <View>
          {onBack && (
            <TouchableOpacity onPress={onBack} hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}>
              <Text style={s.back}>‹ Schedule</Text>
            </TouchableOpacity>
          )}
          <View style={s.hrow}>
            <Text style={s.h}>Jobs</Text>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 18 }}>
              {onMap && (
                <TouchableOpacity onPress={onMap} hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}>
                  <Text style={s.newBtn}>Map</Text>
                </TouchableOpacity>
              )}
              {canNewJob && (
                <TouchableOpacity onPress={onNew} hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}>
                  <Text style={s.newBtn}>+ New job</Text>
                </TouchableOpacity>
              )}
            </View>
          </View>
          {offline && <Text style={s.offline}>Offline — showing your last saved jobs</Text>}
          <TextInput style={s.search} value={q} onChangeText={setQ} placeholder="Search address, postcode, name or code" placeholderTextColor={C.muted} autoCorrect={false} autoCapitalize="none" clearButtonMode="while-editing" returnKeyType="search" />
        </View>
      }
      ListEmptyComponent={<Text style={s.empty}>{q.trim() && jobs.length ? 'No job matches “' + q.trim() + '”.' : offline ? 'Offline and no cached jobs yet.' : 'No jobs yet.'}</Text>}
      renderItem={({ item }) => {
        const addr = jobAddress(item);
        return (
          <TouchableOpacity style={s.row} onPress={() => onOpen(item)} activeOpacity={0.7}>
            <Text style={s.code}>{item.client_code}.{item.job_code}</Text>
            <Text style={s.name}>{item.name}</Text>
            {addr ? (
              <TouchableOpacity onPress={() => Linking.openURL(mapsUrl(addr, Platform.OS === 'ios')).catch(() => {})} hitSlop={{ top: 6, bottom: 6 }} style={{ alignSelf: 'flex-start' }}>
                <Text style={s.addr}>📍 {addr}</Text>
              </TouchableOpacity>
            ) : null}
          </TouchableOpacity>
        );
      }}
    />
  );
}

const s = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  back: { color: C.magenta, fontSize: 14, fontWeight: '700', marginBottom: 8 },
  hrow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 },
  h: { fontSize: 22, fontWeight: '800', color: C.purple },
  newBtn: { color: C.magenta, fontSize: 15, fontWeight: '800' },
  offline: { fontSize: 12, color: C.amber, marginBottom: 12, fontWeight: '600' },
  row: { backgroundColor: '#fff', borderWidth: 1, borderColor: C.line, borderRadius: 14, padding: 16, marginBottom: 10 },
  code: { fontSize: 15, fontWeight: '800', color: C.purple, fontVariant: ['tabular-nums'] },
  name: { fontSize: 13, color: C.muted, marginTop: 3 },
  addr: { fontSize: 13, color: C.magenta, fontWeight: '600', marginTop: 6, textDecorationLine: 'underline' },
  search: { backgroundColor: '#fff', borderWidth: 1, borderColor: C.line, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 10, fontSize: 15, color: C.purple, marginTop: 8, marginBottom: 12 },
  empty: { color: C.muted, textAlign: 'center', marginTop: 30 },
});
