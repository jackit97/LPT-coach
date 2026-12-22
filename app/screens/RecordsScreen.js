import React, { useCallback, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, Pressable, ActivityIndicator } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { Ionicons } from '@expo/vector-icons';
import api from '../api/client';
import { useAuth } from '../context/AuthContext';
import { useAthlete } from '../context/AthleteContext';
import AthletePicker from '../components/AthletePicker';
import { colors, spacing, radius, typography } from '../theme';
import { fullName } from '../utils/names';

const SPORTS = [
  { key: 'corsa', label: 'Corsa', icon: 'walk' },
  { key: 'ciclismo', label: 'Bici', icon: 'bicycle' },
  { key: 'nuoto', label: 'Nuoto', icon: 'water' },
];
const DISTANCE_LABEL = { 21097: 'Mezza maratona', 42195: 'Maratona' };

const distanceLabel = (m) => DISTANCE_LABEL[m] || (m >= 1000 ? `${String(m / 1000).replace('.', ',')} km` : `${m} m`);
export const clock = (seconds) => {
  const s = Math.round(seconds);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}` : `${m}:${String(sec).padStart(2, '0')}`;
};
// passo /km per la corsa, km/h per la bici, /100 m per il nuoto
const pace = (sport, meters, seconds) => {
  if (sport === 'ciclismo') return `${((meters / seconds) * 3.6).toFixed(1).replace('.', ',')} km/h`;
  if (sport === 'nuoto') return `${clock((seconds / meters) * 100)} /100 m`;
  return `${clock((seconds / meters) * 1000)} /km`;
};
const day = (iso) => (iso ? new Date(`${iso}T12:00:00`).toLocaleDateString('it-IT', { day: 'numeric', month: 'short', year: 'numeric' }) : '');

// Record personali: miglior tempo su ogni distanza standard, con i 5 migliori e la progressione nel tempo
export default function RecordsScreen({ navigation }) {
  const { isCoach } = useAuth();
  const { selectedAthlete, targetUserId } = useAthlete();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [sport, setSport] = useState('corsa');
  const [open, setOpen] = useState(null);

  useFocusEffect(useCallback(() => {
    let alive = true;
    if (!targetUserId) { setLoading(false); return undefined; }
    setLoading(true); setError('');
    api.get('/zones/records', { params: { utenteId: targetUserId } })
      .then(({ data: payload }) => {
        if (!alive) return;
        setData(payload.sport || {});
        const first = SPORTS.find((item) => payload.sport?.[item.key]);
        if (first && !payload.sport?.[sport]) setSport(first.key);
      })
      .catch((err) => alive && setError(err?.response?.data?.message || 'Record non disponibili'))
      .finally(() => alive && setLoading(false));
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [targetUserId]));

  const openWorkout = (workoutId) => navigation.navigate('WorkoutDetail', { workoutId });
  const list = data?.[sport] || [];
  const available = SPORTS.filter((item) => data?.[item.key]);

  return (
    <View style={styles.screen}>
      {isCoach && <AthletePicker />}
      <ScrollView contentContainerStyle={styles.content}>
        <Text style={typography.h2}>{isCoach ? `Record di ${fullName(selectedAthlete)}` : 'I miei record'}</Text>
        <Text style={styles.hint}>I tratti più veloci su ogni distanza, presi dalle attività registrate con l'orologio (Garmin o file .fit/.gpx).</Text>
        {loading && <ActivityIndicator style={{ marginTop: spacing.xl }} color={colors.primary} />}
        {!!error && <Text style={styles.error}>{error}</Text>}
        {!loading && !error && !available.length && <Text style={styles.empty}>Ancora nessun record: compariranno con le prime attività registrate con l'orologio.</Text>}
        {!loading && available.length > 0 && (
          <>
            <View style={styles.tabs}>
              {SPORTS.map((item) => {
                const enabled = !!data?.[item.key];
                return (
                  <Pressable key={item.key} disabled={!enabled} onPress={() => { setSport(item.key); setOpen(null); }} style={[styles.tab, sport === item.key && styles.tabOn, !enabled && styles.tabOff]}>
                    <Ionicons name={item.icon} size={16} color={sport === item.key ? '#fff' : colors.text} />
                    <Text style={[styles.tabText, sport === item.key && styles.tabTextOn]}>{item.label}</Text>
                  </Pressable>
                );
              })}
            </View>
            <View style={styles.card}>
              {list.map((item, index) => {
                const best = item.migliore;
                const expanded = open === item.distanza;
                return (
                  <View key={item.distanza} style={index > 0 && styles.divider}>
                    <Pressable disabled={!best} onPress={() => setOpen(expanded ? null : item.distanza)} style={styles.row}>
                      <Text style={styles.dist}>{distanceLabel(item.distanza)}</Text>
                      {best ? (
                        <View style={{ flex: 1, alignItems: 'flex-end' }}>
                          <Text style={styles.time}>{best.approssimato ? '≈ ' : ''}{clock(best.secondi)}</Text>
                          <Text style={styles.sub}>{pace(sport, item.distanza, best.secondi)} · {day(best.data)}</Text>
                        </View>
                      ) : <Text style={[styles.sub, { flex: 1, textAlign: 'right' }]}>—</Text>}
                      {best && <Ionicons name={expanded ? 'chevron-up' : 'chevron-down'} size={18} color={colors.textMuted} style={{ marginLeft: spacing.sm }} />}
                    </Pressable>
                    {expanded && best && (
                      <View style={styles.details}>
                        <Text style={styles.detailTitle}>Migliori tempi</Text>
                        {item.top.map((effort, i) => (
                          <Pressable key={`t${effort.workout_id}`} onPress={() => openWorkout(effort.workout_id)} style={styles.detailRow}>
                            <Text style={styles.rank}>{i + 1}</Text>
                            <Text style={styles.detailTime}>{effort.approssimato ? '≈ ' : ''}{clock(effort.secondi)}</Text>
                            <Text style={styles.detailText} numberOfLines={1}>{day(effort.data)} · {effort.titolo}</Text>
                            <Ionicons name="chevron-forward" size={14} color={colors.textMuted} />
                          </Pressable>
                        ))}
                        {item.progressione.length > 1 && (
                          <>
                            <Text style={[styles.detailTitle, { marginTop: spacing.sm }]}>Come è migliorato</Text>
                            {item.progressione.map((effort, i) => {
                              const previous = item.progressione[i + 1];
                              return (
                                <View key={`p${effort.workout_id}`} style={styles.detailRow}>
                                  <Text style={styles.detailTime}>{clock(effort.secondi)}</Text>
                                  <Text style={styles.detailText} numberOfLines={1}>{day(effort.data)}</Text>
                                  {previous && <Text style={styles.gain}>−{clock(previous.secondi - effort.secondi)}</Text>}
                                </View>
                              );
                            })}
                          </>
                        )}
                      </View>
                    )}
                  </View>
                );
              })}
            </View>
            {list.some((item) => item.migliore?.approssimato) && <Text style={styles.note}>≈ tempo approssimato: attività importata prima dei record, con meno dati per i tratti brevi.</Text>}
          </>
        )}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  content: { padding: spacing.lg, paddingBottom: spacing.xl * 2, maxWidth: 820, width: '100%', alignSelf: 'center' },
  hint: { ...typography.caption, marginTop: 4 },
  empty: { ...typography.caption, marginTop: spacing.lg },
  error: { color: colors.danger, marginTop: spacing.lg },
  tabs: { flexDirection: 'row', gap: spacing.sm, marginTop: spacing.lg },
  tab: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingVertical: 8, paddingHorizontal: spacing.md, borderRadius: 999, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface },
  tabOn: { backgroundColor: colors.primary, borderColor: colors.primary },
  tabOff: { opacity: 0.35 },
  tabText: { fontWeight: '700', color: colors.text },
  tabTextOn: { color: '#fff' },
  card: { marginTop: spacing.md, backgroundColor: colors.surface, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, overflow: 'hidden' },
  divider: { borderTopWidth: 1, borderTopColor: colors.border },
  row: { flexDirection: 'row', alignItems: 'center', padding: spacing.md },
  dist: { fontSize: 16, fontWeight: '800', color: colors.text, width: 130 },
  time: { fontSize: 18, fontWeight: '800', color: colors.primary, fontVariant: ['tabular-nums'] },
  sub: { fontSize: 12, color: colors.textMuted, marginTop: 2 },
  details: { paddingHorizontal: spacing.md, paddingBottom: spacing.md, backgroundColor: colors.bg },
  detailTitle: { fontSize: 12, fontWeight: '800', color: colors.textMuted, textTransform: 'uppercase', marginTop: spacing.sm, marginBottom: 4 },
  detailRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingVertical: 6 },
  rank: { width: 18, fontWeight: '800', color: colors.textMuted },
  detailTime: { width: 72, fontWeight: '800', color: colors.text, fontVariant: ['tabular-nums'] },
  detailText: { flex: 1, fontSize: 13, color: colors.textMuted },
  gain: { fontSize: 12, fontWeight: '800', color: '#15803D' },
  note: { ...typography.caption, marginTop: spacing.sm },
});
