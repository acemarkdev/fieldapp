import { useEffect, useState, useCallback } from 'react';
import { View, Text, TextInput, SectionList, ScrollView, TouchableOpacity, StyleSheet, RefreshControl, ActivityIndicator, AppState } from 'react-native';
import { supabase } from '../lib/supabase';
import { C, INSTALL_LABEL } from '../lib/theme';
import { cacheGet, cacheSet } from '../lib/offline';
import { buildSections, monthGrid, isoDate, type SchedRow as Row, type SchedSection as Section } from '../lib/scheduleGrouping';
import { searchByFlat, groupByJobFlat, customersIn } from '../lib/scheduleSearch';

function statusColor(s: string | null): string {
  if (s === 'installed_no_snag') return C.green;
  if (s === 'snag' || s === 'installed_snag' || s === 'misfit') return C.magenta;
  if (s) return C.amber;
  return '#8b88a3';
}

export default function ScheduleScreen({ teamId, allTeams = false, onOpenItem, onBrowseJobs }: {
  teamId?: string | null; allTeams?: boolean; onOpenItem: (id: string) => void; onBrowseJobs: () => void;
}) {
  const [rowsAll, setRows] = useState<(Row & { team_id?: string | null })[]>([]);
  // fitter manager: every team, with a team filter on top (null = all teams)
  const [teams, setTeams] = useState<{ id: string; name: string }[]>([]), [team, setTeam] = useState<string | null>(null);
  const rows = allTeams && team ? rowsAll.filter((r) => r.team_id === team) : rowsAll;
  const teamName = (id?: string | null) => teams.find((t) => t.id === id)?.name ?? null;
  const [loading, setLoading] = useState(true);
  const [offline, setOffline] = useState(false);

  const load = useCallback(async () => {
    try {
      // RLS already limits a fitter to their own team, but filter explicitly too.
      let q = supabase
        .from('survey_items')
        .select('id,full_code,room_code,item_code,flat,block,item_type,kind,install_status,planned_install_date,job_id,team_id,jobs(client_code,job_code,name)')
        .not('install_status', 'is', null);
      if (teamId) q = q.eq('team_id', teamId);
      const { data, error } = await q;
      if (error) throw error;
      const list = (data as unknown as Row[]) ?? [];
      setRows(list); setOffline(false);
      cacheSet('schedule', list);
      if (allTeams) { const t = await supabase.from('fitter_teams').select('id,name,active').order('name'); if (!t.error) { const tl = ((t.data ?? []) as any[]).filter((x) => x.active !== false || list.some((r: any) => r.team_id === x.id)); setTeams(tl); cacheSet('schedule_teams', tl); } }
    } catch {
      const c = await cacheGet<Row[]>('schedule');
      setRows(c ?? []); setOffline(true);
      if (allTeams) setTeams((await cacheGet<{ id: string; name: string }[]>('schedule_teams')) ?? []);
    }
    setLoading(false);
  }, [teamId, allTeams]);

  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    const sub = AppState.addEventListener('change', (st) => { if (st === 'active') load(); });
    return () => sub.remove();
  }, [load]);

  const [mode, setMode] = useState<'agenda' | 'month'>('agenda');
  const todayIso = isoDate(new Date());
  const [monthCursor, setMonthCursor] = useState(() => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), 1); });
  const [selectedDay, setSelectedDay] = useState<string>(todayIso);
  // Flat search: everything still to fit in a flat, across all the team's jobs (for swapping when a tenant is out).
  const [flatQuery, setFlatQuery] = useState('');
  const [flatCustomer, setFlatCustomer] = useState<string | null>(null);
  const searching = flatQuery.trim().length > 0;
  const flatHitsAll = searching ? searchByFlat(rows, flatQuery) : [];
  const flatCustomers = customersIn(flatHitsAll);
  const flatHits = flatCustomer && flatCustomers.includes(flatCustomer) ? flatHitsAll.filter((r) => r.jobs?.client_code === flatCustomer) : flatHitsAll;
  const flatGroups = groupByJobFlat(flatHits);
  const planned = (d: string | null) => {
    if (!d) return 'No date yet';
    const [y, m, dd] = d.split('-').map(Number);
    return (d === todayIso ? 'Today \u00b7 ' : '') + new Date(y, m - 1, dd).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
  };

  const { sections, counts } = buildSections(rows);

  const site = (r: Row) => r.jobs?.name || (r.jobs ? `${r.jobs.client_code}.${r.jobs.job_code}` : '');
  const where = (r: Row) => [r.block, r.flat].filter(Boolean).join(' · ');

  // Group scheduled items by day for the month grid + selected-day list.
  const byDay: Record<string, Row[]> = {};
  for (const r of rows) if (r.planned_install_date) (byDay[r.planned_install_date] ??= []).push(r);
  const dayColor = (day: string): string => {
    const list = byDay[day] ?? [];
    if (!list.length) return 'transparent';
    if (list.some((r) => r.install_status === 'snag' || r.install_status === 'misfit' || r.install_status === 'installed_snag')) return C.magenta;
    if (list.every((r) => r.install_status === 'installed_no_snag')) return C.green;
    return C.amber;
  };

  const Card = (item: Row, withDate = false) => {
    const isSnag = item.kind === 'snag';
    const st = item.install_status ? INSTALL_LABEL[item.install_status] ?? item.install_status : null;
    return (
      <TouchableOpacity key={item.id} style={s.card} onPress={() => onOpenItem(item.id)} activeOpacity={0.7}>
        <View style={s.dotCol}><View style={[s.dot, { backgroundColor: statusColor(item.install_status) }]} /></View>
        <View style={{ flex: 1 }}>
          <View style={s.cardTop}>
            <Text style={s.code} numberOfLines={1}>{item.full_code}</Text>
            {isSnag && <Text style={s.snag}>SNAG</Text>}
          </View>
          <Text style={s.site} numberOfLines={1}>{site(item)}</Text>
          <Text style={s.meta} numberOfLines={1}>
            {[where(item), `${item.room_code || '—'} · ${item.item_code || '—'}`, item.item_type || null].filter(Boolean).join('  ·  ')}
          </Text>
          {allTeams && !team ? <Text style={s.meta} numberOfLines={1}>Team: {teamName((item as any).team_id) ?? 'none'}</Text> : null}
          {withDate && <Text style={s.when} numberOfLines={1}>Planned: {planned(item.planned_install_date)}</Text>}
        </View>
        {st && <Text style={[s.stTag, { color: statusColor(item.install_status), borderColor: statusColor(item.install_status) }]}>{st}</Text>}
      </TouchableOpacity>
    );
  };

  const monthLabel = monthCursor.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });
  const shiftMonth = (delta: number) => setMonthCursor((c) => new Date(c.getFullYear(), c.getMonth() + delta, 1));
  const grid = monthGrid(monthCursor);
  const selList = (byDay[selectedDay] ?? []);
  const selLabel = (() => { const [y, m, d] = selectedDay.split('-').map(Number); return new Date(y, m - 1, d).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' }); })();

  return (
    <View style={{ flex: 1 }}>
      <View style={s.header}>
        <View style={s.hrow}>
          <Text style={s.htitle}>{allTeams ? 'All teams' : 'My schedule'}</Text>
          <TouchableOpacity onPress={onBrowseJobs} hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}>
            <Text style={s.jobsBtn}>Jobs ›</Text>
          </TouchableOpacity>
        </View>
        <Text style={s.hsummary}>{counts.today} today · {counts.tomorrow} tomorrow · {counts.week} this week</Text>
        {allTeams && teams.length > 0 && (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginTop: 10 }} contentContainerStyle={{ gap: 8 }}>
            {[null, ...teams.map((t) => t.id)].map((id) => (
              <TouchableOpacity key={id ?? 'all'} style={[s.tchip, team === id && s.tchipOn]} onPress={() => setTeam(id)} activeOpacity={0.8}>
                <Text style={[s.tchipTxt, team === id && s.tchipTxtOn]}>{id ? teamName(id) : 'All teams'} · {id ? rowsAll.filter((r) => r.team_id === id).length : rowsAll.length}</Text>
              </TouchableOpacity>
            ))}
          </ScrollView>
        )}
        <View style={s.searchBox}>
          <TextInput
            style={s.searchInput} value={flatQuery} onChangeText={(t) => { setFlatQuery(t); setFlatCustomer(null); }}
            placeholder="Search a flat number…" placeholderTextColor="#9a97ad"
            autoCapitalize="characters" autoCorrect={false} returnKeyType="search" clearButtonMode="while-editing"
          />
          {searching && (
            <TouchableOpacity onPress={() => { setFlatQuery(''); setFlatCustomer(null); }} hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}>
              <Text style={s.searchClear}>✕</Text>
            </TouchableOpacity>
          )}
        </View>
        {!searching && <View style={s.seg}>
          {(['agenda', 'month'] as const).map((mo) => (
            <TouchableOpacity key={mo} style={[s.segBtn, mode === mo && s.segBtnOn]} onPress={() => setMode(mo)} activeOpacity={0.8}>
              <Text style={[s.segTxt, mode === mo && s.segTxtOn]}>{mo === 'agenda' ? 'Agenda' : 'Month'}</Text>
            </TouchableOpacity>
          ))}
        </View>}
      </View>

      {loading ? (
        <View style={s.center}><ActivityIndicator color={C.magenta} /></View>
      ) : searching ? (
        <ScrollView
          contentContainerStyle={{ padding: 16, paddingBottom: 40 }} keyboardShouldPersistTaps="handled"
          refreshControl={<RefreshControl refreshing={false} onRefresh={load} tintColor={C.magenta} />}
        >
          {offline && <Text style={s.banner}>Offline — showing saved data.</Text>}
          <Text style={s.searchHead}>Still to fit in flat “{flatQuery.trim()}”  ·  {flatHits.length}</Text>
          {flatCustomers.length > 1 && (
            <View style={s.chipRow}>
              {[null, ...flatCustomers].map((c) => (
                <TouchableOpacity key={c ?? 'all'} style={[s.chip, flatCustomer === c && s.chipOn]} onPress={() => setFlatCustomer(c)} activeOpacity={0.8}>
                  <Text style={[s.chipTxt, flatCustomer === c && s.chipTxtOn]}>{c ?? 'All customers'}</Text>
                </TouchableOpacity>
              ))}
            </View>
          )}
          {flatGroups.length === 0
            ? <Text style={s.empty}>No scheduled items for that flat in your team’s jobs.{'\n'}Check the number, or ask the office — the flat may be given to another team.</Text>
            : flatGroups.map((g) => (
                <View key={g.key}>
                  <View style={s.secHead}><Text style={s.secTitle}>{g.title}  ·  {g.data.length}</Text></View>
                  {g.data.map((it) => Card(it, true))}
                </View>
              ))}
        </ScrollView>
      ) : mode === 'agenda' ? (
        <SectionList
          sections={sections}
          keyExtractor={(it) => it.id}
          stickySectionHeadersEnabled
          contentContainerStyle={{ padding: 16, paddingBottom: 40 }}
          refreshControl={<RefreshControl refreshing={false} onRefresh={load} tintColor={C.magenta} />}
          ListHeaderComponent={
            <View>
              {!teamId && !allTeams && <Text style={s.banner}>You're not assigned to a team yet. Ask the office to set your team so your work appears here.</Text>}
              {offline && <Text style={s.banner}>Offline — showing saved data.</Text>}
            </View>
          }
          ListEmptyComponent={<Text style={s.empty}>{teamId || allTeams ? 'Nothing scheduled for '+(allTeams ? (team ? 'this team' : 'any team') : 'your team')+' yet. Dates come from Monday — ask the office to pull them.' : ''}</Text>}
          renderSectionHeader={({ section }) => (
            <View style={s.secHead}>
              <Text style={[s.secTitle, (section as Section).accent ? { color: (section as Section).accent } : null]}>{(section as Section).title}</Text>
            </View>
          )}
          renderItem={({ item }) => Card(item)}
        />
      ) : (
        <ScrollView
          contentContainerStyle={{ padding: 16, paddingBottom: 40 }}
          refreshControl={<RefreshControl refreshing={false} onRefresh={load} tintColor={C.magenta} />}
        >
          <View style={s.monthBar}>
            <TouchableOpacity onPress={() => shiftMonth(-1)} hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}><Text style={s.monthNav}>‹</Text></TouchableOpacity>
            <Text style={s.monthLabel}>{monthLabel}</Text>
            <TouchableOpacity onPress={() => shiftMonth(1)} hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}><Text style={s.monthNav}>›</Text></TouchableOpacity>
          </View>
          <View style={s.weekRow}>
            {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((w) => <Text key={w} style={s.weekLbl}>{w}</Text>)}
          </View>
          <View style={s.grid}>
            {grid.map((day) => {
              const inMonth = Number(day.slice(5, 7)) === monthCursor.getMonth() + 1;
              const n = (byDay[day] ?? []).length;
              const isToday = day === todayIso;
              const isSel = day === selectedDay;
              return (
                <TouchableOpacity key={day} style={[s.cell, isSel && s.cellSel, isToday && !isSel && s.cellToday]} onPress={() => setSelectedDay(day)} activeOpacity={0.7}>
                  <Text style={[s.cellNum, !inMonth && s.cellOut, isSel && s.cellNumSel]}>{Number(day.slice(8, 10))}</Text>
                  {n > 0 && <View style={[s.cellBadge, { backgroundColor: dayColor(day) }]}><Text style={s.cellBadgeTxt}>{n}</Text></View>}
                </TouchableOpacity>
              );
            })}
          </View>

          <Text style={s.selHead}>{selLabel}{selList.length ? `  ·  ${selList.length}` : ''}</Text>
          {selList.length ? selList.map((it) => Card(it)) : <Text style={s.empty}>Nothing scheduled this day.</Text>}
        </ScrollView>
      )}
    </View>
  );
}

const s = StyleSheet.create({
  header: { backgroundColor: C.purple, paddingTop: 8, paddingBottom: 14, paddingHorizontal: 16 },
  hrow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  htitle: { color: '#fff', fontSize: 20, fontWeight: '800' },
  jobsBtn: { color: '#cfc9ea', fontSize: 14, fontWeight: '700' },
  hsummary: { color: '#cfc9ea', fontSize: 13, marginTop: 4 },
  seg: { flexDirection: 'row', backgroundColor: 'rgba(255,255,255,0.12)', borderRadius: 10, padding: 3, marginTop: 12, alignSelf: 'flex-start' },
  segBtn: { paddingHorizontal: 18, paddingVertical: 6, borderRadius: 8 },
  segBtnOn: { backgroundColor: '#fff' },
  segTxt: { color: '#e6e2f5', fontSize: 13, fontWeight: '800' },
  segTxtOn: { color: C.purple },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  monthBar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 },
  monthNav: { color: C.purple, fontSize: 26, fontWeight: '800', paddingHorizontal: 12 },
  monthLabel: { color: C.ink, fontSize: 16, fontWeight: '800' },
  weekRow: { flexDirection: 'row', marginBottom: 4 },
  weekLbl: { flex: 1, textAlign: 'center', color: C.muted, fontSize: 11, fontWeight: '700' },
  grid: { flexDirection: 'row', flexWrap: 'wrap' },
  cell: { width: `${100 / 7}%`, aspectRatio: 1, alignItems: 'center', justifyContent: 'center', borderRadius: 10 },
  cellSel: { backgroundColor: C.purple },
  cellToday: { borderWidth: 1.5, borderColor: C.purple },
  cellNum: { fontSize: 14, fontWeight: '700', color: C.ink },
  cellNumSel: { color: '#fff' },
  cellOut: { color: '#c9c6d8', fontWeight: '500' },
  cellBadge: { minWidth: 16, height: 16, borderRadius: 8, paddingHorizontal: 4, alignItems: 'center', justifyContent: 'center', marginTop: 2 },
  cellBadgeTxt: { color: '#fff', fontSize: 9.5, fontWeight: '800' },
  selHead: { fontSize: 14, fontWeight: '800', color: C.ink, marginTop: 18, marginBottom: 10 },
  banner: { backgroundColor: C.amberSoft, color: C.amber, fontWeight: '700', fontSize: 12, padding: 10, borderRadius: 10, marginBottom: 10 },
  empty: { color: C.muted, textAlign: 'center', marginTop: 30, paddingHorizontal: 20, lineHeight: 20 },
  secHead: { backgroundColor: C.bg, paddingVertical: 6, marginTop: 4 },
  secTitle: { fontSize: 13, fontWeight: '800', color: C.ink, textTransform: 'none' },
  card: { backgroundColor: '#fff', borderWidth: 1, borderColor: C.line, borderRadius: 14, padding: 13, marginBottom: 10, flexDirection: 'row', alignItems: 'flex-start' },
  dotCol: { paddingTop: 3, paddingRight: 10 },
  dot: { width: 10, height: 10, borderRadius: 5 },
  cardTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  code: { fontSize: 13, fontWeight: '700', color: C.ink, flexShrink: 1 },
  snag: { fontSize: 10, fontWeight: '800', color: '#fff', backgroundColor: C.magenta, paddingHorizontal: 6, paddingVertical: 2, borderRadius: 5, overflow: 'hidden', marginLeft: 6 },
  site: { fontSize: 12.5, fontWeight: '600', color: C.purple, marginTop: 3 },
  meta: { fontSize: 12, color: C.muted, marginTop: 3 },
  when: { fontSize: 12, fontWeight: '700', color: C.ink, marginTop: 3 },
  searchBox: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#fff', borderRadius: 10, paddingHorizontal: 12, marginTop: 12 },
  searchInput: { flex: 1, fontSize: 15, color: C.ink, paddingVertical: 9 },
  searchClear: { color: C.muted, fontSize: 16, fontWeight: '800', paddingLeft: 10 },
  searchHead: { fontSize: 14, fontWeight: '800', color: C.ink, marginBottom: 10 },
  tchip: { borderWidth: 1, borderColor: 'rgba(255,255,255,0.35)', borderRadius: 999, paddingHorizontal: 12, paddingVertical: 6 },
  tchipOn: { backgroundColor: '#fff', borderColor: '#fff' },
  tchipTxt: { color: '#e9e5fb', fontSize: 12.5, fontWeight: '700' },
  tchipTxtOn: { color: C.purple },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 10 },
  chip: { borderWidth: 1, borderColor: C.line, borderRadius: 999, paddingHorizontal: 13, paddingVertical: 7, backgroundColor: '#fff' },
  chipOn: { backgroundColor: C.purple, borderColor: C.purple },
  chipTxt: { fontSize: 12.5, fontWeight: '700', color: C.muted },
  chipTxtOn: { color: '#fff' },
  stTag: { fontSize: 10, fontWeight: '800', paddingHorizontal: 8, paddingVertical: 3, borderRadius: 999, borderWidth: 1, overflow: 'hidden', marginLeft: 8, alignSelf: 'flex-start' },
});
